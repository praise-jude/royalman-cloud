// Korapay webhook — shared by the admin and portal services. The signature covers JSON.stringify(body.data).
// Each event is processed once (payment_webhook_events). The webhook amount is never trusted: a charge.success only
// makes us ask Korapay for the charge (verify), and confirmPayment() checks that amount against the invoice.
export default async function korapayWebhook(app, { ctx }) {
  const { db } = ctx;
  app.post("/api/billing/korapay/webhook", { config: { public: true } }, async (req, reply) => {
    const payments = ctx.payments;
    if (!payments || payments.kind !== "korapay") return reply.code(503).send({ error: "billing not configured" });
    if (!payments.verifyWebhook(null, req.headers["x-korapay-signature"], req.body)) return reply.code(401).send({ error: "bad signature" });
    const { event, data = {} } = req.body;
    const eventId = `${event}:${data.reference ?? ""}`;
    const fresh = await db.query("INSERT INTO payment_webhook_events (provider, event_id, event, reference) VALUES ('korapay',$1,$2,$3) ON CONFLICT DO NOTHING RETURNING id", [eventId, event, data.reference ?? null]);
    if (!fresh.rows.length) return { duplicate: true }; // Korapay retries for up to 72 hours until it gets a 200
    let result;
    // A transfer to a customer's own account number (lib/virtual-accounts.js) tops up their wallet.
    const transfer = event === "charge.success" ? await (await import("../lib/virtual-accounts.js")).creditTransfer({ db, payments, data, notify: (await import("../lib/virtual-accounts.js")).notifier(ctx) }).catch((e) => ({ retry: true, error: e.message })) : null;
    if (transfer?.retry) {
      await db.query("DELETE FROM payment_webhook_events WHERE id = $1", [fresh.rows[0].id]);
      return reply.code(503).send({ retry: true });
    }
    if (transfer) result = transfer;
    else if (event === "charge.success") {
      const v = await payments.verify(data.reference).catch((e) => ({ failed: e.message }));
      if (v.failed || !v.paid) {
        // Korapay's records may lag its webhook, or its API may be down: forget this delivery and ask for a retry
        // (non-200), so the real confirmation is not dropped as a duplicate later.
        await db.query("DELETE FROM payment_webhook_events WHERE id = $1", [fresh.rows[0].id]);
        req.log.warn({ reference: data.reference, status: v.raw?.status, error: v.failed }, "korapay webhook: charge not confirmed yet, asking for a retry");
        return reply.code(503).send({ retry: true, status: v.raw?.status ?? null });
      }
      result = await ctx.billing.confirmPayment({ reference: data.reference, amount: v.amount, currency: v.currency, providerTxnId: v.providerTxnId, source: "webhook", raw: { ...v.raw, payment_method: data.payment_method } });
    } else if (event?.startsWith("refund.")) {
      await db.query("UPDATE refunds SET status = CASE WHEN $2 = 'refund.success' THEN 'processed' WHEN $2 = 'refund.failed' THEN 'failed' ELSE status END, processed_at = now() WHERE provider_ref = $1", [String(data.reference ?? ""), event]);
      result = { ok: true };
    } else result = { ignored: event };
    await db.query("UPDATE payment_webhook_events SET processed_at = now(), result = $2 WHERE id = $1", [fresh.rows[0].id, JSON.stringify(result).slice(0, 500)]);
    if (result.error) req.log.warn({ reference: data.reference, error: result.error }, "korapay webhook rejected");
    return result.invoice ? { ok: !!result.ok, duplicate: result.duplicate, error: result.error } : result;
  });
}
