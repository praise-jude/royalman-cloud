// Admin "Money in": every payment that reaches the business, from every route (lib/money-in.js), with totals and a
// CSV download for the accountant.
import { SOURCES, moneyIn, moneySummary, toCsv } from "../lib/money-in.js";

export default async function moneyAdminRoutes(app, { ctx }) {
  const { db } = ctx;
  const filters = (q = {}) => ({ from: q.from, to: q.to, source: q.source, q: q.q });

  app.get("/api/money", { config: { perm: "read" } }, async (req) => {
    const [list, summary] = await Promise.all([
      moneyIn(db, filters(req.query), { limit: req.query?.limit ?? 100, offset: req.query?.offset ?? 0 }),
      moneySummary(db),
    ]);
    return { ...list, summary, sources: SOURCES };
  });

  app.get("/api/money.csv", { config: { perm: "read" } }, async (req, reply) => {
    const { rows } = await moneyIn(db, filters(req.query), { limit: 5000 });
    const name = `money-in-${req.query?.from || "start"}-to-${req.query?.to || new Date().toISOString().slice(0, 10)}.csv`.replace(/[^\w.-]/g, "");
    reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="${name}"`);
    return "\uFEFF" + toCsv(rows); // BOM so Excel reads ₦ and names correctly
  });
}
