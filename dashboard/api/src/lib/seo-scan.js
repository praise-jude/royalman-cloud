// Free website SEO scan (royalmancloud.com/seo-scan): the AI Website Doctor's scanner (lib/doctor/scan.js — it only
// ever reaches public addresses) plus checks of how Google sees the home page. A score out of 100, every problem
// sorted into Critical / Important / Minor with what to do. Visitors who leave their details become leads.
import dns from "node:dns/promises";
import { isIP } from "node:net";
import { defaultNet, normaliseDomain, scan } from "./doctor/scan.js";
import { isPrivateIp } from "./uptime.js";
import { measure } from "./page-weight.js";
import { runAiReadiness } from "./ai-readiness.js";
import { runNdpaCheck } from "./ndpa.js";
import { checkAccessibility } from "./accessibility.js";
import { crawlSite } from "./site-crawl.js";

// Anyone can start this scan, so every request (redirects and links included) must go to a public address: a website
// that redirects to 127.0.0.1 or a private network never gets our server to fetch it.
export function publicNet(base = defaultNet(), lookup = (h) => dns.lookup(h, { all: true })) {
  const check = async (url) => {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || (u.port && !["80", "443"].includes(u.port))) throw new Error("blocked address");
    const host = u.hostname.replace(/^\[|\]$/g, "");
    const ips = isIP(host) ? [host] : (await lookup(host)).map((a) => a.address);
    if (!ips.length || ips.some((ip) => isPrivateIp(ip))) throw new Error("blocked address");
  };
  // Redirects are followed by hand so each hop is checked too.
  const safeFetch = async (url, opts = {}) => {
    let current = url;
    for (let hop = 0; hop < 6; hop++) {
      await check(current);
      const r = await base.fetch(current, { ...opts, redirect: "manual" });
      const loc = r.headers?.get?.("location");
      if (opts.redirect === "manual" || !(r.status >= 300 && r.status < 400 && loc)) return r;
      current = new URL(loc, current).href;
    }
    throw new Error("too many redirects");
  };
  return { ...base, fetch: safeFetch, weigh: (domain) => measure(domain, { fetchImpl: safeFetch }) };
}

const SEV = { critical: 30, high: 15, medium: 7, low: 3 };
export const scoreOf = (issues) => Math.max(0, 100 - issues.reduce((n, i) => n + (SEV[i.severity] ?? 0), 0));
export const levelOf = (sev) => (sev === "critical" ? "critical" : sev === "low" ? "minor" : "important");
export function areaOf(code) {
  if (/^(site_down|dns_|home_4xx|redirect_loop|broken_links|missing_assets)/.test(code)) return "Website";
  if (/^(slow_response|heavy_page)/.test(code)) return "Speed";
  if (/^(no_https|ssl_|headers_missing|mixed_content|sensitive_exposed)/.test(code)) return "Security";
  if (/^mobile_/.test(code)) return "Mobile";
  if (/^local_/.test(code)) return "Local";
  if (/^(img_|share_)/.test(code)) return "Images";
  return "Google";
}

const text = (html) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
const metaOf = (html, attr, name) => {
  for (const m of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (!new RegExp(`${attr}\\s*=\\s*["']${name}["']`, "i").test(m)) continue;
    return (m.match(/content\s*=\s*"([^"]*)"/i) ?? m.match(/content\s*=\s*'([^']*)'/i))?.[1] ?? "";
  }
  return null;
};

// What Google sees on the home page, beyond what the Doctor already checks (title present, description present,
// phone setup, robots.txt, sitemap, canonical).
export function googleChecks(html) {
  const out = [];
  const add = (code, severity, title, description, advice) => out.push({ code, severity, title, description, advice });
  if (!html) return out;
  const robots = metaOf(html, "name", "robots") ?? "";
  if (/noindex/i.test(robots)) add("seo_noindex", "critical", "Google is told not to show this website", "The page has a \"noindex\" tag, so Google leaves it out of search results completely.", "Remove noindex from the robots meta tag (in WordPress: Settings → Reading → untick \"Discourage search engines\").");
  const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? "").trim();
  if (title && title.length > 65) add("seo_title_long", "low", "The title is too long for Google", `Google shows about 60 characters; yours is ${title.length}, so the end is cut off.`, "Keep the title under 60 characters: business name plus what you do and where.");
  if (title && title.length < 15) add("seo_title_short", "low", "The title says very little", `"${title}" doesn't tell searchers what you do or where.`, "Use a title like \"Business name — what you do in your city\".");
  const desc = metaOf(html, "name", "description");
  if (desc != null && desc.length > 0 && desc.length < 70) add("seo_description_short", "low", "The Google description is very short", "A short description wastes the space under your link in Google results.", "Write 120–155 characters that say what you offer and why to choose you.");
  const h1 = (html.match(/<h1[\s>]/gi) ?? []).length;
  if (h1 === 0) add("seo_h1_missing", "medium", "No main heading", "The page has no main heading (h1), which Google uses to understand what the page is about.", "Add one clear heading at the top, e.g. \"Affordable school uniforms in Lagos\".");
  else if (h1 > 1) add("seo_h1_many", "low", `${h1} main headings`, "Several main headings blur what the page is about.", "Keep one h1; make the others h2.");
  const words = text(html).split(" ").filter((w) => /[a-z]{2,}/i.test(w)).length;
  if (words < 250) add("seo_thin", "medium", "Too little text for Google", `The home page has about ${words} words. Google needs enough text to know what you do and where.`, "Add a few paragraphs: what you offer, who it's for, your area, prices or how to order, and common questions.");
  if (!/application\/ld\+json/i.test(html)) add("seo_schema_missing", "low", "Google doesn't know your business details", "There's no structured data (schema), which tells Google your business name, address, phone and opening hours.", "Add LocalBusiness or Organization structured data, and claim your Google Business Profile.");
  if (!metaOf(html, "property", "og:title") || !metaOf(html, "property", "og:image")) add("seo_og_missing", "low", "Links shared on WhatsApp and Facebook look bare", "No Open Graph title or image, so shared links show no picture or proper title.", "Add og:title, og:description and og:image tags.");
  const imgs = html.match(/<img\b[^>]*>/gi) ?? [];
  // alt="" is right for decorative pictures (backgrounds, a logo next to its name), so only pictures with no alt at all count.
  const noAlt = imgs.filter((i) => !/\balt\s*=/i.test(i)).length;
  if (noAlt >= 3) add("seo_img_alt", "low", `${noAlt} pictures have no description`, "Pictures without alt text can't show in Google Images and are invisible to screen readers.", "Give each picture a short alt description of what it shows.");
  if (!/<html[^>]+lang\s*=/i.test(html)) add("seo_lang_missing", "low", "The page doesn't say its language", "Without a lang attribute, search engines guess the language and region.", "Add lang=\"en\" (or en-NG) to the <html> tag.");
  return out;
}

