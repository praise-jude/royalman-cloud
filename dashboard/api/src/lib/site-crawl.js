// SEO beyond the home page (part of the SEO scan, lib/seo-scan.js). Read-only: it only loads public pages.
//  1. Every page: up to 30 pages from the sitemap and the website's own links. Missing or repeated titles and
//     descriptions, no main heading, thin pages, pages in the sitemap that are broken, redirect, are hidden from
//     Google (noindex) or point Google at another address (canonical), and broken links found on inner pages.
//  2. Local SEO (Nigeria), only for a business with a physical address: the address, phone and opening hours in the
//     business details Google reads (schema), the same phone on the page and in the schema, a Google Maps / Business
//     Profile link, a phone people can tap, and WhatsApp.
//  3. Images & sharing: very large pictures, pictures not in a modern format (WebP/AVIF), pictures without a size
//     (the page jumps while loading), a share picture (og:image) that doesn't load, no favicon.
// Every issue comes from what was actually found, with the pages it was found on.

const UA = "RoyalmanWebsiteDoctor/1.0 (+https://royalmancloud.com)";
const SKIP = /\.(pdf|jpe?g|png|gif|webp|avif|svg|ico|zip|rar|mp3|mp4|webm|mov|docx?|xlsx?|pptx?|csv|txt|xml|json|js|css|woff2?|ttf)(\?|$)/i;
const CDN_PATH = /^\/cdn-cgi\//;
const NOT_CONTENT = /\/(cart|checkout|basket|login|log-in|signin|sign-in|sign-up|signup|register|account|my-account|wp-admin|wp-login|admin|search|tag|tags|author|feed|password|reset)(\/|$|\?)/i;

const bare = (h) => h.toLowerCase().replace(/^www\./, "");
const textOf = (html) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>|<svg[\s\S]*?<\/svg>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
const decode = (s) => String(s ?? "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
const attr = (tag, name) => (new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag) ?? []).slice(2).find((x) => x != null) ?? null;
function metaOf(html, key, name) {
  for (const m of html.match(/<meta\b[^>]*>/gi) ?? []) if ((attr(m, key) ?? "").toLowerCase() === name) return decode(attr(m, "content") ?? "");
  return null;
}
const linkRel = (html, rel) => (html.match(/<link\b[^>]*>/gi) ?? []).filter((l) => (attr(l, "rel") ?? "").toLowerCase().split(/\s+/).includes(rel)).map((l) => attr(l, "href")).filter(Boolean);
const short = (u) => { try { const x = new URL(u); return (x.pathname + x.search) || "/"; } catch { return u; } };
const list = (items, n = 5) => items.slice(0, n).join(", ") + (items.length > n ? ` and ${items.length - n} more` : "");

