// AI Visibility (GEO & AEO) — paid monthly plans (migration 097). For each website:
//  1. Tracker: every week the questions the customer's buyers ask are put to AI assistants that search the web
//     (Google Gemini, Perplexity, ChatGPT and Claude, each once its API key is set). We record whether the answer names the business,
//     whether its website is one of the sources, and which other websites were quoted. The official APIs are used,
//     never a person's login, so answers are close to what people see in the apps but not always identical.
//  2. AI readiness (lib/ai-readiness.js) checked weekly.
//  3. Fixes: llms.txt, business details (schema), questions and answers (FAQ, every plan), letting AI tools in
//     (robots.txt). Applied by the Royalman Care WordPress plugin, by the Doctor on websites we host (llms.txt), or
//     already built into Site Builder websites; otherwise ready to paste. llms.txt is applied by itself (a new file,
//     nothing replaced); the rest wait for the owner's OK. Nothing about the business is invented: schema and llms.txt
//     use only what the owner told us and what their website says; FAQ answers are AI drafts the owner checks.
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { AI_BOTS, runAiReadiness } from "./ai-readiness.js";
import { assertAiAllowed, trackAi } from "./ai-usage.js";
import { publicNet } from "./seo-scan.js";
import { aiOf, clip } from "./seo-engine.js";
import { notifier } from "./virtual-accounts.js";
import { getSetting } from "../routes/overview.js";

export const AI_PACKAGES = { "ai-visibility": "starter", "ai-visibility-business": "business", "seo-monthly": "seo" };
export const QUESTION_LIMIT = { starter: 10, seo: 10, business: 30 };
export const ENGINES = { perplexity: "Perplexity", gemini: "Google Gemini", chatgpt: "ChatGPT", claude: "Claude" };
// Google rankings: keywords tracked per website, by plan.
export const KEYWORD_LIMIT = { starter: 5, seo: 20, business: 30 };
const DAY = 86_400_000;
const ago = (t) => (t ? Date.now() - new Date(t).getTime() : Infinity);
const netOf = (ctx) => ctx.aiNet ?? ctx.seoScanNet ?? (ctx.aiNetCache ??= publicNet());
export const hostOf = (url) => { try { return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; } };

// Monday of this week (Lagos), as YYYY-MM-DD.
export function weekOf(d = new Date()) {
  const l = new Date(d.getTime() + 3600_000);
  const back = (l.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate() - back)).toISOString().slice(0, 10);
}

export function normaliseUrl(raw) {
  let s = String(raw ?? "").trim();
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  const u = new URL(s);
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname)) throw new Error("Enter a website address like yourbusiness.com.ng");
  // www.x and x are the same website here (the check follows the website's own redirect).
  return `https://${u.hostname.toLowerCase().replace(/^www\./, "")}`;
}

