// Website services that run by themselves once paid (migration 103):
//   - In-depth audit: up to 30 pages checked one by one, plus the full Website Report;
//   - Competitor report: the customer's website and up to 3 competitors through the same Website Report;
//   - Website Care (monthly): the Website Report every week, an alert when the score drops or a critical problem
//     appears, uptime monitoring, a weekly WordPress backup and a monthly summary; the fixes are done by the team;
//   - Off-site backups (monthly): a daily copy of WordPress websites hosted elsewhere, made by the Royalman Care
//     plugin and fetched to our server, 14 kept.
// Everything here only reads the customer's website; the backup is made by the plugin the owner installed.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { publicNet, scoreOf, levelOf } from "./seo-scan.js";
import { checkAccessibility } from "./accessibility.js";
import { normalizeUrl } from "./uptime.js";
import { AREAS, runWebsiteReport } from "../portal/website-report.js";

export const ONE_OFF = { "website-audit": "audit", "competitor-report": "competitor" };
export const BACKUP_PLANS = { "offsite-backup": 20, "website-care": 6 * 24 + 12 }; // hours between copies
export const KEEP_BACKUPS = 14;
const PAGE_LIMIT = 30;
const UA = "Mozilla/5.0 (compatible; RoyalmanAudit/1.0; +https://royalmancloud.com/website-report)";
const bare = (h) => String(h ?? "").toLowerCase().replace(/^www\./, "");
const netOf = (ctx) => ctx.auditNet ?? ctx.seoScanNet ?? publicNet();
const portal = (ctx) => String(ctx.cfg.portalUrl ?? "").replace(/\/$/, "");

// ---------- reading pages ----------
async function readCapped(res, max) {
  if (!res.body) return "";
  const chunks = [];
  let n = 0;
  for await (const c of res.body) {
    n += c.length;
    if (n > max) break;
    chunks.push(Buffer.from(c));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function getPage(net, url, ms = 15_000) {
  const t0 = Date.now();
  try {
    const r = await net.fetch(url, { signal: AbortSignal.timeout(ms), headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.5" } });
    const type = r.headers?.get?.("content-type") ?? "";
    const body = /html|xml|text/i.test(type) || !type ? await readCapped(r, 2_000_000) : "";
    return { status: r.status, ms: Date.now() - t0, body, type, finalUrl: r.url || url };
  } catch (e) {
    return { status: 0, ms: Date.now() - t0, body: "", error: String(e.message ?? e).slice(0, 120) };
  }
}

// Sign-in and account screens are forms, not pages for Google: left out, including links that only lead to them.
const PRIVATE = /\/(wp-admin|wp-login|cart|checkout|my-account|account|login|log-in|signin|sign-in|signup|sign-up|register|forgot-password|reset-password|logout|feed)(\/|$|\?)/i;
export const isPrivate = (url) => { try { return PRIVATE.test(new URL(url).pathname); } catch { return false; } };
const SKIP = /\.(jpe?g|png|gif|webp|svg|ico|pdf|zip|rar|docx?|xlsx?|pptx?|mp[34]|mov|avi|css|js|json|xml|txt|woff2?|ttf)(\?|$)/i;
// The website's own pages: from its sitemap(s), then the links on the home page. The home page comes first.
export async function pagesOf(net, domain, homeHtml) {
  const home = `https://${domain}/`;
  const own = bare(domain);
  const out = new Map([[home, true]]);
  const add = (raw, base) => {
    if (out.size >= PAGE_LIMIT) return;
    let u;
    try { u = new URL(raw.replace(/&amp;/g, "&"), base); } catch { return; }
    if (!/^https?:$/.test(u.protocol) || bare(u.hostname) !== own || SKIP.test(u.pathname) || PRIVATE.test(u.pathname)) return;
    u.hash = "";
    u.protocol = "https:";
    u.hostname = domain;
    const key = u.href.replace(/\/$/, "") + (u.pathname === "/" ? "/" : "");
    if (![...out.keys()].some((k) => k.replace(/\/$/, "") === key.replace(/\/$/, ""))) out.set(key, true);
  };
  const locs = (xml) => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].trim());
  const robots = await getPage(net, `${home}robots.txt`, 10_000);
  const maps = [...(robots.body.match(/^\s*sitemap:\s*(\S+)/gim) ?? []).map((l) => l.replace(/^\s*sitemap:\s*/i, "")), `${home}sitemap.xml`, `${home}sitemap_index.xml`];
  const seen = new Set();
  for (const m of maps.slice(0, 4)) {
    if (out.size >= PAGE_LIMIT || seen.has(m)) continue;
    seen.add(m);
    const r = await getPage(net, m, 12_000);
    if (r.status !== 200 || !/<(urlset|sitemapindex)/i.test(r.body)) continue;
    if (/<sitemapindex/i.test(r.body)) {
      for (const child of locs(r.body).slice(0, 4)) {
        if (out.size >= PAGE_LIMIT) break;
        const c = await getPage(net, child, 12_000);
        if (c.status === 200) for (const l of locs(c.body)) add(l, home);
      }
    } else for (const l of locs(r.body)) add(l, home);
    break;
  }
  for (const m of String(homeHtml ?? "").matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"'#][^"']*)["']/gi)) add(m[1], home);
  return [...out.keys()].slice(0, PAGE_LIMIT);
}