// What a page says to Google.
export function readPage(html, url) {
  const title = decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
  const words = textOf(html).split(" ").filter((w) => /[a-z]{2,}/i.test(w)).length;
  const canonical = linkRel(html, "canonical")[0] ?? null;
  const links = [];
  for (const m of html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"'#]+)["']/gi)) {
    try { const u = new URL(decode(m[1]), url); if (/^https?:$/.test(u.protocol)) { u.hash = ""; links.push(u.href); } } catch { /* not a link */ }
  }
  const imgs = (html.match(/<img\b[^>]*>/gi) ?? []).map((t) => ({ src: attr(t, "src") ?? "", width: attr(t, "width"), height: attr(t, "height"), lazy: /loading\s*=\s*["']?lazy/i.test(t), style: attr(t, "style") ?? "", cls: attr(t, "class") ?? "" }));
  return { title, description: metaOf(html, "name", "description"), robots: metaOf(html, "name", "robots") ?? "", canonical: canonical ? new URL(decode(canonical), url).href : null,
    h1: (html.match(/<h1[\s>]/gi) ?? []).length, words, links, imgs, ogImage: metaOf(html, "property", "og:image"), icons: [...linkRel(html, "icon"), ...linkRel(html, "shortcut"), ...linkRel(html, "apple-touch-icon")] };
}

async function load(net, url, { follow = 4, method = "GET", timeout = 12_000 } = {}) {
  let current = url, first = null;
  for (let hop = 0; hop <= follow; hop++) {
    let r;
    try { r = await net.fetch(current, { method, redirect: "manual", signal: AbortSignal.timeout(timeout), headers: { "user-agent": UA } }); }
    catch (e) { return { error: e.name === "TimeoutError" ? "timeout" : e.cause?.code || e.message, first, url: current }; }
    first ??= r.status;
    const loc = r.headers?.get?.("location");
    if (r.status >= 300 && r.status < 400 && loc) { current = new URL(loc, current).href; continue; }
    const type = r.headers?.get?.("content-type") || "";
    let html = "";
    if (method === "GET" && /html|xml|text\/plain/i.test(type)) { try { html = (await r.text()).slice(0, 1_500_000); } catch (e) { return { error: e.name === "TimeoutError" ? "timeout" : "read failed", first, url: current }; } }
    if (method === "GET" && !html) r.body?.cancel?.().catch?.(() => {});
    return { status: r.status, first, url: current, html, type, length: Number(r.headers?.get?.("content-length") || 0) };
  }
  return { error: "too many redirects", first, url: current };
}

async function sitemapUrls(net, domain, robotsSitemap) {
  const out = [];
  const read = async (u, depth) => {
    if (out.length >= 300) return;
    const r = await load(net, u, { timeout: 15_000 });
    if (r.status !== 200 || !r.html) return;
    const locs = [...r.html.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => decode(m[1]));
    if (/<sitemapindex/i.test(r.html)) { if (depth < 1) for (const s of locs.slice(0, 4)) await read(s, depth + 1); }
    else out.push(...locs);
  };
  await read(robotsSitemap || `https://${domain}/sitemap.xml`, 0);
  return [...new Set(out)].slice(0, 300);
}

// Nigerian phone numbers in text or tel: links, as 234XXXXXXXXXX (13 digits).
export function phonesIn(s) {
  const out = new Set();
  for (const m of String(s).matchAll(/(?:\+?234[\s-]?|\b0)([789][01]\d)[\s-]?(\d{3})[\s-]?(\d{4})\b/g)) out.add(`234${m[1]}${m[2]}${m[3]}`);
  for (const m of String(s).matchAll(/(?:\+?234[\s-]?|\b0)(1)[\s-]?(\d{3})[\s-]?(\d{4})\b/g)) out.add(`234${m[1]}${m[2]}${m[3]}`); // Lagos landlines (01…)
  return [...out];
}
const STATES = /\b(lagos|abuja|fct|ikeja|lekki|victoria island|ikoyi|yaba|surulere|ajah|port harcourt|rivers|kano|kaduna|ibadan|oyo|enugu|benin city|edo|abeokuta|ogun|onitsha|anambra|awka|owerri|imo|uyo|akwa ibom|calabar|cross river|jos|plateau|ilorin|kwara|warri|asaba|delta|akure|ondo|osogbo|osun|ado.ekiti|ekiti|maiduguri|borno|sokoto|zaria|bauchi|minna|niger state|lokoja|kogi|makurdi|benue|yola|adamawa|gombe|jalingo|taraba|katsina|birnin kebbi|kebbi|dutse|jigawa|damaturu|yobe|lafia|nasarawa|gusau|zamfara|abakaliki|ebonyi|umuahia|aba|abia|yenagoa|bayelsa)\b/i;
const STREET = /\b(\d+[a-z]?,?\s+[a-z0-9 .'-]{2,40}\s(street|st\.?|road|rd\.?|avenue|ave\.?|close|crescent|way|drive|lane|estate|plaza|boulevard|expressway))\b|\b(plot|block|suite|shop)\s+\d+/i;

function schemaBlocks(html) {
  const out = [];
  const walk = (x) => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === "object") { out.push(x); if (x["@graph"]) walk(x["@graph"]); } };
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) { try { walk(JSON.parse(m[1].trim())); } catch { /* bad JSON is checked elsewhere */ } }
  return out;
}

// Local SEO, for a business people can visit: only when the website shows a street address (or its schema has one).
export function localChecks(pages) {
  const html = pages.map((p) => p.html).join("\n");
  const text = textOf(html);
  const blocks = schemaBlocks(html);
  // An online company (Organization, Corporation, WebSite…) with an office address isn't a shop people visit.
  const ONLINE = /^(Organization|Corporation|OnlineBusiness|OnlineStore|WebSite|WebPage|Person|NGO|EducationalOrganization|GovernmentOrganization)$/i;
  const typesOf = (b) => [].concat(b["@type"] ?? []).map(String);
  const withAddress = blocks.find((b) => b.address && (typeof b.address === "string" || b.address.streetAddress || b.address.addressLocality) && typesOf(b).some((t) => !ONLINE.test(t)));
  const streetInText = STREET.test(text) && STATES.test(text);
  const facts = { local: Boolean(withAddress || streetInText) };
  if (!facts.local) return { issues: [], facts };
  const issues = [];
  const add = (code, severity, title, description, advice) => issues.push({ code, severity, title, description, advice });
  const telLinks = [...html.matchAll(/href\s*=\s*["']tel:([^"']+)["']/gi)].map((m) => m[1]);
  const phones = phonesIn(text + " " + telLinks.join(" "));
  const mapLink = /(google\.[a-z.]+\/maps|maps\.google\.|maps\.app\.goo\.gl|goo\.gl\/maps|g\.page\/|business\.google\.com|g\.co\/kgs|search\.google\.com\/local)/i.test(html);
  const wa = /(wa\.me\/|api\.whatsapp\.com\/send|whatsapp\.com\/(send|message)|chat\.whatsapp\.com)/i.test(html);
  Object.assign(facts, { phones: phones.length, schemaAddress: Boolean(withAddress), maps: mapLink, whatsapp: wa });
  if (!withAddress) add("local_schema_address", "low", "Google can't read your business address", "Your address is on the website, but not in the business details Google reads (LocalBusiness structured data), so Google Maps and local results may not connect the website to your location.", "Add LocalBusiness structured data with your address, phone, opening hours and a link to your Google Maps listing.");
  else {
    const tel = withAddress.telephone ?? [].concat(withAddress.contactPoint ?? []).map((c) => c?.telephone).find(Boolean);
    const missing = [!tel && "phone", !(withAddress.openingHours || withAddress.openingHoursSpecification) && "opening hours"].filter(Boolean);
    if (missing.length) add("local_schema_incomplete", "low", `Your business details for Google have no ${missing.join(" or ")}`, `Google shows ${missing.join(" and ")} in Maps and local results from these details; without ${missing.length > 1 ? "them" : "it"}, people may be told the wrong thing or nothing.`, `Add ${missing.map((m) => (m === "phone" ? "\"telephone\"" : "\"openingHours\"")).join(" and ")} to your LocalBusiness structured data.`);
    const schemaPhones = phonesIn(String(tel ?? ""));
    if (schemaPhones.length && phones.length && !schemaPhones.some((p) => phones.includes(p))) add("local_phone_mismatch", "medium", "Your phone number is different in two places", "The phone number in your business details for Google is not the one shown on the page. Google trusts a business less when its name, address and phone don't match everywhere.", "Use the same phone number on the website, in the structured data and on your Google Business Profile.");
  }
  if (!mapLink) add("local_maps_missing", "low", "No link to your Google Maps listing", "Visitors can't open your location in Google Maps from the website, and Google has no link between the website and your Business Profile.", "Add a \"Find us on Google Maps\" link or map to your Business Profile on the contact page (and in the footer).");
  if (phones.length && !telLinks.length && !wa) add("local_phone_not_tappable", "low", "Your phone number can't be tapped", "On phones, people have to copy your number by hand to call you.", "Make the number a link: <a href=\"tel:+234…\">.");
  if (!wa) add("local_whatsapp_missing", "low", "No WhatsApp button", "Most customers in Nigeria prefer to ask on WhatsApp first; without a WhatsApp link some of them leave.", "Add a WhatsApp chat link (https://wa.me/234…) near your phone number.");
  return { issues, facts };
}

async function imageChecks(net, home, homeUrl, pages) {
  const issues = [];
  const add = (code, severity, title, description, advice, evidence) => issues.push({ code, severity, title, description, advice, evidence });
  // Pictures without width and height (or a size set in CSS) make the page jump as they arrive. Hidden helper images
  // (tracking pixels, data: placeholders) don't count.
  const real = home.imgs.filter((i) => i.src && !/^data:/i.test(i.src) && !/display\s*:\s*none/i.test(i.style));
  const noSize = real.filter((i) => !(i.width && i.height) && !/(width|height|aspect-ratio)\s*:/i.test(i.style) && !/\b(w-|h-|size-|aspect-|object-)/.test(i.cls));
  if (noSize.length >= 3) add("img_no_size", "low", `${noSize.length} pictures have no size set`, "Pictures without width and height make the page jump while it loads, which Google counts against you (layout shift) and annoys visitors.", "Give each picture width and height attributes (most website builders and WordPress do this when you insert the picture properly).", { pictures: noSize.slice(0, 8).map((i) => short(new URL(i.src, homeUrl).href)) });
  // How big the pictures are: the home page's first 12.
  const heavy = [], oldFormat = [];
  const srcs = [...new Set(real.map((i) => { try { return new URL(decode(i.src), homeUrl).href; } catch { return null; } }).filter(Boolean))].slice(0, 12);
  await Promise.all(srcs.map(async (u) => {
    const r = await load(net, u, { method: "HEAD", timeout: 8000 });
    const kb = Math.round((r.length || 0) / 1024);
    if (!kb) return;
    if (kb > 500) heavy.push(`${short(r.url)} (${kb} KB)`);
    else if (kb > 150 && /image\/(jpe?g|png|gif|bmp)/i.test(r.type)) oldFormat.push(`${short(r.url)} (${kb} KB)`);
  }));
  if (heavy.length) add("img_heavy", "medium", `${heavy.length} very large picture${heavy.length > 1 ? "s" : ""} on the home page`, `Pictures over 500 KB use a lot of mobile data and slow the page: ${list(heavy, 4)}.`, "Resize each picture to the size it is shown at (rarely wider than 1600 pixels) and save it as WebP; most pictures end up under 150 KB.", { pictures: heavy });
  if (oldFormat.length >= 2) add("img_old_format", "low", `${oldFormat.length} pictures could be much smaller`, `These are JPEG or PNG files over 150 KB: ${list(oldFormat, 4)}. The same picture in WebP is usually 30 to 70% smaller.`, "Save the pictures as WebP (or turn on WebP in your image or caching plugin).", { pictures: oldFormat });
  // The share picture and the favicon.
  if (home.ogImage) {
    let ok = false;
    try { const r = await load(net, new URL(home.ogImage, homeUrl).href, { method: "HEAD", timeout: 8000 }); ok = r.status === 200 && (!r.type || /image\//i.test(r.type)); } catch { /* bad address */ }
    if (!ok) add("share_image_broken", "low", "The picture for shared links doesn't load", `Your og:image (${short(home.ogImage)}) can't be loaded, so links shared on WhatsApp, Facebook and X show no picture.`, "Point og:image at a picture that exists (1200 × 630 pixels works everywhere).", { url: home.ogImage });
  }
  let icon = home.icons.length > 0;
  if (!icon) { const r = await load(net, `${new URL(homeUrl).origin}/favicon.ico`, { method: "HEAD", follow: 2, timeout: 8000 }); icon = r.status === 200; }
  if (!icon) add("share_favicon_missing", "low", "No favicon (the little icon in the browser tab)", "Without a favicon your website shows a blank icon in browser tabs, bookmarks and Google's mobile results.", "Add a square icon (at least 48 × 48 pixels) as <link rel=\"icon\"> or favicon.ico.");
  void pages;
  return issues;
}

/**
 * crawlSite(domain, { net, homeUrl, homeHtml, robotsSitemap, max, budgetMs }) → { issues, facts }
 * homeHtml is the home page the scan already loaded (not loaded again).
 */
export async function crawlSite(domain, { net, homeUrl, homeHtml, robotsSitemap = null, max = 30, budgetMs = 25_000, concurrency = 6 } = {}) {
  const started = Date.now();
  const site = bare(new URL(homeUrl).hostname);
  const ours = (u) => { try { const x = new URL(u); return bare(x.hostname) === site && /^https?:$/.test(x.protocol) && !SKIP.test(x.pathname) && !CDN_PATH.test(x.pathname); } catch { return false; } };
  const norm = (u) => { const x = new URL(u); x.hash = ""; return x.href; };
  const home = { url: homeUrl, html: homeHtml, ...readPage(homeHtml, homeUrl), status: 200 };
  if (!robotsSitemap) { const r = await load(net, `${new URL(homeUrl).origin}/robots.txt`, { timeout: 8000 }); robotsSitemap = /^\s*sitemap:\s*(\S+)/im.exec(r.html || "")?.[1] ?? null; }
  const inSitemap = new Set((await sitemapUrls(net, domain, robotsSitemap).catch(() => [])).filter(ours).map(norm));
  const queue = [...inSitemap, ...home.links.filter(ours).map(norm)].filter((u) => u !== norm(homeUrl) && short(u) !== "/");
  const seen = new Set([norm(homeUrl)]), pages = [home], linkedFrom = new Map();
  for (const l of home.links.filter(ours).map(norm)) if (!linkedFrom.has(l)) linkedFrom.set(l, "/");
  let picked = 1;
  const next = () => { while (queue.length) { const u = queue.shift(); if (!seen.has(u)) { seen.add(u); return u; } } return null; };
  const worker = async () => {
    for (let u = null; picked < max && Date.now() - started < budgetMs && (u = next()); ) {
      picked++;
      const r = await load(net, u);
      const p = { url: u, finalUrl: r.url, status: r.status ?? null, error: r.error ?? null, first: r.first, html: "" };
      if (r.status === 200 && r.html && /html/i.test(r.type)) {
        Object.assign(p, readPage(r.html, r.url), { html: r.html });
        for (const l of p.links.filter(ours).map(norm)) { if (!linkedFrom.has(l)) linkedFrom.set(l, short(u)); if (!seen.has(l) && queue.length < 400) queue.push(l); }
      }
      pages.push(p);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));

  const issues = [];
  const add = (code, severity, title, description, advice, evidence) => issues.push({ code, severity, title, description, advice, evidence });
  // The same page with ?something on the end (a filter, a topic) counts once.
  const paths = new Set(pages.filter((p) => !new URL(p.url).search).map((p) => new URL(p.url).pathname));
  const ok = pages.filter((p) => p.status === 200 && p.html && !(p.first >= 300 && p.first < 400) && !/noindex/i.test(p.robots ?? "") && !NOT_CONTENT.test(new URL(p.url).pathname)
    && !(new URL(p.url).search && paths.has(new URL(p.url).pathname)));
  const broken = pages.filter((p) => p !== home && (p.error || p.status >= 400));
  const brokenSitemap = broken.filter((p) => inSitemap.has(p.url));
  if (brokenSitemap.length) add("sitemap_broken", brokenSitemap.length > 3 ? "high" : "medium", `${brokenSitemap.length} page${brokenSitemap.length > 1 ? "s" : ""} in your sitemap ${brokenSitemap.length > 1 ? "are" : "is"} broken`, `Google is told these pages exist, but they answer with an error: ${list(brokenSitemap.map((p) => `${short(p.url)} (${p.status ?? p.error})`))}.`, "Bring the pages back, or remove them from the sitemap (most SEO plugins do this when the page is deleted).", { pages: brokenSitemap.map((p) => ({ url: short(p.url), status: p.status ?? p.error })) });
  const brokenLinked = broken.filter((p) => !inSitemap.has(p.url) && linkedFrom.has(p.url) && linkedFrom.get(p.url) !== "/");
  if (brokenLinked.length) add("pages_links_broken", brokenLinked.length > 5 ? "high" : "medium", `${brokenLinked.length} broken link${brokenLinked.length > 1 ? "s" : ""} on your other pages`, `Links on your pages lead to errors: ${list(brokenLinked.map((p) => `${short(p.url)} (${p.status ?? p.error}, on ${linkedFrom.get(p.url)})`))}.`, "Fix each link on the page named in brackets, or bring the missing page back.", { links: brokenLinked.map((p) => ({ url: short(p.url), status: p.status ?? p.error, on: linkedFrom.get(p.url) })) });
  const redirecting = pages.filter((p) => inSitemap.has(p.url) && p.first >= 300 && p.first < 400 && p.status === 200 && norm(p.finalUrl) !== p.url);
  if (redirecting.length >= 2) add("sitemap_redirects", "low", `${redirecting.length} addresses in your sitemap redirect`, `Your sitemap lists old addresses that send visitors elsewhere, e.g. ${list(redirecting.map((p) => `${short(p.url)} → ${p.finalUrl}`), 3)}. Google wants the final address.`, "List each page's final address in the sitemap (same www or no-www, same ending slash as the page itself).", { pages: redirecting.map((p) => ({ from: p.url, to: p.finalUrl })) });
  const hidden = pages.filter((p) => inSitemap.has(p.url) && p.status === 200 && /noindex/i.test(p.robots ?? ""));
  if (hidden.length) add("pages_noindex", "medium", `${hidden.length} page${hidden.length > 1 ? "s" : ""} in your sitemap ${hidden.length > 1 ? "are" : "is"} hidden from Google`, `These pages are in your sitemap but tell Google not to show them (noindex): ${list(hidden.map((p) => short(p.url)))}. One of the two is a mistake.`, "If the pages should be on Google, remove noindex; if not, take them out of the sitemap.", { pages: hidden.map((p) => short(p.url)) });
  const elsewhere = pages.filter((p) => p !== home && inSitemap.has(p.url) && p.status === 200 && p.canonical && norm(p.canonical) !== norm(p.finalUrl ?? p.url) && norm(p.canonical) !== p.url);
  if (elsewhere.length >= 2) add("pages_canonical_other", "low", `${elsewhere.length} pages tell Google another page is the real one`, `Their canonical link points to a different address, so Google may not show them at all: ${list(elsewhere.map((p) => `${short(p.url)} → ${short(p.canonical)}`), 3)}.`, "Each page's canonical link should point to its own address unless it really is a copy.", { pages: elsewhere.map((p) => ({ url: short(p.url), canonical: p.canonical })) });
  const inner = ok.filter((p) => p !== home);
  const noTitle = inner.filter((p) => !p.title);
  if (noTitle.length) add("pages_title_missing", "medium", `${noTitle.length} page${noTitle.length > 1 ? "s have" : " has"} no title`, `Google shows a made-up name for: ${list(noTitle.map((p) => short(p.url)))}.`, "Give every page its own title: what the page is about, then your business name.", { pages: noTitle.map((p) => short(p.url)) });
  const group = (key) => { const m = new Map(); for (const p of ok) { const v = (p[key] ?? "").trim().toLowerCase(); if (v) m.set(v, [...(m.get(v) ?? []), p]); } return [...m.values()].filter((g) => g.length > 1); };
  const sameTitle = group("title");
  if (sameTitle.length) { const n = sameTitle.reduce((s, g) => s + g.length, 0); add("pages_title_duplicate", n > 6 ? "medium" : "low", `${n} pages share the same title`, `Google can't tell these pages apart, so they compete with each other: ${list(sameTitle.map((g) => `"${g[0].title.slice(0, 50)}" on ${list(g.map((p) => short(p.url)), 3)}`), 3)}.`, "Give each page a title about that page (product, service or article name first).", { groups: sameTitle.map((g) => ({ title: g[0].title, pages: g.map((p) => short(p.url)) })) }); }
  const noDesc = inner.filter((p) => !p.description);
  if (noDesc.length >= 3) add("pages_description_missing", "low", `${noDesc.length} pages have no Google description`, `Google picks random text under the link for: ${list(noDesc.map((p) => short(p.url)))}.`, "Write a 120 to 155 character description for each page (an SEO plugin like Yoast or Rank Math has a box for it).", { pages: noDesc.map((p) => short(p.url)) });
  const sameDesc = group("description");
  if (sameDesc.length) { const n = sameDesc.reduce((s, g) => s + g.length, 0); add("pages_description_duplicate", "low", `${n} pages share the same Google description`, `The same text shows under different results: ${list(sameDesc.map((g) => list(g.map((p) => short(p.url)), 3)), 2)}.`, "Write a different description for each page.", { groups: sameDesc.map((g) => g.map((p) => short(p.url))) }); }
  const noH1 = inner.filter((p) => p.h1 === 0);
  if (noH1.length >= 2) add("pages_h1_missing", "low", `${noH1.length} pages have no main heading`, `No h1 on: ${list(noH1.map((p) => short(p.url)))}. Google uses it to understand what each page is about.`, "Give each page one main heading (h1) saying what it is about.", { pages: noH1.map((p) => short(p.url)) });
  const thin = inner.filter((p) => p.words < 120 && !/\/(contact|about|faq|privacy|terms|cookie|refund|thank)/i.test(new URL(p.url).pathname));
  if (thin.length >= 3) add("pages_thin", "low", `${thin.length} pages have very little text`, `Under 120 words on: ${list(thin.map((p) => `${short(p.url)} (${p.words})`))}. Google rarely shows pages with almost nothing to read.`, "Add useful text (what it is, who it's for, price or how to order, common questions), or join thin pages together.", { pages: thin.map((p) => ({ url: short(p.url), words: p.words })) });

  const local = localChecks(pages.filter((p) => p.html && (p === home || /contact|about|location|find-us|visit/i.test(p.url))));
  const images = await imageChecks(net, home, homeUrl, pages).catch(() => []);
  return {
    issues: [...issues, ...local.issues, ...images],
    facts: { pages: pages.length, sitemap: inSitemap.size, broken: broken.length, local: local.facts, ms: Date.now() - started },
  };
}
