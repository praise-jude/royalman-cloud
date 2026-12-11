// Admin → Find clients (lib/leads.js).
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { DAILY_SEARCHES, checkWaiting, findBusinesses, searchesToday } from "../lib/leads.js";
import { intlPhone } from "../lib/reviews.js";

export default async function leadsAdminRoutes(app, { ctx }) {
  const { db } = ctx;
  const PERM = { config: { perm: "billing.manage" } };
  const check = () => checkWaiting(ctx).catch((e) => ctx.log?.warn?.({ err: e.message }, "find clients"));

  app.get("/api/leads", PERM, async () => {
    // Google's rules don't let us keep its listings for good: ones never contacted are dropped after 30 days.
    await db.query("DELETE FROM client_leads WHERE contacted_at IS NULL AND found_at < now() - interval '30 days'");
    if (ctx.cfg.env !== "test") check();
    const { rows } = await db.query("SELECT * FROM client_leads WHERE NOT hidden ORDER BY found_at DESC LIMIT 400");
    const { rows: prices } = await db.query("SELECT id, price, billing FROM service_packages WHERE id IN ('seo-setup', 'website-starter') AND active");
    const price = (id) => { const p = prices.find((x) => x.id === id); return p ? Number(p.price) : null; };
    const base = String(ctx.cfg.portalUrl).replace(/\/$/, "");
    return {
      ready: Boolean(ctx.cfg.google?.placesKey), used: await searchesToday(db), limit: DAILY_SEARCHES,
      seoPrice: price("seo-setup"), websitePrice: price("website-starter"), servicesLink: `${base}/services`,
      leads: rows.map((r) => ({ id: r.place_id, name: r.name, kind: r.kind, address: r.address, phone: r.phone, whatsapp: intlPhone(r.phone), email: r.email,
        website: r.website, domain: r.domain, rating: r.rating, reviews: r.reviews, mapsUrl: r.maps_url, search: r.search, status: r.scan_status, score: r.score,
        counts: r.result?.counts ?? null, areas: r.result?.areas ?? null, down: Boolean(r.result?.down),
        report: r.scan_id ? `${base}/seo-scan?id=${r.scan_id}` : null, contactedAt: r.contacted_at, foundAt: r.found_at })),
    };
  });

  app.post("/api/leads/search", PERM, async (req, reply) => {
    const { query } = z.object({ query: z.string().trim().min(3).max(120) }).parse(req.body);
    let found;
    try { found = await findBusinesses(ctx, query); } catch (e) { if (!e.statusCode) throw e; return reply.code(e.statusCode).send({ error: e.message }); }
    const job = check();
    if (ctx.cfg.env === "test") await job;
    await audit(db, req, "leads.search", "client_leads", { query, found });
    return { found };
  });

  app.post("/api/leads/:id/contacted", PERM, async (req, reply) => {
    const { on } = z.object({ on: z.boolean() }).parse(req.body);
    const { rows } = await db.query("UPDATE client_leads SET contacted_at = CASE WHEN $2 THEN now() END WHERE place_id = $1 RETURNING 1", [String(req.params.id), on]);
    return rows.length ? { ok: true } : reply.code(404).send({ error: "Business not found" });
  });

  app.post("/api/leads/:id/hide", PERM, async (req, reply) => {
    const { rows } = await db.query("UPDATE client_leads SET hidden = true WHERE place_id = $1 RETURNING 1", [String(req.params.id)]);
    return rows.length ? { ok: true } : reply.code(404).send({ error: "Business not found" });
  });
}
