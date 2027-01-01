// Public side of the SEO engine (lib/seo-engine.js): the blog's articles, /llms.txt for AI assistants and the
// IndexNow key file. The storefront renders these on the server so search engines see the full text.
import { z } from "zod";
import { llmsTxt, seoSettings } from "../lib/seo-engine.js";
import { lockResult, normaliseDomain, runSeoScan } from "../lib/seo-scan.js";
import { sha256 } from "../lib/crypto.js";
import { leadKey, stopToken } from "../lib/report-followups.js";
import { recordCrawl } from "../lib/seo-data.js";
import { renderSample } from "../lib/sample-site.js";
import { DANGEROUS, paid, renderClientReport, safetyCheck } from "../lib/client-reports.js";

// The scan with every problem shown but no how-to-fix: facts (the raw measurements) stay out too.
const bare = (list) => (list ?? []).map((i) => ({ ...i, advice: null }));
function withoutAdvice(r) {
  if (!r) return r;
  return { ...r, facts: {}, issues: bare(r.issues),
    ai: r.ai ? { ...r.ai, issues: bare(r.ai.issues) } : r.ai,
    ndpa: r.ndpa ? { ...r.ndpa, issues: bare(r.ndpa.issues) } : r.ndpa ?? null,
    access: r.access ? { ...r.access, issues: bare(r.access.issues) } : r.access ?? null };
}

