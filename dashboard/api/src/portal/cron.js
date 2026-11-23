// Cron jobs & webhook inboxes — customer API, and the public address that receives webhooks
// (lib/cron.js runs the jobs and forwards). Every /api/account query is scoped to req.customer.id.
import crypto from "node:crypto";
import { z } from "zod";
import { assertPublic, normalizeUrl } from "../lib/uptime.js";
import { cronLimits, enforceCronLimits } from "../lib/dev-plans.js";
import { describeCron, nextRun, parseCron, shortestGapMinutes } from "../lib/cron-expr.js";
import { cleanHeaders } from "../lib/cron.js";

const MAX_BODY = 256 * 1024;

export default async function cronRoutes(app, { ctx }) {
  const { db, cfg, limiter, sealer } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const limitBy = async (reply, key, perMin) => {
    const r = await limiter.take(key, cfg.env === "test" ? perMin * 100 : perMin);
    if (!r.ok) { reply.code(429).header("retry-after", String(r.retryAfterSec)).send({ error: "too many requests, slow down" }); return false; }
    return true;
  };
  // Webhooks arrive with any content type: keep the raw bytes (this plugin only; the rest of the API is unchanged).
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "buffer", bodyLimit: MAX_BODY }, (req, body, done) => done(null, body));
  const json = (req) => {
    if (!req.body?.length) return {};
    try { return JSON.parse(req.body.toString("utf8")); } catch { throw Object.assign(new Error("send JSON"), { statusCode: 400 }); }
  };
  async function publicUrl(raw) {
    const url = normalizeUrl(raw);
    await assertPublic(url, ctx.resolveHost);
    return url;
  }
  // "Name: value" lines → object; tokens in headers are encrypted at rest.
  function parseHeaders(text) {
    const out = {};
    for (const line of String(text || "").split(/\r?\n/)) {
      if (!line.trim()) continue;
      const m = /^([A-Za-z0-9-]{1,64}):\s*(.*)$/.exec(line.trim());
      if (!m) throw Object.assign(new Error(`header line "${line.slice(0, 40)}" should look like Name: value`), { statusCode: 400 });
      out[m[1]] = m[2];
    }
    return cleanHeaders(out);
  }

  const jobRow = (j, headers = null) => ({
    id: j.id, name: j.name, url: j.url, method: j.method, schedule: j.schedule, scheduleText: describeCron(j.schedule), paused: j.paused, body: j.body,
    headerNames: headers ? Object.keys(headers) : [], nextRunAt: j.paused ? null : j.next_run_at, lastRunAt: j.last_run_at, lastStatus: j.last_status, lastOk: j.last_ok, fails: j.fails,
  });
  const inboxRow = (i) => ({ id: i.id, name: i.name, url: `${cfg.portalUrl || "https://royalmancloud.com"}/api/hooks/${i.token}`, forwardUrl: i.forward_url, createdAt: i.created_at });
  const headersOf = async (j) => (j.headers_sealed ? JSON.parse(await sealer.open(j.headers_sealed)) : {});

  app.get("/api/account/cron", { config: { customer: true } }, async (req) => {
    const l = await cronLimits(db, req.customer.id);
    const { rows: [p] } = await db.query("SELECT id, name, description, price_monthly, price_annual, on_sale FROM dev_products WHERE id = 'cron_pro'");
    const { rows: [had] } = await db.query("SELECT 1 FROM dev_subscriptions WHERE customer_id = $1 AND product_id = 'cron_pro'", [req.customer.id]);
    const { rows: jobs } = await db.query("SELECT * FROM cron_jobs WHERE customer_id = $1 ORDER BY created_at", [req.customer.id]);
    const { rows: inboxes } = await db.query("SELECT * FROM webhook_inboxes WHERE customer_id = $1 ORDER BY created_at", [req.customer.id]);
    return {
      plan: { pro: l.pro, paidUntil: l.paidUntil, hadPro: !!had, limits: { jobs: l.jobs, minGapMinutes: l.minGapMinutes, inboxes: l.inboxes, historyDays: l.historyDays, retries: l.retries } },
      pro: p ? { id: p.id, name: p.name, description: p.description, monthly: Number(p.price_monthly), annual: Number(p.price_annual), onSale: p.on_sale } : null,
      jobs: await Promise.all(jobs.map(async (j) => jobRow(j, await headersOf(j)))),
      inboxes: inboxes.map(inboxRow),
    };
  });

  const jobBody = z.object({
    name: z.string().trim().min(1).max(60), url: z.string().min(3).max(1000), method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]).default("GET"),
    schedule: z.string().trim().min(9).max(100), headers: z.string().max(4000).optional(), body: z.string().max(16000).nullable().optional(), paused: z.boolean().optional(),
  });
  async function checkJob(req, b) {
    let url, cron;
    try { url = await publicUrl(b.url); } catch (e) { throw Object.assign(e, { statusCode: 400 }); }
    try { cron = parseCron(b.schedule); } catch (e) { throw Object.assign(e, { statusCode: 400 }); }
    const l = await cronLimits(db, req.customer.id);
    if (shortestGapMinutes(cron) < l.minGapMinutes) throw Object.assign(new Error(l.pro ? `the fastest schedule is every ${l.minGapMinutes} minute(s)` : "the free plan runs jobs at most once an hour — Cron Pro runs them every minute"), { statusCode: 400 });
    const headers = b.headers !== undefined ? parseHeaders(b.headers) : undefined;
    return { url, cron, l, headers };
  }

  app.post("/api/account/cron/jobs", { config: { customer: true } }, async (req, reply) => {
    if (!(await limitBy(reply, `cron-add:${req.customer.id}`, 20))) return;
    const b = jobBody.parse(json(req));
    const { url, cron, l, headers } = await checkJob(req, b);
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM cron_jobs WHERE customer_id = $1 AND NOT paused", [req.customer.id]);
    if (n.n >= l.jobs) return bad(reply, 400, l.pro ? `you can have up to ${l.jobs} active jobs` : `the free plan has ${l.jobs} jobs — upgrade to Cron Pro for up to 50`);
    const sealed = headers && Object.keys(headers).length ? await sealer.seal(JSON.stringify(headers)) : null;
    const { rows: [j] } = await db.query(
      "INSERT INTO cron_jobs (customer_id, name, url, method, headers_sealed, body, schedule, next_run_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
      [req.customer.id, b.name, url, b.method, sealed, b.body || null, cron.source, nextRun(cron)]);
    return reply.code(201).send(jobRow(j, headers));
  });

  const ownJob = async (req, id) => (await db.query("SELECT * FROM cron_jobs WHERE id = $1 AND customer_id = $2", [id, req.customer.id]).catch(() => ({ rows: [] }))).rows[0];

  app.put("/api/account/cron/jobs/:id", { config: { customer: true } }, async (req, reply) => {
    const j = await ownJob(req, req.params.id);
    if (!j) return bad(reply, 404, "not found");
    const b = jobBody.parse(json(req));
    const { url, cron, l, headers } = await checkJob(req, b);
    if (j.paused && b.paused === false) {
      const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM cron_jobs WHERE customer_id = $1 AND NOT paused", [req.customer.id]);
      if (n.n >= l.jobs) return bad(reply, 400, `you have ${l.jobs} active jobs already — pause one first`);
    }
    const sealed = headers === undefined ? j.headers_sealed : Object.keys(headers).length ? await sealer.seal(JSON.stringify(headers)) : null;
    const paused = b.paused ?? j.paused;
    const { rows: [u] } = await db.query(
      "UPDATE cron_jobs SET name = $2, url = $3, method = $4, headers_sealed = $5, body = $6, schedule = $7, paused = $8, next_run_at = $9, fails = CASE WHEN $8 THEN fails ELSE fails END WHERE id = $1 RETURNING *",
      [j.id, b.name, url, b.method, sealed, b.body || null, cron.source, paused, nextRun(cron)]);
    return jobRow(u, headers ?? (await headersOf(u)));
  });

  app.delete("/api/account/cron/jobs/:id", { config: { customer: true } }, async (req, reply) => {
    const { rowCount } = await db.query("DELETE FROM cron_jobs WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => ({ rowCount: 0 }));
    if (!rowCount) return bad(reply, 404, "not found");
    await enforceCronLimits(db, req.customer.id); // a job paused over the limit may now fit
    return { ok: true };
  });

  // Run now: due immediately (the worker picks it up within 20 seconds).
  app.post("/api/account/cron/jobs/:id/run", { config: { customer: true } }, async (req, reply) => {
    if (!(await limitBy(reply, `cron-run:${req.customer.id}`, 6))) return;
    const { rowCount } = await db.query("UPDATE cron_jobs SET next_run_at = now() WHERE id = $1 AND customer_id = $2 AND NOT paused", [req.params.id, req.customer.id]).catch(() => ({ rowCount: 0 }));
    if (!rowCount) return bad(reply, 404, "not found or paused");
    return { ok: true, note: "Runs within 20 seconds — refresh to see the result." };
  });

  app.get("/api/account/cron/jobs/:id/runs", { config: { customer: true } }, async (req, reply) => {
    const j = await ownJob(req, req.params.id);
    if (!j) return bad(reply, 404, "not found");
    const l = await cronLimits(db, req.customer.id);
    const { rows } = await db.query("SELECT started_at, ms, status, ok, attempts, error, response FROM cron_runs WHERE job_id = $1 AND started_at > now() - make_interval(days => $2) ORDER BY started_at DESC LIMIT 100", [j.id, l.historyDays]);
    return rows.map((r) => ({ at: r.started_at, ms: r.ms, status: r.status, ok: r.ok, attempts: r.attempts, error: r.error, response: r.response }));
  });

  // ---------- webhook inboxes ----------
  const inboxBody = z.object({ name: z.string().trim().min(1).max(60), forwardUrl: z.string().max(1000).nullable().optional() });
  app.post("/api/account/cron/inboxes", { config: { customer: true } }, async (req, reply) => {
    const b = inboxBody.parse(json(req));
    const l = await cronLimits(db, req.customer.id);
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM webhook_inboxes WHERE customer_id = $1", [req.customer.id]);
    if (n.n >= l.inboxes) return bad(reply, 400, l.pro ? `you can have up to ${l.inboxes} inboxes` : "the free plan has 1 inbox — upgrade to Cron Pro for up to 10");
    let forward = null;
    if (b.forwardUrl) { try { forward = await publicUrl(b.forwardUrl); } catch (e) { return bad(reply, 400, `forward address: ${e.message}`); } }
    const { rows: [i] } = await db.query("INSERT INTO webhook_inboxes (customer_id, name, token, forward_url) VALUES ($1,$2,$3,$4) RETURNING *",
      [req.customer.id, b.name, crypto.randomBytes(18).toString("base64url"), forward]);
    return reply.code(201).send(inboxRow(i));
  });
  app.put("/api/account/cron/inboxes/:id", { config: { customer: true } }, async (req, reply) => {
    const b = inboxBody.parse(json(req));
    let forward = null;
    if (b.forwardUrl) { try { forward = await publicUrl(b.forwardUrl); } catch (e) { return bad(reply, 400, `forward address: ${e.message}`); } }
    const { rows: [i] } = await db.query("UPDATE webhook_inboxes SET name = $3, forward_url = $4 WHERE id = $1 AND customer_id = $2 RETURNING *", [req.params.id, req.customer.id, b.name, forward]).catch(() => ({ rows: [] }));
    return i ? inboxRow(i) : bad(reply, 404, "not found");
  });
  app.delete("/api/account/cron/inboxes/:id", { config: { customer: true } }, async (req, reply) => {
    const { rowCount } = await db.query("DELETE FROM webhook_inboxes WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => ({ rowCount: 0 }));
    return rowCount ? { ok: true } : bad(reply, 404, "not found");
  });
  app.get("/api/account/cron/inboxes/:id/events", { config: { customer: true } }, async (req, reply) => {
    const { rows: [i] } = await db.query("SELECT * FROM webhook_inboxes WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => ({ rows: [] }));
    if (!i) return bad(reply, 404, "not found");
    const l = await cronLimits(db, req.customer.id);
    const { rows } = await db.query("SELECT * FROM webhook_events WHERE inbox_id = $1 AND received_at > now() - make_interval(days => $2) ORDER BY received_at DESC LIMIT 100", [i.id, l.historyDays]);
    return rows.map((e) => ({ id: e.id, at: e.received_at, method: e.method, query: e.query, headers: e.headers, size: e.size,
      body: e.body_b64 ? Buffer.from(e.body_b64, "base64").toString("utf8").slice(0, 20000) : "", forward: { state: e.forward_state, attempts: e.forward_attempts, status: e.forward_status, error: e.forward_error } }));
  });
  // Send a stored webhook to the forward address again.
  app.post("/api/account/cron/events/:id/replay", { config: { customer: true } }, async (req, reply) => {
    const { rows: [e] } = await db.query(
      `UPDATE webhook_events e SET forward_state = 'pending', forward_attempts = 0, next_attempt_at = now() FROM webhook_inboxes i
       WHERE e.id = $1 AND i.id = e.inbox_id AND i.customer_id = $2 AND i.forward_url IS NOT NULL RETURNING e.id`, [req.params.id, req.customer.id]).catch(() => ({ rows: [] }));
    return e ? { ok: true } : bad(reply, 404, "not found, or the inbox has no forward address");
  });

  // ---------- the public webhook address ----------
  app.route({
    method: ["GET", "POST", "PUT", "PATCH", "DELETE"], url: "/api/hooks/:token", config: { public: true },
    handler: async (req, reply) => {
      if (!(await limitBy(reply, `hook:${req.params.token}`, 120))) return;
      const { rows: [i] } = await db.query("SELECT * FROM webhook_inboxes WHERE token = $1", [req.params.token]);
      if (!i) return bad(reply, 404, "unknown webhook address");
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const headers = {};
      for (const [k, v] of Object.entries(req.headers)) if (!["cookie", "authorization"].includes(k)) headers[k] = Array.isArray(v) ? v.join(", ") : String(v);
      const q = req.url.includes("?") ? req.url.slice(req.url.indexOf("?") + 1).slice(0, 2000) : null;
      await db.query(
        "INSERT INTO webhook_events (inbox_id, method, query, headers, body_b64, size, ip, forward_state, next_attempt_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
        [i.id, req.method, q, JSON.stringify(headers), body.length ? body.toString("base64") : null, body.length, req.ip, i.forward_url ? "pending" : "none", i.forward_url ? new Date() : null]);
      return { ok: true, received: true };
    },
  });
}
