// Website Report follow-ups: someone who ran the free Website Report and left their name and email ("go through it
// with me") gets two short emails if they haven't ordered a fix for that website: one a day later with what to fix
// first, one a week after the report. Off until the owner switches it on (Admin → Follow-ups). Every email has a stop
// link; a stop covers every report for that email address. Nothing is sent to anyone who never left their details.
// The free SEO scan's leads get the same two emails (seoFollowupsRound), under the same switch. They're counted in the
// scan's own follow_ups / last_contact_at / outcome columns, which otherwise only the owner's "Find clients" scans
// (ip_hash 'owner') use; those and LeadFinder's scans ('finder') are never touched here.
import { sha256 } from "./crypto.js";

const FIXES = ["seo-setup", "seo-monthly", "ai-visibility", "ai-visibility-business", "ndpa-kit", "webguard-fix", "speed-booster-fix", "accessibility-fix", "website-audit", "website-care"];

export const stopToken = (id, ownerKey) => sha256(`report-followup-stop:${id}:${ownerKey}`).slice(0, 24);
// A free report (Website Report or SEO scan) opened with this key shows what each problem is, but not how to fix it:
// what a visitor gets for leaving their name and email. The owner's key (owner_key itself) shows everything.
export const leadKey = (id, ownerKey) => sha256(`report-lead:${id}:${ownerKey}`).slice(0, 24);
export const followupsOn = async (db) => Boolean((await db.query("SELECT value FROM settings WHERE key = 'report_followups'")).rows[0]?.value?.enabled);

const first = (n) => String(n || "").trim().split(/\s+/)[0] || "there";
const levels = (c) => ["critical", "important", "minor"].filter((l) => c?.[l]).map((l) => `${c[l]} ${l}`).join(", ");

// The areas that need the most work: lowest score first, only areas with problems, at most three.
export function worstAreas(result) {
  return (result?.areas ?? []).filter((a) => a.score != null && a.issues?.length).sort((a, b) => a.score - b.score).slice(0, 3);
}

export function followupEmail(row, which, site) {
  const link = `${site}/website-report?id=${row.id}`;
  const stop = `${site}/api/public/website-check/${row.id}/stop?t=${stopToken(row.id, row.owner_key)}`;
  const worst = worstAreas(row.result);
  const list = worst.map((a) => `- ${a.label}: ${a.score}/100 (${levels(a.counts)})`).join("\n");
  const foot = `\nIf you'd rather not get these emails, open this link and we'll stop: ${stop}\n\nRoyalman Cloud\n${site}`;
  if (which === 1) {
    return {
      subject: `${row.domain} scored ${row.score}/100: what to fix first`,
      text: `Hello ${first(row.name)},

Thank you for checking ${row.domain} with our free Website Report. It scored ${row.score}/100.
${worst.length ? `\nWhat to fix first:\n${list}\n` : ""}
Your full report: ${link}

We can fix each area for you; the price is shown next to each one on the report. Or just reply to this email and we'll go through the report with you, free.
${foot}`,
    };
  }
  return {
    subject: `${row.domain}: shall we fix it this week?`,
    text: `Hello ${first(row.name)},

A week ago ${row.domain} scored ${row.score}/100 on our Website Report.${worst[0] ? ` The area that needed the most work was ${worst[0].label} (${worst[0].score}/100).` : ""}

Check it again for free to see where it stands now: ${site}/website-report

If you'd like us to fix it, reply to this email with a good time to talk, and we'll take it from there.
${foot}`,
  };
}

export async function reportFollowupsRound(ctx) {
  const { db } = ctx;
  if (!(await followupsOn(db))) return { sent: 0 };
  const site = String(ctx.cfg.portalUrl || "https://royalmancloud.com").replace(/\/$/, "");
  const { rows } = await db.query(`
    SELECT w.id, w.domain, w.score, w.result, w.name, w.email, w.owner_key, w.lead_at, w.followup1_at,
      EXISTS (SELECT 1 FROM service_requests r WHERE r.package_id = ANY($1) AND r.status <> 'cancelled'
        AND regexp_replace(lower(r.domain_name), '^www\\.', '') = regexp_replace(w.domain, '^www\\.', '')) AS ordered
    FROM website_checks w
    WHERE w.lead_at IS NOT NULL AND w.status = 'done' AND w.email IS NOT NULL AND w.followup_stop_at IS NULL
      AND ((w.followup1_at IS NULL AND w.lead_at < now() - interval '1 day' AND w.lead_at > now() - interval '6 days')
        OR (w.followup2_at IS NULL AND w.followup1_at < now() - interval '3 days' AND w.lead_at < now() - interval '7 days' AND w.lead_at > now() - interval '14 days'))
      AND NOT EXISTS (SELECT 1 FROM website_checks o WHERE o.email = w.email AND o.domain = w.domain AND o.lead_at > w.lead_at)
      AND NOT EXISTS (SELECT 1 FROM website_checks o WHERE o.email = w.email AND o.followup_stop_at IS NOT NULL)
    ORDER BY w.lead_at LIMIT 20`, [FIXES]);
  let sent = 0;
  for (const row of rows) {
    // Ordered a fix already: no more selling, just stop.
    if (row.ordered) { await db.query("UPDATE website_checks SET followup1_at = COALESCE(followup1_at, now()), followup2_at = now() WHERE id = $1", [row.id]); continue; }
    const which = row.followup1_at ? 2 : 1;
    // Claim it first, so two rounds can never send the same email twice.
    const col = which === 1 ? "followup1_at" : "followup2_at";
    const { rowCount } = await db.query(`UPDATE website_checks SET ${col} = now() WHERE id = $1 AND ${col} IS NULL`, [row.id]);
    if (!rowCount) continue;
    const m = followupEmail(row, which, site);
    const r = await ctx.mailer.sendNow({ to: row.email, subject: m.subject, text: m.text }).catch((e) => ({ ok: false, error: e.message }));
    if (r?.ok === false) ctx.log?.warn?.({ id: row.id, err: r.error }, "report follow-up not sent");
    else sent++;
  }
  sent += (await seoFollowupsRound(ctx, site)).sent;
  return { sent };
}

