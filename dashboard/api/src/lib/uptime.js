// Uptime monitoring for customers' websites (migrations 010_uptime.sql, 021_dev_products.sql). Runs in the admin
// worker: every minute it checks the monitors whose interval has passed (5 minutes free; down to 1 minute on
// Monitoring Pro). Every check is kept 90 days for charts; outages are recorded as incidents for status pages. A site is "down" after 2 failed checks in a row (one blip never
// emails anyone); the customer gets one email when it goes down and one when it is back.
//
// Customers type the URLs, so the server must never be tricked into calling itself or a private network: only
// http(s) on ports 80/443, and every address the name resolves to must be public — checked again before each check.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export const MAX_MONITORS = 5;
export const CHECK_EVERY_MS = 5 * 60 * 1000;
const DOWN_AFTER = 2;

function privateV4(ip) {
  const [a, b] = ip.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19));
}
export function isPrivateIp(ip) {
  if (isIP(ip) === 4) return privateV4(ip);
  const v6 = ip.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
  if (mapped) return privateV4(mapped[1]);
  return v6 === "::" || v6 === "::1" || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || v6.startsWith("ff");
}

// Returns the cleaned URL string, or throws an Error whose message can be shown to the customer.
export function normalizeUrl(input) {
  let s = String(input || "").trim();
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u;
  try { u = new URL(s); } catch { throw new Error("that doesn't look like a web address"); }
  if (u.username || u.password) throw new Error("addresses with a username or password aren't allowed");
  if (u.port && u.port !== "80" && u.port !== "443") throw new Error("only normal web addresses (ports 80 and 443) can be monitored");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) || !host.includes(".") || /\.(local|localhost|internal|lan|home|test)$/i.test(host) || host === "localhost") {
    throw new Error("enter your website's public name, e.g. mybusiness.com.ng");
  }
  u.hash = "";
  return u.toString();
}

export async function assertPublic(url, resolve = lookup) {
  const host = new URL(url).hostname;
  const addrs = await resolve(host, { all: true }).catch(() => { throw new Error("this name doesn't exist (no DNS record)"); });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error("this address points to a private network");
}

// Reads the body up to max bytes (a monitored page could be huge or never end).
async function readUpTo(res, max) {
  if (!res.body?.getReader) return (await res.text().catch(() => "")).slice(0, max);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let out = "", size = 0;
  try {
    while (size < max) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      out += dec.decode(value, { stream: true });
    }
  } finally { reader.cancel().catch(() => {}); }
  return out;
}

