// Runs customers' cron jobs and forwards webhooks (migration 024). Runs in the admin worker every 20 seconds.
//  - A job is claimed (running_since) before it runs, so two workers never run it twice; stale claims are retaken.
//  - Each run tries up to 1 + retries times (Pro: 2 retries, 15 s apart); the run and its answer are kept.
//  - The customer gets one email when a job starts failing and one when it works again.
//  - Webhook events with a forward address are sent on with backoff (1, 5, 30 min, 2 h, 6 h), then marked failed.
// Like monitoring, every address is checked to be public before each call (customers type them).
import { assertPublic } from "./uptime.js";
import { nextRun } from "./cron-expr.js";
import { cronLimits } from "./dev-plans.js";

const RETRY_GAP_MS = 15_000;
const FORWARD_BACKOFF_MIN = [1, 5, 30, 120, 360];
const UA = "RoyalmanCloud-Cron/1.0 (+https://royalmancloud.com/developers)";
// Headers a caller may not set on our requests, and headers we don't pass on when forwarding.
const HOP = new Set(["host", "content-length", "connection", "transfer-encoding", "keep-alive", "upgrade", "te", "trailer", "proxy-authorization", "proxy-authenticate", "accept-encoding",
  "cf-connecting-ip", "cf-ipcountry", "cf-ray", "cf-visitor", "x-forwarded-for", "x-forwarded-proto", "x-forwarded-host", "x-real-ip", "cdn-loop"]);

export function cleanHeaders(obj = {}) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) if (!HOP.has(k.toLowerCase()) && /^[A-Za-z0-9-]{1,64}$/.test(k)) out[k] = String(v).slice(0, 2000);
  return out;
}

async function readUpTo(res, max) {
  try {
    if (!res.body?.getReader) return (await res.text()).slice(0, max);
    const reader = res.body.getReader(), dec = new TextDecoder();
    let out = "";
    while (out.length < max) { const { done, value } = await reader.read(); if (done) break; out += dec.decode(value, { stream: true }); }
    reader.cancel().catch(() => {});
    return out.slice(0, max);
  } catch { return ""; }
}

