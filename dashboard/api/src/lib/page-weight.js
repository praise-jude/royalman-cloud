// "Loads fast on 3G" score for a hosting website (migration 044): the home page and everything it loads from the
// same site (images, scripts, styles, icons), weighed for real, then timed on a typical Nigerian 3G connection.
// Only the customer's own hosting domain is fetched, and only files on that same host.
import zlib from "node:zlib";

export const THREE_G ={ bitsPerSec: 1_600_000, rttMs: 300, parallel: 6 };
export const GRADES = [
  ["A", 1_000_000, "Fast on 3G"],
  ["B", 2_500_000, "OK on 3G"],
  ["C", 5_000_000, "Slow on 3G"],
  ["D", Infinity, "Very slow on 3G"],
];
const MAX_FILES = 80, MAX_BYTES = 30_000_000;
const PHONE_PX = 1080; // a 412 px-wide phone screen at 2.6× pixel density

// Same-host resources named in the HTML.
export function resources(html, pageUrl) {
  const base = new URL(pageUrl), out = new Set();
  const add = (raw) => {
    if (!raw || /^(data|blob|javascript|mailto|tel):/i.test(raw.trim())) return;
    // Addresses inside HTML attributes are entity-encoded (Next.js writes /_next/image?url=…&amp;w=…).
    const decoded = raw.trim().replace(/&amp;/gi, "&").replace(/&#0*38;/g, "&").replace(/&#x0*26;/gi, "&");
    try { const u = new URL(decoded, base); if (u.host === base.host && /^https?:$/.test(u.protocol)) { u.hash = ""; out.add(u.href); } } catch { /* not a URL */ }
  };
  // An image offered in several sizes (srcset) is weighed at the copy a typical phone downloads, not the src
  // fallback (Next.js puts its largest, 3840 px, copy there although no phone ever loads it).
  const pick = (srcset) => {
    const c = srcset.split(/,\s+(?=\S)/).map((s) => s.trim().split(/\s+/)).filter((p) => p[0]).map(([u, d = "1x"]) => ({ u, w: /w$/.test(d) ? parseFloat(d) : null, x: /x$/.test(d) ? parseFloat(d) : null }));
    if (!c.length) return null;
    if (c.every((p) => p.w)) { c.sort((a, b) => a.w - b.w); return (c.find((p) => p.w >= PHONE_PX) ?? c.at(-1)).u; }
    c.sort((a, b) => (a.x ?? 1) - (b.x ?? 1)); return ([...c].reverse().find((p) => (p.x ?? 1) <= 2) ?? c[0]).u;
  };
  for (const m of html.matchAll(/<(?:img|script|source|video|audio|iframe)\b[^>]*>/gi)) {
    const tag = m[0], srcset = /\ssrcset\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (srcset) { add(pick(srcset)); continue; }
    add(/\s(?:src|poster)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]);
  }
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (/rel\s*=\s*["'][^"']*(stylesheet|icon|preload|modulepreload)[^"']*["']/i.test(tag)) add(/href\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]);
  }
  for (const m of html.matchAll(/url\(\s*["']?([^"')]+\.(?:png|jpe?g|webp|avif|gif|svg|woff2?))["']?\s*\)/gi)) add(m[1]);
  return [...out].slice(0, MAX_FILES);
}

export function grade(bytes, requests) {
  const seconds = (bytes * 8) / THREE_G.bitsPerSec + (THREE_G.rttMs / 1000) * (1 + Math.ceil(requests / THREE_G.parallel));
  const [letter, , label] = GRADES.find(([, max]) => bytes <= max);
  return { grade: letter, label, seconds: Math.round(seconds * 10) / 10 };
}

async function size(fetchImpl, url) {
  const r = await fetchImpl(url, { redirect: "follow", signal: AbortSignal.timeout(15000), headers: { "user-agent": "Royalman 3G check", "accept-encoding": "gzip, br" } });
  if (!r.ok) return { bytes: 0, status: r.status, type: r.headers.get("content-type") || "" };
  const len = Number(r.headers.get("content-length"));
  if (len > 0) { r.body?.cancel?.().catch?.(() => {}); return { bytes: len, status: r.status, type: r.headers.get("content-type") || "" }; }
  const buf = Buffer.from(await r.arrayBuffer());
  return { bytes: wireSize(r, buf), status: r.status, type: r.headers.get("content-type") || "" };
}

// fetch hands back the unpacked body; a file the server sent compressed (gzip/br) is weighed at about what travelled
// (the same body gzipped again), not at its unpacked size — otherwise JavaScript and pages look ~3× heavier than they are.
function wireSize(res, buf) {
  return /gzip|br|deflate|zstd/i.test(res.headers.get("content-encoding") || "") ? zlib.gzipSync(buf, { level: 6 }).length : buf.length;
}

// Weighs https://<domain>/ — returns the score, the heaviest files and tips.
export async function measure(domain, { fetchImpl = fetch } = {}) {
  const url = `https://${domain}/`;
  const page = await fetchImpl(url, { redirect: "follow", signal: AbortSignal.timeout(20000), headers: { "user-agent": "Royalman 3G check", "accept-encoding": "gzip, br" } });
  const html = (await page.text()).slice(0, 5_000_000);
  const files = [{ url, bytes: wireSize(page, Buffer.from(html)), type: "text/html" }];
  let total = files[0].bytes;
  // Six files at a time, within 30 seconds (one by one, a big government page took over a minute).
  const list = resources(html, page.url || url), until = Date.now() + 30_000;
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(6, list.length) }, async () => {
    while (next < list.length && total <= MAX_BYTES && Date.now() < until) {
      const u = list[next++];
      try { const s = await size(fetchImpl, u); files.push({ url: u, bytes: s.bytes, type: s.type }); total += s.bytes; } catch { /* skipped */ }
    }
  }));
  const images = files.filter((f) => /^image\//.test(f.type) || /\.(png|jpe?g|webp|avif|gif)(\?|$)/i.test(f.url));
  const imageBytes = images.reduce((n, f) => n + f.bytes, 0);
  const tips = [];
  const big = images.filter((f) => f.bytes > 300_000);
  if (big.length) tips.push(`${big.length} image${big.length > 1 ? "s are" : " is"} over 300 KB — shrink ${big.length > 1 ? "them" : "it"} (deploys from GitHub do it by itself; or press Shrink images)`);
  if (imageBytes > total * 0.6 && total > 1_000_000) tips.push("Most of the page is images — use smaller pictures, or JPG/WebP instead of PNG photos");
  const js = files.filter((f) => /javascript/.test(f.type) || /\.m?js(\?|$)/.test(f.url)).reduce((n, f) => n + f.bytes, 0);
  if (js > 700_000) tips.push(`${Math.round(js / 1000)} KB of JavaScript — remove unused libraries or load them later`);
  if (files.length > 50) tips.push(`${files.length} files on one page — combine or remove some`);
  return { ...grade(total, files.length), bytes: total, requests: files.length, imageBytes,
    heaviest: files.slice().sort((a, b) => b.bytes - a.bytes).slice(0, 5).map((f) => ({ path: new URL(f.url).pathname, bytes: f.bytes })), tips, at: new Date().toISOString() };
}