export async function runSeoScan(domain, { net, crawl = true } = {}) {
  const r = await scan(domain, { full: true, allowPrivate: false, keepHtml: true, net: net ?? publicNet() });
  // Every page (up to 30), local SEO and images: only when the home page loaded.
  const site = crawl && r.html && r.pageUrl ? await crawlSite(domain, { net: net ?? publicNet(), homeUrl: r.pageUrl, homeHtml: r.html }).catch(() => null) : null;
  const issues = [...r.issues, ...googleChecks(r.html ?? ""), ...(site?.issues ?? [])].map((i) => ({ code: i.code, severity: i.severity, level: levelOf(i.severity), area: areaOf(i.code),
    title: i.title, description: i.description, advice: i.advice ?? null }));
  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  issues.sort((a, b) => order[a.severity] - order[b.severity]);
  const count = (l) => issues.filter((i) => i.level === l).length;
  const areas = {};
  for (const a of ["Google", "Speed", "Security", "Mobile", "Website", "Images"]) areas[a] = scoreOf(issues.filter((i) => i.area === a));
  // Local SEO only for a business with a physical address.
  areas.Local = site?.facts.local?.local ? scoreOf(issues.filter((i) => i.area === "Local")) : null;
  // GEO/AEO: scored on its own, so the Google score (and clients' score alerts) don't change.
  const live = !(r.status === "offline" || r.status === "unknown");
  const [ai, ndpa] = live ? await Promise.all([
    runAiReadiness(domain, r.html ?? "", net ?? publicNet()).catch(() => null),
    // NDPA (data protection): scored on its own too.
    runNdpaCheck(domain, r.html ?? "", net ?? publicNet()).catch(() => null),
  ]) : [null, null];
  // Accessibility: from the same home page HTML, scored on its own too.
  const access = live && r.html ? checkAccessibility(r.html) : null;
  return {
    ai, ndpa, access,
    score: scoreOf(issues), status: r.status, issues, counts: { critical: count("critical"), important: count("important"), minor: count("minor") }, areas,
    facts: { responseMs: r.responseMs, weight: r.facts?.weight ?? null, sslDaysLeft: r.facts?.ssl?.daysLeft ?? null, links: r.facts?.links?.checked ?? null, pages: site?.facts.pages ?? null, sitemapPages: site?.facts.sitemap ?? null, local: site?.facts.local ?? null },
  };
}

// What a visitor who hasn't paid sees: the score and how many problems of each kind, never what they are or how to fix them.
export const lockResult = (r) => r && { ...r, facts: {}, issues: r.issues.map((i, n) => ({ code: `locked-${n}`, level: i.level, area: i.area, locked: true })),
  ai: r.ai ? { score: r.ai.score, bots: r.ai.bots, issues: r.ai.issues.map((i, n) => ({ code: `ai-locked-${n}`, level: levelOf(i.severity), area: i.area, locked: true })) } : r.ai,
  ndpa: r.ndpa ? { score: r.ndpa.score, facts: { trackers: r.ndpa.facts?.trackers ?? [] }, issues: r.ndpa.issues.map((i, n) => ({ code: `ndpa-locked-${n}`, level: i.level, area: i.area, locked: true })) } : r.ndpa ?? null,
  access: r.access ? { score: r.access.score, issues: r.access.issues.map((i, n) => ({ code: `access-locked-${n}`, level: i.level, area: i.area, locked: true })) } : r.access ?? null };

export { normaliseDomain };
