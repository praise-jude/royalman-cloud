// Monthly security report: on the 1st–3rd of each month (Lagos time), every customer with uptime monitors gets one
// email about last month, per website:
//   - uptime, from the checks we really made (uptime_checks), and the outages (uptime_incidents);
//   - the SSL certificate (days left) and the WebGuard security checks, run once now (read-only GET requests through
//     publicNet, like any visitor's browser; nothing on the website is changed).
// Nothing is guessed: a website we couldn't check says so. Sent once per customer per month (notification dedupe key);
// turned off with uptime_alert_settings.security_report (Monitoring page).
import { notifier } from "./virtual-accounts.js";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MAX_SITES = 5, PER_PASS = 5;

// The month before `now`, in Lagos time (UTC+1, no daylight saving): { period: "2026-11", from, to } with from/to in ms.
export function lastMonth(now) {
  const t = new Date(now.getTime() + 3600_000);
  const y = t.getUTCMonth() === 0 ? t.getUTCFullYear() - 1 : t.getUTCFullYear(), m = (t.getUTCMonth() + 11) % 12;
  return { period: `${y}-${String(m + 1).padStart(2, "0")}`, name: `${MONTHS[m]} ${y}`, from: Date.UTC(y, m, 1) - 3600_000, to: Date.UTC(y, m + 1, 1) - 3600_000 };
}

const hostOf = (url) => { try { return new URL(url).host; } catch { return null; } };
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

// One website's month. guard(host) → WebGuard result, or throws when the site can't be checked.
export async function siteMonth(db, monitor, month, guard) {
  const from = new Date(month.from).toISOString(), to = new Date(month.to).toISOString();
  const { rows: [c] } = await db.query("SELECT count(*)::int AS n, count(*) FILTER (WHERE ok)::int AS up FROM uptime_checks WHERE monitor_id = $1 AND at >= $2 AND at < $3", [monitor.id, from, to]);
  const { rows: inc } = await db.query(
    `SELECT GREATEST(started_at, $2::timestamptz) AS s, LEAST(COALESCE(ended_at, $3::timestamptz), $3::timestamptz) AS e FROM uptime_incidents
     WHERE monitor_id = $1 AND started_at < $3::timestamptz AND COALESCE(ended_at, $3::timestamptz) > $2::timestamptz`, [monitor.id, from, to]);
  const downMin = Math.round(inc.reduce((t, r) => t + (new Date(r.e) - new Date(r.s)), 0) / 60000);
  const host = hostOf(monitor.url);
  let security = null, error = null;
  try { security = await guard(host); } catch (e) { error = e.message; }
  return {
    host, name: monitor.name || host,
    uptime: c.n ? Math.floor((c.up / c.n) * 10000) / 100 : null, checks: c.n,
    outages: inc.length, downMinutes: downMin,
    https: security ? security.facts?.https !== false && security.facts?.reachable !== false : null,
    certDays: security?.facts?.certDays ?? null,
    score: security?.score ?? null,
    issues: (security?.issues ?? []).filter((i) => i.severity !== "low").map((i) => ({ severity: i.severity, title: i.title, advice: i.advice })),
    minor: (security?.issues ?? []).filter((i) => i.severity === "low").length,
    error,
  };
}

export function reportText(sites, month, portalUrl) {
  const blocks = sites.map((s) => {
    const lines = [`${s.name}${s.name !== s.host ? ` (${s.host})` : ""}`];
    lines.push(s.uptime == null ? "• Uptime: not measured last month (the monitor was added later or was paused)"
      : `• Uptime: ${s.uptime}%${s.outages ? ` — ${plural(s.outages, "outage")}, about ${plural(Math.max(1, s.downMinutes), "minute")} down in all` : " — no outages"}`);
    if (s.error) lines.push(`• Security: we couldn't check it this time (${s.error})`);
    else {
      lines.push(!s.https ? "• SSL certificate: none working — browsers mark the website \"Not secure\""
        : s.certDays != null ? `• SSL certificate: valid for ${plural(s.certDays, "more day")}${s.certDays < 14 ? " — renew it now" : ""}` : "• SSL certificate: valid");
      lines.push(`• Security score: ${s.score}/100${s.issues.length ? ` — ${plural(s.issues.length, "thing")} to fix:` : s.minor ? ` — only ${plural(s.minor, "minor setting")} to tighten` : " — nothing to fix"}`);
      for (const i of s.issues) lines.push(`   – ${i.title}. ${i.advice}`);
    }
    return lines.join("\n");
  });
  return `Here is the security report for your websites for ${month.name}.\n\n${blocks.join("\n\n")}\n\n`
    + `See every check and the full details: ${portalUrl}/account/monitoring\nFree full report for any website (SEO, AI, security, speed): ${portalUrl}/website-report\n\n`
    + `We only read what any visitor can see; nothing on your website was changed. To stop this monthly email, turn off "Monthly security report" on the Monitoring page.`;
}

export async function securityReport(ctx, customerId, month, guard) {
  const { rows: monitors } = await ctx.db.query(
    "SELECT * FROM uptime_monitors WHERE customer_id = $1 AND created_at < $2 ORDER BY created_at", [customerId, new Date(month.to).toISOString()]);
  const seen = new Set(), sites = [];
  for (const m of monitors) {
    const host = hostOf(m.url);
    if (!host || seen.has(host) || sites.length >= MAX_SITES) continue;
    seen.add(host);
    sites.push(await siteMonth(ctx.db, m, month, guard));
  }
  return sites;
}

// Worker (admin automation): at most every 15 minutes on the 1st–3rd, up to 5 customers a pass (random order, so one failing customer can't hold up the rest).
export function createSecurityReportWorker(ctx) {
  let last = 0;
  const guard = ctx.securityGuard ?? (async (host) => (await import("./web-doctors.js")).runWebGuard(host));
  return async () => {
    const now = ctx.now?.() ?? new Date();
    const day = new Date(now.getTime() + 3600_000).getUTCDate();
    if (day > 3 || Date.now() - last < (ctx.cfg.env === "test" ? 0 : 15 * 60_000)) return [];
    last = Date.now();
    const month = lastMonth(now);
    const { rows } = await ctx.db.query(
      `SELECT customer_id FROM (SELECT DISTINCT m.customer_id FROM uptime_monitors m JOIN customers c ON c.id = m.customer_id
       LEFT JOIN uptime_alert_settings a ON a.customer_id = m.customer_id
       WHERE c.status <> 'closed' AND m.created_at < $1 AND COALESCE(a.security_report, true)
         AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.dedupe_key = 'security_report:' || m.customer_id || ':' || $2)) x
       ORDER BY random() LIMIT ${PER_PASS}`, [new Date(month.to).toISOString(), month.period]);
    const notify = notifier(ctx);
    for (const { customer_id: id } of rows) {
      try {
        const sites = await securityReport(ctx, id, month, guard);
        if (!sites.length) continue;
        const bad = sites.filter((s) => s.issues.some((i) => i.severity === "critical") || (s.certDays != null && s.certDays < 14) || s.https === false).length;
        await notify(id, "security_report", `Your website security report — ${month.name}${bad ? ` (${plural(bad, "website")} need${bad === 1 ? "s" : ""} attention)` : ""}`,
          reportText(sites, month, ctx.cfg.portalUrl), `security_report:${id}:${month.period}`);
      } catch (e) { ctx.log?.warn?.({ err: e.message, customer: id }, "security report not sent"); }
    }
    return [];
  };
}
