// Admin → SEO engine (owner only, "ai.manage"): the switch, how many articles a week, auto-publish, the search phrases,
// every article the AI wrote (read, edit, publish, hide), what was sent to search engines and the daily page check.
import { createReportFollowupsWorker } from "../lib/report-followups.js";
import { syncTutorials } from "../lib/tutorials.js";
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { getSetting, setSetting } from "./overview.js";
import { DEFAULT_SITES, PAGES, addKeywords, checkAllSites, createSeoAI, createSeoFreshPinger, createSeoWorker, indexNow, publicPaths, sendNewPages, runAudit, saveSeoSettings, seedKeywords, seoSettings, suggestKeywords, unknownPrices, writeArticle } from "../lib/seo-engine.js";
import { ENGINES, crawlSummary, indexWatch, notIndexed, syncSearchData, weeklyReport } from "../lib/seo-data.js";
import { writeFixes } from "../lib/seo-fixes.js";
import { normaliseDomain } from "../lib/seo-scan.js";
import { createWebsiteServicesWorker } from "../lib/website-services.js";
import { FIX_NAMES, applyFix, checkSite, createAiVisibilityWorker, enginesOf, syncAiSites } from "../lib/ai-visibility.js";
import { checkClient, clientReport, createSeoClientWorker, normaliseUrl, sendClientReport, syncClients, writeClientArticle } from "../lib/seo-clients.js";

const CHECKLIST = ["google", "bing", "business"];

