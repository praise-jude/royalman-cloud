// Paid SEO for clients ("SEO setup" one-time, "Monthly SEO" monthly; migration 059). Every client website gets:
//  1. A daily check: the free-scan score out of 100 with every problem, and every page in its sitemap (title,
//     description, main heading, not blocked). A site that goes down or drops 10+ points alerts the team.
//  2. Weekly: its pages sent to IndexNow (Bing → ChatGPT search) once the client's site serves our key file.
//  3. Monthly plan: 2 articles a month written by the AI from the facts the client gave us — kept as drafts for the
//     owner to approve and copy to the client's website. Never shown on royalmancloud.com.
//  4. Monthly plan: a report emailed to the client (score then and now, problems fixed, pages sent, articles).
// Clients are created by themselves when someone pays for an SEO package, or added by hand in Admin → SEO engine.
// Every fetch goes through publicNet, so a client domain pointing at a private address is never reached.
import { z } from "zod";
import { aiOf, checkSite, clip, indexNow, slugify, unknownPrices } from "./seo-engine.js";
import { publicNet, runSeoScan } from "./seo-scan.js";

export const SEO_PACKAGES = ["seo-setup", "seo-monthly"];
export const ARTICLES_PER_MONTH = 2;
const DAY = 86_400_000;
const ago = (t) => (t ? Date.now() - new Date(t).getTime() : Infinity);
const netOf = (ctx) => ctx.seoClientNet ?? ctx.seoScanNet ?? (ctx.seoClientNetCache ??= publicNet());
const hostOf = (url) => new URL(url).host.replace(/^www\./, "");

export function normaliseUrl(raw) {
  let s = String(raw ?? "").trim();
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  const u = new URL(s);
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname)) throw new Error("Enter a website address like yourbusiness.com.ng");
  return `https://${u.hostname.toLowerCase()}`;
}

// ---- Paid orders → clients; lapsed monthly plans pause by themselves and come back when renewed ----
export async function syncClients(ctx) {
  const { db } = ctx;
  const { rows } = await db.query(`SELECT r.id, r.customer_id, r.package_id, r.domain_name, r.details, r.status, r.renews_at, r.created_at, c.name AS customer_name
    FROM service_requests r JOIN customers c ON c.id = r.customer_id
    WHERE r.package_id = ANY($1) AND r.status <> 'cancelled' AND r.domain_name IS NOT NULL ORDER BY r.created_at`, [SEO_PACKAGES]);
  let added = 0;
  for (const r of rows) {
    let url;
    try { url = normaliseUrl(r.domain_name); } catch { continue; }
    const plan = r.package_id === "seo-monthly" ? "monthly" : "setup";
    const d = r.details ?? {};
    const facts = [d.business && `Business: ${d.business}`, d.about, d.notes, d.address && `Address: ${d.address}`].filter(Boolean).join("\n");
    const { rows: [cl] } = await db.query("SELECT * FROM seo_clients WHERE lower(url) = lower($1)", [url]);
    if (!cl) {
      await db.query("INSERT INTO seo_clients (customer_id, request_id, name, url, facts, plan) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",
        [r.customer_id, r.id, clip(d.business || r.customer_name || hostOf(url), 80), url, clip(facts, 4000), plan]);
      added++;
    } else if (cl.request_id !== r.id && (plan === "monthly" || cl.plan === "setup")) {
      // A newer order for the same website (e.g. setup first, then the monthly plan) takes over.
      await db.query("UPDATE seo_clients SET request_id = $2, plan = $3, customer_id = COALESCE(customer_id, $4), status = 'active', auto_paused = false WHERE id = $1", [cl.id, r.id, plan, r.customer_id]);
    }
  }
  // Monthly: paused 7 days after the paid month ends; back on when renewed. Setup: looked after for 45 days.
  await db.query(`UPDATE seo_clients s SET status = 'paused', auto_paused = true FROM service_requests r
    WHERE r.id = s.request_id AND s.status = 'active' AND (
      (s.plan = 'monthly' AND r.renews_at IS NOT NULL AND r.renews_at < now() - interval '7 days') OR
      (s.plan = 'setup' AND r.created_at < now() - interval '45 days') OR r.status = 'cancelled')`);
  await db.query(`UPDATE seo_clients s SET status = 'active', auto_paused = false FROM service_requests r
    WHERE r.id = s.request_id AND s.status = 'paused' AND s.auto_paused AND s.plan = 'monthly' AND r.status <> 'cancelled' AND r.renews_at > now()`);
  return added;
}

