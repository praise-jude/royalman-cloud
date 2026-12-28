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
import { z } from "zod";
import { addKeywords, aiOf, clip, composeArticle, indexNow, siteFacts, unknownPrices } from "./seo-engine.js";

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
  const post = (m, body) => f(`https://ssl.bing.com/webmaster/api.svc/json/${m}?apikey=${encodeURIComponent(key)}`, { method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) })
    .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`Bing Webmaster: ${j.Message || j.ErrorCode || r.status}`); return j.d; });
  const match = (list) => list.find((s) => { try { return new URL(s.Url).host.replace(/^www\./, "") === host; } catch { return false; } });
  const sites = await api("GetUserSites");
  let site = match(sites);
  // A website not in Bing yet is added and verified by itself, once it serves BingSiteAuth.xml with our code.
  if (!site || !site.IsVerified) {
    const code = sites.find((x) => x.AuthenticationCode)?.AuthenticationCode;
    const url = `${base}/`;
    if (!site) await post("AddSite", { siteUrl: url }).catch(() => {});
    const ok = await post("VerifySite", { siteUrl: site?.Url ?? url }).catch(() => false);
    if (!ok) return { connected: false, reason: code ? `put a file at ${base}/BingSiteAuth.xml containing <users><user>${code}</user></users>` : `add ${host} in Bing Webmaster Tools` };
    await post("SubmitFeed", { siteUrl: site?.Url ?? url, feedUrl: `${base}/sitemap.xml` }).catch(() => {});
    site = match(await api("GetUserSites")) ?? { Url: url };
  }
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
// royalmancloud.com is stored as site '' and the owner's other websites (Admin → SEO engine → Your websites) by
// their address, e.g. https://wealthorabet.com.
export async function syncSearchData(ctx) {
  const { db } = ctx;
  const main = String(ctx.cfg.portalUrl ?? "").replace(/\/$/, "");
  const { seoSettings, DEFAULT_SITES } = await import("./seo-engine.js");
  const others = ((await seoSettings(db)).sites ?? DEFAULT_SITES).map((x) => x.url.replace(/\/$/, ""));
  const out = { sites: {} };
  for (const [key, base] of [["", main], ...others.map((u) => [u, u])]) {
    for (const [engine, fn] of [["google", googleQueries], ["bing", bingQueries]]) {
      let st;
      try {
        const r = await fn(ctx, base);
        st = { connected: r.connected, reason: r.reason ?? null, site: r.site ?? null, email: r.email ?? null, queries: r.rows?.length ?? 0, at: new Date().toISOString() };
        if (r.connected) {
          await db.query("DELETE FROM seo_search WHERE engine = $1 AND site = $2", [engine, key]);
          for (const x of r.rows.slice(0, 2000)) {
            await db.query("INSERT INTO seo_search (engine, site, query, clicks, impressions, position, page) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (engine, site, query) DO NOTHING",
              [engine, key, clip(x.query, 200), Math.round(x.clicks), Math.round(x.impressions), x.position == null ? null : Math.round(x.position * 100) / 100, x.page]);
          }
        }
      } catch (e) { st = { connected: false, error: clip(e.message, 200), at: new Date().toISOString() }; }
      if (key === "") out[engine] = st; else (out.sites[key] ??= {})[engine] = st;
    }
  }
  out.added = await addStrikingPhrases(ctx).catch(() => 0);
  return out;
}

