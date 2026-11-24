// Admin service: re-checks pending airtime/data/bill purchases with VTpass, and a staff view of recent ones.
import { createVtuProvider, createVtuWorker } from "../lib/vtu.js";

export default async function vtuAdminRoutes(app, { ctx }) {
  const { db, cfg } = ctx;
  ctx.vtuProvider = ctx.vtuProvider ?? createVtuProvider(cfg);
  ctx.automation.addCheck(createVtuWorker(ctx));
  app.get("/api/vtu", { config: { perm: "read" } }, async () => {
    const { rows: [t] } = await db.query(
      `SELECT count(*) FILTER (WHERE status = 'delivered' AND created_at::date = current_date)::int AS today,
              coalesce(sum(amount + fee) FILTER (WHERE status = 'delivered' AND created_at::date = current_date), 0)::bigint AS today_kobo,
              coalesce(sum(fee) FILTER (WHERE status = 'delivered' AND created_at > now() - interval '30 days'), 0)::bigint AS fees_30d_kobo,
              count(*) FILTER (WHERE status = 'pending')::int AS pending
       FROM vtu_orders`);
    const { rows } = await db.query("SELECT o.*, c.email FROM vtu_orders o JOIN customers c ON c.id = o.customer_id ORDER BY o.created_at DESC LIMIT 50");
    return { configured: !!ctx.vtuProvider, provider: ctx.vtuProvider?.name ?? null, today: t.today, todayKobo: Number(t.today_kobo), fees30dKobo: Number(t.fees_30d_kobo), pending: t.pending,
      orders: rows.map((o) => ({ at: o.created_at, customer: o.email, description: o.description, amount: Number(o.amount), fee: Number(o.fee), status: o.status, requestId: o.request_id })) };
  });
}
