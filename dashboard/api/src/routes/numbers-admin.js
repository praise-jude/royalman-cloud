// Admin service: orders paid phone numbers from the carrier and runs renewals (lib/numbers.js); a staff view of numbers.
import { createCallBilling, createCarrierBalanceAlert, createNumberProvider, createNumberSales, prettyNumber } from "../lib/numbers.js";

export default async function numbersAdminRoutes(app, { ctx }) {
  const { db, cfg } = ctx;
  ctx.numberProvider = ctx.numberProvider ?? createNumberProvider(cfg);
  ctx.numberSales = createNumberSales(ctx);
  ctx.automation.addCheck(() => ctx.numberSales.tick());
  ctx.automation.addCheck(createCallBilling(ctx));
  ctx.automation.addCheck(createCarrierBalanceAlert(ctx));

  app.get("/api/numbers", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query(
      `SELECT n.*, c.email, p.name AS product, (SELECT count(*)::int FROM number_messages m WHERE m.number_id = n.id) AS texts
       FROM phone_numbers n JOIN customers c ON c.id = n.customer_id JOIN number_products p ON p.id = n.product_id ORDER BY n.created_at DESC LIMIT 200`);
    const credit = (await db.query("SELECT value FROM settings WHERE key = 'carrier_balance'")).rows[0]?.value ?? null;
    return {
      credit,
      configured: !!ctx.numberProvider && ctx.numberProvider.name !== "mock",
      numbers: rows.map((n) => ({ id: n.id, number: prettyNumber(n.e164), customer: n.email, product: n.product, status: n.status, paidUntil: n.paid_until, texts: n.texts, error: n.error })),
    };
  });
}
