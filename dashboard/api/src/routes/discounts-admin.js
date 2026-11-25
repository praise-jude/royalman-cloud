// Admin: create and manage discount codes (lib/discounts.js) and see how much each has been used.
import { normalizeCode } from "../lib/discounts.js";
import { audit } from "../lib/audit.js";

const bad = (msg, code = 400) => Object.assign(new Error(msg), { statusCode: code });

export default async function discountsAdminRoutes(app, { ctx }) {
  const { db } = ctx;

  app.get("/api/discounts", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query(
      `SELECT d.*, coalesce(sum(o.discount) FILTER (WHERE o.paid_at IS NOT NULL), 0)::bigint AS given,
              count(o.id) FILTER (WHERE o.paid_at IS NOT NULL)::int AS paid_orders,
              coalesce(sum(o.total) FILTER (WHERE o.paid_at IS NOT NULL), 0)::bigint AS revenue
       FROM discount_codes d LEFT JOIN orders o ON o.discount_code = d.code GROUP BY d.code ORDER BY d.created_at DESC`);
    return { codes: rows.map((d) => ({ code: d.code, percent: d.percent, firstOrderOnly: d.first_order_only, maxUses: d.max_uses, uses: d.uses, expiresAt: d.expires_at,
      active: d.active, note: d.note, paidOrders: d.paid_orders, givenKobo: Number(d.given), revenueKobo: Number(d.revenue) })) };
  });

  app.post("/api/discounts", { config: { perm: "billing.manage" } }, async (req) => {
    const b = req.body ?? {};
    const code = normalizeCode(b.code);
    if (!/^[A-Z0-9]{3,20}$/.test(code)) throw bad("a code is 3–20 letters or numbers, e.g. FIRST10");
    const percent = Number(b.percent);
    if (!Number.isInteger(percent) || percent < 1 || percent > 50) throw bad("percent off must be 1–50");
    const maxUses = b.maxUses ? Number(b.maxUses) : null;
    if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1)) throw bad("max uses must be a whole number, or empty for unlimited");
    const days = b.days ? Number(b.days) : null;
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 365)) throw bad("valid for 1–365 days, or empty for no end date");
    const { rows } = await db.query(
      `INSERT INTO discount_codes (code, percent, first_order_only, max_uses, expires_at, note) VALUES ($1,$2,$3,$4, CASE WHEN $5::int IS NULL THEN NULL ELSE now() + make_interval(days => $5::int) END, $6)
       ON CONFLICT (code) DO NOTHING RETURNING code`, [code, percent, b.firstOrderOnly !== false, maxUses, days, String(b.note ?? "").slice(0, 200) || null]);
    if (!rows.length) throw bad(`${code} already exists`);
    await audit(db, req, "discount.create", code, { percent, maxUses, days });
    return { code };
  });

  app.post("/api/discounts/:code/active", { config: { perm: "billing.manage" } }, async (req) => {
    const on = req.body?.active === true;
    const { rowCount } = await db.query("UPDATE discount_codes SET active = $2 WHERE code = $1", [normalizeCode(req.params.code), on]);
    if (!rowCount) throw bad("code not found", 404);
    await audit(db, req, on ? "discount.enable" : "discount.disable", req.params.code);
    return { ok: true };
  });
}