// ---------- the AI engines ----------
const SYSTEM = "You are answering someone in Nigeria. Answer the question helpfully and concisely, naming specific businesses or websites where that helps.";
async function postJson(fetchImpl, url, headers, body, ms = 60_000) {
  const r = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${text.slice(0, 160)}`);
  return JSON.parse(text);
}
export function createEngines(cfg = {}, fetchImpl = globalThis.fetch) {
  const c = cfg.aiVisibility ?? {};
  const out = {};
  if (c.perplexityKey) out.perplexity = async (question) => {
    const j = await postJson(fetchImpl, "https://api.perplexity.ai/chat/completions", { authorization: `Bearer ${c.perplexityKey}` },
      { model: c.perplexityModel || "sonar", messages: [{ role: "system", content: SYSTEM }, { role: "user", content: question }] });
    const results = Array.isArray(j.search_results) ? j.search_results.map((x) => ({ url: String(x.url ?? ""), title: String(x.title ?? "") })) : [];
    const sources = results.length ? results : (Array.isArray(j.citations) ? j.citations.map((u) => ({ url: String(u), title: "" })) : []);
    return { text: String(j.choices?.[0]?.message?.content ?? ""), sources };
  };
  // Google Search inside Gemini needs a paid (billing-enabled) key. A free key gets a 429 for it, so Gemini is
  // then asked without search for 6 hours: it still shows whether Gemini names the business, just without sources.
  // When the main model is busy (503), the lighter Flash model answers instead.
  let searchOffUntil = 0;
  if (c.geminiKey) out.gemini = async (question) => {
    const ask = (model, search) => postJson(fetchImpl, `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { "x-goog-api-key": c.geminiKey },
      { systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ role: "user", parts: [{ text: question }] }], ...(search ? { tools: [{ google_search: {} }] } : {}) });
    const tryModels = async (search) => {
      try { return await ask(c.geminiModel || "gemini-flash-latest", search); }
      catch (err) { if (/^(503|500)\b/.test(err.message)) return ask(c.geminiLiteModel || "gemini-flash-lite-latest", search); throw err; }
    };
    let j;
    if (Date.now() >= searchOffUntil) {
      try { j = await tryModels(true); }
      catch (err) { if (!/^(429|403)\b/.test(err.message)) throw err; searchOffUntil = Date.now() + 6 * 3600_000; }
    }
    j ??= await tryModels(false);
    const cand = j.candidates?.[0] ?? {};
    const text = (cand.content?.parts ?? []).map((p) => p.text ?? "").join("");
    // Gemini's source links go through a Google redirect; the title is the website's own domain.
    const sources = (cand.groundingMetadata?.groundingChunks ?? []).map((g) => ({ url: String(g.web?.uri ?? ""), title: String(g.web?.title ?? "") })).filter((s) => s.url || s.title);
    return { text, sources };
  };
  // ChatGPT: OpenAI's Responses API with its web search tool; sources are the pages it cites.
  if (c.openaiKey) out.chatgpt = async (question) => {
    const j = await postJson(fetchImpl, "https://api.openai.com/v1/responses", { authorization: `Bearer ${c.openaiKey}` },
      { model: c.openaiModel || "gpt-5-mini", instructions: SYSTEM, input: question, tools: [{ type: "web_search" }] }, 90_000);
    const parts = (j.output ?? []).filter((o) => o.type === "message").flatMap((o) => o.content ?? []).filter((p) => p.type === "output_text");
    const sources = parts.flatMap((p) => p.annotations ?? []).filter((a) => a.type === "url_citation" && a.url).map((a) => ({ url: String(a.url), title: String(a.title ?? "") }));
    const seen = new Set();
    return { text: parts.map((p) => p.text ?? "").join("\n"), sources: sources.filter((s) => !seen.has(s.url) && seen.add(s.url)) };
  };
  // Claude with Anthropic's web search tool. Its cost is logged as "ai_visibility" (Admin → AI services, with a monthly cap).
  if (c.claudeKey) {
    const client = new Anthropic({ apiKey: c.claudeKey, maxRetries: 2, timeout: 120_000, fetch: fetchImpl });
    const model = c.claudeModel || "claude-opus-5-5";
    out.claude = async (question) => {
      await assertAiAllowed("ai_visibility");
      const messages = [{ role: "user", content: question }];
      let r;
      // A long search can stop with pause_turn: the same request is sent again with the paused turn, a few times at most.
      for (let i = 0; i < 3; i++) {
        r = await client.messages.create({ model, max_tokens: 4000, system: SYSTEM, output_config: { effort: "low" }, messages,
          tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 3, user_location: { type: "approximate", country: "NG" } }] });
        trackAi("ai_visibility", "anthropic", model, r.usage);
        if (r.stop_reason !== "pause_turn") break;
        messages.push({ role: "assistant", content: r.content });
      }
      if (r.stop_reason === "refusal") return { text: "", sources: [] };
      const blocks = messages.slice(1).flatMap((m) => m.content).concat(r.content);
      const text = r.content.filter((b) => b.type === "text").map((b) => b.text).join("");
      // Pages Claude quoted first (citations), then the other search results it read.
      const cited = blocks.filter((b) => b.type === "text").flatMap((b) => b.citations ?? []).filter((x) => x.url).map((x) => ({ url: String(x.url), title: String(x.title ?? "") }));
      const found = blocks.filter((b) => b.type === "web_search_tool_result" && Array.isArray(b.content)).flatMap((b) => b.content).filter((x) => x.url).map((x) => ({ url: String(x.url), title: String(x.title ?? "") }));
      const seen = new Set();
      return { text, sources: [...cited, ...(cited.length ? [] : found)].filter((s) => !seen.has(s.url) && seen.add(s.url)) };
    };
  }
  return out;
}

// Google rankings (Serper.dev, Google results for Nigeria): where the website first appears in the top 30 for a keyword.
export function createRankChecker(key, fetchImpl = globalThis.fetch) {
  if (!key) return null;
  return async (keyword, own) => {
    const j = await postJson(fetchImpl, "https://google.serper.dev/search", { "x-api-key": key }, { q: keyword, gl: "ng", hl: "en", num: 30 }, 30_000);
    const organic = Array.isArray(j.organic) ? j.organic : [];
    const at = organic.findIndex((o) => { const h = hostOf(String(o.link ?? "")); return h === own || h.endsWith(`.${own}`); });
    return { position: at >= 0 ? Number(organic[at].position ?? at + 1) : null, url: at >= 0 ? String(organic[at].link) : null, top: organic.slice(0, 3).map((o) => hostOf(String(o.link ?? ""))) };
  };
}
// Keys: the server's settings file first, otherwise the ones the owner pasted in Admin → SEO engine (kept sealed).
// Read again at most once a minute, so a new key works without a restart.
export async function enginesOf(ctx) {
  if (ctx.aiEngines) return ctx.aiEngines;
  if (ctx.aiEnginesCache && Date.now() - (ctx.aiEnginesAt ?? 0) < 60_000) return ctx.aiEnginesCache;
  const env = ctx.cfg.aiVisibility ?? {};
  const saved = await getSetting(ctx.db, "ai_visibility_keys", {}).catch(() => ({})) ?? {};
  const open = async (v) => { try { return v && ctx.sealer ? await ctx.sealer.open(v) : ""; } catch { return ""; } };
  const c = { ...env, perplexityKey: env.perplexityKey || await open(saved.perplexity), geminiKey: env.geminiKey || await open(saved.gemini),
    openaiKey: env.openaiKey || await open(saved.chatgpt),
    // Claude: its own key if pasted, otherwise the server's Anthropic key (the support assistant's); off when switched off.
    claudeKey: saved.claudeOff ? "" : await open(saved.claude) || ctx.cfg.supportAi?.apiKey || "", claudeModel: env.claudeModel || ctx.cfg.supportAi?.model };
  ctx.aiEnginesCache = createEngines({ aiVisibility: c });
  ctx.rankCheckerCache = createRankChecker(env.serperKey || await open(saved.serper));
  ctx.aiEnginesAt = Date.now();
  return ctx.aiEnginesCache;
}