export default async function seoRoutes(app, { ctx }) {
  const { db } = ctx;

  app.get("/api/public/blog", { config: { public: true } }, async (req) => {
    const { page } = z.object({ page: z.coerce.number().int().min(1).max(500).default(1) }).parse(req.query ?? {});
    const { rows } = await db.query(`SELECT slug, title, description, keyword, published_at, updated_at, category, service, position FROM seo_articles WHERE client_id IS NULL AND status = 'published'
      ORDER BY published_at DESC LIMIT 2001 OFFSET $1`, [(page - 1) * 2000]);
    return { articles: rows.slice(0, 2000), more: rows.length > 2000 };
  });

  app.get("/api/public/blog/:slug", { config: { public: true } }, async (req, reply) => {
    const slug = z.string().min(1).max(90).parse(req.params.slug);
    const { rows: [a] } = await db.query("SELECT id, slug, title, description, body, faq, page, keyword, published_at, updated_at, category, service FROM seo_articles WHERE slug = $1 AND client_id IS NULL AND status = 'published'", [slug]);
    if (!a) return reply.code(404).send({ error: "Article not found" });
    const { rows: related } = await db.query(`SELECT slug, title FROM seo_articles WHERE client_id IS NULL AND status = 'published' AND id <> $1
      ORDER BY (service IS NOT DISTINCT FROM $3 AND $3 IS NOT NULL) DESC, (category = $4) DESC, (page IS NOT DISTINCT FROM $2) DESC, published_at DESC LIMIT 4`, [a.id, a.page, a.service, a.category]);
    // The other tutorials for the same service, in order: "Tutorial 2 of 3", previous and next.
    const { rows: series } = a.category === "tutorial" && a.service ? await db.query(`SELECT slug, title FROM seo_articles
      WHERE client_id IS NULL AND status = 'published' AND category = 'tutorial' AND service = $1 ORDER BY position`, [a.service]) : { rows: [] };
    const { id: _id, ...rest } = a;
    return { ...rest, related, series };
  });

  // A search engine or AI assistant read a page (sent by the storefront's proxy on this server). Requests from the
  // internet come through Cloudflare, which always adds cf-connecting-ip, so those are refused.
  app.post("/api/internal/crawl", { config: { public: true } }, async (req, reply) => {
    const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
    if (!local || req.headers["cf-connecting-ip"]) return reply.code(403).send({ error: "forbidden" });
    const b = z.object({ ua: z.string().max(500), path: z.string().max(500) }).parse(req.body ?? {});
    return { bot: await recordCrawl(db, b.ua, b.path) };
  });

  app.get("/api/public/llms.txt", { config: { public: true } }, async (req, reply) => {
    reply.header("cache-control", "public, max-age=3600").type("text/plain; charset=utf-8");
    return llmsTxt(ctx);
  });

  app.get("/api/public/indexnow-key", { config: { public: true } }, async (req, reply) => {
    reply.type("text/plain; charset=utf-8");
    return (await seoSettings(db)).key;
  });

  // A website report the owner sent a client (lib/client-reports.js): the long random link is the key.
  app.get("/api/public/website-report/:token", { config: { public: true } }, async (req, reply) => {
    const { rows: [r] } = await db.query("SELECT * FROM client_reports WHERE token = $1 AND status = 'done'", [String(req.params.token).slice(0, 60)]);
    if (!r) return reply.code(404).send({ error: "Report not found" });
    const { rows: offers } = await db.query("SELECT id, name, price, billing FROM service_packages WHERE id IN ('seo-setup', 'seo-monthly') AND active ORDER BY sort, id DESC");
    return reply.header("cache-control", "private, no-store").type("text/html; charset=utf-8")
      .send(renderClientReport(r, { offers, paidNow: await paid(db, r.domain), contact: ctx.cfg.mail?.contactAddress || "info@royalmancloud.com", portal: String(ctx.cfg.portalUrl ?? "").replace(/\/$/, "") }));
  });

  // A sample website made for a business in Find clients (lib/sample-site.js): the long random link is the key.
  app.get("/api/public/sample/:token", { config: { public: true } }, async (req, reply) => {
    const { rows: [lead] } = await db.query("SELECT name, kind, address, phone, maps_url FROM client_leads WHERE sample_token = $1", [String(req.params.token).slice(0, 60)]);
    if (!lead) return reply.code(404).send({ error: "That sample is no longer available" });
    const { rows: [p] } = await db.query("SELECT price FROM service_packages WHERE id = 'website-starter' AND active");
    return reply.header("cache-control", "private, no-store").header("x-robots-tag", "noindex, nofollow").type("text/html; charset=utf-8")
      .send(renderSample(lead, { price: p ? Number(p.price) : null, contact: ctx.cfg.mail?.contactAddress || "info@royalmancloud.com", portal: String(ctx.cfg.portalUrl ?? "").replace(/\/$/, "") }));
  });

  // ---- Free website SEO scan (royalmancloud.com/seo-scan) ----
  const test = ctx.cfg.env === "test";
  app.post("/api/public/seo-scan", { config: { public: true } }, async (req, reply) => {
    const { url } = z.object({ url: z.string().min(3).max(300) }).parse(req.body ?? {});
    const domain = normaliseDomain(url);
    if (!domain) return reply.code(400).send({ error: "Enter a website address, like mybusiness.com.ng" });
    const ip = sha256(`seo-scan:${req.ip}`);
    const { rows: [fresh] } = await db.query("SELECT id FROM seo_scans WHERE domain = $1 AND status IN ('running', 'done') AND created_at > now() - interval '30 minutes' ORDER BY created_at DESC LIMIT 1", [domain]);
    if (fresh) return { id: fresh.id };
    const { rows: [n] } = await db.query("SELECT count(*) FILTER (WHERE ip_hash = $1 AND created_at > now() - interval '1 hour')::int AS mine, count(*) FILTER (WHERE status = 'running' AND COALESCE(ip_hash, '') NOT IN ('finder', 'owner') AND created_at > now() - interval '5 minutes')::int AS running FROM seo_scans", [ip]);
    if (n.mine >= (test ? 1000 : 6)) return reply.code(429).send({ error: "You've run a lot of scans in the last hour. Please try again a little later." });
    if (n.running >= (test ? 1000 : 4)) return reply.code(503).send({ error: "Our scanner is busy right now. Please try again in a minute." });
    const { rows: [row] } = await db.query("INSERT INTO seo_scans (domain, ip_hash) VALUES ($1, $2) RETURNING id", [domain, ip]);
    const job = (async () => {
      try {
        const r = await Promise.race([runSeoScan(domain, { net: ctx.seoScanNet }), new Promise((_, no) => setTimeout(() => no(new Error("The website took too long to check")), 150_000).unref?.())]);
        if ((await safetyCheck(ctx, domain)) === "flagged") {
          r.issues.unshift({ code: DANGEROUS.code, severity: "critical", level: "critical", area: "Security", title: DANGEROUS.title, description: DANGEROUS.description, advice: DANGEROUS.advice });
          r.counts.critical += 1; r.areas.Security = 0; r.score = Math.min(r.score, 20);
        }
        await db.query("UPDATE seo_scans SET status = 'done', score = $2, result = $3, finished_at = now() WHERE id = $1", [row.id, r.score, JSON.stringify(r)]);
      } catch (e) {
        await db.query("UPDATE seo_scans SET status = 'failed', error = $2, finished_at = now() WHERE id = $1", [row.id, String(e.message).slice(0, 300)]).catch(() => {});
      }
    })();
    if (test) ctx.seoScanJob = job;
    return reply.code(202).send({ id: row.id });
  });

  app.get("/api/public/seo-scan/:id", { config: { public: true } }, async (req, reply) => {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) return reply.code(404).send({ error: "Scan not found" });
    const { rows: [s] } = await db.query("SELECT id, domain, status, score, result, error, lead_at, owner_key, created_at FROM seo_scans WHERE id = $1", [id.data]);
    if (!s) return reply.code(404).send({ error: "Scan not found" });
    // Full report: the owner's link, or SEO for this website has been paid for.
    let unlocked = req.query?.key === s.owner_key;
    if (!unlocked) {
      const { rows } = await db.query(`SELECT 1 FROM service_requests WHERE package_id IN ('seo-setup', 'seo-monthly') AND status <> 'cancelled'
        AND regexp_replace(lower(domain_name), '^www\\.', '') = $1 LIMIT 1`, [s.domain.replace(/^www\./, "")]);
      unlocked = rows.length > 0;
    }
    // Left their name and email: each problem is shown, without the how-to-fix (that comes with the fix).
    const lead = !unlocked && Boolean(req.query?.key) && req.query.key === leadKey(s.id, s.owner_key);
    const { rows: [fix] } = unlocked ? { rows: [] } : await db.query("SELECT id, name, tagline, description, features, price, billing, needs_domain, delivery_days, category FROM service_packages WHERE id = 'seo-setup' AND active");
    const result = unlocked ? s.result : lead ? withoutAdvice(s.result) : lockResult(s.result);
    return { id: s.id, domain: s.domain, status: s.status, score: s.score, result, locked: !unlocked && !lead, access: unlocked ? "full" : lead ? "details" : "locked",
      fix: fix ? { ...fix, price: Number(fix.price) } : null, error: s.error, lead: Boolean(s.lead_at), createdAt: s.created_at };
  });

  // "Help me fix it": the visitor's details reach the team (Admin → SEO engine → Free scans).
  // The stop link in a follow-up email (lib/report-followups.js): no more follow-ups to that email address.
  app.get("/api/public/seo-scan/:id/stop", { config: { public: true } }, async (req, reply) => {
    const id = z.string().uuid().safeParse(req.params.id);
    const { rows: [w] } = id.success ? await db.query("SELECT id, email, owner_key FROM seo_scans WHERE id = $1", [id.data]) : { rows: [] };
    const ok = w && w.email && String(req.query?.t ?? "") === stopToken(w.id, w.owner_key);
    if (ok) await db.query("UPDATE seo_scans SET outcome = COALESCE(outcome, 'no') WHERE email = $1", [w.email]);
    reply.code(ok ? 200 : 404).type("text/html; charset=utf-8");
    return `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Royalman Cloud</title><body style="font-family:system-ui,sans-serif;max-width:520px;margin:60px auto;padding:0 20px;line-height:1.5"><h1 style="font-size:22px">${ok ? "Done: no more emails about your SEO scan." : "This link doesn't work."}</h1><p>${ok ? "You won't get any more follow-up emails from us about it." : "It may have been copied wrongly. Reply to our email and we'll stop them for you."}</p><p><a href="/">Royalman Cloud</a></p></body>`;
  });

  app.post("/api/public/seo-scan/:id/lead", { config: { public: true } }, async (req, reply) => {
    const id = z.string().uuid().parse(req.params.id);
    const b = z.object({ name: z.string().trim().min(2).max(80), email: z.string().trim().email().max(200), phone: z.string().trim().max(30).optional() }).parse(req.body ?? {});
    const { rows: [s] } = await db.query("UPDATE seo_scans SET name = $2, email = lower($3), phone = $4, lead_at = now() WHERE id = $1 AND status = 'done' AND lead_at IS NULL RETURNING domain, score, owner_key", [id, b.name, b.email, b.phone || null]);
    if (!s) {
      // Someone already left details for this scan: this visitor still gets the problems opened (no second alert).
      const { rows: [w] } = await db.query("SELECT owner_key FROM seo_scans WHERE id = $1 AND status = 'done'", [id]);
      return w ? { ok: true, key: leadKey(id, w.owner_key) } : reply.code(404).send({ error: "Scan not found" });
    }
    await db.query("INSERT INTO notifications (kind, subject, body, channel) VALUES ('seo_lead', $1, $2, 'staff')",
      [`SEO scan lead: ${s.domain} (${s.score}/100)`, `${b.name} <${b.email}>${b.phone ? `, ${b.phone}` : ""} wants help with ${s.domain}, which scored ${s.score}/100. See Admin → SEO engine → Free scans.`]);
    await ctx.automation?.notify?.(`🟢 New lead from the free SEO scan: ${b.name}, ${b.email}${b.phone ? `, ${b.phone}` : ""} — ${s.domain} scored ${s.score}/100. Admin → SEO engine.`)?.catch?.(() => {});
    return { ok: true, key: leadKey(id, s.owner_key) };
  });
}
