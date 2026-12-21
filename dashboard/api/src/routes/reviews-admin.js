// Admin → Reviews (migrations 011, 092): approve or hide reviews, add one by hand (sent on WhatsApp, said on the phone),
// edit any review, and send anyone a personal review link by email or WhatsApp. Only approved reviews are public.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { randomToken } from "../lib/crypto.js";
import { notifier } from "../lib/virtual-accounts.js";

const who = (req) => req.user?.email ?? req.user?.name ?? "admin";
const fields = {
  rating: z.number().int().min(1).max(5),
  body: z.string().trim().min(3).max(1000),
  displayName: z.string().trim().min(2).max(60),
  business: z.string().trim().max(80).nullable().optional(),
};
// The message the customer gets, by email or WhatsApp.
export const inviteText = (name, link) =>
  `Hello${name ? ` ${name.split(/\s+/)[0]}` : ""}, thank you for choosing Royalman Cloud. Would you take a minute to tell others how it went? Leave a short review here (no sign-in needed): ${link}`;

export default async function reviewAdminRoutes(app, { ctx }) {
  const { db, cfg } = ctx;
  const MANAGE = { config: { perm: "billing.manage" } };
  const linkFor = (token) => `${cfg.portalUrl}/review/${token}`;

  app.get("/api/reviews", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query(
      `SELECT r.*, c.email AS customer_email, c.name AS customer_name, i.name AS invite_name, i.email AS invite_email, i.phone AS invite_phone
       FROM reviews r LEFT JOIN customers c ON c.id = r.customer_id LEFT JOIN review_invites i ON i.id = r.invite_id
       ORDER BY (r.status = 'pending') DESC, r.updated_at DESC LIMIT 500`);
    return rows;
  });

  app.post("/api/reviews/:id/status", MANAGE, async (req, reply) => {
    const { status } = z.object({ status: z.enum(["approved", "hidden", "pending"]) }).parse(req.body);
    const { rows: [r] } = await db.query(
      "UPDATE reviews SET status = $2, approved_at = CASE WHEN $2 = 'approved' THEN now() ELSE approved_at END WHERE id = $1 RETURNING id",
      [req.params.id, status]).catch(() => ({ rows: [] }));
    if (!r) return reply.code(404).send({ error: "review not found" });
    await audit(db, req, "reviews.status", r.id, { status });
    return { ok: true };
  });

  // A review the owner received another way. It goes straight on the website unless "publish" is false.
  app.post("/api/reviews", MANAGE, async (req) => {
    const b = z.object({ ...fields, publish: z.boolean().default(true) }).parse(req.body ?? {});
    const { rows: [r] } = await db.query(
      `INSERT INTO reviews (rating, body, display_name, business, source, status, approved_at, edited_by, edited_at)
       VALUES ($1,$2,$3,$4,'admin',$5, CASE WHEN $5 = 'approved' THEN now() END, $6, now()) RETURNING id`,
      [b.rating, b.body, b.displayName, b.business || null, b.publish ? "approved" : "pending", who(req)]);
    await audit(db, req, "reviews.add", r.id, { rating: b.rating, name: b.displayName });
    return { id: r.id };
  });

  // Edit any review (fix a typo, shorten it, correct the name). Its status stays as it is.
  app.patch("/api/reviews/:id", MANAGE, async (req, reply) => {
    const b = z.object({ rating: fields.rating.optional(), body: fields.body.optional(), displayName: fields.displayName.optional(), business: fields.business }).parse(req.body ?? {});
    const { rows: [r] } = await db.query(
      `UPDATE reviews SET rating = COALESCE($2, rating), body = COALESCE($3, body), display_name = COALESCE($4, display_name),
         business = CASE WHEN $5::boolean THEN $6 ELSE business END, edited_by = $7, edited_at = now(), updated_at = now()
       WHERE id = $1 RETURNING id`,
      [req.params.id, b.rating ?? null, b.body ?? null, b.displayName ?? null, b.business !== undefined, b.business || null, who(req)]).catch(() => ({ rows: [] }));
    if (!r) return reply.code(404).send({ error: "review not found" });
    await audit(db, req, "reviews.edit", r.id, b);
    return { ok: true };
  });

  app.delete("/api/reviews/:id", MANAGE, async (req, reply) => {
    const { rows: [r] } = await db.query("DELETE FROM reviews WHERE id = $1 RETURNING id, display_name, rating", [req.params.id]).catch(() => ({ rows: [] }));
    if (!r) return reply.code(404).send({ error: "review not found" });
    await audit(db, req, "reviews.delete", r.id, { name: r.display_name, rating: r.rating });
    return { ok: true };
  });

  // ---------- review requests ----------
  app.get("/api/review-invites", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query(`SELECT i.*, c.email AS customer_email, r.rating, r.status AS review_status FROM review_invites i
      LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN reviews r ON r.invite_id = i.id ORDER BY i.created_at DESC LIMIT 200`);
    return rows.map((i) => ({ id: i.id, name: i.name, email: i.email ?? i.customer_email, phone: i.phone, channel: i.channel, sentBy: i.sent_by, createdAt: i.created_at,
      openedAt: i.opened_at, usedAt: i.used_at, expiresAt: i.expires_at, link: linkFor(i.token), rating: i.rating, reviewStatus: i.review_status }));
  });

  // One review request by email to every customer account at once (Admin → Reviews → Ask for a review). Skips closed or
  // suspended accounts, anyone who turned off our emails, anyone who already wrote a review, and anyone asked in the last
  // 60 days, so pressing it twice never sends twice. preview: true only counts.
  app.post("/api/review-invites/all", MANAGE, async (req) => {
    const { preview } = z.object({ preview: z.boolean().default(false) }).parse(req.body ?? {});
    const { rows } = await db.query(`SELECT c.id, c.name, c.email FROM customers c WHERE c.status = 'active' AND c.email_news AND c.email IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.customer_id = c.id)
      AND NOT EXISTS (SELECT 1 FROM review_invites i WHERE i.customer_id = c.id AND i.created_at > now() - interval '60 days')
      ORDER BY c.created_at LIMIT 2000`);
    if (preview) return { count: rows.length };
    let sent = 0;
    for (const c of rows) {
      const token = randomToken(18);
      const { rows: [i] } = await db.query("INSERT INTO review_invites (token, customer_id, name, email, channel, sent_by) VALUES ($1,$2,$3,$4,'email',$5) RETURNING id",
        [token, c.id, c.name ?? "", c.email, who(req)]);
      await notifier(ctx)(c.id, "review_invite", "How did we do? Leave a quick review", inviteText(c.name ?? "", linkFor(token)), `review-invite:${i.id}`);
      sent++;
    }
    await audit(db, req, "reviews.invite_all", "customers", { sent });
    return { count: sent };
  });

  // Email: we send it. WhatsApp: we return the message and a wa.me link for the owner to send from their own WhatsApp.
  app.post("/api/review-invites", MANAGE, async (req, reply) => {
    const b = z.object({
      customerId: z.string().uuid().optional(), name: z.string().trim().max(80).default(""),
      email: z.string().trim().toLowerCase().email().max(200).optional(), phone: z.string().trim().max(30).optional(),
      channel: z.enum(["email", "whatsapp", "link"]),
    }).parse(req.body ?? {});
    let customer = null;
    if (b.customerId) {
      customer = (await db.query("SELECT id, name, email, phone FROM customers WHERE id = $1", [b.customerId])).rows[0];
      if (!customer) return reply.code(404).send({ error: "customer not found" });
    }
    const name = b.name || customer?.name || "";
    const email = b.email || customer?.email || null;
    const digits = String(b.phone || customer?.phone || "").replace(/\D/g, "");
    const phone = digits ? (digits.startsWith("0") ? `234${digits.slice(1)}` : digits) : null;
    if (b.channel === "email" && !email) return reply.code(400).send({ error: "enter an email address" });
    if (b.channel === "whatsapp" && (!phone || phone.length < 10)) return reply.code(400).send({ error: "enter a WhatsApp number, e.g. 0803 123 4567" });
    const token = randomToken(18);
    const { rows: [i] } = await db.query("INSERT INTO review_invites (token, customer_id, name, email, phone, channel, sent_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
      [token, customer?.id ?? null, name, email, phone, b.channel, who(req)]);
    const link = linkFor(token);
    const text = inviteText(name, link);
    if (b.channel === "email") {
      if (customer) await notifier(ctx)(customer.id, "review_invite", "How did we do? Leave a quick review", text, `review-invite:${i.id}`);
      else {
        const r = await ctx.mailer?.sendNow?.({ to: email, subject: "How did we do? Leave a quick review", text: `${text}\n\n— Royalman Cloud` });
        if (r && !r.ok) { await db.query("DELETE FROM review_invites WHERE id = $1", [i.id]); return reply.code(424).send({ error: `the email couldn't be sent: ${r.error}` }); }
      }
    }
    await audit(db, req, "reviews.invite", email ?? phone ?? name, { channel: b.channel });
    return { id: i.id, link, text, whatsapp: phone ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}` : null };
  });
}