const textOf = (html) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
const meta = (html, name) => {
  for (const m of html.match(/<meta\b[^>]*>/gi) ?? []) if (new RegExp(`name\\s*=\\s*["']${name}["']`, "i").test(m)) return (m.match(/content\s*=\s*"([^"]*)"/i) ?? m.match(/content\s*=\s*'([^']*)'/i))?.[1]?.trim() ?? "";
  return null;
};

export function readPage(url, r) {
  const html = r.body ?? "";
  const ok = r.status >= 200 && r.status < 400;
  const a11y = ok && html ? checkAccessibility(html) : null;
  return {
    url, status: r.status, ms: r.ms, error: r.error ?? null,
    title: ok ? (html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim().slice(0, 200) : null,
    description: ok ? (meta(html, "description") ?? "").slice(0, 300) : null,
    h1: ok ? (html.match(/<h1[\s>]/gi) ?? []).length : null,
    words: ok ? textOf(html).split(" ").filter((w) => /[a-z]{2,}/i.test(w)).length : null,
    noAlt: ok ? (html.match(/<img\b[^>]*>/gi) ?? []).filter((i) => !/\balt\s*=/i.test(i)).length : null,
    noindex: ok ? /noindex/i.test(meta(html, "robots") ?? "") : false,
    a11y: a11y ? { score: a11y.score, serious: a11y.issues.filter((i) => i.severity === "high" || i.severity === "critical").map((i) => i.title) } : null,
  };
}

// Problems across the pages, each with the pages it is on.
export function pageIssues(pages) {
  const out = [];
  const add = (code, severity, title, description, advice, list) => { if (list.length) out.push({ code, severity, level: levelOf(severity), title, description, advice, pages: list.slice(0, PAGE_LIMIT) }); };
  const ok = pages.filter((p) => p.status >= 200 && p.status < 400);
  const urls = (l) => l.map((p) => p.url);
  add("audit_broken", "critical", "Pages that don't open", "These pages give an error (or don't answer), so visitors and Google hit a dead end.", "Fix or remove these pages, and point old links to a working page (a 301 redirect).", urls(pages.filter((p) => !(p.status >= 200 && p.status < 400))));
  add("audit_slow", "high", "Slow pages", "These pages took more than 3 seconds to start arriving. Many visitors on phones leave before they open.", "Turn on caching, make pictures smaller and remove heavy plugins or scripts.", urls(ok.filter((p) => p.ms > 3000)));
  add("audit_noindex", "high", "Pages hidden from Google", "These pages tell Google not to show them. That is right for private pages, but not for pages you want customers to find.", "Remove noindex from pages that should be found.", urls(ok.filter((p) => p.noindex)));
  add("audit_title_missing", "high", "Pages with no Google title", "Google shows the title as the blue link. Without one it guesses, usually badly.", "Give every page its own title: what the page is, then the business name.", urls(ok.filter((p) => !p.title)));
  const dup = (key) => { const seen = {}; for (const p of ok) if (p[key]) (seen[p[key].toLowerCase()] ??= []).push(p); return Object.values(seen).filter((l) => l.length > 1).flat(); };
  add("audit_title_duplicate", "medium", "Pages with the same title", "Several pages share one title, so Google can't tell them apart and may show the wrong one.", "Give each page a title that says what is on that page.", urls(dup("title")));
  add("audit_description_missing", "medium", "Pages with no Google description", "Without a description Google picks a random bit of text to show under your link.", "Write a 120–155 character description for each page.", urls(ok.filter((p) => !p.description)));
  add("audit_description_duplicate", "low", "Pages with the same description", "Several pages share one description, which looks careless in search results.", "Write a different description for each page.", urls(dup("description")));
  add("audit_h1_missing", "medium", "Pages with no main heading", "A main heading (h1) tells Google and visitors what the page is about.", "Add one clear h1 heading at the top of each page.", urls(ok.filter((p) => p.h1 === 0)));
  add("audit_thin", "medium", "Pages with very little text", "Pages with under 150 words rarely show on Google: there is too little to understand.", "Add useful text: what you offer, prices, area, questions customers ask.", urls(ok.filter((p) => p.words != null && p.words < 150)));
  add("audit_img_alt", "low", "Pages with pictures that have no description", "Pictures without alt text can't show in Google Images and are silent for blind visitors.", "Give each picture a short alt description.", urls(ok.filter((p) => p.noAlt > 0)));
  add("audit_a11y", "medium", "Pages blind or disabled visitors struggle with", "These pages have serious accessibility problems, such as form fields with no label or zoom switched off.", "Fix the problems listed for each page, or order the Accessibility fix.", urls(ok.filter((p) => p.a11y?.serious?.length)));
  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  return out.sort((a, b) => order[a.severity] - order[b.severity]);
}

// ---------- broken links ----------
const LINK_LIMIT = 150;
// The <a href> links on a page, as full addresses (no mail, phone, JavaScript or same-page links).
export function linksOf(html, base) {
  const out = new Set();
  for (const m of String(html ?? "").matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"'#][^"']*)["']/gi)) {
    try {
      const u = new URL(m[1].replace(/&amp;/g, "&").trim(), base);
      if (!/^https?:$/.test(u.protocol) || PRIVATE.test(u.pathname)) continue;
      u.hash = "";
      out.add(u.href);
    } catch { /* not a web address */ }
    if (out.size >= 300) break;
  }
  return [...out];
}

