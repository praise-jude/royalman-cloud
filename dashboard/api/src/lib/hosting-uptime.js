// Uptime promise for hosting, with automatic refunds in Naira (migration 044). Runs in the admin worker:
//   - every 2 minutes each live hosting website is fetched through the internet at /__royalman_up, which nginx answers
//     itself (204) — so it measures our side (Cloudflare, the tunnel, the server, nginx), never the customer's code.
//     2 failures in a row open an outage, the next success closes it.
//   - if the checker itself was away (server down, restarting) for over 5 minutes, that time counts as an outage for
//     every website — a promise that only counts what the server saw while it was up would be no promise.
//   - on the 1st of each month (Lagos time), last month's uptime per hosting account is worked out; under the promise,
//     a share of the month's price goes into the customer's wallet by itself and they get an email.
import { creditWallet } from "./wallet.js";
import { UPTIME_PATH } from "./hosting-config.js";

export const PROMISE = 99.9; // % per calendar month
// Below each uptime, this % of the month's price comes back.
export const CREDIT_TIERS = [[99.9, 10], [99.0, 25], [95.0, 50]];
export const PROBE_PATH = UPTIME_PATH;
const ROUND_MS = 2 * 60_000, GAP_MS = 5 * 60_000, DOWN_AFTER = 2;

export const creditPct = (uptime) => { let pct = 0; for (const [below, p] of CREDIT_TIERS) if (uptime < below) pct = p; return pct; };
// "2026-11" in Lagos time (UTC+1, no daylight saving).
const lagosMonth = (ms) => new Date(ms + 3600_000).toISOString().slice(0, 7);
const monthBounds = (month) => { const [y, m] = month.split("-").map(Number); return [Date.UTC(y, m - 1, 1) - 3600_000, Date.UTC(y, m, 1) - 3600_000]; };