export function createUptime({ db, mailer, portalUrl = "", log, fetchImpl = fetch, resolve = lookup, now = () => Date.now() }) {
  async function probe(url, keyword = null) {
    const started = now();
    try {
      await assertPublic(url, resolve);
      // Redirects are not followed: a redirect to a private address would bypass the check above, and a site that
      // answers with a redirect is up anyway.
      const res = await fetchImpl(url, { method: "GET", redirect: "manual", headers: { "user-agent": "RoyalmanCloud-Uptime/1.0 (+https://royalmancloud.com/monitoring)" }, signal: AbortSignal.timeout(15000) });
      const ok = res.status < 400 || res.status === 401 || res.status === 403;
      if (ok && keyword) {
        // Pro keyword check: the page must contain the word (catches error pages that still answer 200). Reads ≤ 1 MB.
        const text = await readUpTo(res, 1024 * 1024);
        const found = text.toLowerCase().includes(keyword.toLowerCase());
        return { ok: found, code: res.status, ms: now() - started, error: found ? null : `the page doesn't contain "${keyword}"` };
      }
      res.body?.cancel?.().catch(() => {});
      return { ok, code: res.status, ms: now() - started, error: ok ? null : `the site answered with error ${res.status}` };
    } catch (e) {
      const msg = e.name === "TimeoutError" ? "no answer within 15 seconds" : e.cause?.code === "ENOTFOUND" ? "this name doesn't exist (no DNS record)" : e.message;
      return { ok: false, code: null, ms: null, error: msg };
    }
  }

  async function email(m, kind, subject, body) {
    const { rows } = await db.query(
      "INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id",
      [m.customer_id, kind, subject, body, `${kind}:${m.id}:${new Date(now()).toISOString()}`]);
    const m2 = typeof mailer === "function" ? mailer() : mailer; // a function so a mailer swapped in later is used
    if (rows.length) await m2?.deliver(rows[0].id).catch(() => {});
  }

  // Alerts besides email: a JSON POST to the customer's webhook (Monitoring Pro). "text" suits Slack, "content"
  // suits Discord; apps read "event" and "monitor". The webhook address must be public, like a monitored site.
  async function webhook(m, event, reason) {
    const { rows: [a] } = await db.query("SELECT webhook_url FROM uptime_alert_settings WHERE customer_id = $1 AND webhook_url IS NOT NULL", [m.customer_id]);
    if (!a) return;
    const site = m.name || new URL(m.url).host;
    const text = event === "down" ? `🔴 ${site} is DOWN — ${reason}` : `✅ ${site} is back UP`;
    try {
      await assertPublic(a.webhook_url, resolve);
      await fetchImpl(a.webhook_url, { method: "POST", redirect: "manual", headers: { "content-type": "application/json", "user-agent": "RoyalmanCloud-Uptime/1.0" }, signal: AbortSignal.timeout(10000),
        body: JSON.stringify({ event, text, content: text, monitor: { id: m.id, name: m.name, url: m.url }, reason: reason ?? null, at: new Date(now()).toISOString() }) });
    } catch (e) { log?.warn({ err: e.message, monitor: m.id }, "uptime webhook failed"); }
  }
  async function emailWanted(customerId) {
    const { rows: [a] } = await db.query("SELECT email FROM uptime_alert_settings WHERE customer_id = $1", [customerId]);
    return a ? a.email : true;
  }

  async function check(m) {
    const r = await probe(m.url, m.keyword);
    const fails = r.ok ? 0 : m.fails + 1;
    const status = r.ok ? "up" : fails >= DOWN_AFTER ? "down" : m.status;
    await db.query("INSERT INTO uptime_checks (monitor_id, at, ok, ms, code) VALUES ($1, to_timestamp($2 / 1000.0), $3, $4, $5)", [m.id, now(), r.ok, r.ms, r.code]);
    await db.query(
      `UPDATE uptime_monitors SET status = $2, fails = $3, last_checked_at = to_timestamp($4 / 1000.0), last_code = $5, last_ms = $6, last_error = $7,
         down_since = CASE WHEN $2 = 'down' THEN COALESCE(down_since, to_timestamp($4 / 1000.0)) ELSE NULL END,
         checks = checks + 1, checks_up = checks_up + $8 WHERE id = $1`,
      [m.id, status, fails, now(), r.code, r.ms, r.error, r.ok ? 1 : 0]);
    const site = m.name || new URL(m.url).host;
    const page = `${portalUrl}/account/monitoring`;
    if (status === "down" && m.status !== "down") {
      await db.query("INSERT INTO uptime_incidents (monitor_id, started_at, reason) VALUES ($1, to_timestamp($2 / 1000.0), $3)", [m.id, now(), r.error]);
      await webhook(m, "down", r.error);
      if (await emailWanted(m.customer_id)) await email(m, "uptime_down", `${site} is down`,
        `Your website ${m.url} is not answering. We checked it twice, a few minutes apart.\n\nReason: ${r.error}\n\nWe'll email you again as soon as it's back. See the details: ${page}`);
    } else if (status === "up" && m.status === "down") {
      await db.query("UPDATE uptime_incidents SET ended_at = to_timestamp($2 / 1000.0) WHERE monitor_id = $1 AND ended_at IS NULL", [m.id, now()]);
      await webhook(m, "up", null);
      const mins = m.down_since ? Math.max(1, Math.round((now() - new Date(m.down_since).getTime()) / 60000)) : null;
      if (await emailWanted(m.customer_id)) await email(m, "uptime_up", `${site} is back up`,
        `Good news: ${m.url} is answering again${mins ? ` (it was down for about ${mins} minute${mins === 1 ? "" : "s"})` : ""}.\n\n${page}`);
    }
    return { ...r, status };
  }

  let timer = null, running = false, lastPrune = 0;
  async function tick() {
    if (running) return;
    running = true;
    try {
      // Due: never checked, or its own interval has passed (30 s early, so a 1-minute monitor runs every tick).
      const { rows } = await db.query(
        `SELECT m.* FROM uptime_monitors m JOIN customers c ON c.id = m.customer_id
         WHERE c.status <> 'closed' AND NOT m.paused
           AND (m.last_checked_at IS NULL OR m.last_checked_at <= to_timestamp(($1::bigint - m.interval_s * 1000 + 30000) / 1000.0))
         ORDER BY m.last_checked_at NULLS FIRST LIMIT 500`, [now()]);
      if (now() - lastPrune > 3600_000) {
        lastPrune = now();
        await db.query("DELETE FROM uptime_checks WHERE at < to_timestamp($1 / 1000.0) - interval '90 days'", [now()]);
        await db.query("DELETE FROM uptime_incidents WHERE started_at < to_timestamp($1 / 1000.0) - interval '1 year'", [now()]);
      }
      for (let i = 0; i < rows.length; i += 10) await Promise.all(rows.slice(i, i + 10).map((m) => check(m).catch((e) => log?.warn({ err: e.message, monitor: m.id }, "uptime check failed"))));
    } finally { running = false; }
  }

  return {
    tick, check, probe,
    start(intervalMs = 60_000) { timer = setInterval(() => tick().catch(() => {}), intervalMs); timer.unref?.(); },
    stop() { clearInterval(timer); },
  };
}