// Follows each different link once (up to 150, 6 at a time, through the scan's safe fetch: public addresses only).
// Broken: 404 or 410, a server error (500+), or a website that doesn't exist. Websites that refuse robots (401, 403,
// 429…) are not counted as broken, because a visitor's browser may open them fine.
export async function brokenLinks(net, pages, linksOn) {
  const known = new Map(pages.map((p) => [p.url.replace(/\/$/, ""), p.status]));
  const from = new Map();
  for (const [page, links] of linksOn) for (const l of links) if (!from.has(l)) from.set(l, page);
  // Pages the audit already opened are reported under "Pages that don't open", not twice.
  const targets = [...from.keys()].filter((u) => !known.has(u.replace(/\/$/, ""))).slice(0, LINK_LIMIT);
  const status = new Map();
  const check = async (url) => {
    const k = known.get(url.replace(/\/$/, ""));
    if (k != null) return k;
    try {
      let r = await net.fetch(url, { method: "HEAD", signal: AbortSignal.timeout(10_000), headers: { "user-agent": UA } });
      if ([405, 501].includes(r.status) || r.status === 404) {
        // Some servers answer HEAD wrongly: a 404 or "method not allowed" is checked again with a normal request.
        r = await net.fetch(url, { signal: AbortSignal.timeout(12_000), headers: { "user-agent": UA } });
        r.body?.cancel?.().catch?.(() => {});
      }
      return r.status;
    } catch (e) { return /ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(String(e?.cause?.code ?? e?.message ?? "")) ? "no website" : null; }
  };
  for (let i = 0; i < targets.length; i += 6) {
    const got = await Promise.all(targets.slice(i, i + 6).map(async (u) => [u, await check(u)]));
    for (const [u, st] of got) status.set(u, st);
  }
  return targets.filter((u) => { const st = status.get(u); return st === "no website" || st === 404 || st === 410 || (typeof st === "number" && st >= 500) || st === 0; })
    .map((u) => ({ url: u, status: status.get(u) === 0 ? "no answer" : status.get(u), on: from.get(u) }));
}

