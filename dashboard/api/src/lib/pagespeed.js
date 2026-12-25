// Core Web Vitals from Google PageSpeed Insights, for the Website Report's Speed area. Google's own servers load the
// page (so nothing here reaches the customer's server from ours). Two kinds of numbers, never mixed up:
//  - field: what real Chrome visitors measured over the last 28 days (Chrome UX Report), when Google has enough visits;
//  - lab: one test load on a simulated mid-range phone on a slow 4G connection.
// Only measured numbers are returned; a metric Google didn't give is left out, never guessed.

const GOOD = { lcp: 2500, inp: 200, cls: 0.1 }, POOR = { lcp: 4000, inp: 500, cls: 0.25 };
export const rate = (metric, v) => (v == null ? null : v <= GOOD[metric] ? "good" : v <= POOR[metric] ? "needs improvement" : "poor");

export function parsePageSpeed(j) {
  const lh = j?.lighthouseResult, audits = lh?.audits ?? {};
  const num = (id) => (Number.isFinite(audits[id]?.numericValue) ? audits[id].numericValue : null);
  const perf = lh?.categories?.performance?.score;
  const lab = {
    score: Number.isFinite(perf) ? Math.round(perf * 100) : null,
    lcp: num("largest-contentful-paint"), cls: num("cumulative-layout-shift"), tbt: num("total-blocking-time"),
    fcp: num("first-contentful-paint"), ttfb: num("server-response-time"),
  };
  const m = j?.loadingExperience?.metrics ?? {};
  const pct = (k) => (Number.isFinite(m[k]?.percentile) ? m[k].percentile : null);
  const fieldRaw = { lcp: pct("LARGEST_CONTENTFUL_PAINT_MS"), inp: pct("INTERACTION_TO_NEXT_PAINT"), cls: pct("CUMULATIVE_LAYOUT_SHIFT_SCORE") };
  if (fieldRaw.cls != null) fieldRaw.cls = fieldRaw.cls / 100; // Google sends CLS × 100
  // Field data only counts when it is about this page or this website (not a guess from elsewhere).
  const field = Object.values(fieldRaw).some((v) => v != null) && j?.loadingExperience?.id ? fieldRaw : null;
  const has = lab.score != null || field;
  if (!has) return null;
  return {
    field: field ? { ...field, passed: j.loadingExperience.overall_category ? j.loadingExperience.overall_category === "FAST" : null } : null,
    lab: lab.score != null ? lab : null,
  };
}

// Problems from the measured numbers only, in the report's issue format.
export function vitalsIssues(v) {
  const out = [];
  if (!v) return out;
  const src = v.field ? "Real visitors" : "A test load on a phone";
  const lcp = v.field?.lcp ?? v.lab?.lcp, cls = v.field?.cls ?? v.lab?.cls, inp = v.field?.inp;
  const add = (code, severity, title, description, advice) => out.push({ code, severity, level: severity === "high" ? "critical" : "important", area: "Speed", title, description, advice });
  if (rate("lcp", lcp) === "poor") add("cwv_lcp_poor", "high", "The main content takes too long to appear", `${src}: the largest part of the page appeared after ${(lcp / 1000).toFixed(1)} seconds (Google wants under 2.5).`, "Make the top picture smaller (WebP, right size), load it first, and cut slow scripts and fonts before it.");
  else if (rate("lcp", lcp) === "needs improvement") add("cwv_lcp_slow", "medium", "The main content is a little slow to appear", `${src}: ${(lcp / 1000).toFixed(1)} seconds for the largest part of the page (Google wants under 2.5).`, "Compress the top picture and load it first; use caching.");
  if (rate("cls", cls) === "poor" || rate("cls", cls) === "needs improvement") add("cwv_cls", rate("cls", cls) === "poor" ? "high" : "medium", "The page jumps while it loads", `${src}: layout shift ${cls.toFixed(2)} (Google wants under 0.1). Buttons move as pictures and adverts load, so people tap the wrong thing.`, "Give pictures, videos and adverts a fixed width and height, and don't add banners above content after it loads.");
  if (rate("inp", inp) === "poor" || rate("inp", inp) === "needs improvement") add("cwv_inp", rate("inp", inp) === "poor" ? "high" : "medium", "The page is slow to respond to taps", `Real visitors: ${Math.round(inp)} ms from a tap to the page reacting (Google wants under 200).`, "Cut heavy JavaScript (chat widgets, trackers, sliders) or load it later.");
  return out;
}

// The site's own address after its redirects (wealthorabet.com -> www.wealthorabet.com), so Google tests the page people
// and Google actually land on, not the extra redirect hop. Only a www/non-www move on the same site is followed.
export async function finalAddress(domain, fetchImpl) {
  try {
    const r = await fetchImpl(`https://${domain}/`, { method: "GET", signal: AbortSignal.timeout(15_000), headers: { "user-agent": "Royalman speed check" } });
    r.body?.cancel?.().catch?.(() => {});
    const u = new URL(r.url || `https://${domain}/`), bare = (h) => h.replace(/^www\./, "");
    if (u.protocol === "https:" && bare(u.hostname) === bare(domain)) return `https://${u.hostname}/`;
  } catch { /* fall back to the typed address */ }
  return `https://${domain}/`;
}

// Google's phone test varies by up to about a second from one run to the next (a simulated slow phone on shared
// servers). One unlucky run must not mark a fast website slow, so two run at once and the better one counts.
export async function pageSpeed(domain, { key = "", fetchImpl = fetch, timeoutMs = 90_000, url = `https://${domain}/`, runs = 2 } = {}) {
  const once = async () => {
    const u = new URL("https://www.googleapis.com/pagespeedonline/v5/runPagespeed");
    u.searchParams.set("url", url);
    u.searchParams.set("strategy", "mobile");
    u.searchParams.set("category", "performance");
    if (key) u.searchParams.set("key", key);
    const r = await fetchImpl(u, { signal: AbortSignal.timeout(timeoutMs) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Google PageSpeed: ${j?.error?.message?.slice(0, 120) || r.status}`);
    return parsePageSpeed(j);
  };
  const all = await Promise.allSettled(Array.from({ length: Math.max(1, runs) }, once));
  const ok = all.filter((x) => x.status === "fulfilled" && x.value).map((x) => x.value);
  if (!ok.length) { const bad = all.find((x) => x.status === "rejected"); if (bad) throw bad.reason; return null; }
  const rank = (v) => (v.lab ? v.lab.score * 1e6 - (v.lab.lcp ?? 0) : -1e9);
  const best = ok.reduce((a, b) => (rank(b) > rank(a) ? b : a));
  return { ...best, field: best.field ?? ok.find((v) => v.field)?.field ?? null, url };
}