// A reminder 5 days before a monthly service runs out (once per period), so the customer can renew from My account.
export async function remindMonthly(ctx) {
  const { db, billing } = ctx;
  if (!billing?.notify) return 0;
  const { rows } = await db.query(`SELECT r.id, r.customer_id, r.domain_name, r.renews_at, p.name, p.price FROM service_requests r JOIN service_packages p ON p.id = r.package_id
    WHERE p.billing = 'monthly' AND r.status <> 'cancelled' AND r.renews_at BETWEEN now() AND now() + interval '5 days'`);
  for (const r of rows) {
    const when = new Date(r.renews_at).toLocaleDateString("en-NG", { day: "numeric", month: "long" });
    await billing.notify(r.customer_id, "service_renewal", `${r.name} renews on ${when}`,
      `Your ${r.name}${r.domain_name ? ` for ${r.domain_name}` : ""} is paid until ${when}. To keep it going, renew under My account → Services (₦${(Number(r.price) / 100).toLocaleString("en-NG")} for the next month). If you don't renew, we pause it 7 days later.`,
      `svc-renew:${r.id}:${new Date(r.renews_at).toISOString().slice(0, 10)}`);
  }
  return rows.length;
}

// ---- Daily check ----
export async function checkClient(ctx, client, { ping = false } = {}) {
  const { db } = ctx;
  const net = netOf(ctx);
  const host = new URL(client.url).host;
  let scan = null, scanError = null;
  try { scan = await runSeoScan(host, { net }); } catch (e) { scanError = clip(e.message, 200); }
  let site = null;
  try { site = await checkSite({ ...ctx, seoFetch: net.fetch }, { name: client.name, url: client.url }); } catch (e) { site = { error: clip(e.message, 200), pages: [], urls: [] }; }
  const prev = client.last_check ?? null;
  const pages = site.pages ?? [];
  const check = {
    at: new Date().toISOString(),
    score: scan?.score ?? null, status: scan?.status ?? null, error: scanError ?? site.error ?? null,
    counts: scan?.counts ?? null, areas: scan?.areas ?? null,
    issues: (scan?.issues ?? []).map((i) => ({ code: i.code, level: i.level, title: i.title, advice: i.advice })),
    pages: pages.length, pageProblems: pages.filter((p) => p.issues?.length).map((p) => ({ path: p.path, issues: p.issues })).slice(0, 40),
    sitemap: site.sitemap ?? 0, keyOk: Boolean(site.keyOk),
    startIssues: prev?.startIssues ?? (scan ? scan.issues.map((i) => i.code) : null),
  };
  let pinged = false;
  if (ping && site.keyOk && site.urls?.length) { const r = await indexNow(ctx, site.urls, { base: site.url }).catch(() => null); pinged = Boolean(r?.ok); }
  await db.query(`UPDATE seo_clients SET last_check = $2, last_check_at = now(), score = COALESCE($3, score), first_score = COALESCE(first_score, $3),
    last_ping_at = CASE WHEN $4 THEN now() ELSE last_ping_at END WHERE id = $1`, [client.id, JSON.stringify(check), check.score, ping]);

  // Alerts for the team: down, or a big drop. At most one a day per client.
  const down = !scan || scan.status === "down";
  const drop = scan && client.score != null && client.score - scan.score >= 10;
  if ((down || drop) && ago(client.last_alert_at) > DAY) {
    const text = down ? `${client.name} (${host}) can't be reached${scanError ? `: ${scanError}` : ""}` : `${client.name} (${host}) dropped from ${client.score} to ${scan.score}/100`;
    await db.query("UPDATE seo_clients SET last_alert_at = now() WHERE id = $1", [client.id]);
    await db.query("INSERT INTO notifications (kind, subject, body, channel) VALUES ('seo_client', $1, $2, 'staff')", [`SEO client: ${text}`, `${text}. Admin → SEO engine → Clients.`]).catch(() => {});
    await ctx.automation?.notify?.(`🔴 SEO client: ${text}. Admin → SEO engine → Clients.`)?.catch?.(() => {});
  }
  return { ...check, pinged };
}