// ---------- the in-depth audit ----------
export async function runAudit(ctx, domain) {
  const net = netOf(ctx);
  const report = await runWebsiteReport(ctx, domain);
  const home = await getPage(net, `https://${domain}/`);
  const urls = await pagesOf(net, domain, home.body);
  const pages = [], linksOn = new Map();
  for (let i = 0; i < urls.length; i += 3) {
    const got = await Promise.all(urls.slice(i, i + 3).map(async (u) => [u, u === `https://${domain}/` && home.status ? home : await getPage(net, u)]));
    // A link that only leads to a sign-in screen (a members' page) isn't a page for Google.
    for (const [u, r] of got) if (!(r.finalUrl && r.finalUrl !== u && isPrivate(r.finalUrl))) { pages.push(readPage(u, r)); linksOn.set(u, linksOf(r.body, r.finalUrl || u)); }
  }
  const issues = pageIssues(pages);
  // Every link on those pages (to the website's other pages and to other websites) is followed once.
  const broken = await brokenLinks(net, pages, linksOn);
  if (broken.length) issues.push({ code: "audit_links_broken", severity: "high", level: levelOf("high"), title: "Links that lead nowhere",
    description: "Links on your pages go to a page that doesn't exist or gives an error. Visitors hit a dead end and Google trusts the website less.",
    advice: "Change each link to the right page, or remove it. For your own pages that moved, add a 301 redirect from the old address.",
    pages: broken.map((b) => b.url), links: broken });
  const pagesScore = scoreOf(issues);
  return { domain, checkedAt: new Date().toISOString(), score: Math.round((report.score + pagesScore) / 2), pagesScore, report, pages, issues };
}

// ---------- the competitor report ----------
export async function runCompetitor(ctx, domain, competitors) {
  const you = await runWebsiteReport(ctx, domain);
  const them = [];
  for (const c of competitors.slice(0, 3)) {
    try {
      const r = await runWebsiteReport(ctx, c);
      them.push({ domain: c, score: r.score, counts: r.counts, areas: r.areas.map((a) => ({ key: a.key, score: a.score })) });
    } catch (e) { them.push({ domain: c, score: null, error: String(e.message).slice(0, 200), areas: [] }); }
  }
  // Per area: your score, the best competitor's, and the service that closes the gap.
  const gaps = AREAS.map((a) => {
    const mine = you.areas.find((x) => x.key === a.key)?.score ?? null;
    const best = them.map((t) => ({ domain: t.domain, score: t.areas.find((x) => x.key === a.key)?.score ?? null })).filter((t) => t.score != null).sort((x, y) => y.score - x.score)[0] ?? null;
    return { key: a.key, label: a.label, you: mine, best: best?.score ?? null, bestDomain: best?.domain ?? null, behind: mine != null && best != null && best.score > mine ? best.score - mine : 0, fix: a.fix };
  });
  const ranked = [{ domain, score: you.score }, ...them.filter((t) => t.score != null)].sort((a, b) => b.score - a.score);
  return { domain, checkedAt: new Date().toISOString(), score: you.score, rank: ranked.findIndex((r) => r.domain === domain) + 1, of: ranked.length, you, competitors: them, gaps };
}

// ---------- messages ----------
async function tell(ctx, customerId, kind, subject, body, dedupeKey) {
  const { rows } = await ctx.db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id", [customerId, kind, subject, body, dedupeKey ?? null]);
  if (rows.length) await ctx.mailer?.deliver?.(rows[0].id)?.catch?.(() => {});
}
async function tellStaff(ctx, subject, body, dedupeKey) {
  const { rows } = await ctx.db.query("INSERT INTO notifications (kind, subject, body, channel, dedupe_key) VALUES ('website_service', $1, $2, 'staff', $3) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id", [subject, body, dedupeKey ?? null]);
  if (rows.length) await ctx.automation?.notify?.(`🛠️ ${subject}: ${body}`)?.catch?.(() => {});
}

