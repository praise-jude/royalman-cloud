// SEO engine — helps people find Royalman Cloud on Google and in AI answers (ChatGPT, Copilot, Perplexity, Claude).
//  1. Search phrases people type (seo_keywords): a starter list, the owner's own, and new ones the AI suggests.
//  2. The AI writes one helpful article per phrase from Royalman's real prices and pages (never invented ones), shown
//     at royalmancloud.com/blog with FAQ and article data for Google. An article quoting a price that isn't on today's
//     price list is kept as a draft for the owner to check.
//  3. Every new or changed page is sent to IndexNow (Bing, which ChatGPT search uses, plus Yandex, Seznam and Naver);
//     Google reads the sitemap. All public pages are re-sent weekly.
//  4. A daily check of the public pages: answers, title, description, one main heading, not blocked from search.
//  5. /llms.txt: a plain summary of what Royalman sells, its prices and guides, for AI assistants.
// The worker runs by itself (createSeoWorker); the owner only switches it on and can read or edit anything it writes.
import { sitePrices } from "./sites.js";
import { randomBytes } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { assertAiAllowed, trackAi } from "./ai-usage.js";
import { z } from "zod";
import { getSetting, setSetting } from "../routes/overview.js";

// Public pages: [path, what it is]. Kept in step with portal/web/app/sitemap.ts.
export const PAGES = [
  ["/", "Home: search and register domain names"],
  ["/domains", "Register .com, .com.ng, .ng, .net and .org domains, paid in naira"],
  ["/domains/pricing", "Domain prices: register, renew and transfer"],
  ["/hosting", "Web hosting plans for websites"],
  ["/hosting/wordpress", "WordPress hosting"],
  ["/hosting/github", "Deploy a website or app from GitHub (React, Vue, Next.js, Node.js, Python)"],
  ["/business-in-a-box", "Business in a box: domain, website, business email and more in one bundle"],
  ["/services", "Done-for-you services: websites, business email setup, logo, WhatsApp Business, Google Maps listing, CAC registration"],
  ["/website-builder", "Free website builder"],
  ["/templates", "Website templates"],
  ["/school-websites", "Websites for schools"],
  ["/result-portal", "School result checker portal"],
  ["/email", "Business email with your own domain"],
  ["/ssl", "SSL certificates (padlock / https)"],
  ["/website-report", "Free website report: one score out of 100 for Google (SEO), AI answers (GEO & AEO), data protection, security, speed with Google's Core Web Vitals, and accessibility, with a PDF"],
  ["/seo-scan", "Free website SEO scan: a score out of 100 and what to fix to show up on Google, plus an AI answers score (GEO & AEO)"],
  ["/ai-visibility", "AI Visibility (GEO & AEO): get recommended by ChatGPT, Gemini and Perplexity; weekly AI answer tracking and fixes"],
  ["/shop-assistant", "AI chatbot for your website and WhatsApp: answers from your prices, FAQs and documents, takes enquiries and orders, saves every chat; free to start, up to 5 chatbots on Pro"],
  ["/content-writer", "AI content writer: drafts of blog posts, product descriptions, social and WhatsApp posts in English, Pidgin, Yoruba, Hausa, Igbo or French; you approve and publish them yourself"],
  ["/codefix", "CodeFix: AI coding assistant for every language, free to start; finds and fixes bugs, builds features and whole apps with a plan, checks its own changes for errors, reads the terminal, on the web, in VS Code, in Chrome and as GitHub pull requests"],
  ["/payment-links", "Payment links: get paid online by card or bank transfer, in naira"],
  ["/school-fees", "School fees collection online for Nigerian schools"],
  ["/business-reminders", "Free business reminders: CAC annual returns, tax and licence renewal dates"],
  ["/ndpa", "NDPA compliance kit: privacy policy and data protection for Nigerian websites"],
  ["/support-centre", "Support centre: chat, tickets and help"],
  ["/bookings", "Online bookings with deposits for salons, clinics, tutors and other appointment businesses"],
  ["/website-doctor", "AI Website Doctor: watches a website and repairs common problems"],
  ["/monitoring", "Website uptime monitoring with alerts"],
  ["/migration", "Move a website to Royalman Cloud"],
  ["/vps", "VPS servers"],
  ["/numbers", "Virtual phone numbers (US, Canada and UK)"],
  ["/uk-number", "UK phone number (+44) from Nigeria, in your own name, paid in naira"],
  ["/bulk-sms", "Bulk SMS with your own sender name"],
  ["/cac-registration", "CAC business name and company registration"],
  ["/marketplace", "Buy and sell websites safely: the money is held until the buyer has the website"],
  ["/price-calculator", "Website cost calculator"],
  ["/royal-vpn", "Royal VPN app"],
  ["/developers", "Developer API"],
  ["/leadfinder", "LeadFinder AI: find clients in Nigeria and across Africa (Ghana, Kenya, South Africa and more); businesses that need a website, SEO, an app or a fix, checked and scored; plain-English search, autopilot emails with follow-ups, WhatsApp messages, HubSpot, CSV import and an MCP server; 20 free leads a month, plans in naira"],
  ["/vidora", "Vidora AI: video adverts from a prompt (AI-filmed scenes, voice-over, music, captions, logo) for TikTok, Reels, Shorts and YouTube; credits in naira; web and Android app at vidora.royalmancloud.com"],
  ["/ai-api", "Royalman AI API: AI image generation API for developers, text-to-image with FLUX.1, paid per image in naira from a wallet, no dollar card; free test key"],
  ["/leadfinder/results", "LeadFinder AI live results: replies, jobs won and real cost per lead"],
  ["/reviews", "Customer reviews of Royalman Cloud"],
  ["/kb", "Help: answers to common questions"],
  ["/contact", "Contact Royalman Cloud"],
  ["/about", "About Royalman Cloud"],
];
const PATHS = new Set(PAGES.map(([p]) => p));

