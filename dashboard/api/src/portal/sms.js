// Bulk SMS — sender names and sending (lib/sms.js), paid from the wallet.
import { z } from "zod";
import { cancelScheduled, createSmsProvider, pages, readNumbers, senderProblem, sendCampaign, smsSettings } from "../lib/sms.js";

export default async function smsRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  ctx.smsProvider = ctx.smsProvider ?? createSmsProvider(cfg);
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const open = async () => { const s = await smsSettings(db); return { s, ok: !!s.on_sale && !!ctx.smsProvider }; };
  const defaultSender = () => cfg.termii?.defaultSender || "";

  app.get("/api/sms/info", { config: { public: true } }, async () => {
    const { s, ok } = await open();
    return { onSale: ok, pricePerPage: Number(s.price_kobo_per_page), defaultSender: defaultSender() };
  });

  app.get("/api/account/sms", { config: { customer: true } }, async (req) => {
    const { rows: senders } = await db.query("SELECT sender_id, status, created_at FROM sms_senders WHERE customer_id = $1 ORDER BY created_at", [req.customer.id]);
    const { rows: campaigns } = await db.query("SELECT * FROM sms_campaigns WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 20", [req.customer.id]);
    const { rows: [w] } = await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [req.customer.id]);
    return {
      balance: Number(w?.balance ?? 0), defaultSender: defaultSender(),
      senders: senders.map((s) => ({ senderId: s.sender_id, status: s.status, at: s.created_at })),
      campaigns: campaigns.map((c) => ({ id: c.id, sender: c.sender, message: c.message, recipients: c.recipients, pages: c.pages, cost: Number(c.cost), sent: c.sent, failed: c.failed, refunded: Number(c.refunded), status: c.status, at: c.created_at, sendAt: c.send_at, note: c.note })),
    };
  });

  app.post("/api/account/sms/senders", { config: { customer: true } }, async (req, reply) => {
    const b = z.object({ senderId: z.string().trim(), usecase: z.string().trim().min(20, "describe what you'll send in a sentence or two").max(300) }).parse(req.body);
    const problem = senderProblem(b.senderId);
    if (problem) return bad(reply, 400, `Sender name: ${problem}`);
    if (!(await open()).ok) return bad(reply, 503, "bulk SMS isn't available yet");
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM sms_senders WHERE customer_id = $1", [req.customer.id]);
    if (n.n >= 5) return bad(reply, 400, "up to 5 sender names per account");
    const { rows: [s] } = await db.query("INSERT INTO sms_senders (customer_id, sender_id, usecase) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id", [req.customer.id, b.senderId, b.usecase]);
    if (!s) return bad(reply, 409, "you already asked for that name");
    try { await ctx.smsProvider.requestSender({ senderId: b.senderId, usecase: b.usecase, company: req.customer.name || req.customer.email }); }
    catch (e) { await db.query("DELETE FROM sms_senders WHERE id = $1", [s.id]); return bad(reply, 502, `couldn't submit the name: ${e.message}`); }
    return reply.code(201).send({ ok: true, note: "The networks usually approve sender names within 1–3 working days." });
  });

  app.post("/api/account/sms/:id/cancel", { config: { customer: true } }, async (req, reply) => {
    const c = await cancelScheduled(db, req.customer.id, req.params.id);
    if (!c) return bad(reply, 409, "that send isn't waiting any more");
    return { ok: true };
  });

  app.post("/api/account/sms/send", { config: { customer: true }, bodyLimit: 2 * 1024 * 1024 }, async (req, reply) => {
    const r = await limiter.take(`sms-send:${req.customer.id}`, cfg.env === "test" ? 1000 : 6);
    if (!r.ok) return bad(reply, 429, "too many sends in a minute — slow down");
    const b = z.object({ idempotencyKey: z.string().regex(/^[\w-]{8,80}$/), sender: z.string().trim(), message: z.string().trim().min(1).max(1000), numbers: z.string().max(1_500_000) }).parse(req.body);
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your email address first");
    if (!(await open()).ok) return bad(reply, 503, "bulk SMS isn't available yet");
    const own = (await db.query("SELECT 1 FROM sms_senders WHERE customer_id = $1 AND sender_id = $2 AND status = 'approved'", [req.customer.id, b.sender])).rows[0];
    if (!own && !(defaultSender() && b.sender === defaultSender())) return bad(reply, 400, "use one of your approved sender names");
    const { numbers, invalid } = readNumbers(b.numbers);
    if (!numbers.length) return bad(reply, 400, "add at least one Nigerian phone number");
    if (numbers.length > 10000) return bad(reply, 400, "up to 10,000 numbers per send");
    try {
      const c = await sendCampaign(ctx, req.customer.id, { sender: b.sender, message: b.message, numbers, idemKey: b.idempotencyKey });
      const { rows: [w] } = await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [req.customer.id]);
      return reply.code(201).send({ sent: c.sent, failed: c.failed, refunded: Number(c.refunded), cost: Number(c.cost), skipped: invalid, status: c.status, sendAt: c.send_at, balance: Number(w?.balance ?? 0) });
    } catch (e) { return bad(reply, e.statusCode ?? 500, e.message); }
  });

  // Price check before sending (no money moves).
  app.post("/api/account/sms/quote", { config: { customer: true }, bodyLimit: 2 * 1024 * 1024 }, async (req) => {
    const b = z.object({ message: z.string().max(1000), numbers: z.string().max(1_500_000) }).parse(req.body);
    const { s } = await open();
    const { numbers, invalid } = readNumbers(b.numbers);
    const p = pages(b.message || " ");
    return { recipients: numbers.length, invalid, pages: p, cost: p * numbers.length * Number(s.price_kobo_per_page) };
  });
}
