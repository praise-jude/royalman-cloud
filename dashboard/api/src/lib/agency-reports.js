// Agency client reports: a branded website-health report for each of an agency's client websites, made on demand or
// by itself at the start of every month, paid from the agency's wallet (settings.agency_reports, off until the owner
// switches it on). The report is a private web page in the agency's colours and logo — no Royalman branding — that
// the agency shares with its client; it prints straight to a PDF. Checks come from the AI Website Doctor's scanner.
import crypto from "node:crypto";
import { walletMove } from "./vtu.js";
import { notifier } from "./virtual-accounts.js";

export const REPORT_DEFAULTS = { on_sale: false, price_kobo: 50000 };
export async function reportSettings(db) {
  return { ...REPORT_DEFAULTS, ...((await db.query("SELECT value FROM settings WHERE key = 'agency_reports'")).rows[0]?.value ?? {}) };
}
export const periodOf = (d = new Date()) => d.toISOString().slice(0, 7);
const scanner = (ctx) => ctx.checkScan ?? (async (domain, full) => (await import("./doctor/scan.js")).scan(domain, { full, allowPrivate: false }));

// Runs the check, keeps the result and returns the report row. Charges the agency's wallet first when `charge`
// (refunded if the check can't run at all).
export async function makeReport(ctx, site, { charge = true } = {}) {
  const { db } = ctx;
  const { rows: [ag] } = await db.query("SELECT * FROM agencies WHERE id = $1", [site.agency_id]);
  const s = await reportSettings(db);
  const price = charge ? Number(s.price_kobo) : 0;
  const period = periodOf();
  if (price) await db.tx((t) => walletMove(t, ag.customer_id, -price, "charge", `Client report: ${site.domain} (${period})`));
  let r;
  try { r = await scanner(ctx)(site.domain, true); }
  catch (e) {
    if (price) await db.tx((t) => walletMove(t, ag.customer_id, price, "refund", `Refund: report for ${site.domain} couldn't be made`));
    throw Object.assign(new Error(`we couldn't check ${site.domain} just now — you weren't charged`), { statusCode: 424 });
  }
  const { rows: [prev] } = await db.query("SELECT period, health, data FROM agency_reports WHERE site_id = $1 ORDER BY created_at DESC LIMIT 1", [site.id]);
  const issues = (r.issues ?? []).map((i) => ({ code: i.code, severity: i.severity, title: i.title, description: i.description ?? "", advice: i.advice ?? "" }));
  const before = new Set((prev?.data?.issues ?? []).map((i) => i.code));
  const now = new Set(issues.map((i) => i.code));
  const data = {
    domain: site.domain, clientName: site.client_name, period, checkedAt: new Date().toISOString(),
    status: r.status, responseMs: r.responseMs ?? null, health: r.health ?? null,
    ssl: r.facts?.ssl ? { daysLeft: r.facts.ssl.daysLeft ?? null, validTo: r.facts.ssl.validTo ?? null, issuer: r.facts.ssl.issuer ?? null, error: r.facts.ssl.error ?? null } : null,
    weight: r.facts?.weight ?? null, issues,
    previous: prev ? { period: prev.period, health: prev.health, fixed: (prev.data?.issues ?? []).filter((i) => !now.has(i.code)).map((i) => i.title), added: issues.filter((i) => !before.has(i.code)).map((i) => i.title) } : null,
  };
  const { rows: [rep] } = await db.query("INSERT INTO agency_reports (site_id, agency_id, period, token, health, data, cost) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *",
    [site.id, site.agency_id, period, crypto.randomBytes(18).toString("base64url"), data.health, JSON.stringify(data), price]);
  return rep;
}

// Worker (admin service): on the 1st–3rd of each month, a report for every client website set to monthly that has
// none for this month yet. An agency whose wallet is short is told once that month; the rest carry on.
export function createReportWorker(ctx) {
  let last = 0;
  return async () => {
    const { db } = ctx;
    const now = ctx.now?.() ?? new Date();
    if (now.getUTCDate() > 3 || Date.now() - last < (ctx.cfg.env === "test" ? 0 : 15 * 60_000)) return [];
    last = Date.now();
    if (!(await reportSettings(db)).on_sale) return [];
    const period = periodOf(now);
    const { rows } = await db.query(`SELECT s.* FROM agency_report_sites s JOIN agencies a ON a.id = s.agency_id
      WHERE s.monthly AND a.status = 'active' AND NOT EXISTS (SELECT 1 FROM agency_reports r WHERE r.site_id = s.id AND r.period = $1) ORDER BY s.created_at LIMIT 20`, [period]);
    const notify = notifier(ctx);
    for (const site of rows) {
      try { await makeReport(ctx, site); }
      catch (e) {
        if (e.statusCode === 402) {
          const { rows: [a] } = await db.query("SELECT customer_id FROM agencies WHERE id = $1", [site.agency_id]);
          await notify(a.customer_id, "agency_reports", "Top up to send this month's client reports",
            `This month's website reports for your clients are waiting: your wallet doesn't have enough for ${site.domain}. Top up at ${ctx.cfg.portalUrl}/account/wallet and they'll be made within the day.`, `agency_reports:${site.agency_id}:${period}`);
        } else ctx.log?.warn?.({ err: e.message, site: site.domain }, "client report not made");
      }
    }
    return [];
  };
}