// How things really work at Royalman (from the help pages). The AI may describe our steps only from these.
const HOW = [
  "Buying a domain: search on the home page, add the name to the cart, create an account, add the registrant (owner) details and pay with Korapay. The domain shows \"Registration pending\" until the registrar confirms it, usually within minutes, then \"Active\".",
  "Pointing a domain to a website: My account → Domains → the domain → Nameservers; enter at least two nameservers from the host. Changes can take up to 24 hours to spread.",
  "Renewals: reminder emails 30, 14, 7 and 1 day before expiry with a link to pay. Royalman never charges a card automatically without a saved authorisation the customer agreed to.",
  "Transfers: unlock the domain at the current registrar, get the transfer code and use \"Transfer a domain\". To move away, unlock it in the account and request the code, which is emailed.",
  ".ng domains (.ng, .com.ng) are run by NiRA. Registrant details must be accurate; NiRA may suspend domains with false information.",
  "Payments: an invoice is marked paid only after Korapay confirms it, usually seconds, sometimes a few minutes. If still unpaid after 30 minutes, open a support ticket with the payment reference.",
  "GitHub deploys: My account → Hosting → Deploy from GitHub, enter the repository and branch; every push goes live by itself, with deploy logs, one-click rollback and preview links.",
  "Done-for-you services are ordered on /services and carried out by the Royalman team after payment.",
];

export const STARTER_KEYWORDS = [
  ["how to register a .ng domain name", "/domains"],
  [".com vs .com.ng: which domain is better for a Nigerian business", "/domains"],
  ["how much is a .com.ng domain in Nigeria", "/domains/pricing"],
  ["how to transfer my domain name to another registrar", "/domains"],
  ["how much does a website cost in Nigeria", "/price-calculator"],
  ["best web hosting for a small business in Nigeria", "/hosting"],
  ["how to host a WordPress website in Nigeria", "/hosting/wordpress"],
  ["how to deploy a website from GitHub", "/hosting/github"],
  ["how to create a business email with my own domain", "/email"],
  ["how to register a business name with CAC online", "/cac-registration"],
  ["business name or limited company: which should I register with CAC", "/cac-registration"],
  ["how to create a school result checker portal", "/result-portal"],
  ["what a good school website should have in Nigeria", "/school-websites"],
  ["how to send bulk SMS in Nigeria with my own sender name", "/bulk-sms"],
  ["bulk SMS for churches and schools in Nigeria", "/bulk-sms"],
  ["how to put my business on Google Maps", "/services"],
  ["how to make a free website for my business", "/website-builder"],
  ["why is my website down and how to fix it", "/website-doctor"],
  ["what is an SSL certificate and does my website need one", "/ssl"],
  ["how to buy a website safely without being scammed", "/marketplace"],
  ["how to sell my website in Nigeria", "/marketplace"],
  ["what is a VPS and when do I need one", "/vps"],
  ["how to move my website to a new host without downtime", "/migration"],
  ["how to know when my website goes down", "/monitoring"],
  ["how to start an online business in Nigeria: domain, website and email", "/business-in-a-box"],
  ["how to set up WhatsApp Business for my shop", "/services"],
  ["why is my website not showing on Google", "/seo-scan"],
  ["free website SEO check", "/seo-scan"],
  ["how to get my business recommended by ChatGPT", "/ai-visibility"],
  ["GEO and AEO services in Nigeria", "/ai-visibility"],
  ["online booking page with deposit for salons in Nigeria", "/bookings"],
];

export const SEO_DEFAULTS = { on: false, perWeek: 3, autoPublish: true };

export async function seoSettings(db) {
  const s = { ...SEO_DEFAULTS, ...(await getSetting(db, "seo_engine", {})) };
  if (!s.key) { s.key = randomBytes(16).toString("hex"); await setSetting(db, "seo_engine", s); } // IndexNow key: public by design
  return s;
}
export async function saveSeoSettings(db, patch) {
  const s = { ...(await seoSettings(db)), ...patch };
  await setSetting(db, "seo_engine", s);
  return s;
}

const naira = (kobo) => Math.round(Number(kobo) / 100);
const fmt = (n) => `₦${n.toLocaleString("en-NG")}`;

