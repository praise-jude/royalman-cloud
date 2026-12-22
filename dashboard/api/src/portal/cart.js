// The signed-in customer's cart, kept on the server as well as in the browser: for the reminder an hour after it's
// left (lib/customer-emails.js) and to pick it up on another device. Prices here are only the browser's estimate for
// the reminder; checkout prices everything again.
import { z } from "zod";

const MAX_BYTES = 20_000;

export default async function cartRoutes(app, { ctx }) {
  const { db } = ctx;

  app.get("/api/account/cart", { config: { customer: true } }, async (req) => {
    const { rows: [c] } = await db.query("SELECT items, updated_at FROM saved_carts WHERE customer_id = $1", [req.customer.id]);
    return { items: c?.items ?? [], updatedAt: c?.updated_at ?? null };
  });

  app.put("/api/account/cart", { config: { customer: true } }, async (req, reply) => {
    const b = z.object({ items: z.array(z.record(z.string(), z.any())).max(20), estimate: z.number().int().min(0).max(10_000_000_000).default(0) }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "bad cart" });
    const items = b.data.items.filter((i) => typeof i.kind === "string" && typeof i.label === "string");
    if (!items.length) {
      await db.query("DELETE FROM saved_carts WHERE customer_id = $1", [req.customer.id]);
      return { ok: true };
    }
    const json = JSON.stringify(items);
    if (json.length > MAX_BYTES) return reply.code(413).send({ error: "cart too large" });
    const labels = items.map((i) => String(i.label).slice(0, 120));
    // A changed cart starts the hour again; the same cart saved again (another tab, a reload) doesn't.
    await db.query(`INSERT INTO saved_carts (customer_id, items, labels, estimate_kobo) VALUES ($1,$2,$3,$4)
      ON CONFLICT (customer_id) DO UPDATE SET items = EXCLUDED.items, labels = EXCLUDED.labels, estimate_kobo = EXCLUDED.estimate_kobo,
        updated_at = CASE WHEN saved_carts.items = EXCLUDED.items THEN saved_carts.updated_at ELSE now() END,
        reminded_at = CASE WHEN saved_carts.items = EXCLUDED.items THEN saved_carts.reminded_at ELSE NULL END`,
    [req.customer.id, json, labels, b.data.estimate]);
    return { ok: true };
  });
}