// ---------- one-off reports, once paid ----------
async function runOneOff(ctx, r) {
  const { db } = ctx;
  const kind = ONE_OFF[r.package_id];
  const domain = bare(r.domain_name);
  const { rows: [a] } = await db.query("INSERT INTO website_audits (request_id, customer_id, kind, domain) VALUES ($1,$2,$3,$4) RETURNING id", [r.id, r.customer_id, kind, domain]);
  let timer;
  try {
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error("The check took too long")), 15 * 60_000); timer.unref?.(); });
    const competitors = (r.details?.competitors ?? []).map(bare).filter((c) => c && c !== domain);
    if (kind === "competitor" && !competitors.length) throw new Error("No competitor websites were given");
    const res = await Promise.race([kind === "audit" ? runAudit(ctx, domain) : runCompetitor(ctx, domain, competitors), late]);
    await db.query("UPDATE website_audits SET status = 'done', score = $2, result = $3, finished_at = now() WHERE id = $1", [a.id, res.score, JSON.stringify(res)]);
    const link = `${portal(ctx)}/account/website-reports/${a.id}`;
    const what = kind === "audit" ? "in-depth audit" : "competitor report";
    await db.query("UPDATE service_requests SET status = 'done', completed_at = now(), updated_at = now(), customer_note = $2 WHERE id = $1", [r.id, `Your ${what} is ready: ${link}`]);
    await tell(ctx, r.customer_id, "website_report", `Your ${what} for ${domain} is ready`,
      kind === "audit"
        ? `We checked ${res.pages.length} page${res.pages.length === 1 ? "" : "s"} of ${domain}. Overall score: ${res.score}/100, with ${res.issues.length} kind${res.issues.length === 1 ? "" : "s"} of problem across the pages. See every problem, the pages it is on and what to fix first: ${link}`
        : `${domain} scored ${res.score}/100 and came ${res.rank} of ${res.of} against ${competitors.join(", ")}. See where they beat you and what to fix to overtake them: ${link}`,
      `website_audit:${a.id}`);
  } catch (e) {
    const msg = String(e.message ?? e).slice(0, 300);
    await db.query("UPDATE website_audits SET status = 'failed', error = $2, finished_at = now() WHERE id = $1", [a.id, msg]);
    await db.query("UPDATE service_requests SET status = 'in_progress', updated_at = now(), internal_note = $2, customer_note = $3 WHERE id = $1",
      [r.id, `Automatic report failed: ${msg}`, "We couldn't finish the report automatically; our team is checking your website by hand and will send it to you."]);
    await tellStaff(ctx, `Website report failed for ${domain}`, `The ${r.package_id} order couldn't run by itself (${msg}). Do it by hand in Client services.`, `website_audit_failed:${a.id}`);
  } finally { clearTimeout(timer); }
}