// ---- Articles for a client, from the facts the client gave us ----
const CLIENT_SYSTEM = `You write a helpful article for a Nigerian business's own website, so people searching Google or asking ChatGPT find that business.
Rules:
- Pick (or use the given) search question a real customer of this business in Nigeria would type, and answer it directly in the first paragraph, in 2 or 3 sentences.
- Then practical help in plain English. Short paragraphs. 600 to 1000 words.
- About the business, state only what FACTS says. Never invent prices, discounts, opening hours, addresses, phone numbers, guarantees, awards, years in business, customer numbers, reviews or statistics. Copy any price exactly as FACTS writes it.
- No legal, medical or financial claims beyond FACTS. Do not name or criticise competitors.
- Mention the business by name 1 to 3 times where it genuinely helps the reader. No links.
- Body in markdown: ## and ### headings, paragraphs, "- " bullets, "1. " numbered steps, **bold**. No tables, images, HTML, links, horizontal rules (---) or # title.
Reply with JSON only: {"topic": "the search question answered", "title": "under 60 characters, contains the search phrase", "description": "120 to 155 characters", "body": "markdown", "faq": [{"q": "question", "a": "1 to 3 sentence answer"}]} with 3 to 5 faq items.`;

const ClientArticle = z.object({
  topic: z.string().min(4).transform((s) => clip(s, 120)).optional(),
  title: z.string().min(10).transform((s) => clip(s, 70)),
  description: z.string().min(40).transform((s) => clip(s, 160)),
  body: z.string().min(1500).max(20000),
  faq: z.array(z.object({ q: z.string().min(5).max(200), a: z.string().min(5).max(800) })).max(8).default([]),
});

// Naira amounts the client's facts mention, so an article quoting another price is flagged.
export function pricesIn(text) {
  const out = new Set();
  for (const m of String(text).matchAll(/(?:₦|NGN\s?|N(?=\d))\s?(\d[\d,]*(?:\.\d+)?)(\s?[kK]\b)?/g)) {
    let n = Number(m[1].replace(/,/g, ""));
    if (m[2]) n *= 1000;
    if (Number.isFinite(n) && n > 0) out.add(Math.round(n));
  }
  return out;
}
const noLinks = (md) => md.replace(/!?\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/<[^>]+>/g, "");

