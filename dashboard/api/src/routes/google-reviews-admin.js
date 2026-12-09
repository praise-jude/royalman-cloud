// Admin → Google reviews: who is using the review collector, free access given by the owner, and a Google Maps check
// to show a business what's wrong with its listing before selling the setup. Prices and on/off: Client services.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { REVIEW_PACKAGES, mapsCheck, pageStats } from "../lib/reviews.js";

export default async function googleReviewsAdminRoutes(app, { ctx }) {
  const { db, cfg } = ctx;

  app.get("/api/google-reviews", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query("SELECT p.*, c.name AS customer_name, c.email FROM review_pages p JOIN customers c ON c.id = p.customer_id ORDER BY p.created_at DESC LIMIT 100");
    const pages = [];
    for (const p of rows) pages.push({ id: p.id, business: p.business, link: `${cfg.portalUrl}/r/${p.code}`, customer: p.customer_name, email: p.email, active: p.active, googleUrl: p.google_url, stats: await pageStats(db, p.id) });
    const { rows: access } = await db.query("SELECT a.customer_id AS id, a.note, c.name, c.email FROM review_access a JOIN customers c ON c.id = a.customer_id ORDER BY a.created_at DESC");
    const { rows: packages } = await db.query("SELECT id, name, price, billing, active FROM service_packages WHERE id = ANY($1) ORDER BY sort", [REVIEW_PACKAGES]);
    return { pages, access, packages: packages.map((p) => ({ ...p, price: Number(p.price) })), mapsCheck: Boolean(cfg.google?.placesKey) };
  });

  app.post("/api/google-reviews/access", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = z.object({ email: z.string().trim().toLowerCase().email(), note: z.string().trim().max(200).optional() }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "enter the customer's account email" });
    const { rows: [c] } = await db.query("SELECT id FROM customers WHERE lower(email) = $1", [b.data.email]);
    if (!c) return reply.code(404).send({ error: "no customer account with that email — they need to register on the website first" });
    await db.query("INSERT INTO review_access (customer_id, note) VALUES ($1,$2) ON CONFLICT (customer_id) DO UPDATE SET note = $2", [c.id, b.data.note || null]);
    await audit(db, req, "google_reviews.access_give", c.id, { email: b.data.email });
    return { ok: true };
  });

  app.delete("/api/google-reviews/access/:id", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const { rows } = await db.query("DELETE FROM review_access WHERE customer_id = $1 RETURNING customer_id", [req.params.id]).catch(() => ({ rows: [] }));
    if (!rows.length) return reply.code(404).send({ error: "not found" });
    await audit(db, req, "google_reviews.access_remove", req.params.id, {});
    return { ok: true };
  });

  app.post("/api/google-reviews/check", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = z.object({ query: z.string().trim().min(3).max(200) }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "enter the business name and town" });
    try {
      const r = await mapsCheck(ctx, b.data.query);
      if (!r.configured) return reply.code(503).send({ error: "add GOOGLE_PLACES_API_KEY on the server first" });
      return r;
    } catch (e) { return reply.code(424).send({ error: e.message }); }
  });
}
