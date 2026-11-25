// Admin "Customer wallets": see balances and history, and credit or deduct by hand (e.g. a customer paid by bank
// transfer, a goodwill credit, or correcting a mistake). Every change is audited, shows in the customer's wallet
// history, and the customer is emailed.
import { walletMove } from "../lib/vtu.js";
import { audit } from "../lib/audit.js";

const naira = (kobo) => `₦${(Number(kobo) / 100).toLocaleString("en-NG")}`;
const bad = (msg, code = 400) => Object.assign(new Error(msg), { statusCode: code });

export default async function walletsAdminRoutes(app, { ctx }) {
  const { db } = ctx;

  app.get("/api/wallets", { config: { perm: "read" } }, async (req) => {
    const q = String(req.query?.q ?? "").trim().toLowerCase();
    const { rows: list } = await db.query(
      `SELECT c.id, c.email, c.name, coalesce(w.balance, 0)::bigint AS balance, w.updated_at
       FROM customers c LEFT JOIN wallets w ON w.customer_id = c.id
       WHERE ($1 = '' AND w.customer_id IS NOT NULL) OR ($1 <> '' AND (lower(c.email) LIKE '%' || $1 || '%' OR lower(coalesce(c.name, '')) LIKE '%' || $1 || '%'))
       ORDER BY w.updated_at DESC NULLS LAST LIMIT 30`, [q]);
    const { rows: [t] } = await db.query("SELECT coalesce(sum(balance), 0)::bigint AS total, count(*)::int AS n FROM wallets WHERE balance > 0");
    return { totalKobo: Number(t.total), funded: t.n, customers: list.map((c) => ({ id: c.id, email: c.email, name: c.name, balance: Number(c.balance), updatedAt: c.updated_at })) };
  });

  app.get("/api/wallets/:customerId", { config: { perm: "read" } }, async (req) => {
    const { rows } = await db.query("SELECT amount, kind, description, balance_after, created_at FROM wallet_tx WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 50", [req.params.customerId]);
    return { history: rows.map((r) => ({ amount: Number(r.amount), kind: r.kind, description: r.description, balanceAfter: Number(r.balance_after), at: r.created_at })) };
  });

  app.post("/api/wallets/:customerId/adjust", { config: { perm: "billing.manage" } }, async (req) => {
    const b = req.body ?? {};
    const kobo = Math.round(Number(b.amountNaira) * 100);
    const reason = String(b.reason ?? "").trim().slice(0, 200);
    if (!Number.isFinite(kobo) || kobo === 0 || Math.abs(kobo) > 100_000_000) throw bad("enter an amount between ₦1 and ₦1,000,000 (minus to deduct)");
    if (reason.length < 3) throw bad("write a short reason the customer will see, e.g. 'Bank transfer received 25 Nov'");
    const { rows: [c] } = await db.query("SELECT id, email FROM customers WHERE id = $1", [req.params.customerId]);
    if (!c) throw bad("customer not found", 404);
    let after;
    try {
      after = await db.tx((t) => walletMove(t, c.id, kobo, kobo > 0 ? "adjust" : "charge", kobo > 0 ? `Credit from Royalman: ${reason}` : `Deducted by Royalman: ${reason}`));
    } catch (e) {
      if (e.statusCode === 402) throw bad("the wallet doesn't have that much to deduct");
      throw e;
    }
    await audit(db, req, kobo > 0 ? "wallet.credit" : "wallet.debit", c.email, { amount: kobo, reason });
    const { rows: [n] } = await db.query(
      "INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,'wallet_adjust',$2,$3,$4) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id",
      [c.id, kobo > 0 ? `${naira(kobo)} added to your Royalman wallet` : `${naira(-kobo)} deducted from your Royalman wallet`,
        `${kobo > 0 ? `We've added ${naira(kobo)} to your wallet` : `We've deducted ${naira(-kobo)} from your wallet`} (${reason}). Your balance is now ${naira(after)}.\n\nSee your wallet: ${ctx.cfg.portalUrl}/account/numbers`,
        `wallet_adjust:${c.id}:${Date.now()}`]).catch(() => ({ rows: [] }));
    if (n) await ctx.mailer?.deliver(n.id).catch(() => {});
    return { balance: after };
  });
}
