// Website monitoring — customer API and public status pages (lib/uptime.js checks, lib/dev-plans.js limits).
// Free: 5 websites every 5 minutes, email alerts. Monitoring Pro: more websites, 1-minute checks, keyword checks,
// webhook alerts, 90 days of history and public status pages. Every /api/account query is scoped to the customer.
import { z } from "zod";
import { assertPublic, normalizeUrl } from "../lib/uptime.js";
import { enforceMonitoringLimits, monitoringLimits } from "../lib/dev-plans.js";

const RESERVED = new Set(["admin", "api", "www", "status", "royalman", "royalmancloud", "help", "support", "login", "account"]);

export default async function monitoringRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const limit = async (req, reply, key, perMin) => {
    const r = await limiter.take(`${key}:${req.ip}`, cfg.env === "test" ? perMin * 100 : perMin);
    if (!r.ok) { reply.code(429).header("retry-after", String(r.retryAfterSec)).send({ error: "too many requests, slow down" }); return false; }
    return true;
  };
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const pct = (up, all) => (all ? Math.round((up / all) * 10000) / 100 : null);
  const row = (m) => ({
    id: m.id, name: m.name, url: m.url, status: m.paused ? "paused" : m.status, intervalS: m.interval_s, keyword: m.keyword, paused: m.paused,
    lastCheckedAt: m.last_checked_at, lastCode: m.last_code, lastMs: m.last_ms, lastError: m.last_error, downSince: m.down_since, createdAt: m.created_at,
    uptimePct: pct(m.checks_up, m.checks),
  });
  const own = async (req, id) => (await db.query("SELECT * FROM uptime_monitors WHERE id = $1 AND customer_id = $2", [id, req.customer.id]).catch(() => ({ rows: [] }))).rows[0];
  async function checkUrl(raw) {
    const url = normalizeUrl(raw);
    await assertPublic(url, ctx.resolveHost);
    return url;
  }

  app.get("/api/account/monitors", { config: { customer: true } }, async (req) => {
    const l = await monitoringLimits(db, req.customer.id);
    const { rows: [p] } = await db.query("SELECT id, name, description, price_monthly, price_annual, on_sale, limits FROM dev_products WHERE id = 'monitoring_pro'");
    const { rows: [a] } = await db.query("SELECT email, webhook_url, security_report FROM uptime_alert_settings WHERE customer_id = $1", [req.customer.id]);
    const { rows: [hadPro] } = await db.query("SELECT paid_until FROM dev_subscriptions WHERE customer_id = $1 AND product_id = 'monitoring_pro'", [req.customer.id]);
    return {
      max: l.monitors, // older screens read this
      plan: { pro: l.pro, paidUntil: l.paidUntil, hadPro: !!hadPro, limits: { monitors: l.monitors, minInterval: l.minInterval, statusPages: l.statusPages, webhooks: l.webhooks, keywords: l.keywords, historyDays: l.historyDays } },
      pro: p ? { id: p.id, name: p.name, description: p.description, monthly: Number(p.price_monthly), annual: Number(p.price_annual), onSale: p.on_sale, limits: p.limits } : null,
      alerts: { email: a ? a.email : true, webhookUrl: a?.webhook_url ?? null, securityReport: a ? a.security_report : true },
      monitors: (await db.query("SELECT * FROM uptime_monitors WHERE customer_id = $1 ORDER BY created_at", [req.customer.id])).rows.map(row),
    };
  });

  const monitorBody = z.object({
    url: z.string().min(3).max(500).optional(), name: z.string().trim().max(60).nullable().optional(),
    intervalS: z.union([z.literal(60), z.literal(120), z.literal(300)]).optional(), keyword: z.string().trim().max(100).nullable().optional(),
  });

  app.post("/api/account/monitors", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "monitor-add", 10))) return;
    const b = monitorBody.parse(req.body);
    const l = await monitoringLimits(db, req.customer.id);
    let url;
    try { url = await checkUrl(b.url); } catch (e) { return bad(reply, 400, e.message); }
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM uptime_monitors WHERE customer_id = $1 AND NOT paused", [req.customer.id]);
    if (n.n >= l.monitors) return bad(reply, 400, l.pro ? `you can monitor up to ${l.monitors} websites — remove one first` : `the free plan monitors up to ${l.monitors} websites — remove one, or upgrade to Monitoring Pro`);
    const interval = Math.max(b.intervalS ?? 300, l.minInterval);
    if (b.keyword && !l.keywords) return bad(reply, 400, "keyword checks are part of Monitoring Pro");
    const { rows: [m] } = await db.query(
      "INSERT INTO uptime_monitors (customer_id, url, name, interval_s, keyword) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (customer_id, url) DO NOTHING RETURNING *",
      [req.customer.id, url, b.name || null, interval, b.keyword || null]);
    if (!m) return bad(reply, 400, "you're already monitoring this website");
    return reply.code(201).send(row(m));
  });

  app.patch("/api/account/monitors/:id", { config: { customer: true } }, async (req, reply) => {
    const m = await own(req, req.params.id);
    if (!m) return bad(reply, 404, "not found");
    const b = monitorBody.omit({ url: true }).parse(req.body);
    const l = await monitoringLimits(db, req.customer.id);
    if (b.intervalS !== undefined && b.intervalS < l.minInterval) return bad(reply, 400, "checks every minute are part of Monitoring Pro");
    if (b.keyword && !l.keywords) return bad(reply, 400, "keyword checks are part of Monitoring Pro");
    const { rows: [u] } = await db.query(
      "UPDATE uptime_monitors SET name = $2, interval_s = $3, keyword = $4 WHERE id = $1 RETURNING *",
      [m.id, b.name === undefined ? m.name : b.name || null, b.intervalS ?? m.interval_s, b.keyword === undefined ? m.keyword : b.keyword || null]);
    return row(u);
  });

  app.delete("/api/account/monitors/:id", { config: { customer: true } }, async (req, reply) => {
    const { rowCount } = await db.query("DELETE FROM uptime_monitors WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => ({ rowCount: 0 }));
    if (!rowCount) return bad(reply, 404, "not found");
    await enforceMonitoringLimits(db, req.customer.id); // a paused monitor may now fit within the limit
    return { ok: true };
  });

  // History: response times for the last 24 hours (≤ 288 points), daily uptime for the plan's history, incidents.
  app.get("/api/account/monitors/:id/history", { config: { customer: true } }, async (req, reply) => {
    const m = await own(req, req.params.id);
    if (!m) return bad(reply, 404, "not found");
    const l = await monitoringLimits(db, req.customer.id);
    const { rows: recent } = await db.query(
      `SELECT to_timestamp(floor(extract(epoch FROM at) / 300) * 300) AS t, round(avg(ms))::int AS ms, bool_and(ok) AS ok
       FROM uptime_checks WHERE monitor_id = $1 AND at > now() - interval '24 hours' GROUP BY 1 ORDER BY 1`, [m.id]);
    const { rows: days } = await db.query(
      `SELECT date_trunc('day', at)::date AS day, count(*)::int AS checks, count(*) FILTER (WHERE ok)::int AS up
       FROM uptime_checks WHERE monitor_id = $1 AND at > now() - make_interval(days => $2) GROUP BY 1 ORDER BY 1`, [m.id, l.historyDays]);
    const { rows: incidents } = await db.query(
      "SELECT started_at, ended_at, reason FROM uptime_incidents WHERE monitor_id = $1 AND started_at > now() - make_interval(days => $2) ORDER BY started_at DESC LIMIT 50", [m.id, l.historyDays]);
    return {
      recent: recent.map((r) => ({ t: r.t, ms: r.ms, ok: r.ok })),
      days: days.map((d) => ({ day: d.day, uptimePct: pct(d.up, d.checks) })),
      incidents: incidents.map((i) => ({ startedAt: i.started_at, endedAt: i.ended_at, reason: i.reason })),
      historyDays: l.historyDays,
    };
  });

  // Alerts: email on/off; a webhook (Pro) that gets a JSON POST on every down / back-up.
  app.put("/api/account/monitoring/alerts", { config: { customer: true } }, async (req, reply) => {
    const b = z.object({ email: z.boolean(), webhookUrl: z.string().trim().max(500).nullable(), securityReport: z.boolean().optional() }).parse(req.body);
    let hook = b.webhookUrl || null;
    if (hook) {
      if (!(await monitoringLimits(db, req.customer.id)).webhooks) return bad(reply, 400, "webhook alerts are part of Monitoring Pro");
      if (!/^https:\/\//i.test(hook)) return bad(reply, 400, "the webhook must start with https://");
      try { hook = await checkUrl(hook); } catch (e) { return bad(reply, 400, `webhook: ${e.message}`); }
    }
    await db.query(
      `INSERT INTO uptime_alert_settings (customer_id, email, webhook_url, security_report, updated_at) VALUES ($1, $2, $3, COALESCE($4, true), now())
       ON CONFLICT (customer_id) DO UPDATE SET email = EXCLUDED.email, webhook_url = EXCLUDED.webhook_url,
         security_report = COALESCE($4, uptime_alert_settings.security_report), updated_at = now()`, [req.customer.id, b.email, hook, b.securityReport ?? null]);
    return { ok: true, email: b.email, webhookUrl: hook, securityReport: b.securityReport ?? null };
  });

  app.post("/api/account/monitoring/alerts/test", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "monitor-hook-test", 5))) return;
    const { rows: [a] } = await db.query("SELECT webhook_url FROM uptime_alert_settings WHERE customer_id = $1 AND webhook_url IS NOT NULL", [req.customer.id]);
    if (!a) return bad(reply, 400, "save a webhook address first");
    const text = "✅ Test alert from Royalman Cloud monitoring — your webhook works.";
    try {
      await assertPublic(a.webhook_url, ctx.resolveHost);
      const res = await (ctx.fetchImpl ?? fetch)(a.webhook_url, { method: "POST", redirect: "manual", headers: { "content-type": "application/json", "user-agent": "RoyalmanCloud-Uptime/1.0" }, signal: AbortSignal.timeout(10000),
        body: JSON.stringify({ event: "test", text, content: text, monitor: null, reason: null, at: new Date().toISOString() }) });
      return { ok: res.status < 400, status: res.status };
    } catch (e) { return bad(reply, 400, `the webhook didn't answer: ${e.message}`); }
  });

  // Status pages (Pro): royalmancloud.com/status/<slug>.
  const pageBody = z.object({
    slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/, "use 3–40 lowercase letters, numbers and dashes"),
    title: z.string().trim().min(2).max(80), monitorIds: z.array(z.string().uuid()).max(50),
  });
  const pageRow = (p) => ({ id: p.id, slug: p.slug, title: p.title, monitorIds: p.monitor_ids, url: `${cfg.portalUrl || ""}/status/${p.slug}` });
  async function ownMonitorIds(req, ids) {
    if (!ids.length) return [];
    const { rows } = await db.query("SELECT id FROM uptime_monitors WHERE customer_id = $1 AND id = ANY($2::uuid[])", [req.customer.id, ids]);
    const mine = new Set(rows.map((r) => r.id));
    return ids.filter((i) => mine.has(i));
  }

  app.get("/api/account/status-pages", { config: { customer: true } }, async (req) =>
    (await db.query("SELECT * FROM status_pages WHERE customer_id = $1 ORDER BY created_at", [req.customer.id])).rows.map(pageRow));

  app.post("/api/account/status-pages", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "status-page", 10))) return;
    const b = pageBody.parse(req.body);
    const l = await monitoringLimits(db, req.customer.id);
    if (!l.statusPages) return bad(reply, 400, "status pages are part of Monitoring Pro");
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM status_pages WHERE customer_id = $1", [req.customer.id]);
    if (n.n >= l.statusPages) return bad(reply, 400, `you can have up to ${l.statusPages} status pages`);
    if (RESERVED.has(b.slug)) return bad(reply, 400, "that address is reserved — choose another");
    const { rows: [p] } = await db.query("INSERT INTO status_pages (customer_id, slug, title, monitor_ids) VALUES ($1,$2,$3,$4) ON CONFLICT (slug) DO NOTHING RETURNING *",
      [req.customer.id, b.slug, b.title, await ownMonitorIds(req, b.monitorIds)]);
    if (!p) return bad(reply, 400, "that address is taken — choose another");
    return reply.code(201).send(pageRow(p));
  });

  app.put("/api/account/status-pages/:id", { config: { customer: true } }, async (req, reply) => {
    const b = pageBody.omit({ slug: true }).parse(req.body);
    const { rows: [p] } = await db.query("UPDATE status_pages SET title = $3, monitor_ids = $4 WHERE id = $1 AND customer_id = $2 RETURNING *",
      [req.params.id, req.customer.id, b.title, await ownMonitorIds(req, b.monitorIds)]).catch(() => ({ rows: [] }));
    if (!p) return bad(reply, 404, "not found");
    return pageRow(p);
  });

  app.delete("/api/account/status-pages/:id", { config: { customer: true } }, async (req, reply) => {
    const { rowCount } = await db.query("DELETE FROM status_pages WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => ({ rowCount: 0 }));
    if (!rowCount) return bad(reply, 404, "not found");
    return { ok: true };
  });

  // Public price list of developer products that are on sale (the Developers and Monitoring pages read it).
  app.get("/api/public/dev-products", { config: { public: true } }, async () =>
    (await db.query("SELECT id, name, description, price_monthly, price_annual, limits, kind FROM dev_products WHERE on_sale ORDER BY sort, id")).rows
      .map((p) => ({ id: p.id, name: p.name, description: p.description, kind: p.kind, monthly: Number(p.price_monthly), annual: Number(p.price_annual), limits: p.limits })));

  // Public: what a status page shows. Only while the owner's Pro plan is active; never the monitored URLs' errors.
  app.get("/api/public/status-pages/:slug", { config: { public: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "status-public", 60))) return;
    const { rows: [p] } = await db.query("SELECT * FROM status_pages WHERE slug = $1", [String(req.params.slug).toLowerCase()]);
    if (!p || !(await monitoringLimits(db, p.customer_id)).statusPages) return bad(reply, 404, "status page not found");
    const { rows: mons } = await db.query("SELECT * FROM uptime_monitors WHERE id = ANY($1::uuid[]) AND customer_id = $2", [p.monitor_ids, p.customer_id]);
    const order = new Map(p.monitor_ids.map((id, i) => [id, i]));
    mons.sort((a, b) => order.get(a.id) - order.get(b.id));
    const ids = mons.map((m) => m.id);
    const { rows: days } = ids.length ? await db.query(
      `SELECT monitor_id, date_trunc('day', at)::date AS day, count(*)::int AS checks, count(*) FILTER (WHERE ok)::int AS up
       FROM uptime_checks WHERE monitor_id = ANY($1::uuid[]) AND at > now() - interval '90 days' GROUP BY 1, 2`, [ids]) : { rows: [] };
    const { rows: incidents } = ids.length ? await db.query(
      `SELECT i.monitor_id, i.started_at, i.ended_at FROM uptime_incidents i WHERE i.monitor_id = ANY($1::uuid[]) AND i.started_at > now() - interval '30 days'
       ORDER BY i.started_at DESC LIMIT 30`, [ids]) : { rows: [] };
    const name = (m) => m.name || new URL(m.url).host;
    reply.header("cache-control", "public, max-age=30");
    return {
      title: p.title,
      updatedAt: new Date().toISOString(),
      overall: mons.some((m) => !m.paused && m.status === "down") ? "down" : mons.some((m) => m.status === "pending") ? "pending" : "up",
      monitors: mons.map((m) => {
        const d = days.filter((x) => x.monitor_id === m.id);
        const checks = d.reduce((s, x) => s + x.checks, 0), up = d.reduce((s, x) => s + x.up, 0);
        return { name: name(m), status: m.paused ? "paused" : m.status, uptime90: pct(up, checks), days: d.map((x) => ({ day: x.day, uptimePct: pct(x.up, x.checks) })) };
      }),
      incidents: incidents.map((i) => ({ monitor: name(mons.find((m) => m.id === i.monitor_id)), startedAt: i.started_at, endedAt: i.ended_at })),
    };
  });
}
