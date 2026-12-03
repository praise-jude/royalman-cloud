// Website marketplace: the public listings (royalmancloud.com/marketplace) and Account → Marketplace for sellers and
// buyers (lib/marketplace.js).
import { z } from "zod";
import { CATEGORIES, INCLUDES, LCOLS, confirmDealPayment, confirmReceived, decideOffer, makeOffer, markDelivered, marketFee, marketSettings, newListingSlug, openDispute, startDeal } from "../lib/marketplace.js";
import { withdrawable } from "../lib/payment-links.js";

export default async function marketplaceRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const take = async (reply, key, n) => { const r = await limiter.take(key, cfg.env === "test" ? n * 100 : n); if (!r.ok) { reply.code(429).send({ error: "too many tries — wait a minute" }); return false; } return true; };
  const run = async (reply, fn) => { try { return await fn(); } catch (e) { return bad(reply, e.statusCode ?? 500, e.message); } };
  const first = (name) => String(name || "").trim().split(/\s+/)[0] || "Seller";
  const card = (l) => ({ slug: l.slug, image: l.image_at ? `/api/public/market/${l.slug}/image?v=${new Date(l.image_at).getTime()}` : null, title: l.title, category: l.category, summary: l.summary, price: Number(l.price), monthlyRevenue: l.monthly_revenue == null ? null : Number(l.monthly_revenue),
    monthlyVisitors: l.monthly_visitors, includes: l.includes, acceptsOffers: l.accepts_offers, status: l.status, listedAt: l.created_at });

  // ---------- public ----------
  app.get("/api/public/market", { config: { public: true } }, async (req) => {
    const s = await marketSettings(db);
    const q = z.object({ category: z.string().max(40).optional(), q: z.string().trim().max(60).optional() }).parse(req.query ?? {});
    const { rows } = await db.query(`SELECT ${LCOLS("l.")} FROM site_listings l JOIN customers c ON c.id = l.customer_id
      WHERE l.status IN ('live', 'under_offer') AND c.status NOT IN ('closed', 'suspended')
        AND ($1::text IS NULL OR l.category = $1) AND ($2::text IS NULL OR l.title ILIKE '%' || $2 || '%' OR l.summary ILIKE '%' || $2 || '%')
      ORDER BY (l.status = 'live') DESC, l.created_at DESC LIMIT 100`, [q.category ?? null, q.q || null]);
    return { open: !!s.on_sale, feePct: Number(s.fee_pct), categories: CATEGORIES, listings: rows.map(card) };
  });
  app.get("/api/public/market/:slug", { config: { public: true } }, async (req, reply) => {
    if (!/^[a-z0-9-]{3,60}$/.test(req.params.slug)) return bad(reply, 404, "not found");
    const { rows: [l] } = await db.query(`SELECT ${LCOLS("l.")}, c.name AS seller, c.created_at AS seller_since FROM site_listings l JOIN customers c ON c.id = l.customer_id
      WHERE l.slug = $1 AND l.status IN ('live', 'under_offer', 'sold') AND c.status NOT IN ('closed', 'suspended')`, [req.params.slug]);
    if (!l) return bad(reply, 404, "this website isn't listed");
    const s = await marketSettings(db);
    const { rows: [sold] } = await db.query("SELECT count(*)::int AS n FROM site_deals WHERE seller_id = $1 AND status = 'completed'", [l.customer_id]);
    return { ...card(l), id: l.id, url: l.url, description: l.description, tech: l.tech, seller: first(l.seller), sellerSince: l.seller_since, sellerSales: sold.n,
      open: !!s.on_sale, inspectDays: Number(s.inspect_days), minOffer: Number(s.min_price_kobo) };
  });

  app.get("/api/public/market/:slug/image", { config: { public: true } }, async (req, reply) => {
    if (!/^[a-z0-9-]{3,60}$/.test(req.params.slug)) return bad(reply, 404, "not found");
    const { rows: [i] } = await db.query("SELECT image, image_type FROM site_listings WHERE slug = $1 AND image IS NOT NULL AND status IN ('live', 'under_offer', 'sold')", [req.params.slug]);
    if (!i) return bad(reply, 404, "no picture");
    return reply.header("cache-control", "public, max-age=86400").header("x-content-type-options", "nosniff").type(i.image_type).send(Buffer.from(i.image));
  });

  // ---------- Account → Marketplace ----------
  app.get("/api/account/market", { config: { customer: true } }, async (req) => {
    const s = await marketSettings(db);
    const cid = req.customer.id;
    const { rows: mine } = await db.query(`SELECT ${LCOLS()} FROM site_listings WHERE customer_id = $1 ORDER BY created_at DESC`, [cid]);
    const { rows: received } = await db.query(`SELECT o.*, l.title, l.slug, b.name AS buyer FROM site_offers o JOIN site_listings l ON l.id = o.listing_id JOIN customers b ON b.id = o.buyer_id
      WHERE l.customer_id = $1 AND o.status IN ('open', 'accepted') ORDER BY o.created_at DESC LIMIT 50`, [cid]);
    const { rows: sent } = await db.query(`SELECT o.*, l.title, l.slug, l.status AS lstatus FROM site_offers o JOIN site_listings l ON l.id = o.listing_id
      WHERE o.buyer_id = $1 ORDER BY o.created_at DESC LIMIT 50`, [cid]);
    const { rows: deals } = await db.query(`SELECT d.*, l.title, l.slug, l.url, b.name AS buyer_name, b.email AS buyer_email, se.name AS seller_name, se.email AS seller_email
      FROM site_deals d JOIN site_listings l ON l.id = d.listing_id JOIN customers b ON b.id = d.buyer_id JOIN customers se ON se.id = d.seller_id
      WHERE (d.buyer_id = $1 OR d.seller_id = $1) AND d.status <> 'cancelled' AND NOT (d.status = 'awaiting_payment' AND d.seller_id = $1) ORDER BY d.created_at DESC LIMIT 50`, [cid]);
    const held = (d) => ["paid", "delivered", "disputed", "completed", "refunded"].includes(d.status);
    return {
      open: !!s.on_sale, feePct: Number(s.fee_pct), feeMin: Number(s.fee_min_kobo), minPrice: Number(s.min_price_kobo), maxPrice: Number(s.max_price_kobo), inspectDays: Number(s.inspect_days),
      categories: CATEGORIES, includes: INCLUDES, emailVerified: !!req.customer.email_verified_at, withdrawable: await withdrawable(db, cid),
      listings: mine.map((l) => ({ ...card(l), id: l.id, url: l.url, description: l.description, tech: l.tech, reviewNote: l.review_note, fee: marketFee(Number(l.price), s) })),
      offersReceived: received.map((o) => ({ id: o.id, listing: o.title, slug: o.slug, buyer: first(o.buyer), amount: Number(o.amount), message: o.message, status: o.status, at: o.created_at })),
      offersSent: sent.map((o) => ({ id: o.id, listing: o.title, slug: o.slug, amount: Number(o.amount), message: o.message, status: o.status, listingStatus: o.lstatus, at: o.created_at })),
      deals: deals.map((d) => {
        const role = d.buyer_id === cid ? "buyer" : "seller";
        return { id: d.id, role, listing: d.title, slug: d.slug, url: d.url, amount: Number(d.amount), fee: role === "seller" ? Number(d.fee) : null, status: d.status,
          // contact details only once the buyer's money is held
          other: held(d) ? (role === "buyer" ? { name: d.seller_name, email: d.seller_email } : { name: d.buyer_name, email: d.buyer_email }) : null,
          deliveryNote: d.delivery_note, disputeReason: d.dispute_reason, disputeBy: d.dispute_by, resolution: d.resolution,
          paidAt: d.paid_at, deliveredAt: d.delivered_at, completedAt: d.completed_at, reference: d.reference };
      }),
    };
  });

  const listingBody = z.object({
    title: z.string().trim().min(3).max(80), url: z.string().trim().url().max(200).refine((u) => /^https?:\/\//i.test(u)),
    category: z.enum(CATEGORIES), summary: z.string().trim().min(10).max(160), description: z.string().trim().min(40).max(5000),
    priceNaira: z.number().int().min(1).max(1_000_000_000), monthlyRevenueNaira: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
    monthlyVisitors: z.number().int().min(0).max(1_000_000_000).nullable().optional(), includes: z.array(z.enum(INCLUDES)).max(INCLUDES.length).default([]),
    tech: z.string().trim().max(120).nullable().optional(), acceptsOffers: z.boolean().default(true),
  });
  const priceOk = (s, k) => k >= Number(s.min_price_kobo) && k <= Number(s.max_price_kobo);
  const priceMsg = (s) => `the price must be between ₦${(Number(s.min_price_kobo) / 100).toLocaleString("en-NG")} and ₦${(Number(s.max_price_kobo) / 100).toLocaleString("en-NG")}`;

  app.post("/api/account/market/listings", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `market-list:${req.customer.id}`, 10))) return;
    const s = await marketSettings(db);
    if (!s.on_sale) return bad(reply, 503, "the marketplace isn't open yet");
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your account email first");
    const b = listingBody.safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "fill in the title, website address, category, a one-line summary (10+ letters), a full description (40+ letters) and the price");
    if (!priceOk(s, b.data.priceNaira * 100)) return bad(reply, 400, priceMsg(s));
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM site_listings WHERE customer_id = $1 AND status IN ('review', 'live', 'under_offer')", [req.customer.id]);
    if (n.n >= 10) return bad(reply, 400, "up to 10 websites for sale at a time");
    const d = b.data;
    const { rows: [l] } = await db.query(`INSERT INTO site_listings (customer_id, slug, title, url, category, summary, description, price, monthly_revenue, monthly_visitors, includes, tech, accepts_offers)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [req.customer.id, newListingSlug(d.title), d.title, d.url, d.category, d.summary, d.description, d.priceNaira * 100, d.monthlyRevenueNaira == null ? null : d.monthlyRevenueNaira * 100, d.monthlyVisitors ?? null, d.includes, d.tech || null, d.acceptsOffers]);
    await db.query("INSERT INTO notifications (kind, subject, body, channel) VALUES ('market', $1, $2, 'staff')", [`Website listing to check: "${l.title}"`, `${req.customer.email} listed ${l.url} for ₦${(d.priceNaira).toLocaleString("en-NG")}. Approve or reject in Admin → API services → Website marketplace.`]);
    return reply.code(201).send({ id: l.id, slug: l.slug, status: l.status });
  });
  // Edit (goes back to the team to check), hide, or put back on sale.
  app.patch("/api/account/market/listings/:id", { config: { customer: true } }, async (req, reply) => {
    const s = await marketSettings(db);
    const { rows: [l] } = await db.query(`SELECT ${LCOLS()} FROM site_listings WHERE id = $1 AND customer_id = $2`, [req.params.id, req.customer.id]).catch(() => ({ rows: [] }));
    if (!l) return bad(reply, 404, "listing not found");
    const action = req.body?.action;
    if (action === "hide") {
      if (!["review", "live", "rejected"].includes(l.status)) return bad(reply, 409, "a website that's being sold can't be hidden");
      await db.query("UPDATE site_listings SET status = 'hidden', updated_at = now() WHERE id = $1", [l.id]);
      await db.query("UPDATE site_offers SET status = 'closed' WHERE listing_id = $1 AND status IN ('open', 'accepted')", [l.id]);
      return { status: "hidden" };
    }
    if (action === "relist") {
      if (!["hidden", "rejected"].includes(l.status)) return bad(reply, 409, "only a hidden listing can go back on sale");
      await db.query("UPDATE site_listings SET status = 'review', updated_at = now() WHERE id = $1", [l.id]);
      return { status: "review" };
    }
    if (!["review", "live", "hidden", "rejected"].includes(l.status)) return bad(reply, 409, "a website that's being sold can't be changed");
    const b = listingBody.safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "check the details — every field as when you listed it");
    if (!priceOk(s, b.data.priceNaira * 100)) return bad(reply, 400, priceMsg(s));
    const d = b.data;
    await db.query(`UPDATE site_listings SET title=$2, url=$3, category=$4, summary=$5, description=$6, price=$7, monthly_revenue=$8, monthly_visitors=$9, includes=$10, tech=$11, accepts_offers=$12,
      status = CASE WHEN status = 'hidden' THEN 'hidden' ELSE 'review' END, updated_at = now() WHERE id = $1`,
      [l.id, d.title, d.url, d.category, d.summary, d.description, d.priceNaira * 100, d.monthlyRevenueNaira == null ? null : d.monthlyRevenueNaira * 100, d.monthlyVisitors ?? null, d.includes, d.tech || null, d.acceptsOffers]);
    await db.query("UPDATE site_offers SET status = 'closed' WHERE listing_id = $1 AND status = 'open' AND amount > $2", [l.id, d.priceNaira * 100]);
    return { status: l.status === "hidden" ? "hidden" : "review" };
  });

  app.post("/api/account/market/offers", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `market-offer:${req.customer.id}`, 20))) return;
    const b = z.object({ listingId: z.string().uuid(), amountNaira: z.number().int().min(1).max(1_000_000_000).optional(), message: z.string().trim().max(500).optional(), buyNow: z.boolean().default(false) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "enter your offer in naira");
    return run(reply, async () => {
      const o = await makeOffer(ctx, req.customer, b.data.listingId, { amount: (b.data.amountNaira ?? 0) * 100, message: b.data.message, buyNow: b.data.buyNow });
      return reply.code(201).send({ id: o.id, status: o.status, amount: Number(o.amount) });
    });
  });
  app.post("/api/account/market/offers/:id/:action", { config: { customer: true } }, async (req, reply) => {
    const { id, action } = req.params;
    if (!/^[0-9a-f-]{36}$/.test(id)) return bad(reply, 404, "offer not found");
    if (action === "accept" || action === "decline") return run(reply, async () => ({ status: (await decideOffer(ctx, req.customer, id, action === "accept")).status }));
    if (action === "withdraw") {
      const { rows: [o] } = await db.query("UPDATE site_offers SET status = 'withdrawn', decided_at = now() WHERE id = $1 AND buyer_id = $2 AND status IN ('open', 'accepted') RETURNING id", [id, req.customer.id]);
      if (!o) return bad(reply, 409, "that offer can't be withdrawn now");
      return { status: "withdrawn" };
    }
    if (action === "pay") {
      if (!(await take(reply, `market-pay:${req.customer.id}`, 10))) return;
      return run(reply, async () => {
        const r = await startDeal(ctx, req.customer, id, `${cfg.portalUrl}/account/marketplace`);
        return { checkoutUrl: r.checkoutUrl, reference: r.reference };
      });
    }
    return bad(reply, 404, "unknown action");
  });

  app.get("/api/account/market/payment/:reference", { config: { customer: true } }, async (req, reply) => {
    if (!/^sm-[0-9a-f]{18}$/.test(req.params.reference)) return bad(reply, 404, "payment not found");
    const { rows: [mine] } = await db.query("SELECT id FROM site_deals WHERE reference = $1 AND buyer_id = $2", [req.params.reference, req.customer.id]);
    if (!mine) return bad(reply, 404, "payment not found");
    const d = await confirmDealPayment(ctx, req.params.reference).catch(() => null);
    return { status: d?.status ?? "awaiting_payment" };
  });
  app.post("/api/account/market/deals/:id/:action", { config: { customer: true } }, async (req, reply) => {
    const { id, action } = req.params;
    if (!/^[0-9a-f-]{36}$/.test(id)) return bad(reply, 404, "sale not found");
    const text = z.string().trim().max(1000).optional().safeParse(req.body?.note ?? req.body?.reason);
    if (!text.success) return bad(reply, 400, "keep it under 1000 letters");
    if (action === "delivered") return run(reply, async () => ({ status: (await markDelivered(ctx, req.customer, id, text.data)).status }));
    if (action === "confirm") return run(reply, async () => ({ status: (await confirmReceived(ctx, req.customer, id)).status }));
    if (action === "dispute") {
      if (!text.data || text.data.length < 10) return bad(reply, 400, "tell us what's wrong (10 letters or more)");
      return run(reply, async () => ({ status: (await openDispute(ctx, req.customer, id, text.data)).status }));
    }
    return bad(reply, 404, "unknown action");
  });
}
