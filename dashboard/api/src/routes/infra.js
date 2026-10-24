// Domains & SSL (read-only DNS), Databases (restore always into a NEW database), Backups, Security.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { diagnose } from "../adapters/dns.js";
import { getSetting } from "./overview.js";

const HOST = z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/i);

export default async function infraRoutes(app, { ctx }) {
  const { db, cfg } = ctx;

  // ---------- Domains ----------
  app.get("/api/domains", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query("SELECT d.*, a.name AS app_name FROM domains d LEFT JOIN apps a ON a.id = d.app_id ORDER BY d.private, d.host");
    return rows.map((d) => ({ host: d.host, appId: d.app_id, target: d.target_label, private: d.private, dns: d.last_check?.dns ?? "Unchecked", ssl: d.last_check?.sslLabel ?? "—", checkedAt: d.last_checked_at }));
  });

  // Live, read-only lookup against public resolvers + TLS handshake. Demo data stays cached unless ?live=1.
  app.get("/api/domains/:host/diagnosis", { config: { perm: "read" } }, async (req, reply) => {
    const host = HOST.parse(req.params.host).toLowerCase();
    const { rows: [d] } = await db.query("SELECT * FROM domains WHERE host = $1", [host]);
    if (!d) return reply.code(404).send({ error: "unknown domain" });
    if (cfg.demo && d.last_check && req.query.live !== "1") return d.last_check;
    const result = await diagnose(host, { resolvers: cfg.dnsResolvers, expectV4: cfg.server.ipv4, expectV6: cfg.server.ipv6, acmeDns01: d.acme_dns01, isPrivate: d.private });
    await db.query("UPDATE domains SET last_check = $2, last_checked_at = now() WHERE host = $1", [host, JSON.stringify(result)]);
    return result;
  });

  app.post("/api/domains", { config: { perm: "app.settings" } }, async (req, reply) => {
    const b = z.object({ host: HOST, appId: z.string().optional(), target: z.string().max(80), private: z.boolean().default(false), acmeDns01: z.boolean().default(false) }).parse(req.body);
    await db.query("INSERT INTO domains (host, app_id, target_label, private, acme_dns01) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (host) DO UPDATE SET app_id = EXCLUDED.app_id, target_label = EXCLUDED.target_label, private = EXCLUDED.private, acme_dns01 = EXCLUDED.acme_dns01",
      [b.host.toLowerCase(), b.appId ?? null, b.target, b.private, b.acmeDns01]);
    await audit(db, req, "domain.track", b.host, { note: "tracking only — DNS is never changed by the dashboard" });
    return reply.code(201).send({ ok: true });
  });

  app.delete("/api/domains/:host", { config: { perm: "app.settings" } }, async (req) => {
    await db.query("DELETE FROM domains WHERE host = $1", [req.params.host]);
    await audit(db, req, "domain.untrack", req.params.host);
    return { ok: true };
  });

  // ---------- Databases ----------
  app.get("/api/databases", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query("SELECT * FROM databases ORDER BY name");
    let live = {};
    if (db.kind === "postgres") {
      // Requires pg_read_all_stats for the dashboard role; quietly falls back to stored labels.
      live = Object.fromEntries((await db.query(
        `SELECT d.datname, pg_size_pretty(pg_database_size(d.datname)) AS size,
                (SELECT count(*) FROM pg_stat_activity a WHERE a.datname = d.datname)::int AS conns, current_setting('max_connections') AS maxc
         FROM pg_database d WHERE NOT d.datistemplate`).catch(() => ({ rows: [] }))).rows.map((r) => [r.datname, r]));
    }
    return rows.map((d) => ({
      name: d.name, engine: d.engine, app: d.app_label, location: d.location, backup: d.backup_time, note: d.note,
      size: live[d.name]?.size ?? d.size_label ?? "—", conns: live[d.name] ? `${live[d.name].conns}/${live[d.name].maxc}` : d.conns_label ?? "—",
    }));
  });

  app.post("/api/databases/:name/restore", { config: { perm: "db.restore" } }, async (req, reply) => {
    const b = z.object({ confirm: z.literal("restore", { message: "type restore to confirm" }), snapshot: z.string().regex(/^(latest|[a-f0-9]{8,64})$/).default("latest") }).parse(req.body ?? {});
    const { rows: [d] } = await db.query("SELECT * FROM databases WHERE name = $1", [req.params.name]);
    if (!d) return reply.code(404).send({ error: "unknown database" });
    if (d.location !== "private") return reply.code(400).send({ error: "managed database — restore it from its provider" });
    const stamp = new Date().toISOString().slice(5, 10).replace("-", "");
    const target = `${d.name}_restore_${stamp}`;
    const engine = d.engine.toLowerCase().includes("mysql") ? "mysql" : "postgres";
    const r = await ctx.automation.request({ kind: "db.restore", title: `Restore ${d.name} (${b.snapshot}) into ${target}`, summary: "Restores into a NEW database so you can verify it. The live database is not touched.", payload: { db: d.name, engine, target, snapshot: b.snapshot }, dedupeKey: `db.restore:${d.name}`, req });
    return reply.code(202).send(r.status === "pending" ? { pending: true, approvalId: r.approvalId, target } : r.result);
  });

  // Second, separate step: point the live name at the verified restored copy (the old one is kept, renamed).
  app.post("/api/databases/:name/swap", { config: { perm: "db.restore" } }, async (req, reply) => {
    const b = z.object({ from: z.string().regex(/^[a-z0-9_]+_restore_\d{4}$/), confirm: z.string() }).parse(req.body ?? {});
    const { rows: [d] } = await db.query("SELECT * FROM databases WHERE name = $1", [req.params.name]);
    if (!d) return reply.code(404).send({ error: "unknown database" });
    if (b.confirm !== d.name) return reply.code(400).send({ error: `type ${d.name} to confirm` });
    if (!b.from.startsWith(`${d.name}_restore_`)) return reply.code(400).send({ error: "restored copy does not belong to this database" });
    const r = await ctx.automation.request({ kind: "db.swap", title: `Replace live ${d.name} with ${b.from}`, summary: `Apps using ${d.name} restart against the restored copy. The current database is kept as ${d.name}_old_<date>.`, payload: { db: d.name, from: b.from, engine: d.engine.toLowerCase().includes("mysql") ? "mysql" : "postgres" }, dedupeKey: `db.swap:${d.name}`, req });
    return reply.code(202).send(r.status === "pending" ? { pending: true, approvalId: r.approvalId } : r.result);
  });

  // Executed by the host agent (scripts/host-agent.sh): restic dump → pg_restore/mysql into the NEW database,
  // and for swaps: rename live → _old_<date>, restored → live.
  const hostTask = async (kind, payload, actor) => {
    const { rows: [t] } = await db.query("INSERT INTO host_tasks (kind, payload, created_by) VALUES ($1, $2, $3) RETURNING id", [kind, JSON.stringify(payload), actor.name]);
    return { taskId: t.id, ...payload };
  };
  ctx.automation.register("db.restore", (p, actor) => hostTask("db.restore", p, actor));
  ctx.automation.register("db.swap", (p, actor) => hostTask("db.swap", p, actor));

  // DNS is never changed by the dashboard. An approved change request becomes a checklist for the registrar,
  // and the domain is re-diagnosed afterwards.
  app.post("/api/domains/:host/change-request", { config: { perm: "app.settings" } }, async (req, reply) => {
    const host = HOST.parse(req.params.host).toLowerCase();
    const b = z.object({
      records: z.array(z.object({ type: z.enum(["A", "AAAA", "CNAME", "TXT", "CAA", "MX"]), name: z.string().max(253), value: z.string().max(1000), ttl: z.number().int().min(60).max(86400).default(300) })).min(1).max(20),
      reason: z.string().max(500),
    }).parse(req.body);
    const r = await ctx.automation.request({ kind: "dns.change", title: `DNS change for ${host}`, summary: `${b.reason} — ${b.records.map((x) => `${x.type} ${x.name} → ${x.value}`).join("; ")}`, payload: { host, ...b }, dedupeKey: `dns.change:${host}`, req });
    return reply.code(202).send({ pending: r.status === "pending", approvalId: r.approvalId });
  });
  ctx.automation.register("dns.change", async (p) => ({
    instructions: [`Lower TTL on existing ${p.host} records to 300 a day before (if not already).`, ...p.records.map((x) => `At the registrar: set ${x.type} ${x.name} = ${x.value} (TTL ${x.ttl}).`), `Then run Diagnose on ${p.host} until all resolvers agree, and raise TTL to 3600.`],
  }));

  app.get("/api/host-tasks/:id", { config: { perm: "read" } }, async (req, reply) => {
    const { rows: [t] } = await db.query("SELECT id, kind, status, result, created_at, finished_at FROM host_tasks WHERE id = $1", [req.params.id]).catch(() => ({ rows: [] }));
    return t ?? reply.code(404).send({ error: "not found" });
  });

  // ---------- Backups ----------
  app.get("/api/backups", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query("SELECT * FROM backup_runs ORDER BY finished_at DESC LIMIT 20");
    const test = await getSetting(db, "restore_test");
    return {
      policies: [
        { label: "Schedule", value: "Daily · Weekly · Monthly", note: "02:00 WAT databases, 03:00 files & config" },
        { label: "Retention", value: "7 · 4 · 12", note: "daily / weekly / monthly snapshots kept" },
        { label: "Off-site copy", value: "Backblaze B2", note: "Encrypted with restic before upload. Second region." },
        { label: "Last restore test", value: test ? `${new Date(test.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · ${test.ok ? "passed" : "FAILED"}` : "never", note: "Monthly automated restore into a scratch container" },
      ],
      runs: rows.map((r) => ({ what: r.what, dest: r.dest, size: r.size_label, status: r.status, ok: r.ok, at: r.finished_at })),
    };
  });

  // ---------- Security ----------
  app.get("/api/security", { config: { perm: "read" } }, async () => {
    const host = await getSetting(db, "host_report");
    const { rows: auditRows } = await db.query("SELECT at, actor, action, target, detail FROM audit_log ORDER BY at DESC LIMIT 30");
    return {
      reportedAt: host?.at ?? null,
      checks: host?.checks ?? [],
      ports: host?.ports ?? [],
      audit: auditRows,
    };
  });

  app.get("/api/audit", { config: { perm: "read" } }, async (req) => {
    const limit = Math.min(Number(req.query.limit) || 100, 500);
    const { rows } = await db.query("SELECT at, actor, action, target, detail, ip FROM audit_log ORDER BY at DESC LIMIT $1", [limit]);
    return rows;
  });
}
