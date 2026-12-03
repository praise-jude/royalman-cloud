// Admin: the website marketplace — listings to check before they show, the money being held, and disputes to decide
// (lib/marketplace.js). The worker checks buyers' payments and pays sellers whose buyer didn't confirm or complain in time.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { createMarketWorker, marketSettings, refundDeal, releaseDeal } from "../lib/marketplace.js";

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
    const { rows: review } = await db.query(`SELECT l.*, c.name AS seller, c.email, c.created_at AS seller_since FROM site_listings l JOIN customers c ON c.id = l.customer_id
      WHERE l.status = 'review' ORDER BY l.updated_at LIMIT 50`);
    const { rows: deals } = await db.query(`SELECT d.*, l.title, l.url, b.email AS buyer_email, se.email AS seller_email FROM site_deals d
      JOIN site_listings l ON l.id = d.listing_id JOIN customers b ON b.id = d.buyer_id JOIN customers se ON se.id = d.seller_id
      WHERE d.status IN ('paid', 'delivered', 'disputed') OR (d.status IN ('completed', 'refunded') AND d.created_at > now() - interval '14 days')
      ORDER BY (d.status = 'disputed') DESC, d.created_at DESC LIMIT 50`);
    return {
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
}
