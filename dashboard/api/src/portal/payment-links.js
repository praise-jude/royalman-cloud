// Account → Payment links and Refer & earn, plus the public pay page's API (lib/payment-links.js, lib/referrals.js).
import { z } from "zod";
import { confirmLinkPayment, feeFor, isSlug, linkSettings, newSlug, requestWithdrawal, startPayment, withdrawable } from "../lib/payment-links.js";
import { codeFor, referralSettings } from "../lib/referrals.js";

export default async function paymentLinkRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const take = async (reply, key, n) => { const r = await limiter.take(key, cfg.env === "test" ? n * 100 : n); if (!r.ok) { reply.code(429).send({ error: "too many tries — wait a minute" }); return false; } return true; };
  const linkUrl = (slug) => `${cfg.portalUrl}/pay/${slug}`;
  const naira = z.number().int().min(100).max(10_000_000);

  app.get("/api/account/payment-links", { config: { customer: true } }, async (req) => {
    const s = await linkSettings(db);
    const cid = req.customer.id;
    const { rows: links } = await db.query(`SELECT l.*, COALESCE(sum(p.amount) FILTER (WHERE p.status = 'paid'), 0) AS received, count(p.*) FILTER (WHERE p.status = 'paid')::int AS payments
      FROM payment_links l LEFT JOIN payment_link_payments p ON p.link_id = l.id WHERE l.customer_id = $1 AND l.kind = 'link' GROUP BY l.id ORDER BY l.created_at DESC`, [cid]);
    const { rows: pays } = await db.query(`SELECT p.*, l.title FROM payment_link_payments p JOIN payment_links l ON l.id = p.link_id WHERE p.customer_id = $1 AND p.status = 'paid' ORDER BY p.paid_at DESC LIMIT 30`, [cid]);
    const { rows: wds } = await db.query("SELECT * FROM wallet_withdrawals WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 20", [cid]);
    return {
      onSale: !!s.on_sale, feePct: Number(s.fee_pct), feeMin: Number(s.fee_min_kobo), maxPayment: Number(s.max_payment_kobo), withdrawFee: Number(s.withdraw_fee_kobo), withdrawMin: Number(s.withdraw_min_kobo),
      withdrawable: await withdrawable(db, cid), emailVerified: !!req.customer.email_verified_at,
      links: links.map((l) => ({ id: l.id, slug: l.slug, link: linkUrl(l.slug), title: l.title, description: l.description, amount: l.amount == null ? null : Number(l.amount), active: l.active, received: Number(l.received), payments: l.payments })),
      payments: pays.map((p) => ({ id: p.id, title: p.title, amount: Number(p.amount), fee: Number(p.fee), name: p.payer_name, email: p.payer_email, phone: p.payer_phone, note: p.note, at: p.paid_at })),
      withdrawals: wds.map((w) => ({ id: w.id, amount: Number(w.amount), fee: Number(w.fee), bank: w.bank_name, account: `••${w.account_number.slice(-4)}`, name: w.account_name, status: w.status, note: w.note, at: w.created_at })),
    };
  });
  app.post("/api/account/payment-links", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `paylink-new:${req.customer.id}`, 20))) return;
    const s = await linkSettings(db);
    if (!s.on_sale) return bad(reply, 503, "payment links aren't open yet");
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your account email first");
    const b = z.object({ title: z.string().trim().min(3).max(80), description: z.string().trim().max(500).optional(), amountNaira: naira.nullable().optional(), slug: z.string().trim().toLowerCase().max(40).optional() }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "give the link a title (3–80 letters) and, if it's a fixed price, an amount in naira (₦100 or more)");
    if (b.data.amountNaira && b.data.amountNaira * 100 > Number(s.max_payment_kobo)) return bad(reply, 400, `the most one payment can be is ₦${(Number(s.max_payment_kobo) / 100).toLocaleString("en-NG")}`);
    if (b.data.slug && !isSlug(b.data.slug)) return bad(reply, 400, "the link name can use small letters, numbers and dashes (3–40)");
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM payment_links WHERE customer_id = $1 AND kind = 'link'", [req.customer.id]);
    if (n.n >= 100) return bad(reply, 400, "up to 100 payment links — switch off or reuse one");
    const slug = b.data.slug || newSlug(b.data.title);
    const { rows: [l] } = await db.query("INSERT INTO payment_links (customer_id, slug, title, description, amount) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (slug) DO NOTHING RETURNING *",
      [req.customer.id, slug, b.data.title, b.data.description || null, b.data.amountNaira ? b.data.amountNaira * 100 : null]);
    if (!l) return bad(reply, 409, "that link name is taken — try another");
    return reply.code(201).send({ id: l.id, slug: l.slug, link: linkUrl(l.slug) });
  });
  app.patch("/api/account/payment-links/:id", { config: { customer: true } }, async (req, reply) => {
    const b = z.object({ active: z.boolean().optional(), title: z.string().trim().min(3).max(80).optional(), description: z.string().trim().max(500).nullable().optional() }).parse(req.body ?? {});
    const { rows: [l] } = await db.query(`UPDATE payment_links SET active = COALESCE($3, active), title = COALESCE($4, title), description = CASE WHEN $5::boolean THEN $6 ELSE description END
      WHERE id = $1 AND customer_id = $2 AND kind = 'link' RETURNING id`, [req.params.id, req.customer.id, b.active ?? null, b.title ?? null, b.description !== undefined, b.description ?? null]).catch(() => ({ rows: [] }));
    if (!l) return bad(reply, 404, "link not found");
    return { ok: true };
  });

  // ---------- the public pay page (royalmancloud.com/pay/<slug>) ----------
  const publicLink = async (slug) => (isSlug(slug) ? (await db.query("SELECT l.*, c.name AS seller FROM payment_links l JOIN customers c ON c.id = l.customer_id WHERE l.slug = $1 AND l.kind = 'link' AND c.status NOT IN ('closed', 'suspended')", [slug])).rows[0] : null);
  app.get("/api/public/pay/:slug", { config: { public: true } }, async (req, reply) => {
    const l = await publicLink(req.params.slug);
    const s = await linkSettings(db);
    if (!l) return bad(reply, 404, "this payment link doesn't exist");
    return { title: l.title, description: l.description, amount: l.amount == null ? null : Number(l.amount), seller: l.seller, open: !!s.on_sale && l.active, maxPayment: Number(s.max_payment_kobo) };
  });
  app.post("/api/public/pay/:slug", { config: { public: true } }, async (req, reply) => {
    if (!(await take(reply, `pay:${req.ip}`, 10))) return;
    const l = await publicLink(req.params.slug);
    if (!l) return bad(reply, 404, "this payment link doesn't exist");
    const b = z.object({ amountNaira: naira.optional(), name: z.string().trim().min(2).max(80), email: z.string().trim().email().max(160), phone: z.string().trim().max(30).optional(), note: z.string().trim().max(300).optional() }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "enter your name and a valid email (and the amount, if asked)");
    try {
      const r = await startPayment(ctx, l, { amount: l.amount == null ? (b.data.amountNaira ?? 0) * 100 : null, name: b.data.name, email: b.data.email.toLowerCase(), phone: b.data.phone, note: b.data.note, callbackUrl: `${linkUrl(l.slug)}/done` });
      return { checkoutUrl: r.checkoutUrl, reference: r.reference };
    } catch (e) { return bad(reply, e.statusCode ?? 500, e.message); }
  });
  app.get("/api/public/pay/status/:reference", { config: { public: true } }, async (req, reply) => {
    if (!/^pl-[0-9a-f]{18}$/.test(req.params.reference)) return bad(reply, 404, "payment not found");
    if (!(await take(reply, `paystat:${req.ip}`, 30))) return;
    const p = await confirmLinkPayment(ctx, req.params.reference).catch(() => null);
    if (!p) return bad(reply, 404, "payment not found");
    const { rows: [l] } = await db.query("SELECT l.title, c.name AS seller FROM payment_links l JOIN customers c ON c.id = l.customer_id WHERE l.id = $1", [p.link_id]);
    return { status: p.status, amount: Number(p.amount), title: l.title, seller: l.seller, name: p.payer_name };
  });

  // ---------- withdrawals ----------
  app.get("/api/account/banks", { config: { customer: true } }, async () => ({ banks: (await ctx.payments?.banks?.().catch(() => [])) ?? [] }));
  app.post("/api/account/withdrawals", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `withdraw:${req.customer.id}`, 5))) return;
    const b = z.object({ bankCode: z.string().regex(/^\d{3,6}$/), accountNumber: z.string().regex(/^\d{10}$/), amountNaira: z.number().int().min(1).max(10_000_000) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "choose your bank, enter the 10-digit account number and the amount in naira");
    try {
      const w = await requestWithdrawal(ctx, req.customer, { bankCode: b.data.bankCode, accountNumber: b.data.accountNumber, amount: b.data.amountNaira * 100 });
      return reply.code(201).send({ id: w.id, accountName: w.account_name, bank: w.bank_name, status: w.status });
    } catch (e) { return bad(reply, e.statusCode ?? 500, e.message); }
  });

  // ---------- refer & earn ----------
  app.get("/api/account/referrals", { config: { customer: true } }, async (req) => {
    const s = await referralSettings(db);
    const code = await codeFor(db, req.customer.id);
    const { rows: [r] } = await db.query(`SELECT (SELECT count(*)::int FROM customers WHERE referred_by = $1) AS joined,
      (SELECT count(*)::int FROM referral_rewards WHERE referrer_id = $1) AS rewarded, (SELECT COALESCE(sum(amount), 0) FROM referral_rewards WHERE referrer_id = $1) AS earned`, [req.customer.id]);
    return { on: !!s.on, reward: Number(s.reward_kobo), minOrder: Number(s.min_order_kobo), code, link: `${cfg.portalUrl}/?ref=${code}`, joined: r.joined, rewarded: r.rewarded, earned: Number(r.earned) };
  });
}
export { feeFor };
