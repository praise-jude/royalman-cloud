// Admin service: orders paid phone numbers from the carrier and runs renewals (lib/numbers.js), sends UK holders'
// papers for approval (lib/number-docs.js); a staff view of numbers, the on-sale switch and price per country,
// and cancel-with-refund for a number that isn't live yet.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { createCallBilling, createCarrierBalanceAlert, createNumberProvider, createNumberSales, prettyNumber } from "../lib/numbers.js";
import { createNumberDocs, refundNumber } from "../lib/number-docs.js";

export default async function numbersAdminRoutes(app, { ctx }) {
  const { db, cfg } = ctx;
  const MANAGE = { config: { perm: "billing.manage" } };
  ctx.numberProvider = ctx.numberProvider ?? createNumberProvider(cfg);
  ctx.numberDocs = createNumberDocs(ctx);
  ctx.numberSales = createNumberSales(ctx);
  ctx.automation.addCheck(() => ctx.numberSales.tick());
  ctx.automation.addCheck(createCallBilling(ctx));
  ctx.automation.addCheck(createCarrierBalanceAlert(ctx));

  app.get("/api/numbers", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query(
      `SELECT n.*, c.email, p.name AS product, (SELECT count(*)::int FROM number_messages m WHERE m.number_id = n.id) AS texts,
         d.status AS docs_status, d.holder, d.first_name, d.last_name, d.business_name, d.country AS docs_country, d.feedback, d.error AS docs_error, d.tries,
         d.submitted_at, d.decided_at
       FROM phone_numbers n JOIN customers c ON c.id = n.customer_id JOIN number_products p ON p.id = n.product_id
       LEFT JOIN number_docs d ON d.number_id = n.id ORDER BY n.created_at DESC LIMIT 200`);
    const credit = (await db.query("SELECT value FROM settings WHERE key = 'carrier_balance'")).rows[0]?.value ?? null;
    const { rows: products } = await db.query("SELECT id, name, country, price_ngn, on_sale, needs_docs FROM number_products ORDER BY sort");
    return {
      credit,
      configured: !!ctx.numberProvider && ctx.numberProvider.name !== "mock",
      products: products.map((p) => ({ id: p.id, name: p.name, country: p.country, price: p.price_ngn * 100, onSale: p.on_sale, needsDocs: p.needs_docs })),
      numbers: rows.map((n) => ({ id: n.id, number: prettyNumber(n.e164), customer: n.email, product: n.product, status: n.status, paidUntil: n.paid_until, texts: n.texts, error: n.error,
        docs: n.docs_status ? { status: n.docs_status, holder: n.holder === "business" ? n.business_name : `${n.first_name} ${n.last_name}`, country: n.docs_country,
          feedback: n.feedback, error: n.docs_error, tries: n.tries, submittedAt: n.submitted_at, decidedAt: n.decided_at } : null })),
    };
  });

  // On sale or not, and the monthly price in naira, per country.
  app.patch("/api/numbers/products/:id", MANAGE, async (req, reply) => {
    const b = z.object({ onSale: z.boolean().optional(), price: z.number().int().min(100_000).max(10_000_000).optional() }).parse(req.body);
    const { rowCount } = await db.query("UPDATE number_products SET on_sale = coalesce($2, on_sale), price_ngn = coalesce($3, price_ngn) WHERE id = $1",
      [String(req.params.id), b.onSale ?? null, b.price === undefined ? null : Math.round(b.price / 100)]);
    if (!rowCount) return reply.code(404).send({ error: "not found" });
    await audit(db, req, "numbers.product", String(req.params.id), b);
    return { ok: true };
  });

  // Cancel a number that isn't live yet (waiting for papers or their approval) and refund the customer's wallet.
  app.post("/api/numbers/:id/refund", MANAGE, async (req, reply) => {
    const id = z.string().uuid().parse(req.params.id);
    const r = await refundNumber(ctx, id, { reason: "cancelled by Royalman" });
    if (!r) return reply.code(409).send({ error: "only a number that isn't live yet can be cancelled here" });
    await audit(db, req, "numbers.refund", id, { amount: r.amount });
    return { ok: true, refunded: r.amount };
  });
}
