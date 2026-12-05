// Public side of the SEO engine (lib/seo-engine.js): the blog's articles, /llms.txt for AI assistants and the
// IndexNow key file. The storefront renders these on the server so search engines see the full text.
import { z } from "zod";
import { llmsTxt, seoSettings } from "../lib/seo-engine.js";

export default async function seoRoutes(app, { ctx }) {
  const { db } = ctx;

  app.get("/api/public/blog", { config: { public: true } }, async (req) => {
    const { page } = z.object({ page: z.coerce.number().int().min(1).max(500).default(1) }).parse(req.query ?? {});
    const { rows } = await db.query(`SELECT slug, title, description, keyword, published_at, updated_at FROM seo_articles WHERE status = 'published'
      ORDER BY published_at DESC LIMIT 2001 OFFSET $1`, [(page - 1) * 2000]);
    return { articles: rows.slice(0, 2000), more: rows.length > 2000 };
  });

  app.get("/api/public/blog/:slug", { config: { public: true } }, async (req, reply) => {
    const slug = z.string().min(1).max(90).parse(req.params.slug);
    const { rows: [a] } = await db.query("SELECT id, slug, title, description, body, faq, page, keyword, published_at, updated_at FROM seo_articles WHERE slug = $1 AND status = 'published'", [slug]);
    if (!a) return reply.code(404).send({ error: "Article not found" });
    const { rows: related } = await db.query(`SELECT slug, title FROM seo_articles WHERE status = 'published' AND id <> $1
      ORDER BY (page IS NOT DISTINCT FROM $2) DESC, published_at DESC LIMIT 4`, [a.id, a.page]);
    const { id: _id, ...rest } = a;
    return { ...rest, related };
  });

  app.get("/api/public/llms.txt", { config: { public: true } }, async (req, reply) => {
    reply.header("cache-control", "public, max-age=3600").type("text/plain; charset=utf-8");
    return llmsTxt(ctx);
  });

  app.get("/api/public/indexnow-key", { config: { public: true } }, async (req, reply) => {
    reply.type("text/plain; charset=utf-8");
    return (await seoSettings(db)).key;
  });
}