// ---------- the report page ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthName = (p) => `${MONTHS[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;
const SEV = { critical: ["Urgent", "#b42318"], high: ["Important", "#c4320a"], medium: ["Worth fixing", "#b54708"], low: ["Minor", "#475467"], info: ["Note", "#475467"] };

// The same report as a PDF, white-label: only the agency's name and contacts, never Royalman's.
export async function reportPdfOf(rep, ag) {
  const { reportPdf } = await import("./report-pdf.js");
  const d = rep.data, health = d.health ?? 0;
  const grade = health >= 90 ? "Excellent" : health >= 75 ? "Good" : health >= 50 ? "Needs attention" : "Poor";
  const ssl = d.ssl ? (d.ssl.error ? `Problem: ${d.ssl.error}` : d.ssl.daysLeft != null ? `valid for ${d.ssl.daysLeft} more days` : "valid") : "no SSL (not secure)";
  const w = d.weight;
  const SEVN = { critical: "Urgent", high: "Important", medium: "Worth fixing", low: "Minor", info: "Note" };
  const blocks = [
    { type: "title", text: "Website health report" },
    { type: "small", text: `${d.clientName} · ${d.domain} · ${monthName(d.period)} · prepared by ${ag.name}` },
    { type: "h2", text: `Overall health: ${health}/100 (${grade})` },
    { type: "p", text: d.previous?.health != null ? (health === d.previous.health ? `Same as ${monthName(d.previous.period)}.` : `${Math.abs(health - d.previous.health)} points ${health > d.previous.health ? "better" : "lower"} than ${monthName(d.previous.period)}.`) : "First report — next month shows the change." },
    { type: "li", text: `Website: ${d.status === "up" ? "online" : "not reachable"}` },
    { type: "li", text: `Speed (first answer): ${d.responseMs != null ? `${(d.responseMs / 1000).toFixed(2)} s` : "not measured"}` },
    { type: "li", text: `Security (SSL): ${ssl}` },
    { type: "li", text: `Page size: ${w ? `${(Number(w.bytes ?? 0) / 1_000_000).toFixed(1)} MB${w.seconds ? `, about ${Math.round(w.seconds)} s on 3G` : ""}` : "not measured"}` },
    { type: "h2", text: "What we found" },
    ...(d.issues.length ? d.issues.flatMap((i) => [{ type: "h3", text: `${SEVN[i.severity] ?? "Note"}: ${i.title}` }, ...(i.description ? [{ type: "p", text: i.description }] : []), ...(i.advice ? [{ type: "p", text: `What to do: ${i.advice}` }] : [])])
      : [{ type: "p", text: "No problems found. Everything we check looks right this month." }]),
    ...(d.previous?.fixed?.length ? [{ type: "h2", text: "Fixed since last month" }, ...d.previous.fixed.map((t) => ({ type: "li", text: t }))] : []),
    ...(d.previous?.added?.length ? [{ type: "h2", text: "New this month" }, ...d.previous.added.map((t) => ({ type: "li", text: t }))] : []),
    { type: "h2", text: "Questions?" },
    { type: "p", text: [ag.email && `Email: ${ag.email}`, ag.whatsapp && `WhatsApp: ${ag.whatsapp}`].filter(Boolean).join(" · ") || `Contact ${ag.name}.` },
    { type: "small", text: `Checked ${new Date(d.checkedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Lagos" })}. Only what any visitor can see was checked; nothing on the website was changed.` },
  ];
  return reportPdf({ blocks, footer: `${ag.name} · ${d.domain} · ${monthName(d.period)}` });
}