export function createCron({ db, sealer, mailer, portalUrl = "", log, fetchImpl = fetch, resolve, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  async function email(customerId, kind, subject, body, key) {
    const { rows } = await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id", [customerId, kind, subject, body, key]);
    const m = typeof mailer === "function" ? mailer() : mailer;
    if (rows.length) await m?.deliver(rows[0].id).catch(() => {});
  }

  async function call(url, { method, headers, body }) {
    const started = now();
    try {
      await assertPublic(url, resolve);
      const res = await fetchImpl(url, { method, redirect: "manual", headers: { "user-agent": UA, ...headers }, body: ["GET", "HEAD"].includes(method) ? undefined : body ?? undefined, signal: AbortSignal.timeout(30_000) });
      const text = method === "HEAD" ? "" : await readUpTo(res, 1024);
      return { ok: res.status < 400, status: res.status, ms: now() - started, response: text, error: res.status < 400 ? null : `answered ${res.status}` };
    } catch (e) {
      return { ok: false, status: null, ms: now() - started, response: null, error: e.name === "TimeoutError" ? "no answer within 30 seconds" : e.message };
    }
  }

  async function runJob(job) {
    const l = await cronLimits(db, job.customer_id);
    const headers = job.headers_sealed ? cleanHeaders(JSON.parse(await sealer.open(job.headers_sealed))) : {};
    const started = now();
    let r, attempts = 0;
    for (; attempts <= l.retries; ) {
      attempts++;
      r = await call(job.url, { method: job.method, headers, body: job.body });
      if (r.ok || attempts > l.retries) break;
      await sleep(RETRY_GAP_MS);
    }
    const next = nextRun(job.schedule, new Date(now()));
    await db.query("INSERT INTO cron_runs (job_id, started_at, ms, status, ok, attempts, error, response) VALUES ($1, to_timestamp($2 / 1000.0), $3, $4, $5, $6, $7, $8)",
      [job.id, started, r.ms, r.status, r.ok, attempts, r.error, r.response]);
    await db.query(`UPDATE cron_jobs SET running_since = NULL, last_run_at = to_timestamp($2 / 1000.0), last_status = $3, last_ok = $4, fails = CASE WHEN $4 THEN 0 ELSE fails + 1 END, next_run_at = $5 WHERE id = $1`,
      [job.id, started, r.status, r.ok, next]);
    const page = `${portalUrl}/account/cron`;
    if (!r.ok && job.fails === 0) {
      await email(job.customer_id, "cron_failed", `Cron job "${job.name}" failed`,
        `Your scheduled job "${job.name}" (${job.method} ${job.url}) failed${attempts > 1 ? ` ${attempts} times in a row` : ""}: ${r.error}.\n\nWe'll keep running it on schedule and email you when it works again. Details: ${page}`,
        `cron_failed:${job.id}:${started}`);
    } else if (r.ok && job.fails > 0) {
      await email(job.customer_id, "cron_ok", `Cron job "${job.name}" works again`, `Good news: "${job.name}" succeeded again after ${job.fails} failed run${job.fails === 1 ? "" : "s"}.\n\n${page}`, `cron_ok:${job.id}:${started}`);
    }
    return r;
  }

  async function forward(ev) {
    const headers = cleanHeaders(ev.headers);
    const body = ev.body_b64 ? Buffer.from(ev.body_b64, "base64") : undefined;
    const r = await call(ev.forward_url, { method: ev.method === "GET" || ev.method === "HEAD" ? ev.method : ev.method, headers: { ...headers, "x-royalman-webhook-id": ev.id }, body });
    const attempts = ev.forward_attempts + 1;
    const done = r.ok || attempts >= FORWARD_BACKOFF_MIN.length + 1;
    await db.query(`UPDATE webhook_events SET forward_attempts = $2, forward_status = $3, forward_error = $4, forward_state = $5,
      next_attempt_at = CASE WHEN $6::int IS NULL THEN NULL ELSE to_timestamp($7 / 1000.0) + make_interval(mins => $6::int) END WHERE id = $1`,
      [ev.id, attempts, r.status, r.error, r.ok ? "ok" : done ? "failed" : "pending", done ? null : FORWARD_BACKOFF_MIN[attempts - 1], now()]);
    return r;
  }

  let timer = null, running = false, lastPrune = 0;
  async function tick() {
    if (running) return;
    running = true;
    try {
      // Claim due jobs (and ones whose claim went stale) in one statement, so parallel workers never share a job.
      const { rows: jobs } = await db.query(
        `UPDATE cron_jobs j SET running_since = to_timestamp($1 / 1000.0) FROM (
           SELECT j2.id FROM cron_jobs j2 JOIN customers c ON c.id = j2.customer_id
           WHERE NOT j2.paused AND c.status <> 'closed' AND j2.next_run_at <= to_timestamp($1 / 1000.0)
             AND (j2.running_since IS NULL OR j2.running_since < to_timestamp($1 / 1000.0) - interval '5 minutes')
           ORDER BY j2.next_run_at LIMIT 100 FOR UPDATE SKIP LOCKED) due
         WHERE j.id = due.id RETURNING j.*`, [now()]);
      for (let i = 0; i < jobs.length; i += 10) await Promise.all(jobs.slice(i, i + 10).map((j) => runJob(j).catch(async (e) => {
        log?.warn({ err: e.message, job: j.id }, "cron job failed to run");
        await db.query("UPDATE cron_jobs SET running_since = NULL, next_run_at = $2 WHERE id = $1", [j.id, nextRun(j.schedule, new Date(now()))]).catch(() => {});
      })));
      const { rows: evs } = await db.query(
        `SELECT e.*, i.forward_url FROM webhook_events e JOIN webhook_inboxes i ON i.id = e.inbox_id
         WHERE e.forward_state = 'pending' AND e.next_attempt_at <= to_timestamp($1 / 1000.0) AND i.forward_url IS NOT NULL ORDER BY e.next_attempt_at LIMIT 50`, [now()]);
      for (let i = 0; i < evs.length; i += 10) await Promise.all(evs.slice(i, i + 10).map((e) => forward(e).catch((x) => log?.warn({ err: x.message, event: e.id }, "webhook forward failed"))));
      if (now() - lastPrune > 3600_000) {
        lastPrune = now();
        await db.query("DELETE FROM cron_runs WHERE started_at < to_timestamp($1 / 1000.0) - interval '30 days'", [now()]);
        await db.query("DELETE FROM webhook_events WHERE received_at < to_timestamp($1 / 1000.0) - interval '30 days'", [now()]);
      }
    } finally { running = false; }
  }

  return {
    tick, runJob, forward,
    start(intervalMs = 20_000) { timer = setInterval(() => tick().catch(() => {}), intervalMs); timer.unref?.(); },
    stop() { clearInterval(timer); },
  };
}
