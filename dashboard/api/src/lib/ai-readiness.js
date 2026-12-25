// AI readiness (GEO / AEO): can AI assistants — ChatGPT, Perplexity, Gemini, Claude, Copilot — read a website, understand
// the business and quote it in their answers? Part of the free SEO scan (lib/seo-scan.js), scored on its own so the
// Google score doesn't change. Only reads the home page, /robots.txt and /llms.txt, through the scan's safe fetch.
// Same weights as the Google score (lib/seo-scan.js), kept here so the two files don't import each other.
const SEV = { critical: 30, high: 15, medium: 7, low: 3 };
const scoreOf = (issues) => Math.max(0, 100 - issues.reduce((n, i) => n + (SEV[i.severity] ?? 0), 0));

// [robots.txt name, who it is, "search" = reads pages to answer people now, "training" = collects pages to train AI].
export const AI_BOTS = [
  ["OAI-SearchBot", "ChatGPT search", "search"],
  ["ChatGPT-User", "ChatGPT reading a page for a user", "search"],
  ["PerplexityBot", "Perplexity", "search"],
  ["Claude-SearchBot", "Claude search", "search"],
  ["Bingbot", "Bing (used by ChatGPT search and Copilot)", "search"],
  ["GPTBot", "OpenAI (ChatGPT) training", "training"],
  ["ClaudeBot", "Anthropic (Claude) training", "training"],
  ["Google-Extended", "Google Gemini training", "training"],
  ["Applebot-Extended", "Apple Intelligence", "training"],
  ["CCBot", "Common Crawl (used to train many AIs)", "training"],
];

// robots.txt → is this bot told to stay off the whole site? (Groups of User-agent lines, then their rules; a bot
// follows its own group if it has one, otherwise the * group.)
export function robotsBlocks(robots, bot) {
  const groups = [];
  let cur = null, lastWasAgent = false;
  for (const raw of String(robots ?? "").split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2].trim();
    if (key === "user-agent") {
      if (!lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (cur && (key === "disallow" || key === "allow")) cur.rules.push([key, val]);
    }
  }
  const name = bot.toLowerCase();
  const own = groups.filter((g) => g.agents.some((a) => a !== "*" && name.includes(a)));
  const use = own.length ? own : groups.filter((g) => g.agents.includes("*"));
  const rules = use.flatMap((g) => g.rules);
  const blocked = rules.some(([k, v]) => k === "disallow" && v === "/");
  const allowedRoot = rules.some(([k, v]) => k === "allow" && (v === "/" || v === "/$"));
  return blocked && !allowedRoot;
}

const strip = (h) => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>|<!--[\s\S]*?-->/gi, " ");
const plain = (h) => strip(h).replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();

// Every @type in the page's JSON-LD (nested ones too).
export function schemaTypes(html) {
  const types = new Set();
  const walk = (v) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== "object") return;
    for (const t of [].concat(v["@type"] ?? [])) if (typeof t === "string") types.add(t);
    for (const x of Object.values(v)) if (x && typeof x === "object") walk(x);
  };
  for (const m of String(html ?? "").matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walk(JSON.parse(m[1].trim())); } catch { /* broken JSON-LD: AI tools can't read it either */ }
  }
  return [...types];
}
const BUSINESS = /organization|business|corporation|store|shop|restaurant|school|hotel|clinic|hospital|physician|dentist|attorney|legal|agency|salon|spa|service|church|ngo|bank|cafe|bakery|pharmacy|gym|contractor|realestate|dealer/i;

