// Account → Website reports & backups (lib/website-services.js): the customer's in-depth audits, competitor reports,
// Website Care checks and off-site backups. Every query is scoped to the signed-in customer.
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { BACKUP_PLANS, ONE_OFF } from "../lib/website-services.js";

const PLANS = [...Object.keys(ONE_OFF), ...Object.keys(BACKUP_PLANS), "accessibility-fix"];

export default async function websiteServicesRoutes(app, { ctx }) {
  const { db } = ctx;
  const C = { config: { customer: true } };
  const uuid = (v) => z.string().uuid().safeParse(v).data;

  app.get("/api/account/website-reports", C, async (req) => {
    const me = req.customer.id;
    const { rows: plans } = await db.query(`SELECT r.id, r.package_id, p.name, r.domain_name, r.status, r.renews_at, r.created_at FROM service_requests r JOIN service_packages p ON p.id = r.package_id
      WHERE r.customer_id = $1 AND r.package_id = ANY($2) AND r.status <> 'cancelled' ORDER BY r.created_at DESC`, [me, PLANS]);
    const { rows: reports } = await db.query(`SELECT id, kind, domain, status, score, error, created_at, finished_at FROM website_audits WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 200`, [me]);
    const { rows: backups } = await db.query(`SELECT id, domain, status, size, error, created_at FROM offsite_backups WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100`, [me]);
    // For each backed-up website: is the plugin connected, and how did the last copy go?
    const domains = [...new Set(plans.filter((p) => BACKUP_PLANS[p.package_id] && p.domain_name).map((p) => p.domain_name.toLowerCase().replace(/^www\./, "")))];
    const sites = [];
    for (const d of domains) {
      const { rows: [s] } = await db.query("SELECT id, last_seen_at, report->>'plugin' AS plugin FROM wp_sites WHERE regexp_replace(lower(domain), '^www\\.', '') = $1", [d]);
      const { rows: [last] } = s ? await db.query("SELECT ok, detail, done_at, created_at FROM wp_commands WHERE site_id = $1 AND kind = 'backup' ORDER BY created_at DESC LIMIT 1", [s.id]) : { rows: [] };
      sites.push({ domain: d, connected: Boolean(s), lastSeenAt: s?.last_seen_at ?? null, plugin: s?.plugin ?? null,
        lastAttempt: last ? { ok: last.ok, detail: last.detail, at: last.done_at ?? last.created_at, waiting: last.done_at == null } : null });
    }
    return { plans, reports, backups: backups.map((b) => ({ ...b, size: b.size == null ? null : Number(b.size) })), sites };
  });

  app.get("/api/account/website-reports/:id", C, async (req, reply) => {
    const id = uuid(req.params.id);
    const { rows: [a] } = id ? await db.query("SELECT id, kind, domain, status, score, result, error, created_at, finished_at FROM website_audits WHERE id = $1 AND customer_id = $2", [id, req.customer.id]) : { rows: [] };
    if (!a) return reply.code(404).send({ error: "Report not found" });
    const { rows: pk } = await db.query("SELECT id, name, tagline, description, features, price, billing, needs_domain, delivery_days, category FROM service_packages WHERE active");
    return { ...a, packages: Object.fromEntries(pk.map((p) => [p.id, { ...p, price: Number(p.price) }])) };
  });

  app.get("/api/account/offsite-backups/:id/download", C, async (req, reply) => {
    const id = uuid(req.params.id);
    const { rows: [b] } = id ? await db.query("SELECT domain, file, created_at FROM offsite_backups WHERE id = $1 AND customer_id = $2 AND status = 'done'", [id, req.customer.id]) : { rows: [] };
    if (!b?.file || !/^[0-9a-f-]{36}\/[\w-]+\.zip$/.test(b.file)) return reply.code(404).send({ error: "Backup not found" });
    const file = path.join(ctx.cfg.offsiteBackupsDir, b.file);
    if (!fs.existsSync(file)) return reply.code(404).send({ error: "This backup is no longer on the server" });
    const name = `${b.domain}-${new Date(b.created_at).toISOString().slice(0, 10)}.zip`.replace(/[^\w.-]/g, "_");
    return reply.header("content-type", "application/zip").header("content-length", fs.statSync(file).size)
      .header("content-disposition", `attachment; filename="${name}"`).send(fs.createReadStream(file));
  });
}
