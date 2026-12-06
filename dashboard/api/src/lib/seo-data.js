// SEO engine upgrade (migration 061):
//  1. Who reads the website: every visit from a search engine or AI assistant (Google, Bing, Yandex, Baidu, Apple,
//     Naver, ChatGPT, Perplexity, Claude, Meta AI…) counted per day, so the owner sees which ones know the site.
//  2. What people really searched: Google Search Console (service-account key) and Bing Webmaster Tools (API key)
//     queries with clicks, impressions and average position, refreshed daily.
//  3. Phrases close to page 1 (shown, but not yet in the top results) become search phrases the AI writes for.
//  4. Price guard: a live guide quoting a price that is no longer on the price list is rewritten from today's prices
//     by itself (kept as it is, with a note and a Telegram message, if the rewrite still isn't right).
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { addKeywords, clip, composeArticle, indexNow, siteFacts, unknownPrices } from "./seo-engine.js";

// [pattern, name, what it powers]. First match wins, so the specific ones come first.
export const BOTS = [
  [/OAI-SearchBot/i, "OAI-SearchBot", "ChatGPT search"],
  [/ChatGPT-User/i, "ChatGPT-User", "ChatGPT answering a user's question"],
  [/GPTBot/i, "GPTBot", "OpenAI (ChatGPT's knowledge)"],
  [/Perplexity-User/i, "Perplexity-User", "Perplexity answering a user's question"],
  [/PerplexityBot/i, "PerplexityBot", "Perplexity AI search"],
  [/Claude-User/i, "Claude-User", "Claude answering a user's question"],
  [/Claude-SearchBot/i, "Claude-SearchBot", "Claude search"],
  [/ClaudeBot/i, "ClaudeBot", "Anthropic Claude"],
  [/Google-InspectionTool/i, "Google-InspectionTool", "Google Search Console test"],
  [/Google-Extended/i, "Google-Extended", "Google Gemini"],
  [/GoogleOther/i, "GoogleOther", "Google (research and products)"],
  [/Googlebot-Image/i, "Googlebot-Image", "Google Images"],
  [/Googlebot/i, "Googlebot", "Google Search, Maps, Gemini and AI Overviews"],
  [/AdsBot-Google/i, "AdsBot-Google", "Google Ads"],
  [/bingbot|BingPreview/i, "Bingbot", "Bing, Microsoft Copilot, ChatGPT search, DuckDuckGo, Yahoo and Ecosia"],
  [/YandexBot|YandexImages|YandexMobileBot/i, "YandexBot", "Yandex (Russia, Turkey, Central Asia)"],
  [/Baiduspider/i, "Baiduspider", "Baidu (China)"],
  [/DuckDuckBot|DuckAssistBot/i, "DuckDuckBot", "DuckDuckGo"],
  [/Applebot/i, "Applebot", "Apple Siri, Spotlight and Safari"],
  [/PetalBot/i, "PetalBot", "Huawei Petal Search"],
  [/Yeti\//i, "Yeti", "Naver (Korea)"],
  [/SeznamBot/i, "SeznamBot", "Seznam (Czechia)"],
  [/Sogou/i, "Sogou", "Sogou (China)"],
  [/MojeekBot/i, "MojeekBot", "Mojeek"],
  [/YepBot/i, "YepBot", "Yep search"],
  [/Amazonbot/i, "Amazonbot", "Amazon Alexa"],
  [/meta-externalagent|meta-externalfetcher/i, "Meta AI", "Meta AI (Facebook, Instagram, WhatsApp)"],
  [/facebookexternalhit|facebookcatalog/i, "Facebook", "Facebook link previews (someone shared a link)"],
  [/WhatsApp\//i, "WhatsApp", "WhatsApp link previews (someone shared a link)"],
  [/TelegramBot/i, "Telegram", "Telegram link previews"],
  [/Twitterbot/i, "X (Twitter)", "X link previews"],
  [/LinkedInBot/i, "LinkedIn", "LinkedIn link previews"],
  [/Bytespider/i, "Bytespider", "ByteDance (TikTok)"],
  [/CCBot/i, "CCBot", "Common Crawl (used to train many AIs)"],
];
export const botOf = (ua) => BOTS.find(([re]) => re.test(String(ua ?? ""))) ?? null;

export async function recordCrawl(db, ua, path) {
  const b = botOf(ua);
  if (!b) return null;
  await db.query(`INSERT INTO seo_crawls (day, bot, hits, last_path, last_at) VALUES (current_date, $1, 1, $2, now())
    ON CONFLICT (day, bot) DO UPDATE SET hits = seo_crawls.hits + 1, last_path = EXCLUDED.last_path, last_at = now()`, [b[1], clip(path, 200)]);
  return b[1];
}

export async function crawlSummary(db, days = 30) {
  const { rows } = await db.query(`SELECT bot, sum(hits)::int AS hits, max(last_at) AS last_at,
      (array_agg(last_path ORDER BY last_at DESC))[1] AS last_path,
      sum(hits) FILTER (WHERE day > current_date - 7)::int AS week
    FROM seo_crawls WHERE day > current_date - $1::int GROUP BY bot ORDER BY sum(hits) DESC`, [days]);
  return rows.map((r) => ({ ...r, what: BOTS.find((b) => b[1] === r.bot)?.[2] ?? "", week: r.week ?? 0 }));
}

// The world's search engines and AI assistants, and how the website reaches each one.
export const ENGINES = [
  { name: "Google", share: "about 9 in 10 searches worldwide", how: "Sitemap + Google Search Console", bots: ["Googlebot"] },
  { name: "Bing", share: "also feeds Copilot, ChatGPT search, DuckDuckGo, Yahoo and Ecosia", how: "IndexNow (every new page at once) + Bing Webmaster Tools", bots: ["Bingbot"] },
  { name: "ChatGPT", share: "the biggest AI assistant", how: "Bing's index + its own crawlers, allowed in robots.txt, llms.txt", bots: ["OAI-SearchBot", "ChatGPT-User", "GPTBot"] },
  { name: "Gemini and Google AI Overviews", share: "answers at the top of Google", how: "Google's index (Googlebot)", bots: ["Googlebot", "Google-Extended"] },
  { name: "Microsoft Copilot", share: "built into Windows and Edge", how: "Bing's index", bots: ["Bingbot"] },
  { name: "Perplexity", share: "AI search", how: "Its own crawler, allowed in robots.txt", bots: ["PerplexityBot", "Perplexity-User"] },
  { name: "Claude", share: "AI assistant", how: "Its own crawler, allowed in robots.txt", bots: ["ClaudeBot", "Claude-SearchBot", "Claude-User"] },
  { name: "Yandex", share: "Russia, Turkey, Central Asia", how: "IndexNow", bots: ["YandexBot"] },
  { name: "Apple (Siri, Spotlight, Safari)", share: "every iPhone", how: "Applebot, allowed in robots.txt", bots: ["Applebot"] },
  { name: "DuckDuckGo, Yahoo, Ecosia", share: "private and green search", how: "Bing's index", bots: ["Bingbot", "DuckDuckBot"] },
  { name: "Naver, Seznam, Yep", share: "Korea, Czechia, independent", how: "IndexNow", bots: ["Yeti", "SeznamBot", "YepBot"] },
  { name: "Meta AI", share: "inside Facebook, Instagram and WhatsApp", how: "Its own crawler", bots: ["Meta AI"] },
  { name: "Baidu", share: "China only", how: "Not targeted: needs a Chinese licence and hosting", bots: ["Baiduspider"] },
];

// ---- Google Search Console (service account) ----
const b64url = (b) => Buffer.from(b).toString("base64url");
export async function googleToken(key, { fetchImpl = fetch, scope = "https://www.googleapis.com/auth/webmasters" } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: key.client_email, scope, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const sig = crypto.sign("RSA-SHA256", Buffer.from(`${head}.${claims}`), key.private_key).toString("base64url");
  const res = await fetchImpl("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claims}.${sig}` }), signal: AbortSignal.timeout(20000) });
  const j = await res.json().catch(() => ({}));
  if (!j.access_token) throw new Error(`Google sign-in failed: ${j.error_description || j.error || res.status}`);
  return j.access_token;
}

async function loadGoogleKey(cfg) {
  const file = cfg.seoData?.googleKeyFile;
  if (!file) return null;
  try { const k = JSON.parse(await fs.readFile(file, "utf8")); return k.client_email && k.private_key ? k : null; } catch { return null; }
}

const day = (d) => d.toISOString().slice(0, 10);
export async function googleQueries(ctx, base) {
  const key = ctx.seoGoogleKey ?? (await loadGoogleKey(ctx.cfg));
  if (!key) return { connected: false, reason: "no key" };
  const f = ctx.seoFetch ?? fetch;
  const token = await googleToken(key, { fetchImpl: f });
  const auth = { authorization: `Bearer ${token}` };
  const host = new URL(base).host.replace(/^www\./, "");
  const sites = (await (await f("https://www.googleapis.com/webmasters/v3/sites", { headers: auth, signal: AbortSignal.timeout(20000) })).json().catch(() => ({}))).siteEntry ?? [];
  const site = sites.find((s) => s.siteUrl === `sc-domain:${host}`) ?? sites.find((s) => { try { return new URL(s.siteUrl).host.replace(/^www\./, "") === host; } catch { return false; } });
  if (!site) return { connected: false, reason: `add ${key.client_email} as a user of ${host} in Search Console`, email: key.client_email };
  const enc = encodeURIComponent(site.siteUrl);
  // Tell Google about the sitemap (needs a "Full" user; ignored when only "Restricted").
  await f(`https://www.googleapis.com/webmasters/v3/sites/${enc}/sitemaps/${encodeURIComponent(`${base}/sitemap.xml`)}`, { method: "PUT", headers: auth, signal: AbortSignal.timeout(20000) }).catch(() => {});
  const end = new Date(Date.now() - 2 * 86_400_000), start = new Date(end.getTime() - 27 * 86_400_000);
  const res = await f(`https://www.googleapis.com/webmasters/v3/sites/${enc}/searchAnalytics/query`, { method: "POST", headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ startDate: day(start), endDate: day(end), dimensions: ["query", "page"], rowLimit: 2000 }), signal: AbortSignal.timeout(30000) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Search Console: ${j.error?.message || res.status}`);
  const by = new Map();
  for (const r of j.rows ?? []) {
    const [q, page] = r.keys;
    const x = by.get(q) ?? { query: q, clicks: 0, impressions: 0, posSum: 0, page: null, best: -1 };
    x.clicks += r.clicks; x.impressions += r.impressions; x.posSum += r.position * r.impressions;
    if (r.impressions > x.best) { x.best = r.impressions; try { x.page = new URL(page).pathname; } catch { x.page = null; } }
    by.set(q, x);
  }
  return { connected: true, site: site.siteUrl, email: key.client_email, rows: [...by.values()].map((x) => ({ query: x.query, clicks: x.clicks, impressions: x.impressions, position: x.impressions ? x.posSum / x.impressions : null, page: x.page })) };
}

// ---- Bing Webmaster Tools (API key) ----
export async function bingQueries(ctx, base) {
  const key = ctx.cfg.seoData?.bingKey;
  if (!key) return { connected: false, reason: "no key" };
  const f = ctx.seoFetch ?? fetch;
  const api = (m, q = "") => f(`https://ssl.bing.com/webmaster/api.svc/json/${m}?apikey=${encodeURIComponent(key)}${q}`, { signal: AbortSignal.timeout(30000) }).then(async (r) => {
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Bing Webmaster: ${j.Message || j.ErrorCode || r.status}`);
    return j.d ?? [];
  });
  const host = new URL(base).host.replace(/^www\./, "");
  const sites = await api("GetUserSites");
  const site = sites.find((s) => { try { return new URL(s.Url).host.replace(/^www\./, "") === host; } catch { return false; } });
  if (!site) return { connected: false, reason: `add ${host} in Bing Webmaster Tools` };
  const since = Date.now() - 28 * 86_400_000;
  const by = new Map();
  for (const r of await api("GetQueryStats", `&siteUrl=${encodeURIComponent(site.Url)}`)) {
    const t = Number(/\d+/.exec(String(r.Date))?.[0] ?? 0);
    if (t && t < since) continue;
    const x = by.get(r.Query) ?? { query: r.Query, clicks: 0, impressions: 0, posSum: 0 };
    x.clicks += r.Clicks ?? 0; x.impressions += r.Impressions ?? 0; x.posSum += (r.AvgImpressionPosition ?? 0) * (r.Impressions ?? 0);
    by.set(r.Query, x);
  }
  return { connected: true, site: site.Url, rows: [...by.values()].map((x) => ({ query: x.query, clicks: x.clicks, impressions: x.impressions, position: x.impressions ? x.posSum / x.impressions : null, page: null })) };
}

// Pulls both, stores them, and turns phrases close to page 1 into phrases the AI writes for.
export async function syncSearchData(ctx) {
  const { db } = ctx;
  const base = String(ctx.cfg.portalUrl ?? "").replace(/\/$/, "");
  const out = {};
  for (const [engine, fn] of [["google", googleQueries], ["bing", bingQueries]]) {
    try {
      const r = await fn(ctx, base);
      out[engine] = { connected: r.connected, reason: r.reason ?? null, site: r.site ?? null, email: r.email ?? null, queries: r.rows?.length ?? 0, at: new Date().toISOString() };
      if (!r.connected) continue;
      await db.query("DELETE FROM seo_search WHERE engine = $1", [engine]);
      for (const x of r.rows.slice(0, 2000)) {
        await db.query("INSERT INTO seo_search (engine, query, clicks, impressions, position, page) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (engine, query) DO NOTHING",
          [engine, clip(x.query, 200), Math.round(x.clicks), Math.round(x.impressions), x.position == null ? null : Math.round(x.position * 100) / 100, x.page]);
      }
    } catch (e) { out[engine] = { connected: false, error: clip(e.message, 200), at: new Date().toISOString() }; }
  }
  out.added = await addStrikingPhrases(ctx).catch(() => 0);
  return out;
}

// Shown in results but not yet near the top (position 4–30), seen by enough people, not about our own name.
export async function addStrikingPhrases(ctx, max = 10) {
  const { rows } = await ctx.db.query(`SELECT query, max(page) AS page, sum(impressions)::int AS impressions FROM seo_search
    WHERE position BETWEEN 4 AND 30 AND query !~* 'royalman' AND length(query) >= 8
      AND NOT EXISTS (SELECT 1 FROM seo_keywords k WHERE lower(k.keyword) = lower(seo_search.query))
    GROUP BY query HAVING sum(impressions) >= 10 ORDER BY sum(impressions) DESC LIMIT $1`, [max]);
  return addKeywords(ctx.db, rows.map((r) => ({ keyword: r.query, page: r.page })), "search");
}

// ---- Price guard ----
export async function priceGuard(ctx) {
  const { db } = ctx;
  const facts = await siteFacts(ctx);
  const { rows } = await db.query("SELECT * FROM seo_articles WHERE client_id IS NULL AND status = 'published' ORDER BY published_at");
  const out = { checked: rows.length, refreshed: [], flagged: [] };
  for (const art of rows) {
    const wrong = unknownPrices([art.title, art.description, art.body, ...(art.faq ?? []).map((f) => f.a)].join("\n"), facts.prices).filter((p) => !(art.accepted_prices ?? []).includes(p));
    if (!wrong.length) continue;
    try {
      const r = await composeArticle(ctx, art.keyword ?? art.title, art.page, { exceptSlug: art.slug });
      if (r.note) throw new Error(r.note);
      await db.query("UPDATE seo_articles SET title = $2, description = $3, body = $4, faq = $5, note = NULL, accepted_prices = '{}', updated_at = now() WHERE id = $1",
        [art.id, r.a.title, r.a.description, r.body, JSON.stringify(r.faq)]);
      await indexNow(ctx, [`/blog/${art.slug}`]).catch(() => {});
      out.refreshed.push(art.slug);
    } catch (e) {
      const note = `Old price on the page: ${wrong.slice(0, 3).join(", ")} — the automatic rewrite didn't pass (${clip(e.message, 120)})`;
      if (art.note !== note) {
        await db.query("UPDATE seo_articles SET note = $2 WHERE id = $1", [art.id, note]);
        await ctx.automation?.notify?.(`🟡 SEO: the guide "${art.title}" quotes ${wrong.slice(0, 3).join(", ")}, which is no longer on your price list, and the AI couldn't rewrite it. Fix or hide it in Admin → SEO engine.`)?.catch?.(() => {});
      }
      out.flagged.push(art.slug);
    }
  }
  return out;
}