export default async function seoAdminRoutes(app, { ctx }) {
  const { db } = ctx;
  ctx.automation?.addCheck?.(createSeoWorker(ctx));
  ctx.automation?.addCheck?.(createReportFollowupsWorker(ctx));
  // The team's tutorials (src/content/tutorials.js) go onto the blog at start-up (tests call syncTutorials themselves).
  // New or changed ones are sent to IndexNow (Bing, and through it ChatGPT search) straight away.
  if (ctx.cfg.env !== "test") {
    const changed = [];
    syncTutorials(ctx.db, undefined, changed).then(async (n) => {
      if (!n) return;
      ctx.log?.info?.({ n }, "tutorials published");
      await indexNow(ctx, [...changed.map((s) => `/blog/${s}`), "/blog"]);
    }).catch((e) => ctx.log?.warn?.({ err: e.message }, "tutorials"));
    sendNewPages(ctx).catch((e) => ctx.log?.warn?.({ err: e.message }, "new pages to IndexNow")); // new service pages, once
  }
  ctx.automation?.addCheck?.(createSeoFreshPinger(ctx));
  ctx.automation?.addCheck?.(createSeoClientWorker(ctx));
  ctx.automation?.addCheck?.(createAiVisibilityWorker(ctx));
  ctx.automation?.addCheck?.(createWebsiteServicesWorker(ctx)); // audits, competitor reports, Website Care, off-site backups
  const OWNER = { config: { perm: "ai.manage" } };

  // AI Visibility (GEO & AEO): which engines have keys, and every website on a plan.
  app.get("/api/seo/ai-visibility", OWNER, async () => {
    await syncAiSites(ctx);
    const { rows } = await db.query(`SELECT s.id, s.url, s.name, s.plan, s.status, s.ai_score, s.first_ai_score, s.checked_at, s.tracked_at, c.email,
        (SELECT count(*)::int FROM ai_questions q WHERE q.site_id = s.id) AS questions,
        (SELECT count(*)::int FROM ai_fixes f WHERE f.site_id = s.id AND f.status = 'draft') AS waiting,
        (SELECT count(*)::int FROM ai_fixes f WHERE f.site_id = s.id AND f.status = 'manual') AS manual
      FROM ai_sites s LEFT JOIN customers c ON c.id = s.customer_id ORDER BY s.created_at DESC LIMIT 300`);
    const { rows: pk } = await db.query("SELECT id, price, active FROM service_packages WHERE id IN ('ai-visibility', 'ai-visibility-business')");
    const on = await enginesOf(ctx);
    const saved = await getSetting(db, "ai_visibility_keys", {}) ?? {};
    return { engines: { ...Object.fromEntries(["perplexity", "gemini", "chatgpt", "claude"].map((e) => [e, e in on])), serper: Boolean(ctx.rankChecker ?? ctx.rankCheckerCache) },
      claudeOff: Boolean(saved.claudeOff), claudeOwnKey: Boolean(saved.claude), packages: pk.map((p) => ({ ...p, price: Number(p.price) })), sites: rows };
  });
  // One website's fixes, so the owner can apply them from here (same steps as the customer's Approve button).
  const aiSite = async (id) => z.string().uuid().safeParse(id).success ? (await db.query("SELECT * FROM ai_sites WHERE id = $1", [id])).rows[0] : null;
  app.get("/api/seo/ai-visibility/:id/fixes", OWNER, async (req, reply) => {
    const s = await aiSite(req.params.id);
    if (!s) return reply.code(404).send({ error: "website not found" });
    const { rows } = await db.query("SELECT id, kind, content, status, via, note, updated_at FROM ai_fixes WHERE site_id = $1 AND status <> 'dismissed' ORDER BY (status IN ('draft', 'failed', 'manual')) DESC, created_at", [s.id]);
    return { site: { id: s.id, url: s.url, status: s.status }, fixes: rows.map((f) => ({ ...f, name: FIX_NAMES[f.kind] ?? f.kind })) };
  });
  // approve: apply it (by itself where we can, otherwise it becomes "to paste"); dismiss: not needed;
  // done: the owner pasted a "to paste" fix on the website by hand.
  app.post("/api/seo/ai-visibility/:id/fixes/:fid/:action", OWNER, async (req, reply) => {
    const s = await aiSite(req.params.id);
    const action = req.params.action;
    if (!s || !["approve", "dismiss", "done"].includes(action) || !z.string().uuid().safeParse(req.params.fid).success) return reply.code(404).send({ error: "not found" });
    const { rows: [f] } = await db.query("SELECT * FROM ai_fixes WHERE id = $1 AND site_id = $2", [req.params.fid, s.id]);
    if (!f) return reply.code(404).send({ error: "fix not found" });
    let out;
    if (action === "dismiss") {
      await db.query("UPDATE ai_fixes SET status = 'dismissed', updated_at = now() WHERE id = $1", [f.id]);
      out = { status: "dismissed" };
    } else if (action === "done") {
      if (f.status !== "manual") return reply.code(409).send({ error: "only a fix waiting to be pasted can be marked done" });
      await db.query("UPDATE ai_fixes SET status = 'applied', via = 'manual', note = 'Added to the website by hand.', updated_at = now() WHERE id = $1", [f.id]);
      out = { status: "applied" };
    } else {
      if (!["draft", "failed", "manual"].includes(f.status)) return reply.code(409).send({ error: "this fix is already being applied" });
      const done = await applyFix(ctx, s, f);
      out = { status: done.status, via: done.via, note: done.note };
    }
    await audit(db, req, `seo.ai_fix_${action}`, f.id, { site: s.url, kind: f.kind });
    return out;
  });
  // Check the website again now (score, readiness and fixes), instead of waiting for the weekly check.
  app.post("/api/seo/ai-visibility/:id/check", OWNER, async (req, reply) => {
    const s = await aiSite(req.params.id);
    if (!s) return reply.code(404).send({ error: "website not found" });
    const fresh = await checkSite(ctx, s);
    return { aiScore: fresh.ai_score };
  });
  // The owner pastes an engine's API key: kept sealed, never shown again. An empty value removes it.
  app.put("/api/seo/ai-visibility/keys", OWNER, async (req) => {
    const b = z.object({ engine: z.enum(["perplexity", "gemini", "chatgpt", "claude", "serper"]), key: z.string().trim().max(300).regex(/^[A-Za-z0-9_\-.]*$/, "paste only the key").optional().default(""),
      off: z.boolean().optional() }).parse(req.body ?? {});
    const saved = { ...(await getSetting(db, "ai_visibility_keys", {}) ?? {}) };
    if (b.key) saved[b.engine] = await ctx.sealer.seal(b.key); else if (b.off === undefined) delete saved[b.engine];
    // Claude uses the server's Anthropic key unless switched off here.
    if (b.engine === "claude" && b.off !== undefined) { if (b.off) saved.claudeOff = true; else delete saved.claudeOff; }
    await setSetting(db, "ai_visibility_keys", saved);
    ctx.aiEnginesAt = 0;
    await audit(db, req, "seo.ai_key", b.engine, { set: !!b.key });
    return { ok: true };
  });
  // Search data for the dashboard: per engine totals, the top phrases, and the ones close to page 1.
  async function searchView() {
    const status = await getSetting(db, "seo_search_status", {});
    const { rows: totals } = await db.query("SELECT engine, sum(clicks)::int AS clicks, sum(impressions)::int AS impressions, count(*)::int AS queries FROM seo_search WHERE site = '' GROUP BY engine");
    const { rows: bySite } = await db.query("SELECT site, engine, sum(clicks)::int AS clicks, sum(impressions)::int AS impressions, count(*)::int AS queries FROM seo_search WHERE site <> '' GROUP BY site, engine");
    const { rows: siteTop } = await db.query("SELECT site, engine, query, clicks, impressions, position FROM (SELECT *, row_number() OVER (PARTITION BY site ORDER BY clicks DESC, impressions DESC) AS n FROM seo_search WHERE site <> '') x WHERE n <= 8");
    const { rows: top } = await db.query("SELECT engine, query, clicks, impressions, position, page FROM seo_search WHERE site = '' ORDER BY clicks DESC, impressions DESC LIMIT 60");
    const { rows: close } = await db.query("SELECT engine, query, impressions, position, page FROM seo_search WHERE site = '' AND position BETWEEN 4 AND 30 ORDER BY impressions DESC LIMIT 30");
    const key = ctx.cfg.seoData?.googleKeyFile;
    return { status, totals, bySite, siteTop: siteTop.map((r) => ({ ...r, position: r.position == null ? null : Number(r.position) })), top: top.map((r) => ({ ...r, position: r.position == null ? null : Number(r.position) })), close: close.map((r) => ({ ...r, position: Number(r.position) })),
      googleReady: Boolean(status.google?.connected), bingReady: Boolean(status.bing?.connected), googleEmail: status.google?.email ?? null, keyFile: key };
  }

  // Which pages Google has in its search (the daily index watch).
  async function indexView() {
    const idx = await getSetting(db, "seo_index", null);
    if (!idx) return null;
    return { at: idx.at, site: idx.site, total: idx.total, checked: idx.checked, indexed: idx.indexed, missing: notIndexed(idx) };
  }
  app.post("/api/seo/index/check", OWNER, async () => {
    const r = await indexWatch(ctx, { batch: 120 });
    if (r.skipped) throw Object.assign(new Error(`Couldn't ask Google: ${r.skipped}.`), { statusCode: 400 });
    return { asked: r.asked, indexed: r.indexed, total: r.total };
  });

  app.get("/api/seo", OWNER, async () => {
    await seedKeywords(db);
    const s = await seoSettings(db);
    const ai = ctx.seoAi ?? createSeoAI(ctx.cfg);
    const { rows: [k] } = await db.query(`SELECT
        (SELECT count(*)::int FROM seo_articles WHERE client_id IS NULL AND status = 'published') AS published,
        (SELECT count(*)::int FROM seo_articles WHERE client_id IS NULL AND status = 'draft') AS drafts,
        (SELECT count(*)::int FROM seo_keywords WHERE status = 'waiting') AS waiting,
        (SELECT count(*)::int FROM seo_articles WHERE client_id IS NULL AND created_at > now() - interval '7 days') AS week`);
    const { rows: articles } = await db.query("SELECT id, slug, keyword, title, description, body, faq, page, status, note, written_by, created_at, published_at, old_title, title_tuned_at FROM seo_articles WHERE client_id IS NULL ORDER BY created_at DESC LIMIT 200");
    const { rows: keywords } = await db.query("SELECT id, keyword, page, source, status, created_at FROM seo_keywords ORDER BY (status = 'waiting') DESC, created_at DESC LIMIT 300");
    const { rows: pings } = await db.query("SELECT urls, engine, ok, detail, at FROM seo_pings ORDER BY at DESC LIMIT 15");
    const sitesChecked = await getSetting(db, "seo_sites", null);
    // One line for each website: the scan where they asked for help, otherwise the newest finished one. A website in
    // the owner's own scans isn't listed again here unless its visitor asked for help.
    const { rows: scans } = await db.query(`SELECT * FROM (
        SELECT DISTINCT ON (domain) id, domain, status, score, name, email, phone, lead_at, bool_or(contacted) OVER (PARTITION BY domain) AS contacted, owner_key, created_at,
          result->'counts' AS counts, result->'areas' AS areas
        FROM seo_scans v WHERE COALESCE(ip_hash, '') NOT IN ('finder', 'owner')
          AND (lead_at IS NOT NULL OR NOT EXISTS (SELECT 1 FROM seo_scans o WHERE o.ip_hash = 'owner' AND o.domain = v.domain))
        ORDER BY domain, (lead_at IS NOT NULL) DESC, (status = 'done') DESC, created_at DESC) x
      ORDER BY (lead_at IS NOT NULL AND NOT contacted) DESC, created_at DESC LIMIT 100`);
    const { rows: [sk] } = await db.query("SELECT count(*)::int AS scans, count(lead_at)::int AS leads FROM seo_scans WHERE created_at > now() - interval '30 days' AND COALESCE(ip_hash, '') NOT IN ('finder', 'owner')");
    const base = String(ctx.cfg.portalUrl).replace(/\/$/, "");
    await syncClients(ctx).catch(() => {});
    const { rows: clients } = await db.query(`SELECT s.*, c.name AS customer_name, c.email AS customer_email, r.renews_at, r.package_id
      FROM seo_clients s LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN service_requests r ON r.id = s.request_id ORDER BY (s.status = 'active') DESC, s.created_at DESC`);
    const { rows: clientArticles } = await db.query("SELECT id, slug, client_id, keyword, title, description, body, faq, status, note, created_at, published_at FROM seo_articles WHERE client_id IS NOT NULL ORDER BY created_at DESC LIMIT 300");
    const packages = (await db.query("SELECT id, name, price, billing, active FROM service_packages WHERE id IN ('seo-setup', 'seo-monthly') ORDER BY sort")).rows.map((p) => ({ ...p, price: Number(p.price) }));
    return {
      clients: clients.map((c) => ({ ...c, articles: clientArticles.filter((a) => a.client_id === c.id) })), packages,
      settings: { on: s.on, perWeek: s.perWeek, autoPublish: s.autoPublish, checklist: s.checklist ?? {}, failures: s.failures ?? 0, lastError: s.lastError ?? null },
      ai: ai.provider, base, kpis: k, pages: PAGES.map(([p]) => p),
      articles: articles.map((a) => ({ ...a, link: `${base}/blog/${a.slug}` })),
      scans: scans.map(({ owner_key, ...x }) => ({ ...x, link: `${base}/seo-scan?id=${x.id}&key=${owner_key}`, clientLink: `${base}/seo-scan?id=${x.id}` })), scans30: sk,
      sites: (s.sites ?? DEFAULT_SITES).map((x) => ({ ...x, check: (sitesChecked ?? {})[x.url.replace(/\/$/, "")] ?? null })), indexnowKey: s.key,
      keywords, pings, audit: await getSetting(db, "seo_audit", null),
      links: { sitemap: `${base}/sitemap.xml`, llms: `${base}/llms.txt`, blog: `${base}/blog` },
      crawls: await crawlSummary(db), engines: ENGINES, search: await searchView(),
      index: await indexView(),
    };
  });

  app.put("/api/seo/settings", OWNER, async (req) => {
    const b = z.object({ on: z.boolean().optional(), perWeek: z.number().int().min(1).max(14).optional(), autoPublish: z.boolean().optional(),
      checklist: z.partialRecord(z.enum(CHECKLIST), z.boolean()).optional() }).parse(req.body ?? {});
    const cur = await seoSettings(db);
    const s = await saveSeoSettings(db, { ...b, ...(b.checklist ? { checklist: { ...(cur.checklist ?? {}), ...b.checklist } } : {}) });
    await audit(db, req, "seo.settings", null, b);
    return { on: s.on, perWeek: s.perWeek, autoPublish: s.autoPublish, checklist: s.checklist ?? {} };
  });

  app.post("/api/seo/keywords", OWNER, async (req) => {
    const b = z.object({ keywords: z.array(z.string().min(4).max(120)).min(1).max(50), page: z.string().max(60).optional() }).parse(req.body ?? {});
    const added = await addKeywords(db, b.keywords.map((keyword) => ({ keyword, page: b.page })), "owner");
    await audit(db, req, "seo.keywords.add", null, { added });
    return { added };
  });
  app.post("/api/seo/keywords/suggest", OWNER, async (req, reply) => {
    try { return { added: await suggestKeywords(ctx, 15) }; }
    catch (e) { return reply.code(502).send({ error: e.message }); }
  });
  app.post("/api/seo/keywords/:id/:action", OWNER, async (req, reply) => {
    const { id, action } = z.object({ id: z.coerce.number().int(), action: z.enum(["skip", "restore", "delete"]) }).parse(req.params);
    if (action === "delete") await db.query("DELETE FROM seo_keywords WHERE id = $1", [id]);
    else await db.query("UPDATE seo_keywords SET status = $2 WHERE id = $1", [id, action === "skip" ? "skipped" : "waiting"]);
    return { ok: true };
  });

  // Write one now (takes up to a minute or two).
  app.post("/api/seo/write", OWNER, async (req, reply) => {
    const b = z.object({ keyword: z.string().min(4).max(120).optional() }).parse(req.body ?? {});
    try {
      const a = await writeArticle(ctx, b.keyword);
      await audit(db, req, "seo.write", String(a.id), { keyword: a.keyword, status: a.status });
      return { id: a.id, slug: a.slug, title: a.title, status: a.status, note: a.note };
    } catch (e) { return reply.code(e.name === "ZodError" ? 502 : 400).send({ error: e.name === "ZodError" ? "The AI's article was too short or incomplete — try again" : e.message }); }
  });

  app.patch("/api/seo/articles/:id", OWNER, async (req, reply) => {
    const id = z.coerce.number().int().parse(req.params.id);
    const b = z.object({ title: z.string().min(10).max(90).optional(), description: z.string().min(40).max(200).optional(), body: z.string().min(200).max(30000).optional(),
      status: z.enum(["draft", "published", "hidden"]).optional() }).parse(req.body ?? {});
    const { rows: [a] } = await db.query(`UPDATE seo_articles SET title = COALESCE($2, title), description = COALESCE($3, description), body = COALESCE($4, body),
        status = COALESCE($5, status), note = CASE WHEN $5 = 'published' THEN NULL ELSE note END,
        published_at = CASE WHEN $5 = 'published' THEN COALESCE(published_at, now()) ELSE published_at END, updated_at = now()
      WHERE id = $1 RETURNING id, slug, status, client_id`, [id, b.title ?? null, b.description ?? null, b.body ?? null, b.status ?? null]);
    if (!a) return reply.code(404).send({ error: "Article not found" });
    // Publishing or editing by hand means the owner has seen the prices in it: the price guard leaves those alone.
    if (b.status === "published" || b.title || b.description || b.body) {
      const { rows: [full] } = await db.query("SELECT title, description, body, faq FROM seo_articles WHERE id = $1", [id]);
      const seen = unknownPrices([full.title, full.description, full.body, ...(full.faq ?? []).map((f) => f.a)].join("\n"), new Set());
      await db.query("UPDATE seo_articles SET accepted_prices = $2 WHERE id = $1", [id, seen]);
    }
    if (a.status === "published" && !a.client_id) await indexNow(ctx, [`/blog/${a.slug}`, "/blog"]).catch(() => {});
    await audit(db, req, "seo.article", String(id), { status: b.status, edited: Boolean(b.title || b.description || b.body) });
    return a;
  });
  app.delete("/api/seo/articles/:id", OWNER, async (req) => {
    const id = z.coerce.number().int().parse(req.params.id);
    await db.query("DELETE FROM seo_articles WHERE id = $1", [id]);
    await audit(db, req, "seo.article.delete", String(id), null);
    return { ok: true };
  });

  app.post("/api/seo/scans/:id/contacted", OWNER, async (req) => {
    const id = z.string().uuid().parse(req.params.id);
    await db.query("UPDATE seo_scans SET contacted = NOT contacted WHERE id = $1", [id]);
    return { ok: true };
  });

  // Deletes every free scan of that website, so it doesn't come back as an older line. Their report links stop working.
  app.delete("/api/seo/scans/:id", OWNER, async (req, reply) => {
    const id = z.string().uuid().parse(req.params.id);
    const { rows } = await db.query(`DELETE FROM seo_scans WHERE COALESCE(ip_hash, '') NOT IN ('finder', 'owner')
      AND domain = (SELECT domain FROM seo_scans WHERE id = $1) RETURNING domain`, [id]);
    if (!rows.length) return reply.code(404).send({ error: "Scan not found" });
    await audit(db, req, "seo.scan.delete", id, { domain: rows[0].domain, scans: rows.length });
    return { ok: true };
  });

  app.put("/api/seo/sites", OWNER, async (req) => {
    const b = z.object({ sites: z.array(z.object({ name: z.string().trim().min(2).max(60), url: z.string().trim().url().regex(/^https:\/\//).max(200) })).max(20) }).parse(req.body ?? {});
    const sites = b.sites.map((x) => ({ name: x.name, url: x.url.replace(/\/$/, "") }));
    await saveSeoSettings(db, { sites });
    await audit(db, req, "seo.sites", null, { sites: sites.map((x) => x.url) });
    return { sites };
  });
  // Reading every page of every website can take minutes: answer after 20 seconds at the latest and let it finish
  // behind the scenes (the results show on the page when saved). A second press joins the check already running.
  let checking = null;
  app.post("/api/seo/sites/check", OWNER, async (req) => {
    if (!checking) {
      checking = checkAllSites(ctx, { ping: Boolean(req.body?.ping) }).finally(() => { checking = null; });
      checking.catch((e) => req.log.error(e));
    }
    let timer;
    const later = new Promise((r) => { timer = setTimeout(r, 20_000, { running: true }); });
    return Promise.race([checking, later]).finally(() => clearTimeout(timer));
  });

  app.post("/api/seo/ping", OWNER, async () => indexNow(ctx, await publicPaths(db)));
  app.post("/api/seo/report", OWNER, async () => ({ text: await weeklyReport(ctx) }));
  app.post("/api/seo/search/sync", OWNER, async (req) => {
    const r = await syncSearchData(ctx);
    await setSetting(db, "seo_search_status", r);
    return r;
  });
  app.post("/api/seo/audit", OWNER, async (req, reply) => (await runAudit(ctx)) ?? reply.code(400).send({ error: "The website address isn't set" }));

  // The AI fix writer (lib/seo-fixes.js): new wording for a client's home page.
  app.post("/api/seo-fixes", OWNER, async (req, reply) => {
    const { website } = z.object({ website: z.string().min(3).max(300) }).parse(req.body ?? {});
    const domain = normaliseDomain(website);
    if (!domain) return reply.code(400).send({ error: "Enter a website, like mybusiness.com.ng" });
    try {
      const fixes = await writeFixes(ctx, domain);
      await audit(db, req, "seo.fixes", domain, null);
      return fixes;
    } catch (e) { if (!e.statusCode) throw e; return reply.code(e.statusCode).send({ error: e.message }); }
  });

  // ---- Paying SEO clients ----
  const findClient = async (id) => (await db.query("SELECT * FROM seo_clients WHERE id = $1", [z.string().uuid().parse(id)])).rows[0];
  app.post("/api/seo/clients", OWNER, async (req, reply) => {
    const b = z.object({ name: z.string().trim().min(2).max(80), url: z.string().trim().min(4).max(200), facts: z.string().max(4000).default(""),
      plan: z.enum(["setup", "monthly"]).default("monthly"), customerEmail: z.string().trim().email().optional().or(z.literal("")) }).parse(req.body ?? {});
    let url;
    try { url = normaliseUrl(b.url); } catch (e) { return reply.code(400).send({ error: e.message }); }
    const cust = b.customerEmail ? (await db.query("SELECT id FROM customers WHERE lower(email) = lower($1)", [b.customerEmail])).rows[0] : null;
    if (b.customerEmail && !cust) return reply.code(400).send({ error: "No customer account with that email — they can sign up first, or leave it empty" });
    const { rows: [c] } = await db.query("INSERT INTO seo_clients (customer_id, name, url, facts, plan) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING *",
      [cust?.id ?? null, b.name, url, b.facts, b.plan]);
    if (!c) return reply.code(409).send({ error: "That website is already a client" });
    await audit(db, req, "seo.client.add", c.id, { url });
    return c;
  });
  app.patch("/api/seo/clients/:id", OWNER, async (req, reply) => {
    const c = await findClient(req.params.id);
    if (!c) return reply.code(404).send({ error: "Client not found" });
    const b = z.object({ name: z.string().trim().min(2).max(80).optional(), facts: z.string().max(4000).optional(), status: z.enum(["active", "paused"]).optional(),
      plan: z.enum(["setup", "monthly"]).optional(), reports: z.boolean().optional() }).parse(req.body ?? {});
    await db.query(`UPDATE seo_clients SET name = COALESCE($2, name), facts = COALESCE($3, facts), status = COALESCE($4, status), plan = COALESCE($5, plan),
      reports = COALESCE($6, reports), auto_paused = CASE WHEN $4 IS NULL THEN auto_paused ELSE false END WHERE id = $1`,
    [c.id, b.name ?? null, b.facts ?? null, b.status ?? null, b.plan ?? null, b.reports ?? null]);
    await audit(db, req, "seo.client", c.id, { ...b, facts: b.facts === undefined ? undefined : "edited" });
    return { ok: true };
  });
  app.delete("/api/seo/clients/:id", OWNER, async (req, reply) => {
    const c = await findClient(req.params.id);
    if (!c) return reply.code(404).send({ error: "Client not found" });
    await db.query("DELETE FROM seo_clients WHERE id = $1", [c.id]);
    await audit(db, req, "seo.client.delete", c.id, { url: c.url });
    return { ok: true };
  });
  app.post("/api/seo/clients/:id/check", OWNER, async (req, reply) => {
    const c = await findClient(req.params.id);
    if (!c) return reply.code(404).send({ error: "Client not found" });
    return checkClient(ctx, c, { ping: Boolean(req.body?.ping) });
  });
  app.post("/api/seo/clients/:id/write", OWNER, async (req, reply) => {
    const c = await findClient(req.params.id);
    if (!c) return reply.code(404).send({ error: "Client not found" });
    const b = z.object({ topic: z.string().trim().min(4).max(120).optional() }).parse(req.body ?? {});
    try {
      const a = await writeClientArticle(ctx, c, b.topic);
      await audit(db, req, "seo.client.write", c.id, { article: a.id });
      return { id: a.id, title: a.title, note: a.note };
    } catch (e) { return reply.code(e.name === "ZodError" ? 502 : 400).send({ error: e.name === "ZodError" ? "The AI's article was too short or incomplete — try again" : e.message }); }
  });
  app.get("/api/seo/clients/:id/report", OWNER, async (req, reply) => {
    const c = await findClient(req.params.id);
    return c ? clientReport(ctx, c) : reply.code(404).send({ error: "Client not found" });
  });
  app.post("/api/seo/clients/:id/report", OWNER, async (req, reply) => {
    const c = await findClient(req.params.id);
    if (!c) return reply.code(404).send({ error: "Client not found" });
    try { const r = await sendClientReport(ctx, c); await audit(db, req, "seo.client.report", c.id, null); return r; }
    catch (e) { return reply.code(400).send({ error: e.message }); }
  });
}
