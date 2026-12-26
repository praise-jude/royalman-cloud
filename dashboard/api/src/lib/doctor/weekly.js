// AI Website Doctor — the weekly health email. Every Monday (Lagos time, from 7 am) each customer gets one message about
// last week, per website they watch: health now and a week ago, uptime and response time from the checks really made,
// problems found and fixed, what is still open and repairs done. Nothing is guessed: too few checks says so.
// Turned off per website ("Weekly email" on its card). Without a paid plan the email gives counts only, like the alerts.
import { doctorPlan } from "./plans.js";

const PER_PASS = 5;
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const DAY = 86400_000;

// The Monday of `now`'s week in Lagos time (UTC+1): { key: "2026-12-28", from, to } — the 7 days before that Monday.
export function lastWeek(now) {
  const lagos = new Date(now + 3600_000);
  const monday = Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate() - ((lagos.getUTCDay() + 6) % 7)) - 3600_000;
  const fmt = (t) => new Date(t + 3600_000).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return { key: new Date(monday + 3600_000).toISOString().slice(0, 10), from: monday - 7 * DAY, to: monday, name: `${fmt(monday - 7 * DAY)} – ${fmt(monday - DAY)}`, monday };
}

export async function siteWeek(db, site, week) {
  const from = new Date(week.from).toISOString(), to = new Date(week.to).toISOString();
  const q = async (sql, args) => (await db.query(sql, args)).rows[0];
  const now = await q("SELECT health FROM doctor_scans WHERE site_id = $1 AND kind = 'full' AND status = 'done' AND started_at < $2 ORDER BY started_at DESC LIMIT 1", [site.id, to]);
  const before = await q("SELECT health FROM doctor_scans WHERE site_id = $1 AND kind = 'full' AND status = 'done' AND started_at < $2 ORDER BY started_at DESC LIMIT 1", [site.id, from]);
  const checks = await q(`SELECT count(*)::int AS n, count(*) FILTER (WHERE summary->>'status' IN ('online','degraded'))::int AS up,
    round(avg((summary->>'responseMs')::numeric) FILTER (WHERE summary->>'responseMs' IS NOT NULL))::int AS ms
    FROM doctor_scans WHERE site_id = $1 AND status = 'done' AND started_at >= $2 AND started_at < $3`, [site.id, from, to]);
  const found = await q("SELECT count(*)::int AS n FROM doctor_issues WHERE site_id = $1 AND first_seen >= $2 AND first_seen < $3", [site.id, from, to]);
  const fixed = await q("SELECT count(*)::int AS n FROM doctor_issues WHERE site_id = $1 AND status = 'resolved' AND resolved_at >= $2 AND resolved_at < $3", [site.id, from, to]);
  const { rows: open } = await db.query(`SELECT title, severity FROM doctor_issues WHERE site_id = $1 AND status = 'open'
    ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, first_seen`, [site.id]);
  const repaired = await q("SELECT count(*)::int AS n FROM doctor_repairs WHERE site_id = $1 AND status = 'done' AND finished_at >= $2 AND finished_at < $3", [site.id, from, to]);
  return { domain: site.domain, name: site.name, health: now?.health ?? null, before: before?.health ?? null,
    uptime: checks.n >= 3 ? Math.floor((checks.up / checks.n) * 10000) / 100 : null, checks: checks.n, ms: checks.ms ?? null,
    found: found.n, fixed: fixed.n, open, repaired: repaired.n };
}

export function weeklyText(sites, week, portalUrl, locked) {
  const blocks = sites.map((s) => {
    const l = [`${s.name ? `${s.name} (${s.domain})` : s.domain}`];
    const diff = s.health != null && s.before != null ? s.health - s.before : null;
    l.push(s.health == null ? "• Health: not scanned yet" : `• Health: ${s.health}/100${diff ? ` (${diff > 0 ? "up" : "down"} ${Math.abs(diff)} from ${s.before} a week before)` : s.before != null ? " (same as the week before)" : ""}`);
    l.push(s.uptime == null ? `• Uptime: not enough checks last week (${s.checks})` : `• Uptime: ${s.uptime}% from ${plural(s.checks, "check")}${s.ms ? ` · answers in ${(s.ms / 1000).toFixed(1)} s on average` : ""}`);
    l.push(`• Problems: ${s.found} found, ${s.fixed} fixed${s.repaired ? `, ${plural(s.repaired, "repair")} done by the Doctor` : ""}`);
    if (s.open.length) {
      if (locked) l.push(`• Still open: ${plural(s.open.length, "problem")}${s.open.some((o) => o.severity === "critical") ? " (one is urgent)" : ""} — choose a Website Doctor plan to see them`);
      else { l.push(`• Still open (${s.open.length}):`); for (const o of s.open.slice(0, 3)) l.push(`   – ${o.title} [${o.severity}]`); if (s.open.length > 3) l.push(`   – and ${s.open.length - 3} more`); }
    } else l.push("• Nothing open — all clear ✓");
    return l.join("\n");
  });
  return `Here is how your websites did last week (${week.name}).\n\n${blocks.join("\n\n")}\n\n`
    + `See every problem with the steps to fix it, or ask the Doctor a question: ${portalUrl}/account/doctor\n\n`
    + `To stop this weekly email for a website, turn off "Weekly email" on its card on the Website Doctor page.`;
}

// Called by the Doctor's worker: on Mondays from 7 am Lagos time, up to 5 customers a pass, once per customer per week.
export async function sendWeekly({ db, cfg, notify, log }, now) {
  const lagos = new Date(now + 3600_000);
  if (lagos.getUTCDay() !== 1 || lagos.getUTCHours() < 7 || !notify) return 0;
  const week = lastWeek(now);
  const { rows } = await db.query(`SELECT customer_id FROM (SELECT DISTINCT d.customer_id FROM doctor_sites d JOIN customers c ON c.id = d.customer_id
      WHERE c.status <> 'closed' AND d.weekly AND NOT d.paused AND d.created_at < $1 AND d.health IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.dedupe_key = 'doctor_weekly:' || d.customer_id || ':' || $2)) x
    ORDER BY random() LIMIT ${PER_PASS}`, [new Date(week.to).toISOString(), week.key]);
  let sent = 0;
  for (const { customer_id: id } of rows) {
    try {
      const { rows: list } = await db.query("SELECT * FROM doctor_sites WHERE customer_id = $1 AND weekly AND NOT paused AND health IS NOT NULL ORDER BY grp NULLS LAST, domain LIMIT 20", [id]);
      const sites = [];
      for (const s of list) sites.push(await siteWeek(db, s, week));
      if (!sites.length) continue;
      const locked = (await doctorPlan(db, id)).plan === "free";
      const urgent = sites.filter((s) => s.open.some((o) => o.severity === "critical")).length;
      await notify(id, "doctor_weekly", `Your websites last week${urgent ? ` — ${plural(urgent, "website")} need${urgent === 1 ? "s" : ""} attention` : ""}`,
        weeklyText(sites, week, cfg.portalUrl || "", locked), `doctor_weekly:${id}:${week.key}`);
      sent++;
    } catch (e) { log?.warn?.({ err: e.message, customer: id }, "doctor weekly email not sent"); }
  }
  return sent;
}