export function aiChecks({ html, robots, llms, now = new Date() }) {
  const out = [];
  const add = (code, severity, title, description, advice) => out.push({ code, severity, title, description, advice });
  const bots = AI_BOTS.map(([name, who, kind]) => ({ name, who, kind, allowed: !robotsBlocks(robots, name) }));
  const searchBlocked = bots.filter((b) => b.kind === "search" && !b.allowed);
  const trainingBlocked = bots.filter((b) => b.kind === "training" && !b.allowed);
  if (searchBlocked.length === bots.filter((b) => b.kind === "search").length) {
    add("ai_blocked_all", "critical", "AI assistants are told not to read this website", "Your robots.txt blocks ChatGPT search, Perplexity, Claude and Bing, so they can't read your pages or recommend you.", "Remove \"Disallow: /\" for these in robots.txt (or for User-agent: *), so AI search can read your website.");
  } else if (searchBlocked.length) {
    add("ai_search_blocked", "high", `${searchBlocked.length} AI search tool${searchBlocked.length > 1 ? "s are" : " is"} blocked`, `Your robots.txt blocks ${searchBlocked.map((b) => b.who).join(", ")}, so ${searchBlocked.length > 1 ? "they" : "it"} can't read your pages when people ask about businesses like yours.`, `Allow ${searchBlocked.map((b) => b.name).join(", ")} in robots.txt.`);
  }
  if (trainingBlocked.length) add("ai_training_blocked", "low", `${trainingBlocked.length} AI training crawler${trainingBlocked.length > 1 ? "s are" : " is"} blocked`, `${trainingBlocked.map((b) => b.who).join(", ")} can't learn about your business, so ${trainingBlocked.length > 1 ? "those AIs" : "that AI"} may know less about you. That can be your choice.`, `If you want AIs to know your business, allow ${trainingBlocked.map((b) => b.name).join(", ")} in robots.txt.`);
  if (!html) return { issues: out, bots };

  const words = plain(html).split(" ").filter((w) => /[a-z]{2,}/i.test(w)).length;
  const scripts = (html.match(/<script\b[^>]*\bsrc=/gi) ?? []).length;
  if (words < 80 && scripts > 0) add("ai_js_only", "high", "AI tools see an almost empty page", `Without running JavaScript the home page shows only about ${words} words. Most AI readers don't run JavaScript, so they can't see what you do.`, "Make the main text part of the page itself (server-side rendering or a static page), not added later by JavaScript.");

  const types = schemaTypes(html);
  if (!types.some((t) => BUSINESS.test(t))) add("ai_schema_business", "medium", "AI tools can't read your business details", "There's no Organization or LocalBusiness data (schema), the machine-readable card with your name, address, phone and what you do that AI assistants rely on.", "Add LocalBusiness (or Organization) JSON-LD with your name, address, phone, opening hours, logo and social links.");

  const questions = [...html.matchAll(/<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>/gi)].map((m) => plain(m[1])).filter((t) => /\?\s*$/.test(t));
  if (!types.includes("FAQPage") && questions.length < 2) add("ai_faq_missing", "medium", "No questions and answers", "AI assistants answer questions. Pages with clear questions as headings and short direct answers are the ones they quote.", "Add an FAQ section: the questions customers really ask (prices, delivery, location, hours) as headings, each with a 2–3 sentence answer, plus FAQPage schema.");

  const phone = /href\s*=\s*["']tel:|(\+?234[\s-]?|\b0)[789][01]\d[\s-]?\d{3}[\s-]?\d{4}\b|\+\d{1,3}[\s-]?\d{2,4}[\s-]?\d{3}[\s-]?\d{3,4}/.test(html);
  if (!phone) add("ai_contact_missing", "medium", "No phone number on the home page", "AI assistants recommend businesses they can tell people how to reach. No phone number was found on your home page.", "Show your phone number (and WhatsApp) as text on the home page, with a tel: link.");

  if (!/href\s*=\s*["'][^"']*about/i.test(html) && !/>\s*about( us)?\s*</i.test(html)) add("ai_about_missing", "low", "No About page linked", "An About page tells AI who runs the business, since when and where, which helps it trust and recommend you.", "Add an About page (who you are, how long you've been in business, where you work) and link it from the menu.");

  const year = now.getUTCFullYear();
  const dated = /"date(Modified|Published)"/i.test(html) || /<time\b/i.test(html) || new RegExp(`\\b(${year}|${year - 1})\\b`).test(plain(html));
  if (!dated) add("ai_not_fresh", "low", "Nothing shows the page is up to date", "AI assistants prefer information that is clearly current. No date or recent year was found on the home page.", "Show when information was last updated (prices, opening hours), or add dateModified to your page's schema.");

  const llmsOk = typeof llms === "string" && llms.trim().length > 20 && !/^\s*</.test(llms);
  if (!llmsOk) add("ai_llms_missing", "low", "No llms.txt file", "llms.txt is a short plain-text summary of your business and main pages, written for AI assistants. Newer AI tools look for it.", "Add /llms.txt: your business name, what you do, where, prices or how to order, and links to your main pages.");

  return { issues: out, bots, facts: { schemaTypes: types, questions: questions.length, words, llms: llmsOk } };
}

const readText = async (net, url, max = 200_000) => {
  try {
    const r = await net.fetch(url, { headers: { "user-agent": "RoyalmanSEO/1.0 (+https://royalmancloud.com/seo-scan)" } });
    if (!r || r.status !== 200) return null;
    const t = await r.text();
    return t.slice(0, max);
  } catch { return null; }
};

// The AI part of a scan: { score, issues, bots, facts }. Issues carry area "AI answers".
export async function runAiReadiness(domain, html, net) {
  const base = `https://${domain}`;
  const [robots, llms] = await Promise.all([readText(net, `${base}/robots.txt`), readText(net, `${base}/llms.txt`, 50_000)]);
  const r = aiChecks({ html, robots, llms });
  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  const issues = r.issues.map((i) => ({ ...i, level: i.severity === "critical" ? "critical" : i.severity === "low" ? "minor" : "important", area: "AI answers" })).sort((a, b) => order[a.severity] - order[b.severity]);
  // The same checks, split in two: AEO (can your answers be found and quoted) and GEO (can AI tell who you are and
  // recommend you). AEO needs the home page itself, so without it there is no AEO score.
  const part = (codes) => scoreOf(issues.filter((i) => codes.includes(i.code)));
  return { score: scoreOf(issues), issues, bots: r.bots, facts: r.facts ?? {}, parts: { aeo: html ? part(AEO_CODES) : null, geo: part(GEO_CODES) } };
}

// Which AI check belongs to Answer Engine Optimization and which to Generative Engine Optimization.
export const AEO_CODES = ["ai_faq_missing", "ai_js_only", "ai_not_fresh"];
export const GEO_CODES = ["ai_blocked_all", "ai_search_blocked", "ai_training_blocked", "ai_schema_business", "ai_contact_missing", "ai_about_missing", "ai_llms_missing"];