// Shown in results but not yet near the top (position 4–30), seen by enough people, not about our own name.
export async function addStrikingPhrases(ctx, max = 10) {
  const { rows } = await ctx.db.query(`SELECT query, max(page) AS page, sum(impressions)::int AS impressions FROM seo_search
    WHERE site = '' AND position BETWEEN 4 AND 30 AND query !~* 'royalman' AND length(query) >= 8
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
    // The team's tutorials are never rewritten by the AI: the price is flagged for the team to correct.
    if (art.written_by === "team") {
      const note = `Old price in the tutorial: ${wrong.slice(0, 3).join(", ")}. Correct it in src/content/tutorials.js.`;
      if (art.note !== note) {
        await db.query("UPDATE seo_articles SET note = $2 WHERE id = $1", [art.id, note]);
        await ctx.automation?.notify?.(`🟡 SEO: the tutorial "${art.title}" quotes ${wrong.slice(0, 3).join(", ")}, which is no longer on your price list.`)?.catch?.(() => {});
      }
      out.flagged.push(art.slug);
      continue;
    }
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

// ---- Title doctor: shown on page 1 of Google but rarely clicked → a better title and description ----
const TITLE_SYSTEM = `You improve the Google title and description of a helpful guide so more people click it. Keep it truthful: say only what the guide already says, no new prices, promises, numbers or claims. The title must contain the main search phrase, be under 60 characters, and make the benefit clear. The description is 120 to 155 characters and says what the reader gets.
Reply with JSON only: {"title": "...", "description": "..."}`;
export async function tuneTitles(ctx, { max = 2 } = {}) {
  const { db } = ctx;
  const { rows } = await db.query(`SELECT a.id, a.slug, a.title, a.description, sum(s.impressions)::int AS shown, sum(s.clicks)::int AS clicks,
      (array_agg(s.query ORDER BY s.impressions DESC))[1:5] AS queries
    FROM seo_articles a JOIN seo_search s ON s.engine = 'google' AND s.site = '' AND s.page = '/blog/' || a.slug
    WHERE a.client_id IS NULL AND a.status = 'published' AND a.written_by <> 'team' AND (a.title_tuned_at IS NULL OR a.title_tuned_at < now() - interval '30 days')
    GROUP BY a.id HAVING sum(s.impressions) >= 100 AND sum(s.clicks)::float / sum(s.impressions) < 0.01
      AND sum(s.position * s.impressions) / sum(s.impressions) <= 10
    ORDER BY sum(s.impressions) DESC LIMIT $1`, [max]);
  const done = [];
  for (const a of rows) {
    const out = z.object({ title: z.string().min(10).max(90), description: z.string().min(60).max(220) }).parse(
      await aiOf(ctx).json(TITLE_SYSTEM, `Guide title: ${a.title}\nGuide description: ${a.description}\nShown ${a.shown} times on Google, clicked ${a.clicks} times.\nWhat people searched: ${a.queries.join("; ")}`, 1500));
    await db.query("UPDATE seo_articles SET old_title = COALESCE(old_title, title), title = $2, description = $3, title_tuned_at = now(), updated_at = now() WHERE id = $1",
      [a.id, clip(out.title, 70), clip(out.description, 160)]);
    await indexNow(ctx, [`/blog/${a.slug}`]).catch(() => {});
    done.push({ slug: a.slug, from: a.title, to: clip(out.title, 70) });
  }
  return done;
}

// ---- Weekly report to the owner on Telegram ----
// How many of each website's pages Google has added to search, asked page by page (the URL Inspection check; the
// sitemap report's own "indexed" count is not filled in by Google any more). Up to 10 pages per website: its home page
// first, then pages from the last site check. Returns [] when Google isn't connected or doesn't answer.
export async function googleIndexedPages(ctx) {
  try {
    const key = ctx.seoGoogleKey ?? (await loadGoogleKey(ctx.cfg));
    if (!key) return [];
    const f = ctx.seoFetch ?? fetch;
    const auth = { authorization: `Bearer ${await googleToken(key, { fetchImpl: f })}`, "content-type": "application/json" };
    const props = (await (await f("https://www.googleapis.com/webmasters/v3/sites", { headers: auth, signal: AbortSignal.timeout(20000) })).json().catch(() => ({}))).siteEntry ?? [];
    const { rows: [row] } = await ctx.db.query("SELECT value FROM settings WHERE key = 'seo_sites'").catch(() => ({ rows: [] }));
    const known = Object.values(row?.value ?? {});
    const hostOf = (u) => { try { return new URL(u.replace(/^sc-domain:/, "https://")).host.replace(/^www\./, ""); } catch { return ""; } };
    const out = [];
    for (const p of props) {
      const host = hostOf(p.siteUrl);
      const mine = known.find((k) => hostOf(k.url) === host);
      const base = mine?.url ?? (p.siteUrl.startsWith("sc-domain:") ? `https://${host}` : p.siteUrl.replace(/\/$/, ""));
      const urls = [...new Set([`${base}/`, ...(mine?.pages ?? []).map((x) => `${base}${x.path}`)])].slice(0, 10);
      let indexed = 0, checked = 0;
      for (const u of urls) {
        const r = await f("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", { method: "POST", headers: auth, signal: AbortSignal.timeout(30000), body: JSON.stringify({ inspectionUrl: u, siteUrl: p.siteUrl }) });
        if (!r.ok) continue;
        const v = (await r.json().catch(() => ({}))).inspectionResult?.indexStatusResult?.verdict;
        if (!v) continue;
        checked++;
        if (v === "PASS") indexed++;
      }
      if (checked) out.push({ site: host, checked, indexed });
    }
    return out;
  } catch { return []; }
}