const sourceHost = (s) => (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(s.title.trim()) ? s.title.trim().toLowerCase().replace(/^www\./, "") : hostOf(s.url));
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Did the answer name the business, quote its website, and who else was quoted?
export function analyse(site, { text, sources }) {
  const own = hostOf(site.url);
  const label = own.split(".")[0];
  const names = [site.name, ...(site.aliases ?? []), own, label.length >= 5 ? label : null].filter((n) => n && n.trim().length >= 3);
  const mentioned = names.some((n) => new RegExp(`(^|[^a-z0-9])${escRe(n.trim().toLowerCase())}([^a-z0-9]|$)`, "i").test(text));
  const hosts = sources.map(sourceHost);
  const at = hosts.findIndex((h) => h === own || h.endsWith(`.${own}`));
  const competitors = [...new Set(hosts.filter((h) => h && h !== own && !h.endsWith(`.${own}`)))].slice(0, 8);
  return { mentioned: mentioned || at >= 0, cited: at >= 0, rank: at >= 0 ? at + 1 : null, competitors, sources: sources.slice(0, 10), excerpt: clip(text, 600) };
}

// ---------- websites on a plan ----------
export async function syncAiSites(ctx) {
  const { db } = ctx;
  const { rows } = await db.query(`SELECT r.id, r.customer_id, r.package_id, r.domain_name, r.details, r.status, r.renews_at, c.name AS customer_name
    FROM service_requests r JOIN customers c ON c.id = r.customer_id
    WHERE r.package_id = ANY($1) AND r.status <> 'cancelled' AND r.domain_name IS NOT NULL ORDER BY r.created_at`, [Object.keys(AI_PACKAGES)]);
  const rank = { seo: 0, starter: 1, business: 2 };
  let added = 0;
  for (const r of rows) {
    let url;
    try { url = normaliseUrl(r.domain_name); } catch { continue; }
    const plan = AI_PACKAGES[r.package_id];
    const d = r.details ?? {};
    const { rows: [s] } = await db.query("SELECT * FROM ai_sites WHERE lower(url) = lower($1)", [url]);
    if (!s) {
      const details = { about: clip([d.about, d.notes].filter(Boolean).join("\n"), 1500) || "", address: clip(d.address ?? "", 200), phone: clip(d.whatsapp ?? "", 30) };
      await db.query("INSERT INTO ai_sites (customer_id, request_id, url, name, plan, details) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",
        [r.customer_id, r.id, url, clip(d.business || r.customer_name || hostOf(url), 80), plan, JSON.stringify(details)]);
      added++;
    } else if (s.request_id !== r.id && (rank[plan] >= rank[s.plan] || s.status === "paused")) {
      await db.query("UPDATE ai_sites SET request_id = $2, plan = $3, customer_id = COALESCE(customer_id, $4), status = 'active', auto_paused = false WHERE id = $1", [s.id, r.id, plan, r.customer_id]);
    }
  }
  // Paused 7 days after the paid month ends (or when cancelled); back on when renewed.
  await db.query(`UPDATE ai_sites s SET status = 'paused', auto_paused = true FROM service_requests r
    WHERE r.id = s.request_id AND s.status = 'active' AND (r.status = 'cancelled' OR (r.renews_at IS NOT NULL AND r.renews_at < now() - interval '7 days'))`);
  await db.query(`UPDATE ai_sites s SET status = 'active', auto_paused = false FROM service_requests r
    WHERE r.id = s.request_id AND s.status = 'paused' AND s.auto_paused AND r.status <> 'cancelled' AND r.renews_at > now()`);
  return added;
}