export async function writeClientArticle(ctx, client, topic) {
  const { db } = ctx;
  if (String(client.facts ?? "").trim().length < 80) throw new Error(`Add a few lines about ${client.name} first (what they sell, where, prices) — articles only use those facts`);
  const { rows: older } = await db.query("SELECT title, keyword FROM seo_articles WHERE client_id = $1 ORDER BY created_at DESC LIMIT 30", [client.id]);
  const user = `BUSINESS: ${client.name} — ${client.url}\n\nFACTS:\n${client.facts}\n\nArticles already written (don't repeat these topics):\n${older.map((a) => `- ${a.title}`).join("\n") || "none"}\n\n${topic ? `Search question to answer: "${topic}"` : "Choose a new search question this business's customers ask."}`;
  const a = ClientArticle.parse(await aiOf(ctx).json(CLIENT_SYSTEM, user));
  const body = noLinks(a.body.replace(/^#\s.*\n+/, ""));
  const faq = a.faq.map((f) => ({ q: clip(f.q, 200), a: noLinks(f.a) }));
  const wrong = unknownPrices([a.title, a.description, body, ...faq.map((f) => f.a)].join("\n"), pricesIn(client.facts));
  const note = wrong.length ? `Check: ${wrong.slice(0, 5).join(", ")} ${wrong.length > 1 ? "aren't" : "isn't"} in the client's facts` : null;
  const base = `${slugify(hostOf(client.url).split(".")[0])}-${slugify(a.title)}`.slice(0, 80);
  let slug = base;
  for (let i = 2; (await db.query("SELECT 1 FROM seo_articles WHERE slug = $1", [slug])).rowCount; i++) slug = `${base}-${i}`;
  const { rows: [row] } = await db.query(`INSERT INTO seo_articles (slug, keyword, title, description, body, faq, status, note, client_id) VALUES ($1,$2,$3,$4,$5,$6,'draft',$7,$8) RETURNING *`,
    [slug, topic ? clip(topic, 120) : a.topic ?? null, a.title, a.description, body, JSON.stringify(faq), note, client.id]);
  return row;
}

// ---- Monthly report ----
export async function clientReport(ctx, client) {
  const { db } = ctx;
  const c = client.last_check ?? {};
  const host = hostOf(client.url);
  const since = client.last_report_at ?? client.created_at;
  const { rows: [p] } = await db.query("SELECT coalesce(sum(urls) FILTER (WHERE ok), 0)::int AS sent FROM seo_pings WHERE at > $1 AND detail LIKE $2", [since, `${host}:%`]);
  const { rows: [a] } = await db.query("SELECT count(*)::int AS n FROM seo_articles WHERE client_id = $1 AND status = 'published' AND published_at > $2", [client.id, since]);
  const now = new Set((c.issues ?? []).map((i) => i.code));
  const fixed = (c.startIssues ?? []).filter((code) => !now.has(code)).length;
  const lines = [
    `Here is this month's report for ${host}.`,
    "",
    c.score != null ? `Website score: ${c.score}/100${client.first_score != null && client.first_score !== c.score ? ` (it was ${client.first_score} when we started)` : ""}.` : "We couldn't reach the website at the last check — our team is looking into it.",
    fixed ? `Problems fixed since we started: ${fixed}.` : null,
    `Pages checked: ${c.pages ?? 0}${c.pageProblems?.length ? `, ${c.pageProblems.length} still to improve` : ", all looking good"}.`,
    p.sent ? `Pages sent to Bing and ChatGPT search this month: ${p.sent}.` : null,
    a.n ? `New articles for your website this month: ${a.n}.` : null,
    ...(c.issues?.length ? ["", "What we're working on next:", ...c.issues.slice(0, 3).map((i) => `- ${i.title}`)] : []),
    "",
    "Reply to this email or chat with us on WhatsApp if you have questions.",
  ].filter((x) => x !== null);
  return { subject: `Your SEO report for ${host}`, body: lines.join("\n") };
}

export async function sendClientReport(ctx, client) {
  if (!client.customer_id || !ctx.billing?.notify) throw new Error("This client isn't linked to a customer account, so there's no one to email");
  const r = await clientReport(ctx, client);
  await ctx.billing.notify(client.customer_id, "seo_report", r.subject, r.body, `seo-report:${client.id}:${new Date().toISOString().slice(0, 10)}`);
  await ctx.db.query("UPDATE seo_clients SET last_report_at = now() WHERE id = $1", [client.id]);
  return r;
}

// ---- Worker: runs by itself every 10 minutes, whether or not the owner's own SEO engine is switched on ----
export function createSeoClientWorker(ctx) {
  let last = 0, busy = false;
  const test = ctx.cfg.env === "test";
  const tried = new Map(); // client id → last failed article attempt, so a failing AI is retried every 6 hours, not every run
  return async () => {
    if (busy || Date.now() - last < (test ? 0 : 600_000)) return [];
    last = Date.now(); busy = true;
    const { db } = ctx;
    try {
      await db.query("INSERT INTO settings (key, value) VALUES ('seo_client_worker', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ at: new Date().toISOString() })]);
      await syncClients(ctx);
      await remindMonthly(ctx).catch((e) => ctx.log?.warn?.({ err: e.message }, "seo renew reminders"));
      const { rows: clients } = await db.query("SELECT * FROM seo_clients WHERE status = 'active' ORDER BY last_check_at NULLS FIRST LIMIT 50");
      const hasAi = Boolean(aiOf(ctx).provider);
      let drafted = 0;
      for (const cl of clients) {
        try {
          if (ago(cl.last_check_at) > DAY) {
            const check = await checkClient(ctx, cl, { ping: ago(cl.last_ping_at) > 7 * DAY });
            Object.assign(cl, { last_check: check, score: check.score ?? cl.score, first_score: cl.first_score ?? check.score });
          }
          if (cl.plan !== "monthly") continue;
          if (hasAi && String(cl.facts).trim().length >= 80) {
            const { rows: [m] } = await db.query("SELECT count(*)::int AS n, max(created_at) AS latest FROM seo_articles WHERE client_id = $1 AND created_at > date_trunc('month', now())", [cl.id]);
            // Spread over the month: one about every two weeks.
            if (m.n < ARTICLES_PER_MONTH && ago(m.latest) > 12 * DAY && ago(tried.get(cl.id)) > 6 * 3_600_000) {
              try { await writeClientArticle(ctx, cl); drafted++; tried.delete(cl.id); }
              catch (e) { tried.set(cl.id, Date.now()); ctx.log?.warn?.({ err: e.message, client: cl.url }, "seo client article"); }
            }
          }
          if (cl.reports && cl.customer_id && ago(cl.created_at) > 25 * DAY && ago(cl.last_report_at) > 30 * DAY && cl.last_check) await sendClientReport(ctx, cl);
        } catch (e) { ctx.log?.warn?.({ err: e.message, client: cl.url }, "seo client"); }
      }
      if (drafted) await ctx.automation?.notify?.(`📝 SEO clients: ${drafted} new article${drafted > 1 ? "s" : ""} waiting for your approval. Admin → SEO engine → Clients.`)?.catch?.(() => {});
    } catch (e) { ctx.log?.warn?.({ err: e.message }, "seo client worker"); } finally { busy = false; }
    return [];
  };
}