export async function weeklyReport(ctx) {
  const { db } = ctx;
  const q = async (sql, p = []) => (await db.query(sql, p)).rows;
  const crawls = await q("SELECT bot, sum(hits)::int AS n FROM seo_crawls WHERE day > current_date - 7 GROUP BY bot ORDER BY n DESC");
  const totalCrawls = crawls.reduce((n, c) => n + c.n, 0);
  const search = await q("SELECT engine, sum(clicks)::int AS clicks, sum(impressions)::int AS shown FROM seo_search WHERE site = '' GROUP BY engine ORDER BY engine DESC");
  const [g] = await q(`SELECT count(*) FILTER (WHERE client_id IS NULL AND status = 'published' AND published_at > now() - interval '7 days')::int AS guides,
      count(*) FILTER (WHERE client_id IS NULL AND status = 'draft')::int AS drafts,
      count(*) FILTER (WHERE client_id IS NOT NULL AND status = 'draft')::int AS client_drafts,
      count(*) FILTER (WHERE title_tuned_at > now() - interval '7 days')::int AS tuned FROM seo_articles`);
  const titles = await q("SELECT title FROM seo_articles WHERE client_id IS NULL AND status = 'published' AND published_at > now() - interval '7 days' ORDER BY published_at DESC LIMIT 3");
  const [sc] = await q("SELECT count(*)::int AS scans, count(lead_at)::int AS leads, count(*) FILTER (WHERE lead_at IS NOT NULL AND NOT contacted)::int AS waiting FROM seo_scans WHERE created_at > now() - interval '7 days'");
  const others = await q("SELECT site, sum(clicks)::int AS clicks, sum(impressions)::int AS shown FROM seo_search WHERE site <> '' GROUP BY site HAVING sum(impressions) > 0 ORDER BY site");
  const [cl] = await q("SELECT count(*) FILTER (WHERE status = 'active')::int AS active FROM seo_clients");
  const [close] = await q("SELECT query, round(position, 1) AS position FROM seo_search WHERE site = '' AND position BETWEEN 4 AND 30 ORDER BY impressions DESC LIMIT 1");
  const ownHost = (() => { try { return new URL(String(ctx.cfg.portalUrl)).host.replace(/^www\./, ""); } catch { return ""; } })();
  const indexed = (await googleIndexedPages(ctx)).filter((x) => x.site !== ownHost);
  const { getSetting } = await import("../routes/overview.js");
  const idx = await getSetting(db, "seo_index", null);
  const missing = notIndexed(idx);
  const lines = [
    "📊 SEO weekly report",
    "",
    `🔎 Search engines and AI read your website ${totalCrawls} times this week${crawls.length ? `: ${crawls.slice(0, 6).map((c) => `${c.bot} ${c.n}`).join(", ")}` : ""}.`,
    ...search.map((s) => `${s.engine === "google" ? "🟢 Google" : "🔵 Bing"} (28 days): ${s.clicks} clicks, shown ${s.shown} times.`),
    `📝 New guides: ${g.guides}${titles.length ? ` (${titles.map((t) => `"${t.title}"`).join(", ")})` : ""}${g.drafts ? ` · ${g.drafts} draft${g.drafts > 1 ? "s" : ""} waiting for you` : ""}${g.tuned ? ` · ${g.tuned} title${g.tuned > 1 ? "s" : ""} improved` : ""}.`,
    `🧪 Free scans: ${sc.scans} · asked for help: ${sc.leads}${sc.waiting ? ` (${sc.waiting} not contacted yet!)` : ""}.`,
    idx?.checked ? `📚 ${idx.site}: ${idx.indexed} of ${idx.total} pages are in Google${missing.length ? `. Not yet: ${missing.slice(0, 5).map((m) => m.url.replace(/^https:\/\/[^/]+/, "") || "/").join(", ")}${missing.length > 5 ? ` and ${missing.length - 5} more` : ""}` : " — every page"}.` : null,
    ...indexed.map((x) => `📚 ${x.site}: ${x.indexed} of ${x.checked} pages checked are in Google search.`),
    ...others.map((o) => `🌐 ${o.site.replace(/^https:\/\/(www\.)?/, "")}: ${o.clicks} clicks, shown ${o.shown} times (Google + Bing).`),
    `💼 SEO clients: ${cl.active} active${g.client_drafts ? ` · ${g.client_drafts} client article${g.client_drafts > 1 ? "s" : ""} to approve` : ""}.`,
    close ? `🎯 Closest to page 1: "${close.query}" (position ${close.position}).` : null,
    "",
    "Admin → SEO engine",
  ].filter((x) => x !== null);
  const text = lines.join("\n");
  await ctx.automation?.notify?.(text);
  return text;
}