// ---------- tracker ----------
// Asks every engine about every question not yet asked this week. Returns how many answers were recorded.
export async function trackSite(ctx, site, { max = 80 } = {}) {
  const { db } = ctx;
  const engines = await enginesOf(ctx);
  const names = Object.keys(engines);
  if (!names.length) return 0;
  const week = weekOf();
  const { rows: qs } = await db.query("SELECT * FROM ai_questions WHERE site_id = $1 ORDER BY created_at LIMIT $2", [site.id, QUESTION_LIMIT[site.plan] ?? 10]);
  let n = 0;
  for (const q of qs) {
    for (const e of names) {
      if (n >= max) return n;
      const { rows: [done] } = await db.query("SELECT 1 FROM ai_checks WHERE question_id = $1 AND engine = $2 AND week = $3", [q.id, e, week]);
      if (done) continue;
      let row;
      try { row = analyse(site, await engines[e](q.question)); }
      catch (err) { row = { mentioned: false, cited: false, rank: null, competitors: [], sources: [], excerpt: null, error: String(err.message).slice(0, 200) }; }
      await db.query(`INSERT INTO ai_checks (site_id, question_id, engine, week, mentioned, cited, rank, sources, competitors, excerpt, error)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (question_id, engine, week) DO NOTHING`,
      [site.id, q.id, e, week, row.mentioned, row.cited, row.rank, JSON.stringify(row.sources), JSON.stringify(row.competitors), row.excerpt, row.error ?? null]);
      n++;
    }
  }
  await db.query("UPDATE ai_sites SET tracked_at = now() WHERE id = $1", [site.id]);
  return n;
}

// Share of answers that named the business, per week (newest last), and the websites quoted most this week.
export async function summary(db, siteId) {
  const { rows: weeks } = await db.query(`SELECT week, count(*) FILTER (WHERE error IS NULL)::int AS answers, count(*) FILTER (WHERE mentioned)::int AS mentioned, count(*) FILTER (WHERE cited)::int AS cited
    FROM ai_checks WHERE site_id = $1 GROUP BY week ORDER BY week DESC LIMIT 12`, [siteId]);
  const latest = weeks[0]?.week ?? null;
  const { rows: comp } = latest ? await db.query(`SELECT c AS site, count(*)::int AS n FROM ai_checks, jsonb_array_elements_text(competitors) c
    WHERE site_id = $1 AND week = $2 GROUP BY c ORDER BY n DESC, c LIMIT 10`, [siteId, latest]) : { rows: [] };
  // This week per AI assistant, and share of voice: of all the websites the assistants quoted this week, how often
  // each one was quoted (this website included).
  const { rows: byEngine } = latest ? await db.query(`SELECT engine, count(*) FILTER (WHERE error IS NULL)::int AS answers, count(*) FILTER (WHERE mentioned)::int AS mentioned, count(*) FILTER (WHERE cited)::int AS cited
    FROM ai_checks WHERE site_id = $1 AND week = $2 GROUP BY engine ORDER BY engine`, [siteId, latest]) : { rows: [] };
  const own = latest ? (await db.query("SELECT count(*) FILTER (WHERE cited)::int AS n FROM ai_checks WHERE site_id = $1 AND week = $2", [siteId, latest])).rows[0].n : 0;
  const quoted = [{ site: "you", n: own, own: true }, ...comp.map((c) => ({ site: c.site, n: c.n, own: false }))].filter((x) => x.n > 0 || x.own);
  const total = quoted.reduce((s, x) => s + x.n, 0);
  const share = quoted.map((x) => ({ ...x, pct: total ? Math.round((100 * x.n) / total) : 0 })).sort((a, b) => b.n - a.n || (a.own ? -1 : 1));
  return { weeks: weeks.reverse().map((w) => ({ ...w, week: new Date(w.week).toISOString().slice(0, 10) })), competitors: comp, engines: byEngine, share };
}

// ---------- Google rankings ----------
export async function trackRanks(ctx, site) {
  if (!ctx.aiEngines) await enginesOf(ctx); // reads the keys (the rank checker comes with them)
  const check = ctx.rankChecker ?? ctx.rankCheckerCache;
  if (!check) return 0;
  const { db } = ctx;
  const week = weekOf();
  const { rows: kws } = await db.query(`SELECT k.* FROM rank_keywords k WHERE k.site_id = $1 AND NOT EXISTS (SELECT 1 FROM rank_positions r WHERE r.keyword_id = k.id AND r.week = $2)
    ORDER BY k.created_at LIMIT $3`, [site.id, week, KEYWORD_LIMIT[site.plan] ?? 5]);
  let n = 0;
  for (const k of kws) {
    let r;
    try { r = await check(k.keyword, hostOf(site.url)); } catch (e) { r = { position: null, url: null, top: [], error: clip(e.message, 200) }; }
    await db.query(`INSERT INTO rank_positions (keyword_id, week, position, url, top, error) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (keyword_id, week) DO NOTHING`,
      [k.id, week, r.position, r.url, JSON.stringify(r.top ?? []), r.error ?? null]);
    n++;
  }
  await db.query("UPDATE ai_sites SET ranked_at = now() WHERE id = $1", [site.id]);
  return n;
}
export async function rankings(db, siteId) {
  const { rows } = await db.query(`SELECT k.id, k.keyword, r.week, r.position, r.url, r.top, r.error FROM rank_keywords k
    LEFT JOIN LATERAL (SELECT * FROM rank_positions WHERE keyword_id = k.id ORDER BY week DESC LIMIT 8) r ON true WHERE k.site_id = $1 ORDER BY k.created_at, r.week`, [siteId]);
  const out = new Map();
  for (const r of rows) {
    if (!out.has(r.id)) out.set(r.id, { id: r.id, keyword: r.keyword, history: [] });
    if (r.week) out.get(r.id).history.push({ week: new Date(r.week).toISOString().slice(0, 10), position: r.position, url: r.url, top: r.top ?? [], error: r.error });
  }
  return [...out.values()].map((k) => { const h = k.history, last = h.at(-1), prev = h.at(-2);
    return { ...k, position: last?.position ?? null, change: last && prev && last.position != null && prev.position != null ? prev.position - last.position : null }; });
}

