// Paystack webhook — shared by the admin and portal services. Raw body is required for the HMAC-SHA512 check.
// Each event is processed once (payment_webhook_events), and payment is confirmed only if the amount and
// currency match the invoice stored on our side.
export default async function paystackWebhook(app, { ctx }) {
  const { db } = ctx;
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (req, body, done) => {
    req.rawBody = body;
    try { done(null, JSON.parse(body.toString("utf8"))); } catch (e) { e.statusCode = 400; done(e); }
  });
  app.post("/api/billing/paystack/webhook", { config: { public: true } }, async (req, reply) => {
    const payments = ctx.payments;
    if (!payments || payments.kind !== "paystack") return reply.code(503).send({ error: "billing not configured" });
    if (!payments.verifyWebhook(req.rawBody, req.headers["x-paystack-signature"])) return reply.code(401).send({ error: "bad signature" });
    const { event, data = {} } = req.body;
    const eventId = String(data.id ?? `${event}:${data.reference ?? ""}`);
    const fresh = await db.query("INSERT INTO payment_webhook_events (provider, event_id, event, reference) VALUES ('paystack',$1,$2,$3) ON CONFLICT DO NOTHING RETURNING id", [eventId, event, data.reference ?? null]);
    if (!fresh.rows.length) return { duplicate: true }; // Paystack retries until it gets a 200
    let result;
    if (event === "charge.success") {
      result = await ctx.billing.confirmPayment({ reference: data.reference, amount: data.amount, currency: data.currency, providerTxnId: data.id ? String(data.id) : null, source: "webhook", raw: { status: data.status, channel: data.channel, paid_at: data.paid_at } });
    } else if (event?.startsWith("refund.")) {
      await db.query("UPDATE refunds SET status = CASE WHEN $2 = 'refund.processed' THEN 'processed' WHEN $2 = 'refund.failed' THEN 'failed' ELSE status END, processed_at = now() WHERE provider_ref = $1", [String(data.id ?? ""), event]);
      result = { ok: true };
    } else result = { ignored: event };
    await db.query("UPDATE payment_webhook_events SET processed_at = now(), result = $2 WHERE id = $1", [fresh.rows[0].id, JSON.stringify(result).slice(0, 500)]);
    if (result.error) req.log.warn({ reference: data.reference, error: result.error }, "paystack webhook rejected");
    return result.invoice ? { ok: !!result.ok, duplicate: result.duplicate, error: result.error } : result;
  });
}