// ---- Google index watch: is every page of the website in Google? ----
// Each day a batch of the sitemap's pages is asked of Google (Search Console URL Inspection, read-only; Google allows
// 2,000 a day per site): pages never checked first, then pages not in Google yet (every 2 days), then the rest every
// 2 weeks. The result is kept in settings `seo_index` for Admin → SEO engine and the weekly report.
const INDEX_RECHECK_MISSING = 2 * 86_400_000, INDEX_RECHECK_OK = 14 * 86_400_000;
export const INDEX_WHY = {
  "Discovered - currently not indexed": "Google found it but hasn't read it yet. Usually just time; links from other pages help.",
  "Crawled - currently not indexed": "Google read it but didn't add it. Make the page more useful or less like another page.",
  "URL is unknown to Google": "Google hasn't found it yet. It is in the sitemap; links from other pages help.",
  "Duplicate, Google chose different canonical than user": "Google thinks another page is the same. Make this page clearly different.",
  "Excluded by 'noindex' tag": "The page tells Google not to list it.",
  "Blocked by robots.txt": "robots.txt stops Google from reading it.",
  "Page with redirect": "This address moves to another page.",
  "Not found (404)": "The page doesn't exist any more.",
};
export async function indexWatch(ctx, { batch = 80, now = Date.now() } = {}) {
  const { getSetting, setSetting } = await import("../routes/overview.js");
  const key = ctx.seoGoogleKey ?? (await loadGoogleKey(ctx.cfg));
  if (!key) return { skipped: "no Google key" };
  const f = ctx.seoFetch ?? fetch;
  const base = String(ctx.cfg.portalUrl ?? "").replace(/\/$/, "");
  if (!/^https:\/\//.test(base)) return { skipped: "no website address" };
  const host = new URL(base).host.replace(/^www\./, "");
  const auth = { authorization: `Bearer ${await googleToken(key, { fetchImpl: f })}`, "content-type": "application/json" };
  const props = (await (await f("https://www.googleapis.com/webmasters/v3/sites", { headers: auth, signal: AbortSignal.timeout(20000) })).json().catch(() => ({}))).siteEntry ?? [];
  const prop = props.find((p) => p.siteUrl === `sc-domain:${host}`) ?? props.find((p) => { try { return new URL(p.siteUrl).host.replace(/^www\./, "") === host; } catch { return false; } });
  if (!prop) return { skipped: "the website isn't shared with the Search Console key" };
  const xml = await (await f(`${base}/sitemap.xml`, { signal: AbortSignal.timeout(30000) })).text().catch(() => "");
  const urls = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
  if (!urls.length) return { skipped: "the sitemap couldn't be read" };
  const prev = (await getSetting(ctx.db, "seo_index", null))?.pages ?? {};
  const pages = Object.fromEntries(urls.filter((u) => prev[u]).map((u) => [u, prev[u]])); // pages gone from the sitemap are dropped
  const age = (u) => now - new Date(pages[u]?.at ?? 0).getTime();
  const due = urls.filter((u) => !pages[u] || (pages[u].verdict !== "PASS" ? age(u) > INDEX_RECHECK_MISSING : age(u) > INDEX_RECHECK_OK))
    .sort((a, b) => (pages[a] ? 1 : 0) - (pages[b] ? 1 : 0) || (pages[a]?.verdict === "PASS" ? 1 : 0) - (pages[b]?.verdict === "PASS" ? 1 : 0) || age(b) - age(a))
    .slice(0, batch);
  let asked = 0, failed = 0;
  for (const u of due) {
    const r = await f("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", { method: "POST", headers: auth, signal: AbortSignal.timeout(30000), body: JSON.stringify({ inspectionUrl: u, siteUrl: prop.siteUrl }) }).catch(() => null);
    if (!r?.ok) { failed++; if (r?.status === 429) break; continue; }
    const s = (await r.json().catch(() => ({}))).inspectionResult?.indexStatusResult ?? {};
    asked++;
    pages[u] = { verdict: s.verdict ?? "UNKNOWN", state: s.coverageState ?? "", crawled: s.lastCrawlTime ?? null, ...(s.googleCanonical && s.googleCanonical !== u ? { googleCanonical: s.googleCanonical } : {}), at: new Date(now).toISOString() };
  }
  const checked = Object.values(pages);
  const out = { at: new Date(now).toISOString(), site: host, total: urls.length, checked: checked.length, indexed: checked.filter((p) => p.verdict === "PASS").length, asked, failed, pages };
  await setSetting(ctx.db, "seo_index", out);
  return out;
}
// The pages not in Google yet, with what Google says and what helps.
export function notIndexed(idx) {
  return Object.entries(idx?.pages ?? {}).filter(([, p]) => p.verdict !== "PASS")
    .map(([url, p]) => ({ url, state: p.state || "Not checked", why: INDEX_WHY[p.state] ?? "", crawled: p.crawled, at: p.at }));
}
