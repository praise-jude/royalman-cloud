// Account → Google reviews, and the public review page's API (royalmancloud.com/r/<code>). Logic: lib/reviews.js.
import { z } from "zod";
import { MAX_PAGES, REVIEW_PACKAGES, askMessage, googleUrlOk, hasAccess, intlPhone, isCode, mapsCheck, newCode, newToken, pageStats } from "../lib/reviews.js";
import { createSmsProvider, pages as smsPages, sendCampaign, smsSettings } from "../lib/sms.js";
import { notifier } from "../lib/virtual-accounts.js";

export default async function googleReviewRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  ctx.smsProvider = ctx.smsProvider ?? createSmsProvider(cfg);
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const take = async (reply, key, n) => { const r = await limiter.take(key, cfg.env === "test" ? n * 100 : n); if (!r.ok) { reply.code(429).send({ error: "too many tries — wait a minute" }); return false; } return true; };
  const link = (code, token) => `${cfg.portalUrl}/r/${code}${token ? `?t=${token}` : ""}`;
  const business = z.string().trim().min(2).max(80);
  const googleUrl = z.string().trim().max(500).refine(googleUrlOk);
  const BAD_URL = "paste your Google review link — it starts with https://g.page/ or https://search.google.com/ or https://maps.app.goo.gl/";

  // Sender names this customer may use for SMS requests.
  const senders = async (customerId) => {
    const own = (await db.query("SELECT sender_id FROM sms_senders WHERE customer_id = $1 AND status = 'approved' ORDER BY created_at", [customerId])).rows.map((r) => r.sender_id);
    const def = cfg.termii?.defaultSender;
    return def && !own.includes(def) ? [...own, def] : own;
  };
  const own = async (req) => (await db.query("SELECT * FROM review_pages WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => ({ rows: [] }))).rows[0];

  app.get("/api/account/google-reviews", { config: { customer: true } }, async (req) => {
    const cid = req.customer.id;
    const { rows } = await db.query("SELECT * FROM review_pages WHERE customer_id = $1 ORDER BY created_at", [cid]);
    const list = [];
    for (const p of rows) {
      const { rows: feedback } = await db.query("SELECT name, contact, phone, rating, feedback, responded_at FROM review_requests WHERE page_id = $1 AND (feedback IS NOT NULL OR rating IS NOT NULL) ORDER BY responded_at DESC LIMIT 20", [p.id]);
      list.push({ id: p.id, business: p.business, link: link(p.code), googleUrl: p.google_url, active: p.active, listing: p.listing, listingAt: p.listing_at, stats: await pageStats(db, p.id),
        responses: feedback.map((f) => ({ name: f.name, contact: f.contact ?? f.phone, rating: f.rating, feedback: f.feedback, at: f.responded_at })) });
    }
    const { rows: packages } = await db.query("SELECT id, name, tagline, price, billing, features FROM service_packages WHERE id = ANY($1) AND active ORDER BY sort", [REVIEW_PACKAGES]);
    const s = await smsSettings(db);
    return { access: await hasAccess(db, cid), pages: list, maxPages: MAX_PAGES, mapsCheck: Boolean(cfg.google?.placesKey),
      packages: packages.map((p) => ({ ...p, price: Number(p.price) })),
      sms: { open: Boolean(s.on_sale && ctx.smsProvider), pricePerPage: Number(s.price_kobo_per_page), senders: await senders(cid) } };
  });

  app.post("/api/account/google-reviews/pages", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `greview-new:${req.customer.id}`, 10))) return;
    if (!(await hasAccess(db, req.customer.id))) return bad(reply, 402, "get the Review collector first");
    const b = z.object({ business, googleUrl: googleUrl.optional() }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, b.error.issues[0].path[0] === "googleUrl" ? BAD_URL : "enter your business name");
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM review_pages WHERE customer_id = $1", [req.customer.id]);
    if (n.n >= MAX_PAGES) return bad(reply, 400, `up to ${MAX_PAGES} review pages per account`);
    const { rows: [p] } = await db.query("INSERT INTO review_pages (customer_id, code, business, google_url) VALUES ($1,$2,$3,$4) RETURNING id, code", [req.customer.id, newCode(), b.data.business, b.data.googleUrl ?? null]);
    return reply.code(201).send({ id: p.id, link: link(p.code) });
  });

  app.patch("/api/account/google-reviews/pages/:id", { config: { customer: true } }, async (req, reply) => {
    const b = z.object({ business: business.optional(), googleUrl: googleUrl.optional(), active: z.boolean().optional() }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, b.error.issues[0].path[0] === "googleUrl" ? BAD_URL : "enter your business name");
    const p = await own(req);
    if (!p) return bad(reply, 404, "review page not found");
    await db.query("UPDATE review_pages SET business = COALESCE($2, business), google_url = COALESCE($3, google_url), active = COALESCE($4, active) WHERE id = $1",
      [p.id, b.data.business ?? null, b.data.googleUrl ?? null, b.data.active ?? null]);
    return { ok: true };
  });

  // Ask one customer. WhatsApp is free: we hand back a wa.me link and the business presses send. SMS is paid from the wallet.
  app.post("/api/account/google-reviews/pages/:id/ask", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `greview-ask:${req.customer.id}`, 30))) return;
    const b = z.object({ name: z.string().trim().max(60).optional(), phone: z.string().trim().max(30), channel: z.enum(["whatsapp", "sms"]), sender: z.string().trim().max(11).optional() }).safeParse(req.body ?? {});
    const phone = b.success ? intlPhone(b.data.phone) : null;
    if (!phone) return bad(reply, 400, "enter your customer's phone number, e.g. 0803 123 4567");
    if (!(await hasAccess(db, req.customer.id))) return bad(reply, 402, "your Review collector has ended — renew it to keep asking");
    const p = await own(req);
    if (!p) return bad(reply, 404, "review page not found");
    if (!p.active) return bad(reply, 400, "switch this review page on first");
    const token = newToken();
    const message = askMessage(p.business, b.data.name, link(p.code, token));
    const insert = () => db.query("INSERT INTO review_requests (page_id, token, name, phone, channel) VALUES ($1,$2,$3,$4,$5) RETURNING id", [p.id, token, b.data.name || null, phone, b.data.channel]);
    if (b.data.channel === "whatsapp") {
      await insert();
      return reply.code(201).send({ whatsapp: `https://wa.me/${phone}?text=${encodeURIComponent(message)}` });
    }
    const s = await smsSettings(db);
    if (!s.on_sale || !ctx.smsProvider) return bad(reply, 503, "SMS isn't available yet — use WhatsApp");
    if (!/^234/.test(phone)) return bad(reply, 400, "SMS goes to Nigerian numbers only — use WhatsApp for this one");
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your email address first");
    const allowed = await senders(req.customer.id);
    const sender = b.data.sender || allowed[0];
    if (!sender || !allowed.includes(sender)) return bad(reply, 400, "you need an approved sender name first (Account → Bulk SMS) — or use WhatsApp");
    const { rows: [r] } = await insert();
    try {
      const c = await sendCampaign(ctx, req.customer.id, { sender, message, numbers: [phone], idemKey: `review-${r.id}` });
      if (c.status === "failed") { await db.query("DELETE FROM review_requests WHERE id = $1", [r.id]); return bad(reply, 424, "the SMS didn't go through — you weren't charged"); }
      return reply.code(201).send({ sent: true, cost: Number(c.cost), pages: smsPages(message) });
    } catch (e) {
      await db.query("DELETE FROM review_requests WHERE id = $1", [r.id]);
      return bad(reply, e.statusCode ?? 500, e.message);
    }
  });

  // How the business looks on Google Maps, with what to fix.
  app.post("/api/account/google-reviews/pages/:id/check", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `greview-check:${req.customer.id}`, 3))) return;
    if (!(await hasAccess(db, req.customer.id))) return bad(reply, 402, "get the Review collector first");
    const b = z.object({ query: z.string().trim().min(3).max(200) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "enter your business name and town");
    const p = await own(req);
    if (!p) return bad(reply, 404, "review page not found");
    try {
      const r = await mapsCheck(ctx, b.data.query);
      if (!r.configured) return bad(reply, 503, "the Google Maps check isn't switched on yet");
      await db.query("UPDATE review_pages SET listing = $2, listing_at = now() WHERE id = $1", [p.id, JSON.stringify(r)]);
      return r;
    } catch (e) { return bad(reply, e.statusCode ?? 424, e.message); }
  });

  // ---------- the public review page ----------
  const publicPage = async (code) => (isCode(code) ? (await db.query("SELECT p.* FROM review_pages p JOIN customers c ON c.id = p.customer_id WHERE p.code = $1 AND c.status NOT IN ('closed', 'suspended')", [code])).rows[0] : null);
  const isOpen = async (p) => p.active && (await hasAccess(db, p.customer_id));

  app.get("/api/public/review/:code", { config: { public: true } }, async (req, reply) => {
    if (!(await take(reply, `review-view:${req.ip}`, 60))) return;
    const p = await publicPage(req.params.code);
    if (!p) return bad(reply, 404, "this review page doesn't exist");
    const t = String(req.query.t ?? "").slice(0, 40);
    let r = null;
    if (t) ({ rows: [r] } = await db.query("UPDATE review_requests SET opened_at = COALESCE(opened_at, now()) WHERE token = $1 AND page_id = $2 RETURNING name, rating", [t, p.id]));
    return { business: p.business, googleUrl: p.google_url, open: await isOpen(p), name: r?.name?.split(" ")[0] ?? null, rating: r?.rating ?? null };
  });

  // A star, a tap on "Post on Google", or a private message. Visitors from the QR code get a token on their first answer.
  app.post("/api/public/review/:code", { config: { public: true } }, async (req, reply) => {
    if (!(await take(reply, `review:${req.ip}`, 15))) return;
    const p = await publicPage(req.params.code);
    if (!p || !(await isOpen(p))) return bad(reply, 404, "this review page isn't open");
    const b = z.object({ t: z.string().max(40).optional(), rating: z.number().int().min(1).max(5).optional(), google: z.boolean().optional(), feedback: z.string().trim().min(3).max(1000).optional(), contact: z.string().trim().max(100).optional() }).safeParse(req.body ?? {});
    if (!b.success || !(b.data.rating || b.data.google || b.data.feedback)) return bad(reply, 400, "tap a star or write a few words");
    let { rows: [r] } = b.data.t ? await db.query("SELECT * FROM review_requests WHERE token = $1 AND page_id = $2", [b.data.t, p.id]) : { rows: [] };
    if (!r) {
      const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM review_requests WHERE page_id = $1 AND channel = 'link' AND created_at > now() - interval '1 day'", [p.id]);
      if (n.n >= 200) return bad(reply, 429, "too many answers today — try again tomorrow");
      ({ rows: [r] } = await db.query("INSERT INTO review_requests (page_id, token, channel, opened_at) VALUES ($1,$2,'link',now()) RETURNING *", [p.id, newToken()]));
    }
    // One private message per visitor, so nobody can flood the owner's phone.
    const feedback = r.feedback ? null : b.data.feedback ?? null;
    ({ rows: [r] } = await db.query(`UPDATE review_requests SET rating = COALESCE($2, rating), google_at = CASE WHEN $3::boolean THEN COALESCE(google_at, now()) ELSE google_at END,
      feedback = COALESCE($4, feedback), contact = COALESCE($5, contact), responded_at = now() WHERE id = $1 RETURNING *`,
    [r.id, b.data.rating ?? null, Boolean(b.data.google), feedback, b.data.contact || null]));
    if (feedback) {
      const who = [r.name, r.contact || r.phone].filter(Boolean).join(" · ") || "no name left";
      await notifier(ctx)(p.customer_id, "review_feedback", `Private feedback for ${p.business}${r.rating ? ` (${r.rating}★)` : ""}`,
        `A customer sent you a private message:\n\n"${feedback}"\n\nFrom: ${who}\n\nSee it under Account → Google reviews: ${cfg.portalUrl}/account/google-reviews`, `review_feedback:${r.id}`).catch(() => {});
    }
    return { t: r.token };
  });
}
