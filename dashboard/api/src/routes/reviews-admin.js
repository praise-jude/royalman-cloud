// Admin → Reviews: approve or hide what customers wrote (migration 011_reviews.sql). Only approved reviews are public.
import { z } from "zod";
import { audit } from "../lib/audit.js";

export default async function reviewAdminRoutes(app, { ctx }) {
  const { db } = ctx;

  app.get("/api/reviews", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query(
      `SELECT r.*, c.email AS customer_email, c.name AS customer_name FROM reviews r JOIN customers c ON c.id = r.customer_id
       ORDER BY (r.status = 'pending') DESC, r.updated_at DESC LIMIT 500`);
    return rows;
  });

  app.post("/api/reviews/:id/status", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const { status } = z.object({ status: z.enum(["approved", "hidden", "pending"]) }).parse(req.body);
    const { rows: [r] } = await db.query(
      "UPDATE reviews SET status = $2, approved_at = CASE WHEN $2 = 'approved' THEN now() ELSE approved_at END WHERE id = $1 RETURNING id",
      [req.params.id, status]).catch(() => ({ rows: [] }));
    if (!r) return reply.code(404).send({ error: "review not found" });
    await audit(db, req, "reviews.status", r.id, { status });
    return { ok: true };
  });
}