// ---------- fixes ----------
const tel = (s) => { const d = String(s ?? "").replace(/\D/g, ""); return d.length === 11 && d.startsWith("0") ? `+234${d.slice(1)}` : d ? `+${d}` : ""; };
export function schemaFor(site, page = {}) {
  const d = site.details ?? {};
  const data = { "@context": "https://schema.org", "@type": d.address ? "LocalBusiness" : "Organization", name: site.name, url: `${site.url}/`,
    ...(d.about || page.description ? { description: clip(d.about || page.description, 500) } : {}),
    ...(tel(d.phone) ? { telephone: tel(d.phone) } : {}), ...(d.email ? { email: d.email } : {}), ...(d.address ? { address: d.address } : {}),
    ...(d.hours ? { openingHours: clip(d.hours, 200) } : {}), ...(d.city ? { areaServed: d.city } : {}),
    ...(Array.isArray(d.socials) && d.socials.length ? { sameAs: d.socials.slice(0, 6) } : {}) };
  return JSON.stringify(data, null, 2);
}
export function llmsFor(site, page = {}) {
  const d = site.details ?? {};
  const lines = [`# ${site.name}`, "", page.description || d.about ? `> ${clip(page.description || d.about, 300)}` : null, "",
    d.about ? clip(d.about, 1500) : null, d.about ? "" : null,
    d.address ? `Address: ${d.address}` : null, d.city ? `Area served: ${d.city}` : null, d.hours ? `Opening hours: ${d.hours}` : null,
    tel(d.phone) ? `Phone: ${tel(d.phone)}` : null, d.email ? `Email: ${d.email}` : null, `Website: ${site.url}/`];
  if (page.links?.length) lines.push("", "## Main pages", ...page.links.slice(0, 15).map((l) => `- [${l.text}](${l.url})`));
  return `${lines.filter((l) => l !== null).join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}
export function robotsFor(blocked) {
  return `${blocked.map((b) => `User-agent: ${b}\nAllow: /`).join("\n\n")}\n`;
}

const FAQ_SYSTEM = `You write short questions and answers for a business's website, so AI assistants and Google can quote them.
Use ONLY facts in the business details and page text given. Never invent prices, phone numbers, addresses, opening hours, years or promises.
If the facts don't answer a question, leave that question out. Answers: 1–3 plain sentences. Reply as JSON: {"faq":[{"q":"…","a":"…"}]} with 4–8 items.`;
const FaqOut = z.object({ faq: z.array(z.object({ q: z.string().min(5).max(200), a: z.string().min(5).max(600) })).max(8) });

const strip = (h) => String(h ?? "").replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>|<!--[\s\S]*?-->/gi, " ");
const plain = (h) => strip(h).replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&#?[a-z0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
export function readHome(html, base) {
  const description = (html.match(/<meta[^>]+name\s*=\s*["']description["'][^>]*content\s*=\s*"([^"]*)"/i)?.[1] ?? "").trim();
  const links = [];
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let u; try { u = new URL(m[1], `${base}/`); } catch { continue; }
    const text = plain(m[2]).slice(0, 60);
    if (!text || hostOf(u.href) !== hostOf(base) || u.pathname === "/" || /\.(png|jpe?g|gif|webp|pdf|zip|css|js)$/i.test(u.pathname) || links.some((l) => l.url === u.href)) continue;
    links.push({ text, url: `${u.origin}${u.pathname}` });
  }
  return { description, links, text: plain(html).slice(0, 6000) };
}

// Where a fix can be applied for this website.
export async function targetOf(ctx, site) {
  const { db, cfg } = ctx;
  const host = hostOf(site.url);
  const base = cfg.appsBaseDomain;
  const builder = base && host.endsWith(`.${base}`)
    ? (await db.query("SELECT id FROM sites WHERE slug = $1", [host.slice(0, -(base.length + 1))]).catch(() => ({ rows: [] }))).rows[0]
    : (await db.query("SELECT id FROM sites WHERE lower(custom_domain) IN ($1, $2)", [host, `www.${host}`]).catch(() => ({ rows: [] }))).rows[0];
  if (builder) return { via: "builder" };
  const { rows: [wp] } = await db.query("SELECT id, report, ai FROM wp_sites WHERE lower(domain) IN ($1, $2) ORDER BY last_seen_at DESC NULLS LAST LIMIT 1", [host, `www.${host}`]).catch(() => ({ rows: [] }));
  if (wp) return { via: "wordpress", wp };
  const { rows: [h] } = await db.query(`SELECT h.domain, s.account FROM hosting_sites h JOIN hosting_services s ON s.id = h.service_id
    WHERE lower(h.domain) IN ($1, $2) AND s.status = 'active' AND s.account IS NOT NULL LIMIT 1`, [host, `www.${host}`]).catch(() => ({ rows: [] }));
  if (h) return { via: "hosting", hosting: h };
  return { via: "manual" };
}

// Drafts the fixes this website needs (once each, while not dismissed); llms.txt is applied straight away.
export async function draftFixes(ctx, site, opts = {}) {
  // One at a time per website (the weekly check and the owner's "Check now" can meet).
  const { rows: [claim] } = await ctx.db.query("UPDATE ai_sites SET drafting_at = now() WHERE id = $1 AND (drafting_at IS NULL OR drafting_at < now() - interval '5 minutes') RETURNING id", [site.id]);
  if (!claim) return [];
  try { return await draftFixesNow(ctx, site, opts); }
  finally { await ctx.db.query("UPDATE ai_sites SET drafting_at = NULL WHERE id = $1", [site.id]).catch(() => {}); }
}
async function draftFixesNow(ctx, site, { html = "", readiness = site.readiness } = {}) {
  const { db } = ctx;
  const codes = new Set((readiness?.issues ?? []).map((i) => i.code));
  const page = readHome(html, site.url);
  const { rows: have } = await db.query("SELECT kind FROM ai_fixes WHERE site_id = $1 AND status <> 'failed'", [site.id]);
  const has = (k) => have.some((f) => f.kind === k);
  const made = [];
  const add = async (kind, content) => {
    const { rows: [f] } = await db.query(`INSERT INTO ai_fixes (site_id, kind, content) VALUES ($1,$2,$3)
      ON CONFLICT (site_id, kind) WHERE status NOT IN ('failed', 'dismissed') DO NOTHING RETURNING *`, [site.id, kind, content]);
    if (f) made.push(f);
    return f;
  };
  if (codes.has("ai_llms_missing") && !has("llms")) {
    const f = await add("llms", llmsFor(site, page));
    if (f) await applyFix(ctx, site, f).catch((e) => ctx.log?.warn?.({ err: e.message }, "ai llms apply"));
  }
  // Business details: missing, or without the social links AI tools use to connect the business (when the owner gave them).
  if ((codes.has("ai_schema_business") || (codes.has("ai_sameas_missing") && site.details?.socials?.length)) && !has("schema")) await add("schema", schemaFor(site, page));
  // A firewall turning AI search tools away: the steps, for the owner or their host.
  const refused = (readiness?.facts?.access ?? []).filter((a) => a.refused).map((a) => a.name);
  if (codes.has("ai_firewall_blocks") && !has("firewall")) await add("firewall", firewallSteps(refused));
  const blocked = (readiness?.bots ?? []).filter((b) => b.kind === "search" && !b.allowed).map((b) => b.name);
  if (blocked.length && !has("robots")) await add("robots", robotsFor(blocked));
  if ((codes.has("ai_faq_missing") || codes.has("ai_faq_schema_invalid")) && !has("faq")) {
    const { rows: qs } = await db.query("SELECT question FROM ai_questions WHERE site_id = $1 ORDER BY created_at LIMIT 10", [site.id]);
    try {
      const out = FaqOut.parse(await aiOf(ctx).json(FAQ_SYSTEM, `BUSINESS: ${site.name}\nDETAILS: ${JSON.stringify(site.details ?? {})}\nQUESTIONS CUSTOMERS ASK AI:\n${qs.map((q) => `- ${q.question}`).join("\n")}\n\nPAGE TEXT:\n${page.text}`, 3000));
      if (out.faq.length >= 2) await add("faq", JSON.stringify(out.faq));
    } catch (e) { ctx.log?.warn?.({ err: e.message }, "ai faq draft"); }
  }
  const waiting = made.filter((f) => f.kind !== "llms");
  if (waiting.length && site.customer_id) {
    await notifier(ctx)(site.customer_id, "ai_visibility", `AI Visibility: ${waiting.length} fix${waiting.length > 1 ? "es" : ""} ready for ${hostOf(site.url)}`,
      `We prepared ${waiting.map((f) => FIX_NAMES[f.kind]).join(", ")} for ${hostOf(site.url)}, to help ChatGPT, Gemini and Perplexity understand and recommend your business. Check them and tap Approve in Account → AI Visibility: ${ctx.cfg.portalUrl ?? ""}/account/ai-visibility`,
      `ai_fixes:${site.id}:${waiting.map((f) => f.id).join(",")}`).catch(() => {});
  }
  return made;
}
export const FIX_NAMES = { llms: "an llms.txt summary for AI assistants", schema: "business details for AI (schema)", faq: "questions and answers", robots: "letting AI search tools read your website",
  firewall: "letting AI search tools past your firewall" };
export function firewallSteps(bots) {
  return [`Your website's firewall turns away: ${bots.join(", ") || "AI search tools"}. robots.txt can't fix this; the firewall setting has to change.`, "",
    "If your website uses Cloudflare:", "1. Open your domain in the Cloudflare dashboard → Security → Bots.", "2. Turn off \"Block AI bots\" (or set it to block only on ad pages), and in AI Crawl Control allow the search tools (OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot).",
    "3. Turn off Bot Fight Mode if it is on (it challenges these tools too), or add a WAF skip rule for verified bots.", "4. Under Security → WAF → Custom rules, check no rule blocks the user agents above.", "",
    "If your website is on WordPress: open your security plugin (Wordfence, iThemes/Solid Security, All In One WP Security) and remove these bots from any blocked list or \"bad bots\" rule.", "",
    "Otherwise: send this to your hosting company and ask them to allow these user agents.", "",
    "We check again every week and tell you when the tools can read your website."].join("\n");
}

// Applies one fix where possible; otherwise marks it "manual" (ready to paste).
export async function applyFix(ctx, site, fix) {
  const { db } = ctx;
  const t = await targetOf(ctx, site);
  const set = (status, via, note) => db.query("UPDATE ai_fixes SET status = $2, via = $3, note = $4, updated_at = now() WHERE id = $1 RETURNING *", [fix.id, status, via, note]).then((r) => r.rows[0]);
  if (fix.kind === "firewall") return set("manual", t.via, "Only your Cloudflare account, security plugin or host can change this: follow the steps (we can do it for you if you give us access).");
  if (t.via === "builder") {
    if (fix.kind === "llms" || fix.kind === "schema" || fix.kind === "robots") return set("applied", "builder", "Built into your Royalman website: it updates by itself when you edit the website.");
    return set("manual", "builder", "Add these questions and answers to your About text or a page in Account → My website.");
  }
  if (t.via === "wordpress" && fix.kind === "robots" && t.wp.ai?.robotsFile) {
    return set("manual", "wordpress", "Your website has its own robots.txt file, which the plugin can't change. Add these lines to it (in your hosting file manager or SEO plugin), or ask us.");
  }
  if (t.via === "wordpress") {
    const args = { fixId: fix.id };
    if (fix.kind === "llms") args.llms = fix.content;
    if (fix.kind === "schema") args.schema = fix.content;
    if (fix.kind === "faq") args.faq = JSON.parse(fix.content);
    if (fix.kind === "robots") args.allowBots = AI_BOTS.filter((b) => b[2] === "search").map((b) => b[0]);
    await db.query("INSERT INTO wp_commands (site_id, kind, args) VALUES ($1, 'ai', $2)", [t.wp.id, JSON.stringify(args)]);
    return set("applying", "wordpress", fix.kind === "faq"
      ? "Sent to the Royalman Care plugin: added at the end of your home page at its next check-in (within an hour). To show them somewhere else, put [royalman_faq] in that page."
      : "Sent to the Royalman Care plugin on your WordPress website; done at its next check-in (within an hour).");
  }
  if (t.via === "hosting" && fix.kind === "llms" && ctx.hostQueue?.enabled) {
    try {
      await ctx.hostQueue.run({ action: "doctor_write_file", user: t.hosting.account, domain: t.hosting.domain, name: "llms.txt", content: fix.content });
      return set("applied", "hosting", "llms.txt added to your website on Royalman hosting.");
    } catch (e) { return set("manual", "hosting", `Not added by itself: ${clip(e.message, 160)}. Upload it yourself, or ask us.`); }
  }
  return set("manual", t.via === "hosting" ? "hosting" : "manual", fix.kind === "faq" ? "Add these to your website as a questions-and-answers section (we can do it for you)." : "Copy this to your website (we can do it for you).");
}

// The WordPress plugin finished an "ai" job.
export async function wordpressDone(db, fixId, ok, detail) {
  await db.query("UPDATE ai_fixes SET status = $2, note = $3, updated_at = now() WHERE id = $1 AND status = 'applying'",
    [fixId, ok ? "applied" : "failed", ok ? "Done by the Royalman Care plugin on your WordPress website." : `The plugin couldn't do it: ${clip(detail || "unknown reason", 200)}`]);
}

// ---------- weekly check ----------
export async function checkSite(ctx, site) {
  const net = netOf(ctx);
  let html = "";
  try {
    const r = await net.fetch(`${site.url}/`, { headers: { "user-agent": "RoyalmanSEO/1.0 (+https://royalmancloud.com/ai-visibility)" } });
    if (r.status === 200) html = (await r.text()).slice(0, 1_500_000);
  } catch { /* down: readiness still reads robots.txt */ }
  const readiness = await runAiReadiness(hostOf(site.url), html, net);
  await ctx.db.query("UPDATE ai_sites SET readiness = $2, ai_score = $3, first_ai_score = COALESCE(first_ai_score, $3), checked_at = now() WHERE id = $1", [site.id, JSON.stringify(readiness), readiness.score]);
  const fresh = { ...site, readiness, ai_score: readiness.score };
  await draftFixes(ctx, fresh, { html, readiness });
  return fresh;
}

export async function monthlyReport(ctx, site) {
  const s = await summary(ctx.db, site.id);
  const last = s.weeks.at(-1);
  const { rows: fixes } = await ctx.db.query("SELECT kind FROM ai_fixes WHERE site_id = $1 AND status = 'applied' AND updated_at > now() - interval '31 days'", [site.id]);
  const lines = [`Your AI Visibility report for ${hostOf(site.url)}`, "",
    `AI answers score: ${site.ai_score ?? "—"}/100${site.first_ai_score != null ? ` (when we started: ${site.first_ai_score})` : ""}`,
    last ? `This week AI assistants named your business in ${last.mentioned} of ${last.answers} answers, and quoted your website in ${last.cited}.` : "Answers will appear after the first weekly check.",
    s.competitors.length ? `Websites AI quoted most: ${s.competitors.slice(0, 5).map((c) => c.site).join(", ")}` : null,
    fixes.length ? `Fixed this month: ${fixes.map((f) => FIX_NAMES[f.kind]).join("; ")}` : null,
    "", `See everything: ${ctx.cfg.portalUrl ?? ""}/account/ai-visibility`].filter((l) => l !== null);
  await notifier(ctx)(site.customer_id, "ai_visibility", `AI Visibility report: ${hostOf(site.url)}`, lines.join("\n"), `ai_report:${site.id}:${new Date().toISOString().slice(0, 7)}`);
  await ctx.db.query("UPDATE ai_sites SET reported_at = now() WHERE id = $1", [site.id]);
}

// The worker (admin service): sync plans every 10 minutes; each active website checked weekly, tracked weekly,
// Business websites get a report each month. A few websites per round so a big list never blocks the others.
export function createAiVisibilityWorker(ctx) {
  let lastSync = 0, busy = false;
  return async () => {
    if (busy) return [];
    busy = true;
    try {
      if (Date.now() - lastSync > 10 * 60_000) { lastSync = Date.now(); await syncAiSites(ctx); }
      // Without any engine key the tracker has nothing to do, so it doesn't make a website due.
      const tracking = Object.keys(await enginesOf(ctx)).length > 0;
      const ranking = Boolean(ctx.rankChecker ?? ctx.rankCheckerCache);
      const { rows } = await ctx.db.query(`SELECT * FROM ai_sites WHERE status = 'active' AND customer_id IS NOT NULL AND (checked_at IS NULL OR checked_at < now() - interval '7 days'
        OR ($1 AND (tracked_at IS NULL OR tracked_at < now() - interval '7 days')) OR (plan = 'business' AND (reported_at IS NULL OR reported_at < now() - interval '30 days'))
        OR ($2 AND (ranked_at IS NULL OR ranked_at < now() - interval '7 days') AND EXISTS (SELECT 1 FROM rank_keywords k WHERE k.site_id = ai_sites.id)))
        ORDER BY LEAST(COALESCE(checked_at, 'epoch'), CASE WHEN $1 THEN COALESCE(tracked_at, 'epoch') ELSE now() END) LIMIT 3`, [tracking, ranking]);
      for (let site of rows) {
        try {
          if (ago(site.checked_at) > 7 * DAY) site = await checkSite(ctx, site);
          if (tracking && ago(site.tracked_at) > 7 * DAY) await trackSite(ctx, site);
          if (ranking && ago(site.ranked_at) > 7 * DAY) await trackRanks(ctx, site);
          if (site.plan === "business" && ago(site.reported_at) > 30 * DAY && ago(site.created_at) > 25 * DAY) await monthlyReport(ctx, site);
          else if (site.plan === "business" && !site.reported_at) await ctx.db.query("UPDATE ai_sites SET reported_at = now() WHERE id = $1", [site.id]); // first report a month in
        } catch (e) { ctx.log?.warn?.({ err: e.message, site: site.url }, "ai visibility"); }
      }
    } finally { busy = false; }
    return [];
  };
}