export function renderReport(rep, ag) {
  const d = rep.data;
  const color = /^#[0-9a-f]{6}$/i.test(ag.color ?? "") ? ag.color : "#0b1d51";
  const logo = /^https:\/\/[^\s"'<>]+$/.test(ag.logo_url ?? "") ? `<img src="${esc(ag.logo_url)}" alt="" class="logo">` : "";
  const health = d.health ?? 0;
  const grade = health >= 90 ? ["Excellent", "#067647"] : health >= 75 ? ["Good", "#067647"] : health >= 50 ? ["Needs attention", "#b54708"] : ["Poor", "#b42318"];
  const change = d.previous?.health != null ? health - d.previous.health : null;
  const up = d.status === "up";
  const ssl = d.ssl ? (d.ssl.error ? `Problem: ${esc(d.ssl.error)}` : d.ssl.daysLeft != null ? `Valid for ${d.ssl.daysLeft} more days` : "Valid") : "No SSL (not secure)";
  const sslOk = d.ssl && !d.ssl.error && (d.ssl.daysLeft == null || d.ssl.daysLeft > 14);
  const w = d.weight;
  const weight = w ? `${(Number(w.bytes ?? 0) / 1_000_000).toFixed(1)} MB${w.seconds ? ` · about ${Math.round(w.seconds)} s on 3G` : ""}` : "—";
  const card = (label, value, ok) => `<div class="card"><div class="lbl">${label}</div><div class="val" style="color:${ok ? "#067647" : "#b54708"}">${value}</div></div>`;
  const issues = d.issues.length
    ? d.issues.map((i) => { const [t, c] = SEV[i.severity] ?? SEV.info; return `<li><span class="sev" style="background:${c}">${t}</span><b>${esc(i.title)}</b>${i.description ? `<p>${esc(i.description)}</p>` : ""}${i.advice ? `<p class="adv">What to do: ${esc(i.advice)}</p>` : ""}</li>`; }).join("")
    : `<li><b>No problems found.</b><p>Everything we check looks right this month.</p></li>`;
  const list = (xs) => xs.map((x) => `<li>${esc(x)}</li>`).join("");
  const contact = [ag.email && `Email: ${esc(ag.email)}`, ag.whatsapp && `WhatsApp: ${esc(ag.whatsapp)}`].filter(Boolean).join(" · ");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(d.domain)} — website report, ${monthName(d.period)}</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f5f7;color:#101828;font:15px/1.55 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif}
.page{max-width:820px;margin:24px auto;background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 1px 3px rgba(16,24,40,.08)}
header{background:${color};color:#fff;padding:28px 32px;display:flex;gap:18px;align-items:center}.logo{max-height:52px;max-width:160px;background:#fff;border-radius:8px;padding:6px}
header h1{margin:0;font-size:22px}header p{margin:4px 0 0;opacity:.9}main{padding:28px 32px}
.score{display:flex;gap:24px;align-items:center;flex-wrap:wrap;border:1px solid #eaecf0;border-radius:12px;padding:20px;margin-bottom:20px}
.ring{width:110px;height:110px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:34px;font-weight:800;border:10px solid ${grade[1]};color:${grade[1]}}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:24px}.card{border:1px solid #eaecf0;border-radius:10px;padding:12px 14px}
.lbl{font-size:12px;color:#667085;text-transform:uppercase;letter-spacing:.04em}.val{font-weight:700;margin-top:4px}
h2{font-size:17px;margin:24px 0 10px}ul.iss{list-style:none;padding:0;margin:0}ul.iss li{border-top:1px solid #eaecf0;padding:12px 0}ul.iss p{margin:4px 0 0;color:#475467}.adv{color:#101828!important}
.sev{display:inline-block;color:#fff;font-size:11px;font-weight:700;border-radius:999px;padding:2px 8px;margin-right:8px;vertical-align:1px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:16px}@media(max-width:600px){.two{grid-template-columns:1fr}main,header{padding:20px 16px}}
footer{padding:18px 32px;border-top:1px solid #eaecf0;color:#667085;font-size:13px}.print{position:fixed;right:16px;bottom:16px;background:${color};color:#fff;border:0;border-radius:999px;padding:12px 18px;font-weight:700;cursor:pointer}
@media print{body{background:#fff}.page{box-shadow:none;margin:0;max-width:none;border-radius:0}.print{display:none}header{-webkit-print-color-adjust:exact;print-color-adjust:exact}.sev,.ring{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body><div class="page">
<header>${logo}<div><h1>Website health report</h1><p>${esc(d.clientName)} · ${esc(d.domain)} · ${monthName(d.period)}</p></div></header>
<main>
<div class="score"><div class="ring">${health}</div><div><div class="lbl">Overall health (out of 100)</div><div style="font-size:22px;font-weight:800;color:${grade[1]}">${grade[0]}</div>
${change != null ? `<div style="color:${change >= 0 ? "#067647" : "#b42318"}">${change === 0 ? "Same as" : change > 0 ? `▲ ${change} points better than` : `▼ ${-change} points lower than`} ${monthName(d.previous.period)}</div>` : `<div style="color:#667085">First report — next month shows the change.</div>`}</div></div>
<div class="grid">${card("Website", up ? "Online" : "Not reachable", up)}${card("Speed (first answer)", d.responseMs != null ? `${(d.responseMs / 1000).toFixed(2)} s` : "—", d.responseMs != null && d.responseMs < 1500)}${card("Security (SSL)", ssl, sslOk)}${card("Page size", weight, !w || !w.seconds || w.seconds < 10)}</div>
${d.previous && (d.previous.fixed.length || d.previous.added.length) ? `<div class="two">${d.previous.fixed.length ? `<div><h2>Fixed since last month ✓</h2><ul>${list(d.previous.fixed)}</ul></div>` : "<div></div>"}${d.previous.added.length ? `<div><h2>New this month</h2><ul>${list(d.previous.added)}</ul></div>` : ""}</div>` : ""}
<h2>What we found (${d.issues.length})</h2><ul class="iss">${issues}</ul>
</main>
<footer>Prepared by <b>${esc(ag.name)}</b>${contact ? ` · ${contact}` : ""} · Checked ${new Date(d.checkedAt).toLocaleString("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" })}</footer>
</div><a class="print" style="text-decoration:none" href="${esc(rep.token)}/pdf">Download PDF</a></body></html>`;
}