const SEO_FIXES = ["seo-setup", "seo-monthly"];
const LEVEL_ORDER = { critical: 0, important: 1, minor: 2 };

export function seoFollowupEmail(row, which, site) {
  const link = `${site}/seo-scan?id=${row.id}&key=${leadKey(row.id, row.owner_key)}`;
  const stop = `${site}/api/public/seo-scan/${row.id}/stop?t=${stopToken(row.id, row.owner_key)}`;
  const issues = [...(row.result?.issues ?? [])].sort((a, b) => (LEVEL_ORDER[a.level] ?? 3) - (LEVEL_ORDER[b.level] ?? 3));
  const top = issues.slice(0, 3).filter((i) => i.title).map((i) => `- ${i.title} (${i.level})`).join("\n");
  const foot = `\nIf you'd rather not get these emails, open this link and we'll stop: ${stop}\n\nRoyalman Cloud\n${site}`;
  if (which === 1) {
    return {
      subject: `${row.domain} scored ${row.score}/100 on Google: what to fix first`,
      text: `Hello ${first(row.name)},

Thank you for scanning ${row.domain} with our free SEO scan. It scored ${row.score}/100${issues.length ? `, with ${levels(row.result?.counts)} problem${issues.length === 1 ? "" : "s"}` : ""}.
${top ? `\nWhat to fix first:\n${top}\n` : ""}
Your scan: ${link}

We can fix these for you so more customers find you on Google. Reply to this email and we'll go through the scan with you, free, and give you one price.
${foot}`,
    };
  }
  return {
    subject: `${row.domain}: shall we get you higher on Google this week?`,
    text: `Hello ${first(row.name)},

A week ago ${row.domain} scored ${row.score}/100 on our SEO scan.${issues[0]?.title ? ` The most important problem was: ${issues[0].title}.` : ""}

Scan it again for free to see where it stands now: ${site}/seo-scan

If you'd like us to fix it, reply to this email with a good time to talk, and we'll take it from there.
${foot}`,
  };
}

export async function seoFollowupsRound(ctx, site) {
  const { db } = ctx;
  const { rows } = await db.query(`
    SELECT s.id, s.domain, s.score, s.result, s.name, s.email, s.owner_key, s.follow_ups,
      EXISTS (SELECT 1 FROM service_requests r WHERE r.package_id = ANY($1) AND r.status <> 'cancelled'
        AND regexp_replace(lower(r.domain_name), '^www\\.', '') = regexp_replace(s.domain, '^www\\.', '')) AS ordered
    FROM seo_scans s
    WHERE s.lead_at IS NOT NULL AND s.status = 'done' AND s.email IS NOT NULL AND s.outcome IS NULL AND NOT s.contacted
      AND COALESCE(s.ip_hash, '') NOT IN ('owner', 'finder')
      AND ((s.follow_ups = 0 AND s.lead_at < now() - interval '1 day' AND s.lead_at > now() - interval '6 days')
        OR (s.follow_ups = 1 AND s.last_contact_at < now() - interval '3 days' AND s.lead_at < now() - interval '7 days' AND s.lead_at > now() - interval '14 days'))
      AND NOT EXISTS (SELECT 1 FROM seo_scans o WHERE o.email = s.email AND o.domain = s.domain AND o.lead_at > s.lead_at)
      AND NOT EXISTS (SELECT 1 FROM seo_scans o WHERE o.email = s.email AND o.outcome IS NOT NULL)
      -- Also left details on a Website Report lately: those follow-ups cover them.
      AND NOT EXISTS (SELECT 1 FROM website_checks w WHERE w.email = s.email AND w.lead_at > now() - interval '14 days')
    ORDER BY s.lead_at LIMIT 20`, [SEO_FIXES]);
  let sent = 0;
  for (const row of rows) {
    if (row.ordered) { await db.query("UPDATE seo_scans SET follow_ups = 2, last_contact_at = now() WHERE id = $1", [row.id]); continue; }
    const which = row.follow_ups + 1;
    // Claim it first, so two rounds can never send the same email twice.
    const { rowCount } = await db.query("UPDATE seo_scans SET follow_ups = follow_ups + 1, last_contact_at = now() WHERE id = $1 AND follow_ups = $2", [row.id, row.follow_ups]);
    if (!rowCount) continue;
    const m = seoFollowupEmail(row, which, site);
    const r = await ctx.mailer.sendNow({ to: row.email, subject: m.subject, text: m.text }).catch((e) => ({ ok: false, error: e.message }));
    if (r?.ok === false) ctx.log?.warn?.({ id: row.id, err: r.error }, "seo scan follow-up not sent");
    else sent++;
  }
  return { sent };
}

export function createReportFollowupsWorker(ctx) {
  let running = null;
  return async () => {
    if (!running) running = reportFollowupsRound(ctx).catch((e) => ctx.log?.warn?.({ err: e.message }, "report follow-ups")).finally(() => { running = null; });
    ctx.reportFollowupsRun = running;
    return [];
  };
}