// What the AI may say about Royalman: today's prices and pages. `prices` holds every naira amount it may quote.
export async function siteFacts(ctx) {
  const { db, cfg } = ctx;
  const prices = new Set();
  const p = (kobo) => { const n = naira(kobo); prices.add(n); return fmt(n); };
  const lines = ["Company: Royalman Cloud (Royalman Digital Concepts). Office: Angwan Lamu Junction, Ado, Karu, Nasarawa State, Nigeria. Website royalmancloud.com. Customers pay in naira by card, bank transfer or USSD (Korapay). Support by WhatsApp, live chat and email."];
  const q = async (sql) => (await db.query(sql).catch(() => ({ rows: [] }))).rows;
  const tlds = await q("SELECT e.tld, p.retail_register, p.retail_renew FROM domain_extensions e JOIN domain_prices p ON p.tld = e.tld WHERE e.enabled ORDER BY e.sort, e.tld");
  if (tlds.length) lines.push(`Domain prices per year (register / renew): ${tlds.map((t) => `.${t.tld} ${p(t.retail_register)} / ${p(t.retail_renew)}`).join("; ")}.`);
  const open = (await getSetting(db, "hosting_sales_open", false)) === true;
  const plans = await q("SELECT name, sites, storage_gb, price_monthly, price_annual FROM hosting_plans WHERE active ORDER BY sort");
  if (plans.length) lines.push(open
    ? `Web hosting plans: ${plans.map((h) => `${h.name} ${p(h.price_monthly)}/month or ${p(h.price_annual)}/year${h.sites ? `, ${h.sites} website${h.sites > 1 ? "s" : ""}` : ""}${h.storage_gb ? `, ${h.storage_gb} GB` : ""}`).join("; ")}.`
    : "Web hosting: opening soon (do not quote hosting prices).");
  const svc = await q("SELECT name, price, billing, delivery_days FROM service_packages WHERE active ORDER BY sort, name LIMIT 40");
  if (svc.length) lines.push(`Done-for-you services: ${svc.map((s) => `${s.name} ${p(s.price)}${s.billing === "yearly" ? " per year" : s.billing === "monthly" ? " per month" : " one-time"}${s.delivery_days ? ` (ready in about ${s.delivery_days} day${s.delivery_days > 1 ? "s" : ""})` : ""}`).join("; ")}.`);
  // Fees on money taken for customers: payment links (also bookings and shop orders) and school fees.
  const pl = await getSetting(db, "payment_links", null);
  if (pl?.on_sale) lines.push(`Payment links, booking deposits and shop orders: ${pl.fee_pct}% of each payment, minimum ${p(pl.fee_min_kobo)}; withdrawal to a Nigerian bank ${p(pl.withdraw_fee_kobo)} per withdrawal, minimum withdrawal ${p(pl.withdraw_min_kobo)}.`);
  const sf = await getSetting(db, "school_fees", null);
  if (sf?.on_sale) lines.push(`School fees paid online: ${sf.fee_pct}% of each payment, minimum ${p(sf.fee_min_kobo)}.`);
  // Phone numbers, calls, VPS, SMS, result PINs, referrals and LeadFinder: each from its live price, only when on sale.
  const nums = await q("SELECT name, price_ngn FROM number_products WHERE on_sale ORDER BY sort");
  if (nums.length) lines.push(`Virtual phone numbers: ${nums.map((n) => `${n.name} ${p(n.price_ngn * 100)} per month`).join("; ")}.`);
  const calls = await getSetting(db, "number_calls", null);
  if (calls?.on_sale) lines.push(`Call forwarding to a Nigerian phone: ${p(calls.per_minute_kobo)} per minute from the wallet.`);
  const vps = await q("SELECT name, price_ngn FROM vps_plans WHERE active AND on_sale ORDER BY price_ngn");
  if (vps.length) lines.push(`Cloud VPS: ${vps.map((v) => `${v.name} ${p(v.price_ngn * 100)} per month`).join("; ")}.`);
  const sms = await getSetting(db, "sms", null);
  if (sms?.on_sale) lines.push(`Bulk SMS: ${p(sms.price_kobo_per_page)} per page per number, from the wallet.`);
  const pins = await getSetting(db, "result_pin_price", null);
  if (pins?.on_sale) lines.push(`School result portal PIN cards: ${p(pins.kobo)} per PIN, at least ${pins.min} PINs.`);
  const ref = await getSetting(db, "referrals", null);
  if (ref?.on) lines.push(`Refer & earn: you and your friend each get ${p(ref.reward_kobo)} in your wallets when they pay for a first order of ${p(ref.min_order_kobo)} or more.`);
  const lf = await getSetting(db, "leadfinder", null);
  if (lf?.open && Number(lf.claim_price) > 0) lines.push(`LeadFinder AI: first ${lf.free_claims ?? 1} lead free, then ${p(lf.claim_price)} per lead from the wallet.`);
  // Royal-VPN prices live on the VPN service (the same list its app and /royal-vpn show).
  if (cfg.env !== "test") {
    const vpn = await fetch("https://vpn.royalmancloud.com/api/plans", { signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const paid = (vpn?.plans ?? []).filter((x) => x.amountNaira > 0);
    if (paid.length) lines.push(`Royal-VPN (Android app): free plan; ${paid.map((x) => `${x.name} ${p(x.amountNaira * 100)} per ${x.days === 7 ? "week" : `${x.days} days`}, ${x.devices} devices`).join("; ")}.`);
  }
  const sp = sitePrices();
  lines.push(`Website builder: free plan; Website Pro ${p(sp.monthly)} per month or ${p(sp.annual)} per year.`);
  const dev = await q("SELECT name, price_monthly, price_annual FROM dev_products WHERE on_sale AND price_monthly > 0 ORDER BY sort");
  if (dev.length) lines.push(`Monthly plans: ${dev.map((d) => `${d.name} ${p(d.price_monthly)} per month or ${p(d.price_annual)} per year`).join("; ")}.`);
  const market = await getSetting(db, "site_market", null);
  if (market?.on_sale) lines.push(`Website marketplace: buyers' money is held until they confirm they have the website; seller fee ${market.fee_pct ?? 5}%${market.fee_min_kobo ? `, minimum ${p(market.fee_min_kobo)}` : ""}.`);
  lines.push(`How it works:\n${HOW.map((h) => `- ${h}`).join("\n")}`);
  lines.push(`Pages (link only to these paths): ${PAGES.map(([path, what]) => `${path} = ${what}`).join("; ")}.`);
  return { text: lines.join("\n"), prices, base: cfg.portalUrl };
}

// ---- AI ----
const ARTICLE_SYSTEM = `You write articles for the blog of Royalman Cloud (royalmancloud.com), a Nigerian company selling domain names, web hosting and online business services, paid in naira. Readers are Nigerian business owners, schools, churches and freelancers, often not technical.
The goal: answer the reader's search question better than any other page, so Google ranks it and AI assistants quote it.
Rules:
- Answer the question directly in the first paragraph, in 2 or 3 sentences.
- Then practical, step-by-step help in plain English. Short paragraphs. 700 to 1100 words.
- About Royalman Cloud, state only what FACTS says. Never invent prices, discounts, guarantees, awards, customer numbers, reviews, statistics or features. Copy any Royalman price exactly as FACTS writes it, with its "one-time", "per year" or "per month".
- Describe Royalman's own screens, buttons, emails, messages and timings only as "How it works" in FACTS says. Never invent menus, SMS messages, DNS screens, verification steps or delivery times. Where FACTS is silent, keep the step general (for example "follow the checkout").
- No legal or eligibility claims (who may register what, tax, trademarks) beyond FACTS; say "check the current rules with NiRA" or "with CAC" instead.
- Do not name other companies or state their prices. For government bodies (CAC, NiRA, NCC) describe the process generally and say official fees change; give no government fee amounts.
- Mention Royalman Cloud naturally 1 to 3 times where it genuinely helps the reader, as a markdown link to a path from FACTS, for example [register your .ng domain](/domains). Link only to paths listed in FACTS.
- Body in markdown: ## and ### headings, paragraphs, "- " bullets, "1. " numbered steps, **bold**. No tables, images, HTML, horizontal rules (---) or # title. Write about Royalman Cloud as "we" only in the last section; elsewhere call it Royalman Cloud.
Reply with JSON only: {"title": "under 60 characters, contains the main search phrase", "description": "120 to 155 characters, what the reader will learn", "body": "the article in markdown", "faq": [{"q": "a question people also ask", "a": "1 to 3 sentence answer"}] } with 3 to 5 faq items.`;

const KEYWORD_SYSTEM = `You help Royalman Cloud, a Nigerian company (domains, hosting, business email, SSL, websites, CAC registration, bulk SMS, school portals), get found on Google and in ChatGPT.
Suggest search phrases that real people in Nigeria type into Google or ask ChatGPT, where one of Royalman's pages genuinely helps. Prefer questions and "how to / how much / best" phrases with clear intent, not single words.
Reply with JSON only: {"keywords": [{"keyword": "the phrase, lower case", "page": "one path from PAGES"}]}`;

export function parseJson(text) {
  const s = String(text ?? "").replace(/^```(?:json)?/m, "").replace(/```\s*$/m, "");
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("The AI did not answer in the expected format");
  return JSON.parse(s.slice(a, b + 1));
}

export function createSeoAI(cfg, { fetchImpl = fetch, feature = "seo_engine" } = {}) {
  const ai = cfg.supportAi ?? {};
  const claude = ai.apiKey ? new Anthropic({ apiKey: ai.apiKey, maxRetries: 2, timeout: 240_000 }) : null;
  const provider = claude ? "claude" : ai.groqKey ? "groq" : null;
  return {
    provider,
    async json(system, user, maxTokens = 8000) {
      if (provider) await assertAiAllowed(feature);
      if (provider === "claude") {
        const r = await claude.messages.create({ model: ai.model || "claude-opus-5-5", max_tokens: maxTokens, system, messages: [{ role: "user", content: user }] });
        trackAi(feature, "anthropic", ai.model || "claude-opus-5-5", r.usage);
        if (r.stop_reason === "refusal") throw new Error("The AI declined to write this");
        return parseJson(r.content.filter((b) => b.type === "text").map((b) => b.text).join(""));
      }
      if (provider === "groq") {
        const res = await fetchImpl(`${ai.groqBaseURL ?? "https://api.groq.com/openai/v1"}/chat/completions`, { method: "POST", signal: AbortSignal.timeout(180_000),
          headers: { authorization: `Bearer ${ai.groqKey}`, "content-type": "application/json" },
          body: JSON.stringify({ model: ai.groqModel || "openai/gpt-oss-120b", max_completion_tokens: maxTokens, temperature: 0.6, reasoning_effort: "medium",
            response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content: user }] }) });
        if (!res.ok) throw new Error(`AI ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
        const j = await res.json();
        trackAi(feature, "groq", ai.groqModel || "openai/gpt-oss-120b", j.usage);
        return parseJson(j.choices?.[0]?.message?.content);
      }
      throw new Error("No AI is set up on the server (ANTHROPIC_API_KEY or GROQ_API_KEY)");
    },
  };
}
export const aiOf = (ctx) => (ctx.seoAi ??= createSeoAI(ctx.cfg));

export const clip = (s, n) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).replace(/\s+\S*$/, "")}…` : t; };
const ArticleOut = z.object({
  title: z.string().min(10).transform((s) => clip(s, 70)),
  description: z.string().min(40).transform((s) => clip(s, 160)),
  body: z.string().min(1500).max(20000),
  faq: z.array(z.object({ q: z.string().min(5).max(200), a: z.string().min(5).max(800) })).max(8).default([]),
});

// Naira amounts the article quotes that aren't on today's price list.
export function unknownPrices(text, prices) {
  const out = new Set();
  for (const m of String(text).matchAll(/(?:₦|NGN\s?|(?<![A-Za-z])N(?=\d{1,3}(?:,\d{3})+))\s?(\d[\d,]*(?:\.\d+)?)(\s?[kK]\b)?/g)) {
    let n = Number(m[1].replace(/,/g, ""));
    if (m[2]) n *= 1000;
    if (Number.isFinite(n) && n > 0 && !prices.has(Math.round(n))) out.add(m[0].trim());
  }
  return [...out];
}

// Links the article may keep: our own pages only. Anything else is turned back into plain text.
export function cleanLinks(md, base) {
  const host = (() => { try { return new URL(base).host; } catch { return "royalmancloud.com"; } })();
  return md.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (all, text, href) => {
    let path = href;
    if (/^https?:\/\//i.test(href)) { try { const u = new URL(href); if (u.host !== host && u.host !== `www.${host}`) return text; path = u.pathname; } catch { return text; } }
    path = path.split(/[?#]/)[0].replace(/\/$/, "") || "/";
    return PATHS.has(path) || path.startsWith("/blog/") ? `[${text}](${path})` : text;
  });
}

export const slugify = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").replace(/[\s_-]+/g, "-").replace(/^-|-$/g, "").slice(0, 70).replace(/-$/, "") || "article";

async function uniqueSlug(db, title) {
  const base = slugify(title);
  for (let i = 1; ; i++) {
    const slug = i === 1 ? base : `${base}-${i}`;
    if (!(await db.query("SELECT 1 FROM seo_articles WHERE slug = $1", [slug])).rowCount) return slug;
  }
}

export async function seedKeywords(db) {
  const { rows: [r] } = await db.query("SELECT count(*)::int AS n FROM seo_keywords");
  if (r.n) return 0;
  for (const [k, page] of STARTER_KEYWORDS) await db.query("INSERT INTO seo_keywords (keyword, page, source) VALUES ($1, $2, 'starter') ON CONFLICT DO NOTHING", [k, page]);
  return STARTER_KEYWORDS.length;
}

export async function addKeywords(db, list, source = "owner") {
  let added = 0;
  for (const { keyword, page } of list) {
    const k = clip(keyword, 120).toLowerCase();
    if (k.length < 4) continue;
    const r = await db.query("INSERT INTO seo_keywords (keyword, page, source) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [k, PATHS.has(page) ? page : null, source]);
    added += r.rowCount;
  }
  return added;
}

export async function suggestKeywords(ctx, n = 15) {
  const { db } = ctx;
  const { rows } = await db.query("SELECT keyword FROM seo_keywords ORDER BY created_at DESC LIMIT 200");
  const out = await aiOf(ctx).json(KEYWORD_SYSTEM, `PAGES:\n${PAGES.map(([p, w]) => `${p} = ${w}`).join("\n")}\n\nAlready have (don't repeat or reword these):\n${rows.map((r) => `- ${r.keyword}`).join("\n")}\n\nSuggest ${n} new phrases.`, 4000);
  const list = z.array(z.object({ keyword: z.string(), page: z.string().optional() })).catch([]).parse(out?.keywords);
  return addKeywords(db, list, "ai");
}

// The AI's article for one phrase, from today's facts, with links cleaned and prices checked.
export async function composeArticle(ctx, keyword, page, { exceptSlug = null } = {}) {
  const facts = await siteFacts(ctx);
  const { rows: older } = await ctx.db.query("SELECT slug, title FROM seo_articles WHERE client_id IS NULL AND status = 'published' AND slug IS DISTINCT FROM $1 ORDER BY published_at DESC LIMIT 15", [exceptSlug]);
  const user = `FACTS:\n${facts.text}\n\nEarlier articles you may link to: ${older.map((a) => `/blog/${a.slug} (${a.title})`).join("; ") || "none"}\n\nSearch phrase to answer: "${keyword}"${page ? `\nThe Royalman page that best helps the reader: ${page}` : ""}`;
  const a = ArticleOut.parse(await aiOf(ctx).json(ARTICLE_SYSTEM, user));
  const body = cleanLinks(a.body.replace(/^#\s.*\n+/, ""), facts.base);
  const faq = a.faq.map((f) => ({ q: clip(f.q, 200), a: cleanLinks(f.a, facts.base) }));
  const wrong = unknownPrices([a.title, a.description, body, ...faq.map((f) => f.a)].join("\n"), facts.prices);
  const note = wrong.length ? `Check before publishing: ${wrong.slice(0, 5).join(", ")} ${wrong.length > 1 ? "aren't" : "isn't"} on today's price list` : null;
  return { a, body, faq, note, facts };
}

// Write one article (for the given phrase, or the next waiting one). Published at once when auto-publish is on and
// every price it quotes is on today's list; otherwise kept as a draft with the reason.
export async function writeArticle(ctx, keyword) {
  const { db } = ctx;
  const s = await seoSettings(db);
  let kw;
  if (keyword) {
    await addKeywords(db, [{ keyword }], "owner");
    kw = (await db.query("SELECT * FROM seo_keywords WHERE lower(keyword) = lower($1)", [clip(keyword, 120)])).rows[0];
  } else {
    kw = (await db.query("SELECT * FROM seo_keywords WHERE status = 'waiting' ORDER BY (source = 'owner') DESC, (source = 'starter') DESC, created_at LIMIT 1")).rows[0];
  }
  if (!kw) throw new Error("No search phrase is waiting — add some, or let the AI suggest them");
  const { a, body, faq, note } = await composeArticle(ctx, kw.keyword, kw.page);
  const publish = s.autoPublish && !note;
  const slug = await uniqueSlug(db, a.title);
  const { rows: [row] } = await db.query(`INSERT INTO seo_articles (slug, keyword, title, description, body, faq, page, status, note, published_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CASE WHEN $8 = 'published' THEN now() END) RETURNING *`,
  [slug, kw.keyword, a.title, a.description, body, JSON.stringify(faq), kw.page, publish ? "published" : "draft", note]);
  await db.query("UPDATE seo_keywords SET status = 'written', used_at = now() WHERE id = $1", [kw.id]);
  if (publish) await indexNow(ctx, [`/blog/${slug}`, "/blog"]).catch(() => {});
  return row;
}

// ---- IndexNow (Bing → ChatGPT search, Yandex, Seznam, Naver) ----
// paths are on royalmancloud.com, or full URLs on one of the owner's other websites (opts.base).
export async function indexNow(ctx, paths, { base: siteBase } = {}) {
  const { db, cfg } = ctx;
  const base = String(siteBase ?? cfg.portalUrl ?? "").replace(/\/$/, "");
  if (!/^https:\/\//.test(base) || !paths.length) return { ok: false, skipped: true };
  const s = await seoSettings(db);
  const host = new URL(base).host;
  const urlList = [...new Set(paths)].slice(0, 10000).map((p) => (/^https?:\/\//.test(p) ? p : `${base}${p}`)).filter((u) => new URL(u).host === host);
  let ok = false, detail;
  try {
    const res = await (ctx.seoFetch ?? fetch)("https://api.indexnow.org/indexnow", { method: "POST", signal: AbortSignal.timeout(30_000),
      headers: { "content-type": "application/json; charset=utf-8" }, body: JSON.stringify({ host, key: s.key, keyLocation: `${base}/indexnow-key.txt`, urlList }) });
    ok = res.status === 200 || res.status === 202;
    detail = ok ? `${urlList.length} page${urlList.length > 1 ? "s" : ""} sent` : `IndexNow answered ${res.status}${res.status === 403 ? " (key file not found yet)" : res.status === 422 ? " (pages don't match the site)" : res.status === 429 ? " (too many at once, tries again later)" : ""}`;
  } catch (e) { detail = e.message; }
  await db.query("INSERT INTO seo_pings (urls, engine, ok, detail) VALUES ($1, 'indexnow', $2, $3)", [urlList.length, ok, clip(`${host.replace(/^www\./, "")}: ${detail}`, 300)]);
  return { ok, detail };
}

// ---- The owner's other websites: page check from their sitemap, and IndexNow once their key file is up ----
export const DEFAULT_SITES = [
  { name: "Inventra", url: "https://www.royalinventra.com.ng" },
  { name: "Wealthora Bet", url: "https://wealthorabet.com" },
  { name: "Ominet Digital", url: "https://www.ominetdigital.com.ng" },
];
const UA = { "user-agent": "RoyalmanSEO/1.0 (+https://royalmancloud.com)" };

export async function sitemapUrls(ctx, base, max = 500) {
  const get = async (u) => { const r = await (ctx.seoFetch ?? fetch)(u, { signal: AbortSignal.timeout(20_000), headers: UA }); return r.status === 200 ? r.text() : ""; };
  const locs = (xml) => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, "&"));
  const xml = await get(`${base}/sitemap.xml`).catch(() => "");
  let urls = locs(xml);
  if (/<sitemapindex/i.test(xml)) {
    const inner = [];
    for (const sm of urls.slice(0, 10)) inner.push(...locs(await get(sm).catch(() => "")));
    urls = inner;
  }
  return [...new Set(urls)].slice(0, max);
}

export async function checkSite(ctx, site) {
  let base = site.url.replace(/\/$/, "");
  const bare = new URL(base).host.replace(/^www\./, "");
  const s = await seoSettings(ctx.db);
  const f = ctx.seoFetch ?? fetch;
  // The sitemap may list pages on www. or without it; follow whichever the site itself uses.
  const all = (await sitemapUrls(ctx, base)).filter((u) => { try { return new URL(u).host.replace(/^www\./, "") === bare; } catch { return false; } });
  if (all.length) base = new URL(all[0]).origin;
  const host = new URL(base).host;
  const urls = all.filter((u) => new URL(u).host === host);
  const pages = [];
  for (const u of (urls.length ? urls : [`${base}/`]).slice(0, 40)) {
    const path = new URL(u).pathname;
    try { const r = await f(u, { signal: AbortSignal.timeout(20_000), headers: UA }); pages.push({ path, ...checkPage(r.status, r.status === 200 ? await r.text() : "") }); }
    catch (e) { pages.push({ path, title: null, issues: [`can't be reached (${clip(e.message, 80)})`] }); }
  }
  const seen = new Map();
  for (const p of pages) if (p.title) seen.set(p.title, (seen.get(p.title) ?? 0) + 1);
  for (const p of pages) if (p.title && seen.get(p.title) > 1) p.issues.push(`same title as ${seen.get(p.title) - 1} other page${seen.get(p.title) > 2 ? "s" : ""}`);
  const has = async (p) => { try { const r = await f(`${base}${p}`, { signal: AbortSignal.timeout(15_000), headers: UA }); return r.status === 200 ? (await r.text()).trim() : null; } catch { return null; } };
  const keyOk = (await has("/indexnow-key.txt")) === s.key;
  const llms = Boolean(await has("/llms.txt"));
  return { name: site.name, url: base, at: new Date().toISOString(), sitemap: urls.length, keyOk, llms, pages, urls };
}

export async function checkAllSites(ctx, { ping = false } = {}) {
  const { db } = ctx;
  const s = await seoSettings(db);
  const out = {};
  for (const site of s.sites ?? DEFAULT_SITES) {
    try {
      const r = await checkSite(ctx, site);
      if (ping && r.keyOk && r.urls.length) await indexNow(ctx, r.urls, { base: r.url });
      const { urls: _u, ...keep } = r;
      out[site.url.replace(/\/$/, "")] = keep;
    } catch (e) { out[site.url.replace(/\/$/, "")] = { name: site.name, url: site.url, at: new Date().toISOString(), error: clip(e.message, 200), pages: [] }; }
  }
  await setSetting(db, "seo_sites", out);
  return out;
}

export async function publicPaths(db) {
  const { rows } = await db.query("SELECT slug FROM seo_articles WHERE client_id IS NULL AND status = 'published' ORDER BY published_at DESC LIMIT 2000");
  return [...PAGES.map(([p]) => p), "/blog", ...rows.map((r) => `/blog/${r.slug}`)];
}

// ---- Daily page check ----
const attr = (tag, name) => (tag.match(new RegExp(`${name}\\s*=\\s*"([^"]*)"`, "i")) ?? tag.match(new RegExp(`${name}\\s*=\\s*'([^']*)'`, "i")))?.[1];
export function checkPage(status, html) {
  const issues = [];
  if (status !== 200) return { title: null, issues: [`answers ${status}`] };
  const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? "").trim();
  const metas = html.match(/<meta\b[^>]*>/gi) ?? [];
  const desc = attr(metas.find((m) => /name\s*=\s*["']description["']/i.test(m)) ?? "", "content") ?? "";
  const robots = attr(metas.find((m) => /name\s*=\s*["']robots["']/i.test(m)) ?? "", "content") ?? "";
  const h1 = (html.match(/<h1[\s>]/gi) ?? []).length;
  if (!title) issues.push("no title");
  else if (title.length > 70) issues.push(`title is long (${title.length} characters; Google shows about 60)`);
  if (!desc) issues.push("no description");
  else if (desc.length < 50) issues.push("description is very short");
  if (h1 === 0) issues.push("no main heading (h1)");
  if (h1 > 1) issues.push(`${h1} main headings (h1); one is best`);
  if (/noindex/i.test(robots)) issues.push("blocked from search (noindex)");
  return { title, description: desc, issues };
}

export async function runAudit(ctx) {
  const { db, cfg } = ctx;
  const base = String(cfg.portalUrl ?? "").replace(/\/$/, "");
  if (!/^https?:\/\//.test(base)) return null;
  const { rows } = await db.query("SELECT slug FROM seo_articles WHERE client_id IS NULL AND status = 'published' ORDER BY published_at DESC LIMIT 10");
  const paths = [...PAGES.map(([p]) => p), "/blog", ...rows.map((r) => `/blog/${r.slug}`)];
  const pages = [];
  for (const path of paths) {
    try {
      const res = await (ctx.seoFetch ?? fetch)(`${base}${path}`, { signal: AbortSignal.timeout(20_000), headers: { "user-agent": "RoyalmanSEO/1.0 (+https://royalmancloud.com)" } });
      pages.push({ path, ...checkPage(res.status, res.status === 200 ? await res.text() : "") });
    } catch (e) { pages.push({ path, title: null, issues: [`can't be reached (${clip(e.message, 80)})`] }); }
  }
  // The same title on many pages makes Google pick for itself, so list repeats too.
  const seen = new Map();
  for (const p of pages) if (p.title) seen.set(p.title, (seen.get(p.title) ?? 0) + 1);
  for (const p of pages) if (p.title && seen.get(p.title) > 1) p.issues.push(`same title as ${seen.get(p.title) - 1} other page${seen.get(p.title) > 2 ? "s" : ""}`);
  const out = { at: new Date().toISOString(), pages };
  await setSetting(db, "seo_audit", out);
  return out;
}

// ---- llms.txt ----
export async function llmsTxt(ctx) {
  const facts = await siteFacts(ctx);
  const base = String(facts.base).replace(/\/$/, "");
  const { rows } = await ctx.db.query("SELECT slug, title, description FROM seo_articles WHERE client_id IS NULL AND status = 'published' ORDER BY published_at DESC LIMIT 100");
  const factLines = facts.text.split("\n").filter((l) => !l.startsWith("Pages"));
  return [
    "# Royalman Cloud",
    "",
    "> Nigerian company (Royalman Digital Concepts, Karu, Nasarawa State, near Abuja) for domain names (.ng, .com.ng, .com, .net, .org), web hosting, business email, SSL certificates, websites and online business services. Prices in naira.",
    "",
    ...factLines.map((l) => `- ${l}`),
    "",
    "## Pages",
    ...PAGES.map(([p, what]) => `- [${what.split(":")[0]}](${base}${p}): ${what}`),
    ...(rows.length ? ["", "## Guides", ...rows.map((a) => `- [${a.title}](${base}/blog/${a.slug}): ${a.description}`)] : []),
    "",
  ].join("\n");
}

// ---- Worker: runs by itself every 10 minutes ----
const DAY = 86_400_000;
// Every 3 minutes: any guide published or changed since the last time goes to the search engines straight away.
// Only what changed — re-sending the same pages over and over gets them refused. A refusal is retried after an hour.
// Our own pages that were never sent to IndexNow (a new service page) go once, at start-up.
export async function sendNewPages(ctx) {
  const sent = new Set((await getSetting(ctx.db, "seo_pages_sent", { paths: [] })).paths ?? []);
  const fresh = PAGES.map(([p]) => p).filter((p) => !sent.has(p));
  if (!fresh.length) return { sent: 0 };
  const r = await indexNow(ctx, fresh);
  if (r.ok) await setSetting(ctx.db, "seo_pages_sent", { paths: [...sent, ...fresh] });
  return { sent: r.ok ? fresh.length : 0, ...r };
}

export function createSeoFreshPinger(ctx) {
  let last = 0, busy = false;
  const test = ctx.cfg.env === "test";
  return async () => {
    if (busy || Date.now() - last < (test ? 0 : 175_000)) return [];
    last = Date.now(); busy = true;
    const { db } = ctx;
    try {
      if (!(await seoSettings(db)).on) return [];
      const f = await getSetting(db, "seo_fresh", {});
      if (f.failedAt && Date.now() - new Date(f.failedAt).getTime() < 3_600_000) return [];
      const { rows: [t] } = await db.query("SELECT now() AS now");
      if (!f.since) { await setSetting(db, "seo_fresh", { since: new Date(t.now).toISOString() }); return []; }
      const { rows } = await db.query("SELECT slug FROM seo_articles WHERE client_id IS NULL AND status = 'published' AND updated_at > $1 AND updated_at <= $2", [f.since, t.now]);
      if (!rows.length) return [];
      const r = await indexNow(ctx, [...rows.map((a) => `/blog/${a.slug}`), "/blog"]);
      await setSetting(db, "seo_fresh", r.ok || r.skipped ? { since: new Date(t.now).toISOString() } : { since: f.since, failedAt: new Date().toISOString() });
    } catch (e) { ctx.log?.warn?.({ err: e.message }, "seo fresh pages"); } finally { busy = false; }
    return [];
  };
}

export function createSeoWorker(ctx) {
  let last = 0, busy = false;
  const test = ctx.cfg.env === "test";
  return async () => {
    if (busy || Date.now() - last < (test ? 0 : 600_000)) return [];
    last = Date.now(); busy = true;
    const { db } = ctx;
    try {
      await setSetting(db, "seo_worker", { at: new Date().toISOString() }); // heartbeat for the maintenance check
      let s = await seoSettings(db);
      if (!s.on) return [];
      await seedKeywords(db);
      const ago = (t) => (t ? Date.now() - new Date(t).getTime() : Infinity);
      const weekly = ago(s.lastFullPingAt) > 7 * DAY;
      if (weekly) { await indexNow(ctx, await publicPaths(db)); s = await saveSeoSettings(db, { lastFullPingAt: new Date().toISOString() }); }
      if (ago((await getSetting(db, "seo_audit", {}))?.at) > DAY) await runAudit(ctx);
      if (weekly || ago(s.sitesCheckedAt) > DAY) {
        s = await saveSeoSettings(db, { sitesCheckedAt: new Date().toISOString() });
        await checkAllSites(ctx, { ping: weekly }).catch((e) => ctx.log?.warn?.({ err: e.message }, "seo sites"));
      }
      if (ago(s.searchSyncedAt) > DAY) {
        s = await saveSeoSettings(db, { searchSyncedAt: new Date().toISOString() });
        const { syncSearchData } = await import("./seo-data.js");
        await syncSearchData(ctx).then((r) => setSetting(db, "seo_search_status", r)).catch((e) => ctx.log?.warn?.({ err: e.message }, "seo search data"));
      }
      // Google index watch: a batch of pages asked of Google each day (see indexWatch in seo-data.js).
      if (ago(s.indexWatchAt) > DAY) {
        s = await saveSeoSettings(db, { indexWatchAt: new Date().toISOString() });
        const { indexWatch } = await import("./seo-data.js");
        await indexWatch(ctx).catch((e) => ctx.log?.warn?.({ err: e.message }, "seo index watch"));
      }
      // Weekly report on Telegram (the first one a week after switching on).
      if (!s.weeklyReportAt) s = await saveSeoSettings(db, { weeklyReportAt: new Date().toISOString() });
      else if (ago(s.weeklyReportAt) > 7 * DAY) {
        s = await saveSeoSettings(db, { weeklyReportAt: new Date().toISOString() });
        const { weeklyReport } = await import("./seo-data.js");
        await weeklyReport(ctx).catch((e) => ctx.log?.warn?.({ err: e.message }, "seo weekly report"));
      }
      if (!aiOf(ctx).provider) return [];
      if (ago(s.priceGuardAt) > DAY) {
        s = await saveSeoSettings(db, { priceGuardAt: new Date().toISOString() });
        const { priceGuard, tuneTitles } = await import("./seo-data.js");
        await priceGuard(ctx).catch((e) => ctx.log?.warn?.({ err: e.message }, "seo price guard"));
        if (s.autoPublish) await tuneTitles(ctx).catch((e) => ctx.log?.warn?.({ err: e.message }, "seo titles"));
      }
      const { rows: [w] } = await db.query("SELECT count(*)::int AS n FROM seo_keywords WHERE status = 'waiting'");
      if (w.n < 5 && ago(s.lastSuggestAt) > DAY) {
        s = await saveSeoSettings(db, { lastSuggestAt: new Date().toISOString() });
        await suggestKeywords(ctx).catch((e) => ctx.log?.warn?.({ err: e.message }, "seo keywords"));
      }
      const { rows: [r] } = await db.query("SELECT count(*)::int AS n, max(created_at) AS latest FROM seo_articles WHERE client_id IS NULL AND written_by = 'ai' AND created_at > now() - interval '7 days'");
      const gap = (7 * DAY) / Math.max(1, s.perWeek);
      if (r.n < s.perWeek && ago(r.latest) > gap * 0.9 && ago(s.lastTryAt) > 3 * 3_600_000) {
        s = await saveSeoSettings(db, { lastTryAt: new Date().toISOString() });
        try {
          await writeArticle(ctx);
          if (s.failures) await saveSeoSettings(db, { failures: 0, lastError: null });
        } catch (e) {
          const failures = (s.failures ?? 0) + 1;
          await saveSeoSettings(db, { failures, lastError: clip(e.message, 300) });
          if (failures === 3) await ctx.automation?.notify?.(`🟡 SEO engine: couldn't write an article 3 times in a row — ${clip(e.message, 200)}. It keeps trying every 3 hours. Admin → SEO engine.`);
        }
      }
    } catch (e) { ctx.log?.warn?.({ err: e.message }, "seo worker"); } finally { busy = false; }
    return [];
  };
}