export function createHostingUptime({ db, cfg, log, notify, fetchImpl = fetch, now = () => Date.now() }) {
  let last = 0;
  const setting = async (key) => (await db.query("SELECT value FROM settings WHERE key = $1", [key])).rows[0]?.value ?? null;
  const save = (key, value) => db.query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [key, JSON.stringify(value)]);
  const tell = async (s, kind, subject, body, key) => {
    const { rows: [c] } = await db.query("SELECT customer_id FROM hosting_services WHERE id = $1", [s.service_id]);
    if (c) await notify?.(c.customer_id, kind, subject, body, key).catch(() => {});
  };
  const live = () => db.query(`SELECT h.id, h.domain, h.service_id, h.up_fails, h.up_fail_since FROM hosting_sites h JOIN hosting_services s ON s.id = h.service_id
    WHERE s.status = 'active' AND h.status = 'active' AND (h.temporary OR h.cf_status = 'active')`);

  async function up(domain) {
    try {
      const r = await fetchImpl(`https://${domain}${PROBE_PATH}`, { redirect: "manual", signal: AbortSignal.timeout(15000), headers: { "user-agent": "Royalman uptime check" } });
      return r.status < 500; // nginx answers 204 itself; any answer from it means our side works (404 = config not refreshed yet)
    } catch { return false; }
  }

  async function round() {
    const t = now();
    if (t - last < ROUND_MS) return null;
    last = t;
    const at = new Date(t).toISOString();
    const { rows: sites } = await live();
    // Away for a while: that time was an outage for everyone.
    const prev = await setting("hosting_uptime_round");
    if (prev && t - Date.parse(prev) > GAP_MS) {
      for (const s of sites) await db.query("INSERT INTO hosting_outages (site_id, service_id, cause, started_at, ended_at) VALUES ($1,$2,'server',$3,$4)", [s.id, s.service_id, prev, at]);
      log?.warn({ from: prev, to: at }, "uptime checker was away — counted as an outage");
    }
    let down = 0;
    for (let i = 0; i < sites.length; i += 5) {
      await Promise.all(sites.slice(i, i + 5).map(async (s) => {
        if (await up(s.domain)) {
          await db.query("UPDATE hosting_sites SET up_fails = 0, up_fail_since = NULL, up_checked_at = $2 WHERE id = $1", [s.id, at]);
          const { rows: closed } = await db.query("UPDATE hosting_outages SET ended_at = $2 WHERE site_id = $1 AND ended_at IS NULL AND cause = 'check' RETURNING id, started_at", [s.id, at]);
          await db.query("UPDATE hosting_outages SET ended_at = $2 WHERE site_id = $1 AND ended_at IS NULL", [s.id, at]);
          for (const o of closed) await tell(s, "hosting_up", `${s.domain} is back online`, `${s.domain} is answering again (down about ${Math.max(1, Math.round((t - Date.parse(o.started_at)) / 60000))} minutes). If this month's uptime ends under ${PROMISE}%, we credit your wallet by itself.`, `hosting_up:${o.id}`);
          return;
        }
        down++;
        const since = s.up_fail_since ? new Date(s.up_fail_since).toISOString() : at;
        await db.query("UPDATE hosting_sites SET up_fails = up_fails + 1, up_fail_since = $3, up_checked_at = $2 WHERE id = $1", [s.id, at, since]);
        if (s.up_fails + 1 >= DOWN_AFTER) {
          const { rows: [o] } = await db.query("INSERT INTO hosting_outages (site_id, service_id, cause, started_at) VALUES ($1,$2,'check',$3) ON CONFLICT DO NOTHING RETURNING id", [s.id, s.service_id, since]);
          if (o) await tell(s, "hosting_down", `${s.domain} is down — we're on it`, `${s.domain} stopped answering at ${new Date(since).toLocaleTimeString("en-GB", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit" })} (Lagos time). Our team has been alerted and we'll tell you when it's back. Nothing for you to do.`, `hosting_down:${o.id}`);
        }
      }));
    }
    await save("hosting_uptime_round", at);
    return { checked: sites.length, down };
  }

  // Minutes of outage in [from, to) for a hosting account: its worst website (overlaps within one site merged).
  async function downtime(serviceId, from, to) {
    const { rows } = await db.query("SELECT site_id, started_at, COALESCE(ended_at, $3::timestamptz) AS ended_at FROM hosting_outages WHERE service_id = $1 AND started_at < $3::timestamptz AND COALESCE(ended_at, $3::timestamptz) > $2::timestamptz ORDER BY started_at",
      [serviceId, new Date(from).toISOString(), new Date(to).toISOString()]);
    const bySite = new Map();
    for (const r of rows) {
      const a = Math.max(from, Date.parse(r.started_at)), b = Math.min(to, Date.parse(r.ended_at));
      const list = bySite.get(r.site_id) ?? [];
      const lastSpan = list.at(-1);
      if (lastSpan && a <= lastSpan[1]) lastSpan[1] = Math.max(lastSpan[1], b); else list.push([a, b]);
      bySite.set(r.site_id, list);
    }
    let worst = 0;
    for (const list of bySite.values()) worst = Math.max(worst, list.reduce((n, [a, b]) => n + (b - a), 0));
    return worst / 60_000;
  }
  const uptimePct = (minutes, from, to) => Math.max(0, 100 * (1 - minutes / ((to - from) / 60_000)));

  // This month so far, for the panel.
  async function current(serviceId) {
    const month = lagosMonth(now()), [from] = monthBounds(month), to = now();
    const min = await downtime(serviceId, from, to);
    return { month, promise: PROMISE, uptime: Math.round(uptimePct(min, from, to) * 1000) / 1000, downtimeMin: Math.round(min) };
  }

  // The 1st of the month: last month's refunds. Accounts are only judged for the part of the month they existed.
  async function monthly() {
    const month = lagosMonth(now() - 86400_000 * 1), thisMonth = lagosMonth(now());
    if (month === thisMonth) return [];
    if ((await setting("hosting_sla_month")) === month) return [];
    const [from, to] = monthBounds(month);
    const { rows: svcs } = await db.query(`SELECT s.id, s.customer_id, s.account, s.billing_cycle, s.created_at, p.price_monthly, p.price_annual, p.name FROM hosting_services s JOIN hosting_plans p ON p.id = s.plan_id
      WHERE s.account IS NOT NULL AND s.status IN ('active', 'suspended') AND s.created_at < $1::timestamptz`, [new Date(to).toISOString()]);
    const out = [];
    for (const s of svcs) {
      const start = Math.max(from, Date.parse(s.created_at));
      const min = await downtime(s.id, start, to);
      const uptime = uptimePct(min, start, to), pct = creditPct(uptime);
      if (!pct) continue;
      const monthPrice = s.billing_cycle === "annual" ? Math.round(Number(s.price_annual) / 12) : Number(s.price_monthly);
      const kobo = Math.round((monthPrice * pct) / 100 / 100) * 100; // whole naira
      if (kobo <= 0) continue;
      const { rows: [c] } = await db.query(`INSERT INTO hosting_sla_credits (service_id, customer_id, month, downtime_min, uptime_pct, credit_pct, credit_kobo) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (service_id, month) DO NOTHING RETURNING *`, [s.id, s.customer_id, month, Math.round(min), Math.round(uptime * 1000) / 1000, pct, kobo]);
      if (!c) continue;
      await creditWallet(db, s.customer_id, kobo, `Uptime refund for ${month}: your hosting (${s.account}) was up ${c.uptime_pct}% — we promise ${PROMISE}%`, { slaCreditId: c.id });
      await notify?.(s.customer_id, "hosting_sla_credit", `We've credited ₦${(kobo / 100).toLocaleString("en-NG")} to your wallet`,
        `Your hosting (${s.account}) was online ${c.uptime_pct}% of the time in ${month} — under the ${PROMISE}% we promise (about ${Math.round(min)} minutes down).\n\nAs promised, ${pct}% of the month's price — ₦${(kobo / 100).toLocaleString("en-NG")} — is now in your wallet. You can use it for renewals, domains and anything else on Royalman Cloud: ${cfg.portalUrl || ""}/account\n\nSorry for the trouble.`,
        `hosting_sla_credit:${c.id}`);
      out.push(c);
    }
    await save("hosting_sla_month", month);
    return out;
  }
  return { round, monthly, current, downtime };
}
