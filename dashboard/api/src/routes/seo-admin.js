// Admin → SEO engine (owner only, "ai.manage"): the switch, how many articles a week, auto-publish, the search phrases,
// every article the AI wrote (read, edit, publish, hide), what was sent to search engines and the daily page check.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { getSetting } from "./overview.js";
import { DEFAULT_SITES, PAGES, addKeywords, checkAllSites, createSeoAI, createSeoWorker, indexNow, publicPaths, runAudit, saveSeoSettings, seedKeywords, seoSettings, suggestKeywords, writeArticle } from "../lib/seo-engine.js";

const CHECKLIST = ["google", "bing", "business"];

export default async function seoAdminRoutes(app, { ctx }) {
  const { db } = ctx;
  ctx.automation?.addCheck?.(createSeoWorker(ctx));
  const OWNER = { config: { perm: "ai.manage" } };

  app.get("/api/seo", OWNER, async () => {
    await seedKeywords(db);
    const s = await seoSettings(db);
    const ai = ctx.seoAi ?? createSeoAI(ctx.cfg);
    const { rows: [k] } = await db.query(`SELECT
        (SELECT count(*)::int FROM seo_articles WHERE status = 'published') AS published,
        (SELECT count(*)::int FROM seo_articles WHERE status = 'draft') AS drafts,
        (SELECT count(*)::int FROM seo_keywords WHERE status = 'waiting') AS waiting,
        (SELECT count(*)::int FROM seo_articles WHERE created_at > now() - interval '7 days') AS week`);
    const { rows: articles } = await db.query("SELECT id, slug, keyword, title, description, body, faq, page, status, note, written_by, created_at, published_at FROM seo_articles ORDER BY created_at DESC LIMIT 200");
    const { rows: keywords } = await db.query("SELECT id, keyword, page, source, status, created_at FROM seo_keywords ORDER BY (status = 'waiting') DESC, created_at DESC LIMIT 300");
    const { rows: pings } = await db.query("SELECT urls, engine, ok, detail, at FROM seo_pings ORDER BY at DESC LIMIT 15");
    const sitesChecked = await getSetting(db, "seo_sites", null);
    const { rows: scans } = await db.query(`SELECT id, domain, status, score, name, email, phone, lead_at, contacted, created_at FROM seo_scans
      ORDER BY (lead_at IS NOT NULL AND NOT contacted) DESC, created_at DESC LIMIT 100`);
    const { rows: [sk] } = await db.query("SELECT count(*)::int AS scans, count(lead_at)::int AS leads FROM seo_scans WHERE created_at > now() - interval '30 days'");
    const base = String(ctx.cfg.portalUrl).replace(/\/$/, "");
    return {
      settings: { on: s.on, perWeek: s.perWeek, autoPublish: s.autoPublish, checklist: s.checklist ?? {}, failures: s.failures ?? 0, lastError: s.lastError ?? null },
      ai: ai.provider, base, kpis: k, pages: PAGES.map(([p]) => p),
      articles: articles.map((a) => ({ ...a, link: `${base}/blog/${a.slug}` })),
      scans: scans.map((x) => ({ ...x, link: `${base}/seo-scan?id=${x.id}` })), scans30: sk,
      sites: (s.sites ?? DEFAULT_SITES).map((x) => ({ ...x, check: (sitesChecked ?? {})[x.url.replace(/\/$/, "")] ?? null })), indexnowKey: s.key,
      keywords, pings, audit: await getSetting(db, "seo_audit", null),
      links: { sitemap: `${base}/sitemap.xml`, llms: `${base}/llms.txt`, blog: `${base}/blog` },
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
      WHERE id = $1 RETURNING id, slug, status`, [id, b.title ?? null, b.description ?? null, b.body ?? null, b.status ?? null]);
    if (!a) return reply.code(404).send({ error: "Article not found" });
    if (a.status === "published") await indexNow(ctx, [`/blog/${a.slug}`, "/blog"]).catch(() => {});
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

  app.put("/api/seo/sites", OWNER, async (req) => {
    const b = z.object({ sites: z.array(z.object({ name: z.string().trim().min(2).max(60), url: z.string().trim().url().regex(/^https:\/\//).max(200) })).max(20) }).parse(req.body ?? {});
    const sites = b.sites.map((x) => ({ name: x.name, url: x.url.replace(/\/$/, "") }));
    await saveSeoSettings(db, { sites });
    await audit(db, req, "seo.sites", null, { sites: sites.map((x) => x.url) });
    return { sites };
  });
  app.post("/api/seo/sites/check", OWNER, async (req) => checkAllSites(ctx, { ping: Boolean(req.body?.ping) }));

  app.post("/api/seo/ping", OWNER, async () => indexNow(ctx, await publicPaths(db)));
  app.post("/api/seo/audit", OWNER, async (req, reply) => (await runAudit(ctx)) ?? reply.code(400).send({ error: "The website address isn't set" }));
}
