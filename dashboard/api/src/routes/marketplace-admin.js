// Admin: the website marketplace — listings to check before they show, the money being held, and disputes to decide
// (lib/marketplace.js). The worker checks buyers' payments and pays sellers whose buyer didn't confirm or complain in time.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { CATEGORIES, INCLUDES, LCOLS, createMarketWorker, marketSettings, newListingSlug, refundDeal, releaseDeal } from "../lib/marketplace.js";

export default async function marketplaceAdminRoutes(app, { ctx }) {
  const { db } = ctx;
  ctx.automation?.addCheck?.(createMarketWorker(ctx));

  app.get("/api/market/admin", { config: { perm: "read" } }, async () => {
    const s = await marketSettings(db);
    const { rows: [k] } = await db.query(`SELECT
        (SELECT count(*)::int FROM site_listings WHERE status = 'live') AS live,
        (SELECT COALESCE(sum(amount), 0) FROM site_deals WHERE status IN ('paid', 'delivered', 'disputed')) AS held,
        (SELECT COALESCE(sum(amount), 0) FROM site_deals WHERE status = 'completed' AND completed_at > now() - interval '30 days') AS sold30,
        (SELECT COALESCE(sum(fee), 0) FROM site_deals WHERE status = 'completed' AND completed_at > now() - interval '30 days') AS fees30`);
    const { rows: review } = await db.query(`SELECT ${LCOLS("l.")}, c.name AS seller, c.email, c.created_at AS seller_since FROM site_listings l JOIN customers c ON c.id = l.customer_id
      WHERE l.status = 'review' ORDER BY l.updated_at LIMIT 50`);
    const { rows: deals } = await db.query(`SELECT d.*, l.title, l.url, b.email AS buyer_email, se.email AS seller_email FROM site_deals d
      JOIN site_listings l ON l.id = d.listing_id JOIN customers b ON b.id = d.buyer_id JOIN customers se ON se.id = d.seller_id
      WHERE d.status IN ('paid', 'delivered', 'disputed') OR (d.status IN ('completed', 'refunded') AND d.created_at > now() - interval '14 days')
      ORDER BY (d.status = 'disputed') DESC, d.created_at DESC LIMIT 50`);
    const { rows: all } = await db.query(`SELECT ${LCOLS("l.")}, c.email FROM site_listings l JOIN customers c ON c.id = l.customer_id
      WHERE l.status <> 'review' ORDER BY l.updated_at DESC LIMIT 100`);
    return {
      categories: CATEGORIES, includes: INCLUDES,
      listings: all.map((l) => ({ id: l.id, slug: l.slug, title: l.title, url: l.url, category: l.category, summary: l.summary, description: l.description, price: Number(l.price),
        monthlyRevenue: l.monthly_revenue == null ? null : Number(l.monthly_revenue), monthlyVisitors: l.monthly_visitors, includes: l.includes, tech: l.tech, acceptsOffers: l.accepts_offers,
        status: l.status, seller: l.email, link: `${ctx.cfg.portalUrl}/marketplace/${l.slug}`, image: l.image_at ? `${ctx.cfg.portalUrl}/api/public/market/${l.slug}/image?v=${new Date(l.image_at).getTime()}` : null })),
      settings: s, kpis: { live: k.live, held: Number(k.held), sold30: Number(k.sold30), fees30: Number(k.fees30) },
      review: review.map((l) => ({ id: l.id, title: l.title, url: l.url, category: l.category, summary: l.summary, description: l.description, price: Number(l.price),
        monthlyRevenue: l.monthly_revenue == null ? null : Number(l.monthly_revenue), monthlyVisitors: l.monthly_visitors, includes: l.includes, tech: l.tech,
        seller: l.seller, email: l.email, sellerSince: l.seller_since, at: l.updated_at })),
      deals: deals.map((d) => ({ id: d.id, title: d.title, url: d.url, amount: Number(d.amount), fee: Number(d.fee), status: d.status, buyer: d.buyer_email, seller: d.seller_email,
        deliveryNote: d.delivery_note, disputeReason: d.dispute_reason, disputeBy: d.dispute_by, resolution: d.resolution, paidAt: d.paid_at, deliveredAt: d.delivered_at })),
    };
  });

  app.post("/api/market/listings/:id/review", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = z.object({ approve: z.boolean(), note: z.string().trim().max(300).optional() }).parse(req.body ?? {});
    const { rows: [l] } = await db.query("UPDATE site_listings SET status = $2, review_note = $3, updated_at = now() WHERE id = $1 AND status = 'review' RETURNING *",
      [req.params.id, b.approve ? "live" : "rejected", b.note ?? null]).catch(() => ({ rows: [] }));
    if (!l) return reply.code(409).send({ error: "that listing isn't waiting for a check" });
    await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1, 'market', $2, $3, $4) ON CONFLICT (dedupe_key) DO NOTHING",
      [l.customer_id, b.approve ? `"${l.title}" is now on sale` : `"${l.title}" wasn't approved`,
        b.approve ? "Your website is now listed in the Royalman marketplace. We'll email you when someone makes an offer." : `Your listing wasn't approved${b.note ? `: ${b.note}` : ""}. You can fix it and send it again from Account → Marketplace.`,
        `market-review:${l.id}:${l.updated_at.toISOString?.() ?? l.updated_at}`]);
    await audit(db, req, b.approve ? "market.listing.approve" : "market.listing.reject", "site_listings", { id: l.id, note: b.note ?? null });
    return { status: l.status };
  });

  app.post("/api/market/deals/:id/resolve", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = z.object({ outcome: z.enum(["release", "refund"]), note: z.string().trim().min(3).max(300) }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "choose release or refund and write a short reason" });
    const { rows: [d] } = await db.query("SELECT * FROM site_deals WHERE id = $1 AND status IN ('paid', 'delivered', 'disputed')", [req.params.id]).catch(() => ({ rows: [] }));
    if (!d) return reply.code(409).send({ error: "this sale isn't holding money any more" });
    try {
      const done = b.data.outcome === "release" ? await releaseDeal(ctx, d, `our team decided: ${b.data.note}`) : await refundDeal(ctx, d, `our team decided: ${b.data.note}`);
      await audit(db, req, `market.deal.${b.data.outcome}`, "site_deals", { id: d.id, amount: Number(d.amount), note: b.data.note });
      return { status: done.status };
    } catch (e) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });

  // ---------- the owner lists websites straight from the admin (they show at once; no check needed) ----------
  const fields = {
    title: z.string().trim().min(3).max(80), url: z.string().trim().url().max(200).refine((u) => /^https?:\/\//i.test(u), "the address must start with http:// or https://"),
    category: z.enum(CATEGORIES), summary: z.string().trim().min(10).max(160), description: z.string().trim().min(40).max(5000),
    priceNaira: z.number().int().min(1000).max(1_000_000_000), monthlyRevenueNaira: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
    monthlyVisitors: z.number().int().min(0).max(1_000_000_000).nullable().optional(), includes: z.array(z.enum(INCLUDES)).max(INCLUDES.length).default([]),
    tech: z.string().trim().max(120).nullable().optional(), acceptsOffers: z.boolean().default(true),
  };
  const fail = (reply, e) => reply.code(400).send({ error: e.issues?.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") || e.message });
  app.post("/api/market/listings", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = z.object({ ...fields, sellerEmail: z.string().trim().toLowerCase().email() }).safeParse(req.body ?? {});
    if (!b.success) return fail(reply, b.error);
    const d = b.data;
    const { rows: [c] } = await db.query("SELECT id FROM customers WHERE lower(email) = $1", [d.sellerEmail]);
    if (!c) return reply.code(400).send({ error: `no customer account with the email ${d.sellerEmail} — the seller needs an account on the website (the money from the sale goes to that account's wallet)` });
    const { rows: [l] } = await db.query(`INSERT INTO site_listings (customer_id, slug, title, url, category, summary, description, price, monthly_revenue, monthly_visitors, includes, tech, accepts_offers, status, review_note)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'live','Listed by the Royalman team') RETURNING id, slug`,
      [c.id, newListingSlug(d.title), d.title, d.url, d.category, d.summary, d.description, d.priceNaira * 100, d.monthlyRevenueNaira == null ? null : d.monthlyRevenueNaira * 100, d.monthlyVisitors ?? null, d.includes, d.tech || null, d.acceptsOffers]);
    await audit(db, req, "market.listing.create", "site_listings", { id: l.id, seller: d.sellerEmail, price: d.priceNaira });
    return reply.code(201).send(l);
  });
  app.patch("/api/market/listings/:id", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = z.object({ ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.optional()])), status: z.enum(["live", "hidden"]).optional() }).safeParse(req.body ?? {});
    if (!b.success) return fail(reply, b.error);
    const d = b.data;
    const { rows: [l] } = await db.query("SELECT status FROM site_listings WHERE id = $1", [req.params.id]).catch(() => ({ rows: [] }));
    if (!l) return reply.code(404).send({ error: "listing not found" });
    if (["under_offer", "sold"].includes(l.status)) return reply.code(409).send({ error: "this website is being sold or already sold — it can't be changed" });
    const set = [], vals = [req.params.id];
    const put = (col, v) => { vals.push(v); set.push(`${col} = $${vals.length}`); };
    if (d.title !== undefined) put("title", d.title);
    if (d.url !== undefined) put("url", d.url);
    if (d.category !== undefined) put("category", d.category);
    if (d.summary !== undefined) put("summary", d.summary);
    if (d.description !== undefined) put("description", d.description);
    if (d.priceNaira !== undefined) put("price", d.priceNaira * 100);
    if (d.monthlyRevenueNaira !== undefined) put("monthly_revenue", d.monthlyRevenueNaira == null ? null : d.monthlyRevenueNaira * 100);
    if (d.monthlyVisitors !== undefined) put("monthly_visitors", d.monthlyVisitors);
    if (d.includes !== undefined) put("includes", d.includes);
    if (d.tech !== undefined) put("tech", d.tech || null);
    if (d.acceptsOffers !== undefined) put("accepts_offers", d.acceptsOffers);
    if (d.status !== undefined) put("status", d.status);
    if (!set.length) return { ok: true };
    await db.query(`UPDATE site_listings SET ${set.join(", ")}, updated_at = now() WHERE id = $1`, vals);
    if (d.status === "hidden") await db.query("UPDATE site_offers SET status = 'closed' WHERE listing_id = $1 AND status IN ('open', 'accepted')", [req.params.id]);
    if (d.priceNaira !== undefined) await db.query("UPDATE site_offers SET status = 'closed' WHERE listing_id = $1 AND status = 'open' AND amount > $2", [req.params.id, d.priceNaira * 100]);
    await audit(db, req, "market.listing.edit", "site_listings", { id: req.params.id, changed: Object.keys(d) });
    return { ok: true };
  });
  // The picture: PNG, JPEG or WebP up to 2.5 MB, sent as base64 (checked by its first bytes, not its name).
  app.post("/api/market/listings/:id/image", { config: { perm: "billing.manage" }, bodyLimit: 4 * 1024 * 1024 }, async (req, reply) => {
    const b = z.object({ data: z.string().max(3_600_000) }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "the picture is too big — up to 2.5 MB" });
    const buf = Buffer.from(b.data.data.replace(/^data:[^,]*,/, ""), "base64");
    const type = buf[0] === 0x89 && buf.toString("latin1", 1, 4) === "PNG" ? "image/png" : buf[0] === 0xff && buf[1] === 0xd8 ? "image/jpeg"
      : buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP" ? "image/webp" : null;
    if (!type) return reply.code(400).send({ error: "use a PNG, JPG or WebP picture" });
    if (buf.length > 2.5 * 1024 * 1024) return reply.code(400).send({ error: "the picture is too big — up to 2.5 MB" });
    const { rows: [l] } = await db.query("UPDATE site_listings SET image = $2, image_type = $3, image_at = now() WHERE id = $1 RETURNING slug", [req.params.id, buf, type]).catch(() => ({ rows: [] }));
    if (!l) return reply.code(404).send({ error: "listing not found" });
    await audit(db, req, "market.listing.image", "site_listings", { id: req.params.id, bytes: buf.length });
    return { ok: true };
  });
}