// ---------- Website Care: the weekly check ----------
async function careCheck(ctx, r) {
  const { db } = ctx;
  const domain = bare(r.domain_name);
  if (r.status === "new") {
    await db.query("UPDATE service_requests SET status = 'in_progress', updated_at = now(), customer_note = $2 WHERE id = $1",
      [r.id, `Website Care is on. We check ${domain} every week and tell you if anything breaks. See the checks and backups: ${portal(ctx)}/account/website-reports`]);
    // Uptime monitoring comes with the plan.
    try { await db.query("INSERT INTO uptime_monitors (customer_id, url, name) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [r.customer_id, normalizeUrl(domain), `${domain} (Website Care)`]); } catch { /* the monitor is a bonus */ }
  }
  const { rows: [prev] } = await db.query("SELECT score, result FROM website_audits WHERE request_id = $1 AND kind = 'care' AND status = 'done' ORDER BY created_at DESC LIMIT 1", [r.id]);
  const { rows: [a] } = await db.query("INSERT INTO website_audits (request_id, customer_id, kind, domain) VALUES ($1,$2,'care',$3) RETURNING id, created_at", [r.id, r.customer_id, domain]);
  let res;
  try {
    res = await runWebsiteReport(ctx, domain);
    await db.query("UPDATE website_audits SET status = 'done', score = $2, result = $3, finished_at = now() WHERE id = $1", [a.id, res.score, JSON.stringify(res)]);
  } catch (e) {
    await db.query("UPDATE website_audits SET status = 'failed', error = $2, finished_at = now() WHERE id = $1", [a.id, String(e.message ?? e).slice(0, 300)]);
    await tellStaff(ctx, `Website Care: couldn't check ${domain}`, String(e.message ?? e).slice(0, 200), `care_failed:${a.id}`);
    return;
  }
  const link = `${portal(ctx)}/account/website-reports/${a.id}`;
  if (prev) {
    const before = new Set(prev.result?.areas?.flatMap((x) => x.issues.filter((i) => i.level === "critical").map((i) => i.code)) ?? []);
    const fresh = res.areas.flatMap((x) => x.issues.filter((i) => i.level === "critical" && !before.has(i.code)).map((i) => i.title ?? i.code));
    const drop = prev.score - res.score;
    if (drop >= 10 || fresh.length) {
      const why = [drop >= 10 ? `the score fell from ${prev.score} to ${res.score}` : null, fresh.length ? `new serious problem${fresh.length === 1 ? "" : "s"}: ${fresh.slice(0, 4).join("; ")}` : null].filter(Boolean).join(", and ");
      await tell(ctx, r.customer_id, "website_care_alert", `Something changed on ${domain}`, `This week's check found that ${why}. Our team has been told and is on it. See the details: ${link}`, `care_alert:${a.id}`);
      await tellStaff(ctx, `Website Care alert: ${domain}`, `${why}. Fix it under the plan: ${link}`, `care_alert_staff:${a.id}`);
    }
  }
  // The monthly summary, from the first month on.
  const { rows: [sent] } = await db.query("SELECT 1 FROM website_audits WHERE request_id = $1 AND sent_at > now() - interval '28 days'", [r.id]);
  if (!sent && Date.now() - new Date(r.created_at).getTime() > 25 * 86400_000) {
    const { rows: [first] } = await db.query("SELECT score FROM website_audits WHERE request_id = $1 AND kind = 'care' AND status = 'done' ORDER BY created_at LIMIT 1", [r.id]);
    const { rows: [b] } = await db.query("SELECT count(*)::int AS n FROM offsite_backups WHERE customer_id = $1 AND regexp_replace(domain, '^www\\.', '') = $2 AND status = 'done' AND created_at > now() - interval '31 days'", [r.customer_id, domain]);
    const areas = res.areas.map((x) => `${x.label}: ${x.score ?? "not checked"}`).join("\n");
    await tell(ctx, r.customer_id, "website_care_report", `Your monthly Website Care report for ${domain}`,
      `Score this week: ${res.score}/100${first && first.score !== res.score ? ` (it was ${first.score} when Website Care started)` : ""}.\n\n${areas}\n\nBackups made in the last month: ${b?.n ?? 0}.\n\nThe full report and every backup: ${portal(ctx)}/account/website-reports`, `care_report:${a.id}`);
    await db.query("UPDATE website_audits SET sent_at = now() WHERE id = $1", [a.id]);
  }
}

// ---------- off-site backups ----------
const activePlan = `r.status NOT IN ('cancelled', 'done') AND (r.renews_at IS NULL OR r.renews_at > now() - interval '7 days')`;

async function queueBackups(ctx) {
  const { db } = ctx;
  const { rows } = await db.query(`SELECT r.id, r.customer_id, r.package_id, r.status, r.domain_name, s.id AS site_id FROM service_requests r
    LEFT JOIN wp_sites s ON regexp_replace(lower(s.domain), '^www\\.', '') = regexp_replace(lower(r.domain_name), '^www\\.', '')
    WHERE r.package_id = ANY($1) AND r.domain_name IS NOT NULL AND ${activePlan} ORDER BY r.created_at`, [Object.keys(BACKUP_PLANS)]);
  const every = {};
  for (const r of rows) {
    if (!r.site_id) {
      // Not connected yet: the team installs the Royalman Care plugin (or sets up the backup by hand).
      if (r.package_id === "offsite-backup" && r.status === "new") {
        await db.query("UPDATE service_requests SET status = 'in_progress', updated_at = now(), customer_note = $2 WHERE id = $1 AND status = 'new'",
          [r.id, "We'll connect your website to our backups: for WordPress we install our Royalman Care plugin (2 minutes, with your permission). Our team will contact you on WhatsApp."]);
      }
      await tellStaff(ctx, `Connect ${bare(r.domain_name)} for backups`, `${r.package_id} was ordered but the website isn't connected. Add it in Admin → WordPress sites and install the Royalman Care plugin (1.2 or newer); for other websites set the backup up by hand.`, `backup_connect:${r.id}`);
      continue;
    }
    if (r.package_id === "offsite-backup" && r.status === "new") {
      await db.query("UPDATE service_requests SET status = 'in_progress', updated_at = now(), customer_note = $2 WHERE id = $1",
        [r.id, `Backups are on: a copy of ${bare(r.domain_name)} every day, 14 kept. Download any copy: ${portal(ctx)}/account/website-reports`]);
    }
    every[r.site_id] = Math.min(every[r.site_id] ?? Infinity, BACKUP_PLANS[r.package_id]);
  }
  for (const [siteId, hours] of Object.entries(every)) {
    const { rows: [recent] } = await db.query(`SELECT 1 FROM wp_commands WHERE site_id = $1 AND kind = 'backup' AND (created_at > now() - make_interval(hours => $2) OR (done_at IS NULL AND created_at > now() - interval '1 day'))`, [siteId, hours]);
    if (!recent) await db.query("INSERT INTO wp_commands (site_id, kind, args) VALUES ($1, 'backup', '{}')", [siteId]);
  }
}

// Keeps the newest copies of each website; removes the files of older ones.
export async function pruneBackups(ctx) {
  const { db } = ctx;
  const { rows } = await db.query(`SELECT id, file FROM (SELECT id, file, status, created_at, row_number() OVER (PARTITION BY site_id ORDER BY created_at DESC) AS n
    FROM offsite_backups WHERE status = 'done') x WHERE n > $1
    UNION ALL SELECT id, file FROM offsite_backups WHERE status IN ('failed', 'fetching') AND created_at < now() - interval '14 days'`, [KEEP_BACKUPS]);
  for (const b of rows) {
    if (b.file) await fs.promises.rm(path.join(ctx.cfg.offsiteBackupsDir, b.file), { force: true }).catch(() => {});
    await db.query("DELETE FROM offsite_backups WHERE id = $1", [b.id]);
  }
  return rows.length;
}

// Called when the plugin checks in with a finished copy: fetch it from the website (with the connection code the
// plugin just sent, never stored), check its size and fingerprint, then tell the plugin it can delete its copy.
export async function fetchBackup(ctx, site, key, report) {
  const { db } = ctx;
  const b = report.backup;
  if (!b || !/^[a-z0-9]{24}$/.test(b.id) || !/^[a-f0-9]{64}$/.test(b.sha256) || !(b.size > 0)) return null;
  let home;
  try { home = new URL(report.url); } catch { return null; }
  if (bare(home.hostname) !== bare(site.domain) || !/^https?:$/.test(home.protocol)) return null;
  const { rows: [req] } = await db.query(`SELECT r.customer_id FROM service_requests r WHERE r.package_id = ANY($1) AND regexp_replace(lower(r.domain_name), '^www\\.', '') = $2
    AND ${activePlan} ORDER BY r.created_at DESC LIMIT 1`, [Object.keys(BACKUP_PLANS), bare(site.domain)]);
  const max = 4 * 1024 ** 3;
  const { rows: [row] } = await db.query(`INSERT INTO offsite_backups (site_id, customer_id, plugin_id, domain, size, sha256) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (site_id, plugin_id) DO NOTHING RETURNING id`, [site.id, req?.customer_id ?? null, b.id, bare(site.domain), Math.round(b.size), b.sha256]);
  if (!row) return null;
  const dir = path.join(ctx.cfg.offsiteBackupsDir, site.id);
  const file = `${site.id}/${new Date().toISOString().slice(0, 10)}-${row.id}.zip`;
  const full = path.join(ctx.cfg.offsiteBackupsDir, file);
  try {
    if (b.size > max) throw new Error("The website is bigger than 4 GB, too big for automatic copies");
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    const url = `${home.origin}${home.pathname.replace(/\/$/, "")}/?rest_route=/royalman-care/v1/backup&id=${b.id}`;
    const r = await netOf(ctx).fetch(url, { headers: { "x-royalman-key": key, "user-agent": UA }, signal: AbortSignal.timeout(60 * 60_000) });
    if (r.status !== 200 || !r.body) throw new Error(`The website answered ${r.status} when we fetched the copy`);
    const hash = crypto.createHash("sha256");
    let n = 0;
    const count = new Transform({ transform(c, _e, done) { n += c.length; if (n > b.size || n > max) return done(new Error("The copy was bigger than the website said")); hash.update(c); done(null, c); } });
    await pipeline(Readable.fromWeb(r.body), count, fs.createWriteStream(full, { mode: 0o600 }));
    if (n !== Math.round(b.size) || hash.digest("hex") !== b.sha256) throw new Error("The copy arrived damaged (size or fingerprint didn't match)");
    await db.query("UPDATE offsite_backups SET status = 'done', file = $2 WHERE id = $1", [row.id, file]);
    await db.query("INSERT INTO wp_commands (site_id, kind, args) VALUES ($1, 'backup_done', $2)", [site.id, JSON.stringify({ id: b.id })]);
    await pruneBackups(ctx);
    return { ok: true, id: row.id };
  } catch (e) {
    await fs.promises.rm(full, { force: true }).catch(() => {});
    await db.query("UPDATE offsite_backups SET status = 'failed', error = $2 WHERE id = $1", [row.id, String(e.message ?? e).slice(0, 300)]);
    return { ok: false, id: row.id, error: e.message };
  }
}

// ---------- the worker (admin service), every automation round ----------
export async function websiteServicesRound(ctx) {
  const { db } = ctx;
  // A report cut off by a restart is tried again.
  await db.query("DELETE FROM website_audits WHERE status = 'running' AND kind IN ('audit', 'competitor') AND created_at < now() - interval '20 minutes'");
  await db.query("UPDATE website_audits SET status = 'failed', error = 'The check stopped before finishing', finished_at = now() WHERE status = 'running' AND kind = 'care' AND created_at < now() - interval '20 minutes'");
  const { rows: jobs } = await db.query(`SELECT r.* FROM service_requests r WHERE r.package_id = ANY($1) AND r.status = 'new' AND r.domain_name IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM website_audits a WHERE a.request_id = r.id) ORDER BY r.created_at LIMIT 2`, [Object.keys(ONE_OFF)]);
  for (const r of jobs) await runOneOff(ctx, r);
  // Weekly; a failed check is tried again the next day.
  const { rows: care } = await db.query(`SELECT r.* FROM service_requests r WHERE r.package_id = 'website-care' AND r.domain_name IS NOT NULL AND ${activePlan}
    AND NOT EXISTS (SELECT 1 FROM website_audits a WHERE a.request_id = r.id AND a.kind = 'care'
      AND ((a.status <> 'failed' AND a.created_at > now() - interval '7 days') OR a.created_at > now() - interval '1 day'))
    ORDER BY r.created_at LIMIT 2`);
  for (const r of care) await careCheck(ctx, r);
  await queueBackups(ctx);
  await pruneBackups(ctx);
}

// Runs in the background so a long audit never holds up the other automation checks.
export function createWebsiteServicesWorker(ctx) {
  let running = null;
  return async () => {
    if (!running) running = websiteServicesRound(ctx).catch((e) => ctx.log?.warn?.({ err: e.message }, "website services")).finally(() => { running = null; });
    ctx.websiteServicesRun = running;
    return [];
  };
}

// ---------- "Check again" after a repair ----------
// A short copy of an audit result, kept as "before the repair": scores, page count and each problem with its pages.
export const auditSummary = (res, checkedAt) => ({
  score: res.score, pagesScore: res.pagesScore, reportScore: res.report?.score ?? null, pages: res.pages?.length ?? 0, checkedAt,
  issues: (res.issues ?? []).map((i) => ({ code: i.code, level: i.level, title: i.title, pages: i.pages ?? [] })),
});

// Before → now, problem by problem: fixed (gone), better (fewer pages), still there, or new.
export function compareAudits(before, now) {
  const nowBy = new Map((now?.issues ?? []).map((i) => [i.code, i]));
  const rows = (before?.issues ?? []).map((b) => {
    const n = nowBy.get(b.code);
    nowBy.delete(b.code);
    const state = !n ? "fixed" : n.pages.length < b.pages.length ? "better" : "still";
    return { code: b.code, title: b.title, level: b.level, before: b.pages.length, now: n?.pages.length ?? 0, state,
      fixedPages: b.pages.filter((u) => !(n?.pages ?? []).includes(u)) };
  });
  for (const n of nowBy.values()) rows.push({ code: n.code, title: n.title, level: n.level, before: 0, now: n.pages.length, state: "new", fixedPages: [] });
  return rows;
}

export const RECHECK_GAP_MINUTES = 30;
export async function recheckAudit(ctx, id) {
  const { db } = ctx;
  const { rows: [a] } = await db.query("SELECT id, domain, score, result, before, created_at FROM website_audits WHERE id = $1", [id]);
  try {
    const res = await runAudit(ctx, a.domain);
    const before = a.before ?? auditSummary(a.result, a.created_at);
    await db.query("UPDATE website_audits SET before = $2, score = $3, result = $4, rechecked_at = now(), recheck_status = NULL, recheck_error = NULL WHERE id = $1",
      [id, JSON.stringify(before), res.score, JSON.stringify(res)]);
  } catch (e) {
    await db.query("UPDATE website_audits SET recheck_status = 'failed', recheck_error = $2 WHERE id = $1", [id, String(e.message ?? e).slice(0, 300)]);
  }
}
