// Virtual phone numbers — what's on sale (public), the customer's numbers and their texts, and the carrier's
// signed webhook for incoming texts. Buying goes through the cart (billing.js, kind 'number').
import { z } from "zod";
import { NG_MOBILE_RE, callSettings, createNumberProvider, prettyNumber, receiveText, toNgE164, verifyTelnyx } from "../lib/numbers.js";

export default async function numberPortalRoutes(app, { ctx }) {
  const { db, cfg } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  ctx.numberProvider = ctx.numberProvider ?? createNumberProvider(cfg);

  app.get("/api/numbers/products", { config: { public: true } }, async () => {
    const { rows } = await db.query("SELECT id, name, country, description, price_ngn FROM number_products WHERE on_sale ORDER BY sort");
    const calls = await callSettings(db);
    return { products: rows.map((p) => ({ id: p.id, name: p.name, country: p.country, description: p.description, price: p.price_ngn * 100, areaCodes: ["US", "CA"].includes(p.country) })),
      calls: calls.on_sale ? { perMinute: Number(calls.per_minute_kobo) } : null };
  });

  app.get("/api/account/numbers", { config: { customer: true } }, async (req) => {
    const { rows } = await db.query(
      `SELECT n.*, p.name AS product, p.price_ngn, (SELECT count(*)::int FROM number_messages m WHERE m.number_id = n.id) AS texts
       FROM phone_numbers n JOIN number_products p ON p.id = n.product_id
       WHERE n.customer_id = $1 AND n.status NOT IN ('released') ORDER BY n.created_at`, [req.customer.id]);
    const { rows: [onSale] } = await db.query("SELECT count(*)::int AS n FROM number_products WHERE on_sale");
    const calls = await callSettings(db);
    const { rows: [w] } = await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [req.customer.id]);
    return {
      onSale: onSale.n > 0,
      calls: calls.on_sale ? { perMinute: Number(calls.per_minute_kobo) } : null,
      balance: Number(w?.balance ?? 0),
      numbers: rows.map((n) => ({ id: n.id, number: n.e164, pretty: prettyNumber(n.e164), product: n.product, status: n.status, paidUntil: n.paid_until, emailSms: n.email_sms, texts: n.texts, price: n.price_ngn * 100, areaCode: n.area_code, forwardTo: n.forward_to, forwarding: n.forwarding })),
    };
  });

  const own = async (req) => (await db.query("SELECT * FROM phone_numbers WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => ({ rows: [] }))).rows[0];

  app.get("/api/account/numbers/:id/texts", { config: { customer: true } }, async (req, reply) => {
    const n = await own(req);
    if (!n) return bad(reply, 404, "number not found");
    const { rows } = await db.query("SELECT from_number, body, received_at FROM number_messages WHERE number_id = $1 ORDER BY received_at DESC LIMIT 100", [n.id]);
    return { texts: rows.map((m) => ({ from: m.from_number, body: m.body, at: m.received_at })) };
  });

  app.patch("/api/account/numbers/:id", { config: { customer: true } }, async (req, reply) => {
    const n = await own(req);
    if (!n) return bad(reply, 404, "number not found");
    const b = z.object({ emailSms: z.boolean() }).parse(req.body);
    await db.query("UPDATE phone_numbers SET email_sms = $2 WHERE id = $1", [n.id, b.emailSms]);
    return { ok: true };
  });

  // Call forwarding to the customer's own Nigerian phone, paid per minute from the wallet.
  app.put("/api/account/numbers/:id/forwarding", { config: { customer: true } }, async (req, reply) => {
    const n = await own(req);
    if (!n || n.status !== "active") return bad(reply, 404, "number not found or not active");
    const b = z.object({ to: z.string().max(20).nullable() }).parse(req.body);
    const calls = await callSettings(db);
    if (b.to === null) {
      try { await ctx.numberProvider?.setForwarding(n.provider_id, null); } catch (e) { return bad(reply, 502, "couldn't switch it off right now — try again"); }
      await db.query("UPDATE phone_numbers SET forwarding = false WHERE id = $1", [n.id]);
      return { ok: true, forwarding: false };
    }
    if (!calls.on_sale || !ctx.numberProvider) return bad(reply, 503, "call forwarding isn't available yet");
    const to = toNgE164(b.to);
    if (!NG_MOBILE_RE.test(to)) return bad(reply, 400, "enter a Nigerian mobile number, e.g. 08031234567");
    const { rows: [w] } = await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [req.customer.id]);
    const need = 5 * Number(calls.per_minute_kobo);
    if (Number(w?.balance ?? 0) < need) return bad(reply, 402, `keep at least ₦${(need / 100).toLocaleString("en-NG")} (5 minutes) in your wallet to switch forwarding on`);
    try { await ctx.numberProvider.setForwarding(n.provider_id, to); } catch (e) { return bad(reply, 502, "couldn't switch it on right now — try again"); }
    await db.query("UPDATE phone_numbers SET forward_to = $2, forwarding = true WHERE id = $1", [n.id, to]);
    return { ok: true, forwarding: true, forwardTo: to };
  });

  app.get("/api/account/numbers/:id/calls", { config: { customer: true } }, async (req, reply) => {
    const n = await own(req);
    if (!n) return bad(reply, 404, "number not found");
    const { rows } = await db.query("SELECT from_number, started_at, minutes, charged FROM number_calls WHERE number_id = $1 ORDER BY started_at DESC NULLS LAST LIMIT 50", [n.id]);
    return { calls: rows.map((c) => ({ from: c.from_number, at: c.started_at, minutes: c.minutes, charged: Number(c.charged) })) };
  });

  // Incoming texts from Telnyx. The raw body is needed for the signature, so this lives in its own plugin.
  await app.register(async (hook) => {
    hook.removeAllContentTypeParsers();
    hook.addContentTypeParser("*", { parseAs: "buffer", bodyLimit: 256 * 1024 }, (_req, body, done) => done(null, body));
    hook.post("/api/numbers/telnyx/webhook", { config: { public: true } }, async (req, reply) => {
      const publicKey = cfg.telnyx?.publicKey;
      if (!publicKey) return reply.code(503).send({ error: "not configured" });
      const raw = req.body ?? Buffer.alloc(0);
      if (!verifyTelnyx(raw, req.headers["telnyx-signature-ed25519"], req.headers["telnyx-timestamp"], publicKey)) return reply.code(401).send({ error: "bad signature" });
      let evt;
      try { evt = JSON.parse(raw.toString("utf8")); } catch { return reply.code(400).send({ error: "bad json" }); }
      const d = evt?.data;
      if (d?.event_type !== "message.received") return { ignored: d?.event_type ?? "unknown" };
      const p = d.payload ?? {};
      for (const to of p.to ?? []) await receiveText(ctx, { to: to.phone_number, from: p.from?.phone_number, text: p.text, messageId: `${p.id ?? d.id}:${to.phone_number}` });
      return { ok: true };
    });
  });
}
