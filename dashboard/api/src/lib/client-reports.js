// Website reports for the owner's clients: the SEO scan of their website, next to a competitor's, compared with the
// first time we checked it, plus Google's own speed test, Google's dangerous-site list and the phrases the website
// appears for on Google. A part whose Google service isn't set up is left out — the report never guesses.
// Until the client has paid, problems are counted but never named.
import crypto from "node:crypto";
import { runSeoScan } from "./seo-scan.js";
import { googleQueries } from "./seo-data.js";
import { emailProvider } from "./email-send.js";

const bare = (d) => d.replace(/^www\./, "");
const scanOf = (ctx, domain) => (ctx.reportScan ? ctx.reportScan(domain) : runSeoScan(domain, { net: ctx.seoScanNet }));
const fetchOf = (ctx) => ctx.reportFetch ?? fetch;

// Google PageSpeed Insights, on a phone. null when Google can't or won't answer.
export async function speedTest(ctx, domain) {
  const key = ctx.cfg.google?.apiKey;
  if (!key) return null;
  try {
    const q = new URLSearchParams({ url: `https://${domain}/`, strategy: "mobile", category: "performance", key });
    const r = await fetchOf(ctx)(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${q}`, { signal: AbortSignal.timeout(90_000) });
    const j = await r.json();
    const score = j.lighthouseResult?.categories?.performance?.score;
    if (!r.ok || typeof score !== "number") return null;
    return { score: Math.round(score * 100), loads: j.lighthouseResult.audits?.["largest-contentful-paint"]?.displayValue ?? null };
  } catch { return null; }
}

// Google Web Risk: is the website on Google's list of hacked or dangerous sites? "clean", "flagged", or null (not checked).
export async function safetyCheck(ctx, domain) {
  const key = ctx.cfg.google?.apiKey;
  if (!key) return null;
  try {
    const q = new URLSearchParams({ uri: `https://${domain}/`, key });
    for (const t of ["MALWARE", "SOCIAL_ENGINEERING", "UNWANTED_SOFTWARE"]) q.append("threatTypes", t);
    const r = await fetchOf(ctx)(`https://webrisk.googleapis.com/v1/uris:search?${q}`, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return null;
    return (await r.json()).threat ? "flagged" : "clean";
  } catch { return null; }
}

// What's recorded when Google lists a website as dangerous (Website Doctor and the free scan).
export const DANGEROUS = {
  code: "google_dangerous", severity: "critical", title: "Google lists this website as dangerous",
  description: "Google's safety list says this website is harmful. Visitors may see a red warning before it opens. This usually means it has been hacked.",
  cause: "Harmful files or links were most likely added to the website, often through an old plugin or a stolen password.",
  advice: "Change every password, restore a clean backup or remove the harmful files, update all plugins, then ask Google to review the website in Search Console.",
};

// Positions come from Google Search Console, which the client shares with us (they add our robot address as a user).
export async function positions(ctx, domain) {
  try {
    const r = await (ctx.reportQueries ?? ((d) => googleQueries(ctx, `https://${d}`)))(bare(domain));
    if (!r.connected) return { rows: null, shareWith: r.email ?? null };
    return { rows: r.rows.filter((x) => x.position != null).sort((a, b) => b.impressions - a.impressions).slice(0, 10).map((x) => ({ query: x.query, position: Math.round(x.position), clicks: x.clicks })), shareWith: r.email ?? null };
  } catch { return { rows: null, shareWith: null }; }
}

// The first time we ever checked this website (a free scan or an earlier report), and what was wrong then.
async function firstLook(db, domain, notId) {
  const names = [bare(domain), `www.${bare(domain)}`];
  const { rows: [r] } = await db.query(`SELECT score, issues, at FROM (
      SELECT score, result->'issues' AS issues, created_at AS at FROM seo_scans WHERE domain = ANY($1) AND status = 'done'
      UNION ALL SELECT score, data->'allIssues' AS issues, created_at AS at FROM client_reports WHERE domain = ANY($1) AND status = 'done' AND id <> $2
    ) x WHERE at < now() - interval '1 hour' AND score IS NOT NULL ORDER BY at LIMIT 1`, [names, notId]);
  return r ?? null;
}

export const paid = async (db, domain) => (await db.query(`SELECT 1 FROM service_requests WHERE package_id IN ('seo-setup', 'seo-monthly') AND status <> 'cancelled'
  AND regexp_replace(lower(domain_name), '^www\\.', '') = $1 LIMIT 1`, [bare(domain)])).rows.length > 0;

export async function buildReport(ctx, row) {
  const { db } = ctx;
  const [mine, rival, speed, safety, pos] = await Promise.all([
    scanOf(ctx, row.domain),
    row.competitor ? scanOf(ctx, row.competitor).catch(() => null) : null,
    speedTest(ctx, row.domain), safetyCheck(ctx, row.domain), positions(ctx, row.domain),
  ]);
  const first = await firstLook(db, row.domain, row.id);
  const now = new Set(mine.issues.map((i) => i.code));
  const { rows: [prev] } = await db.query("SELECT data FROM client_reports WHERE domain = $1 AND id <> $2 AND status = 'done' AND data->'positions' IS NOT NULL ORDER BY created_at DESC LIMIT 1", [row.domain, row.id]);
  const was = new Map((prev?.data?.positions ?? []).map((x) => [x.query, x.position]));
  return {
    score: mine.score, areas: mine.areas, counts: mine.counts, allIssues: mine.issues,
    unlocked: row.full_detail || (await paid(db, row.domain)),
    competitor: rival ? { domain: row.competitor, score: rival.score, areas: rival.areas } : null,
    competitorFailed: Boolean(row.competitor && !rival),
    before: first ? { score: first.score, at: first.at, fixed: (first.issues ?? []).filter((i) => !now.has(i.code)).map((i) => i.title).filter(Boolean) } : null,
    speed, safety,
    positions: pos.rows ? pos.rows.map((x) => ({ ...x, was: was.get(x.query) ?? null })) : null,
    shareWith: pos.rows ? null : pos.shareWith,
  };
}

// Runs the checks for a new report row and saves the outcome.
export async function runReport(ctx, row) {
  try {
    const data = await Promise.race([buildReport(ctx, row), new Promise((_, no) => setTimeout(() => no(new Error("The website took too long to check")), 240_000).unref?.())]);
    await ctx.db.query("UPDATE client_reports SET status = 'done', score = $2, data = $3 WHERE id = $1", [row.id, data.score, JSON.stringify(data)]);
    return true;
  } catch (e) {
    await ctx.db.query("UPDATE client_reports SET status = 'failed', error = $2 WHERE id = $1", [row.id, String(e.message).slice(0, 300)]);
    return false;
  }
}

export async function newReport(db, { domain, competitor = null, clientName = "", email = null, fullDetail = false, monthly = false, auto = false }) {
  const { rows: [r] } = await db.query("INSERT INTO client_reports (token, domain, competitor, client_name, email, full_detail, monthly, auto) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
    [crypto.randomBytes(18).toString("base64url"), domain, competitor, clientName, email, fullDetail, monthly, auto]);
  return r;
}

export const reportLink = (ctx, r) => `${String(ctx.cfg.portalUrl ?? "").replace(/\/$/, "")}/api/public/website-report/${r.token}`;

export async function emailReport(ctx, r) {
  const d = r.data, contact = ctx.cfg.mail?.contactAddress || "info@royalmancloud.com";
  const lines = [`Hello${r.client_name ? ` ${r.client_name}` : ""},`, "", `Here is the latest report for your website ${r.domain}. It scores ${d.score} out of 100.`];
  if (d.before && d.score > d.before.score) lines.push(`That is up from ${d.before.score} when we first checked it.`);
  if (d.competitor) lines.push(d.competitor.score > d.score ? `${d.competitor.domain} scores ${d.competitor.score}, so they are ahead of you at the moment.` : `${d.competitor.domain} scores ${d.competitor.score}.`);
  if (d.safety === "flagged") lines.push("Important: Google has listed your website as dangerous. Visitors may see a warning.");
  lines.push("", "See the full report here:", reportLink(ctx, r), "", "Reply to this email if you would like us to fix or improve anything.", "", "Royalman Cloud", contact);
  const res = await (ctx.sendMail ?? emailProvider(ctx.cfg.mail).send)({ to: r.email, replyTo: contact, subject: `Your website report: ${r.domain} scores ${d.score}/100`, text: lines.join("\n") });
  if (res.ok) await ctx.db.query("UPDATE client_reports SET sent_at = now() WHERE id = $1", [r.id]);
  return res;
}

// The work is finished: check the website again and send the client the full report, before and after.
export async function reportAfterWork(ctx, { domain, email, name }) {
  const row = await newReport(ctx.db, { domain, clientName: name ?? "", email, fullDetail: true });
  if (await runReport(ctx, row)) await emailReport(ctx, (await ctx.db.query("SELECT * FROM client_reports WHERE id = $1", [row.id])).rows[0]);
  return row.id;
}

// Admin worker: every 30 days, a fresh report for each client set to monthly, emailed by itself. A check or an email
// that fails is tried again the next day.
export function createMonthlyReports(ctx) {
  let last = 0, busy = false;
  return async () => {
    if (busy || Date.now() - last < (ctx.cfg.env === "test" ? 0 : 15 * 60_000)) return [];
    last = Date.now(); busy = true;
    const { db } = ctx;
    try {
      await db.query("UPDATE client_reports SET status = 'failed', error = 'interrupted' WHERE status = 'running' AND created_at < now() - interval '15 minutes'");
      const { rows: unsent } = await db.query("SELECT * FROM client_reports WHERE auto AND monthly AND status = 'done' AND sent_at IS NULL AND email IS NOT NULL LIMIT 5");
      for (const r of unsent) await emailReport(ctx, r);
      const { rows: [due] } = await db.query(`SELECT * FROM client_reports c WHERE monthly AND status = 'done' AND email IS NOT NULL AND created_at < now() - interval '30 days'
        AND NOT EXISTS (SELECT 1 FROM client_reports n WHERE n.domain = c.domain AND n.auto AND n.created_at > now() - interval '1 day') ORDER BY created_at LIMIT 1`);
      if (!due) return [];
      const next = await newReport(db, { domain: due.domain, competitor: due.competitor, clientName: due.client_name, email: due.email, fullDetail: due.full_detail, auto: true });
      if (await runReport(ctx, next)) {
        await db.query("UPDATE client_reports SET monthly = (id = $1) WHERE id IN ($1, $2)", [next.id, due.id]); // the new one carries it on
        await emailReport(ctx, (await db.query("SELECT * FROM client_reports WHERE id = $1", [next.id])).rows[0]);
      }
    } catch (e) { ctx.log?.warn?.({ err: e.message }, "monthly website reports"); } finally { busy = false; }
    return [];
  };
}

// ---------- the page the client opens ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const colour = (n) => (n >= 80 ? "#067647" : n >= 50 ? "#b54708" : "#b42318");
const day = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const AREA = { Google: "Showing up on Google", Speed: "Speed", Security: "Security", Mobile: "Phones", Website: "Pages working" };
const big = (n, label) => `<div class="big"><b style="color:${colour(n)}">${esc(n)}</b><span>${esc(label)}</span></div>`;

export function renderClientReport(r, { contact, portal, offers = [], paidNow = false }) {
  const d = { ...r.data, unlocked: r.data.unlocked || paidNow }; // paying opens the report already sent
  const part = (title, body) => `<section><h2>${title}</h2>${body}</section>`;
  const parts = [];
  if (d.safety === "flagged") parts.push(`<section class="alarm"><h2>Google lists this website as dangerous</h2><p>Visitors may see a red warning before it opens. This usually means the website was hacked. It needs fixing now.</p></section>`);
  if (d.competitor) {
    const gap = d.competitor.score - d.score;
    parts.push(part("You against your competitor", `<div class="row">${big(d.score, r.domain)}${big(d.competitor.score, d.competitor.domain)}</div>
      <p><b>${gap > 0 ? `${esc(d.competitor.domain)} is ${gap} points ahead of you.` : gap < 0 ? `You are ${-gap} points ahead.` : "You are level."}</b></p>
      <table><tr><th></th><th>You</th><th>Them</th></tr>${Object.keys(d.areas).map((a) => `<tr><td>${esc(AREA[a] ?? a)}</td><td style="color:${colour(d.areas[a])}">${d.areas[a]}</td><td style="color:${colour(d.competitor.areas[a] ?? 0)}">${d.competitor.areas[a] ?? "-"}</td></tr>`).join("")}</table>`));
  }
  if (d.before) {
    parts.push(part("Before and now", `<div class="row">${big(d.before.score, `Before · ${day(d.before.at)}`)}${big(d.score, `Now · ${day(r.created_at)}`)}</div>
      ${d.before.fixed.length ? (d.unlocked ? `<p><b>Fixed since then:</b></p><ul>${d.before.fixed.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : `<p><b>${d.before.fixed.length} problem${d.before.fixed.length === 1 ? "" : "s"} fixed since then.</b></p>`) : ""}`));
  }
  const n = d.allIssues.length;
  parts.push(part(n ? `${n} thing${n === 1 ? "" : "s"} to fix` : "No problems found", !n ? "<p>Your website passed every check.</p>"
    : d.unlocked ? d.allIssues.map((i) => `<div class="issue"><b>${esc(i.title)}</b><p>${esc(i.description)}</p>${i.advice ? `<p><b>What to do:</b> ${esc(i.advice)}</p>` : ""}</div>`).join("")
    : `<p>${d.counts.critical} serious, ${d.counts.important} important, ${d.counts.minor} minor.</p><p>We'll show you each one and fix them for you. Reply to us to get started.</p>`));
  if (d.speed) parts.push(part("Speed on a phone (Google's test)", `<div class="row">${big(d.speed.score, "out of 100")}</div>${d.speed.loads ? `<p>The main part of the page appears after <b>${esc(d.speed.loads)}</b>.</p>` : ""}`));
  if (d.safety === "clean") parts.push(part("Hacked-website check", "<p>Google does not list this website as dangerous.</p>"));
  if (d.positions?.length) {
    parts.push(part("Where you appear on Google", `<table><tr><th>People searched</th><th>Your position</th><th>Last report</th></tr>${d.positions.map((x) => `<tr><td>${esc(x.query)}</td><td><b>${x.position}</b>${x.was && x.was > x.position ? ' <span style="color:#067647">▲ up</span>' : x.was && x.was < x.position ? ' <span style="color:#b42318">▼ down</span>' : ""}</td><td>${x.was ?? "-"}</td></tr>`).join("")}</table><p class="small">Position 1 is the top of Google. Figures cover the last 4 weeks.</p>`));
  }
  // Until they've paid: buttons that go straight to paying for the fix (portal /services?pay=…).
  const pay = d.unlocked || !offers.length ? "" : `<section class="pay"><h2>Get it fixed</h2><p>Pay online and we start work. When it's done we send you a new report showing your score before and after.</p>${offers.map((o) =>
    `<a class="cta" href="${esc(portal)}/services?pay=${esc(o.id)}&amp;domain=${encodeURIComponent(r.domain.replace(/^www\./, ""))}">${esc(o.name)} · ₦${(Number(o.price) / 100).toLocaleString("en-NG")}${o.billing === "monthly" ? " a month" : o.billing === "yearly" ? " a year" : ""}</a>`).join(" ")}</section>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Website report · ${esc(r.domain)}</title><style>
body{margin:0;background:#f4f5f7;color:#101828;font:16px/1.55 system-ui,sans-serif}main{max-width:720px;margin:0 auto;padding:20px}header,section{background:#fff;border-radius:12px;padding:20px;margin-bottom:14px}
header{border-top:6px solid #e9b949}h1{margin:4px 0;font-size:26px;overflow-wrap:anywhere}h2{margin:0 0 10px;font-size:19px}.row{display:flex;gap:12px;flex-wrap:wrap}.big{flex:1 1 150px;text-align:center;border:1px solid #eaecf0;border-radius:10px;padding:12px;overflow-wrap:anywhere}.big b{display:block;font-size:44px}.big span,.small{color:#475467;font-size:14px}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:8px 6px;border-bottom:1px solid #eaecf0}.issue{border-top:1px solid #eaecf0;padding:10px 0}.issue p{margin:4px 0}.alarm{border:2px solid #b42318;color:#b42318}.pay{border:2px solid #e9b949}.pay .cta{margin:0 8px 8px 0}
button,.cta{display:inline-block;background:#e9b949;color:#101828;border:0;border-radius:8px;padding:11px 18px;font:700 15px system-ui;text-decoration:none;cursor:pointer}@media print{button,.cta,.pay{display:none}body{background:#fff}section{break-inside:avoid}}
</style></head><body><main><header><span class="small">Royalman Cloud · Website report · ${day(r.created_at)}</span><h1>${esc(r.domain)}</h1>${r.client_name ? `<span class="small">Prepared for ${esc(r.client_name)}</span>` : ""}<div class="row" style="margin-top:12px">${big(d.score, "Website score out of 100")}</div></header>
${pay}
${parts.join("\n")}
${parts.length > 1 ? pay : ""}
<section><h2>Want help?</h2><p>Email <a href="mailto:${esc(contact)}">${esc(contact)}</a> and we'll take care of it.</p><a class="cta" href="${esc(portal)}/services">See our services</a> <button onclick="print()">Save as PDF</button></section></main></body></html>`;
}
