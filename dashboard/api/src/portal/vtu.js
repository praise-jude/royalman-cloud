// Airtime, data, TV and electricity from the wallet (lib/vtu.js).
import { z } from "zod";
import { SERVICES, applyResult, createVtuProvider, quote, requestId, serviceName, vtuSettings, walletMove } from "../lib/vtu.js";

export default async function vtuRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  ctx.vtuProvider = ctx.vtuProvider ?? createVtuProvider(cfg);
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const open = async () => { const s = await vtuSettings(db); return { s, ok: !!s.on_sale && !!ctx.vtuProvider }; };
  const row = (o) => ({ id: o.id, kind: o.kind, service: serviceName(o.service_id), description: o.description, amount: Number(o.amount), fee: Number(o.fee), status: o.status, token: o.token, customerName: o.customer_name, at: o.created_at });

  app.get("/api/vtu/catalog", { config: { public: true } }, async () => {
    const { s, ok } = await open();
    return { onSale: ok, billFee: Number(s.bill_fee_kobo || 0), services: Object.fromEntries(Object.entries(SERVICES).map(([k, v]) => [k, v.map(([id, name]) => ({ id, name }))])) };
  });
  app.get("/api/vtu/plans/:serviceId", { config: { public: true } }, async (req, reply) => {
    const id = String(req.params.serviceId);
    if (!(SERVICES.data.some(([x]) => x === id) || SERVICES.tv.some(([x]) => x === id))) return bad(reply, 404, "unknown service");
    if (!ctx.vtuProvider) return { plans: [] };
    try { return { plans: await ctx.vtuProvider.variations(id) }; } catch { return bad(reply, 503, "plans are unavailable right now — try again shortly"); }
  });

  app.get("/api/account/vtu", { config: { customer: true } }, async (req) => {
    const { rows: [w] } = await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [req.customer.id]);
    const { rows } = await db.query("SELECT * FROM vtu_orders WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 30", [req.customer.id]);
    return { balance: Number(w?.balance ?? 0), orders: rows.map(row) };
  });

  app.post("/api/account/vtu/verify", { config: { customer: true } }, async (req, reply) => {
    const r = await limiter.take(`vtu-verify:${req.customer.id}`, cfg.env === "test" ? 1000 : 20);
    if (!r.ok) return bad(reply, 429, "too many checks — wait a minute");
    const b = z.object({ serviceId: z.string(), billersCode: z.string().trim().min(6).max(20), meterType: z.enum(["prepaid", "postpaid"]).optional() }).parse(req.body);
    if (!(await open()).ok) return bad(reply, 503, "bill payments are not available yet");
    try { const v = await ctx.vtuProvider.verify(b.serviceId, b.billersCode.replace(/\D/g, ""), b.meterType); return v.ok ? v : bad(reply, 400, v.error); }
    catch { return bad(reply, 503, "couldn't reach the biller — try again shortly"); }
  });

  app.post("/api/account/vtu/buy", { config: { customer: true } }, async (req, reply) => {
    const r = await limiter.take(`vtu-buy:${req.customer.id}`, cfg.env === "test" ? 1000 : 15);
    if (!r.ok) return bad(reply, 429, "too many purchases in a minute — slow down");
    const b = z.object({ idempotencyKey: z.string().regex(/^[\w-]{8,80}$/), serviceId: z.string(), phone: z.string().max(20), amount: z.number().optional(),
      variationCode: z.string().max(80).optional(), billersCode: z.string().max(20).optional(), meterType: z.enum(["prepaid", "postpaid"]).optional(), customerName: z.string().max(120).optional() }).parse(req.body);
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your email address first");
    const { s, ok } = await open();
    if (!ok) return bad(reply, 503, "airtime and bills are not available yet");
    const { rows: [prior] } = await db.query("SELECT * FROM vtu_orders WHERE customer_id = $1 AND idem_key = $2", [req.customer.id, b.idempotencyKey]);
    if (prior) return { order: row(prior), balance: Number((await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [req.customer.id])).rows[0]?.balance ?? 0) };

    let q;
    try { q = await quote(ctx.vtuProvider, s, b); } catch (e) { return bad(reply, e.statusCode ?? 503, e.statusCode ? e.message : "couldn't get the price right now — try again"); }
    const rid = requestId();
    let order;
    try {
      order = await db.tx(async (t) => {
        const { rows: [o] } = await t.query(
          `INSERT INTO vtu_orders (customer_id, idem_key, request_id, kind, service_id, target, phone, variation_code, description, amount, fee, customer_name)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
          [req.customer.id, b.idempotencyKey, rid, q.kind, b.serviceId, q.target, q.phone, q.variationCode ?? null, q.description, q.amount, q.fee, b.customerName ?? null]);
        await walletMove(t, req.customer.id, -(q.amount + q.fee), "charge", `${q.description}${q.fee ? ` (+ ₦${q.fee / 100} fee)` : ""}`);
        return o;
      });
    } catch (e) { return bad(reply, e.statusCode ?? 500, e.message); }

    let result;
    try { result = await ctx.vtuProvider.pay({ request_id: rid, ...q.payload }); }
    catch { result = { status: "pending", raw: { note: "no answer from VTpass; will re-check" } }; }
    order = await applyResult(db, order, result);
    const { rows: [w] } = await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [req.customer.id]);
    return reply.code(order.status === "refunded" ? 402 : 201).send({ order: row(order), balance: Number(w?.balance ?? 0),
      ...(order.status === "refunded" ? { error: `It didn't go through${result.reason ? ` (${result.reason})` : ""} — your money is back in your wallet.` } : {}) });
  });
}
