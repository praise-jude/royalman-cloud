// Admin → Hosting (docs/HOSTING.md): is the server ready, the switch that opens hosting sales, and every account.
import os from "node:os";
import { execFile } from "node:child_process";
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { createHostQueue } from "../lib/hosting.js";
import { createCdn } from "../lib/cdn.js";

const MIN_CPUS = 2; // the VPS has 2 CPU / 3.8 GB (owner, 2026-11-18); plans are sized to it at H4
const isActive = (unit) => new Promise((resolve) => execFile("systemctl", ["is-active", unit], { timeout: 5000 }, (e, out) => resolve(String(out || "").trim() === "active")));

export default async function hostingAdminRoutes(app, { ctx }) {
  const { db, cfg } = ctx;
  const queue = ctx.hostQueue ?? createHostQueue(cfg.hostingJobsDir);
  const cdn = ctx.cdn ?? createCdn(cfg, { db, log: app.log });
  const salesOpen = async () => (await db.query("SELECT value FROM settings WHERE key = 'hosting_sales_open'")).rows[0]?.value === true;

  async function readiness() {
    const linux = process.platform === "linux";
    const [nginx, mariadb, runner] = linux ? await Promise.all(["nginx", "mariadb", "royalman-hostctl.path"].map(isActive)) : [false, false, false];
    const cpus = os.cpus().length, memMb = Math.round(os.totalmem() / 1048576);
    const checks = [
      { key: "server", label: `Server size: ${cpus} CPU, ${(memMb / 1024).toFixed(1)} GB memory`, ok: cpus >= MIN_CPUS, help: cpus >= MIN_CPUS ? "" : `Hosting needs at least ${MIN_CPUS} CPUs. Upgrade the VPS in the Truehost panel, then restart it.` },
      { key: "web", label: "Web server (nginx)", ok: nginx },
      { key: "db", label: "Customer databases (MariaDB)", ok: mariadb },
      { key: "runner", label: "Hosting job runner", ok: runner && queue.enabled },
      { key: "domains", label: "Customer domains with HTTPS (Cloudflare)", ok: !!(cfg.cloudflare?.zoneId && cfg.cloudflare?.apiToken) },
    ];
    return { checks, ready: checks.every((c) => c.ok), cpus, memMb };
  }

  app.get("/api/hosting", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query(
      `SELECT s.id, s.account, s.status, s.suspend_reason, s.billing_cycle, s.paid_until, s.created_at, s.last_error, s.disk_mb, p.name AS plan, p.storage_gb,
              s.last_backup_at, s.job, s.job_error, p.bandwidth_gb, CASE WHEN s.traffic_month = to_char(now(), 'YYYY-MM') THEN s.traffic_mb ELSE 0 END AS traffic_mb,
              c.name AS customer_name, c.email AS customer_email,
              (SELECT string_agg(h.domain, ', ' ORDER BY h.temporary DESC, h.created_at) FROM hosting_sites h WHERE h.service_id = s.id) AS sites
       FROM hosting_services s JOIN hosting_plans p ON p.id = s.plan_id JOIN customers c ON c.id = s.customer_id
       WHERE s.status <> 'terminated' ORDER BY s.created_at DESC LIMIT 500`);
    const { rows: [n] } = await db.query("SELECT count(*)::int AS sites FROM hosting_sites WHERE cdn");
    return { salesOpen: await salesOpen(), ...(await readiness()), accounts: rows, cdn: { ...(await cdn.status()), sitesOn: n.sites } };
  });

  // The switch. Opening sales needs every check green unless the owner explicitly overrides.
  app.post("/api/hosting/sales", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const { open, override } = z.object({ open: z.boolean(), override: z.boolean().default(false) }).parse(req.body);
    if (open) {
      const r = await readiness();
      const failing = r.checks.filter((c) => !c.ok).map((c) => c.label);
      if (failing.length && !override) return reply.code(409).send({ error: `not ready: ${failing.join("; ")}`, failing });
    }
    await db.query("INSERT INTO settings (key, value) VALUES ('hosting_sales_open', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(open)]);
    await audit(db, req, open ? "hosting.sales_open" : "hosting.sales_close", "hosting", { override });
    return { salesOpen: open };
  });

  // Global CDN for every customer at once: off removes the Cloudflare rule (sites keep their own setting for later).
  app.post("/api/hosting/cdn", { config: { perm: "billing.manage" } }, async (req) => {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    await db.query("INSERT INTO settings (key, value) VALUES ('hosting_cdn_enabled', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(enabled)]);
    await audit(db, req, enabled ? "hosting.cdn_on" : "hosting.cdn_off", "hosting", {});
    const r = await cdn.sync();
    if (!enabled) { const hosts = (await db.query("SELECT domain FROM hosting_sites WHERE cdn")).rows.map((x) => x.domain); for (let i = 0; i < hosts.length; i += 30) await cdn.purge(hosts.slice(i, i + 30)).catch(() => {}); }
    return { cdn: { ...(await cdn.status()), sync: r } };
  });
  // Business-in-a-box: on/off and the bundle discount (0–30%).
  app.get("/api/business-box", { config: { perm: "read" } }, async () => (await import("../lib/business-box.js")).boxSummary(db));
  app.post("/api/business-box", { config: { perm: "billing.manage" } }, async (req) => {
    const { MAX_DISCOUNT, boxSummary } = await import("../lib/business-box.js");
    const b = z.object({ enabled: z.boolean(), discountPct: z.number().int().min(0).max(MAX_DISCOUNT) }).parse(req.body);
    await db.query("INSERT INTO settings (key, value) VALUES ('business_box', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(b)]);
    await audit(db, req, "business_box.settings", "settings", b);
    return boxSummary(db);
  });
  // Pay by bank transfer to a personal account number (Korapay Virtual Accounts): the owner's switch.
  app.get("/api/virtual-accounts", { config: { perm: "read" } }, async () => {
    const v = (await db.query("SELECT value FROM settings WHERE key = 'virtual_accounts'")).rows[0]?.value ?? {};
    const { rows: [n] } = await db.query("SELECT count(*)::int AS accounts FROM virtual_accounts");
    return { enabled: v.enabled === true, accounts: n.accounts, korapay: ctx.payments?.kind === "korapay", testMode: !!ctx.payments?.testMode };
  });
  app.post("/api/virtual-accounts", { config: { perm: "billing.manage" } }, async (req) => {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    await db.query("INSERT INTO settings (key, value) VALUES ('virtual_accounts', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ enabled })]);
    await audit(db, req, enabled ? "virtual_accounts.on" : "virtual_accounts.off", "settings", {});
    return { enabled };
  });
  app.post("/api/hosting/cdn/sync", { config: { perm: "billing.manage" } }, async () => ({ cdn: { ...(await cdn.status()), sync: await cdn.sync() } }));

  app.post("/api/hosting/:id/suspend", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const { suspend } = z.object({ suspend: z.boolean() }).parse(req.body);
    const { rows: [s] } = await db.query("SELECT * FROM hosting_services WHERE id = $1", [req.params.id]).catch(() => ({ rows: [] }));
    if (!s?.account) return reply.code(404).send({ error: "hosting account not found" });
    await queue.run({ action: suspend ? "suspend" : "unsuspend", user: s.account });
    await db.query(suspend ? "UPDATE hosting_services SET status = 'suspended', suspend_reason = 'admin', suspended_at = now() WHERE id = $1"
      : "UPDATE hosting_services SET status = 'active', suspend_reason = NULL, suspended_at = NULL WHERE id = $1", [s.id]);
    await audit(db, req, suspend ? "hosting.suspend" : "hosting.unsuspend", s.account, {});
    return { ok: true };
  });

  // A paid order stuck because the server was unavailable: try it again now.
  app.post("/api/hosting/:id/retry", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const { rows: [s] } = await db.query("SELECT * FROM hosting_services WHERE id = $1 AND status = 'pending_provisioning'", [req.params.id]).catch(() => ({ rows: [] }));
    if (!s) return reply.code(404).send({ error: "nothing to retry" });
    const r = await ctx.hosting?.provisionOne(s).catch((e) => ({ error: e.message }));
    return r?.error ? reply.code(502).send({ error: r.error }) : { ok: true, ...r };
  });
}
