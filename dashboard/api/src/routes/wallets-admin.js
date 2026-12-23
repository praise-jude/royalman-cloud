// Admin "Customer wallets": see balances and history, and credit or deduct by hand (e.g. a customer paid by bank
// transfer, a goodwill credit, or correcting a mistake). Every change is audited, shows in the customer's wallet
// history, and the customer is emailed. "Money owed" (a part-paid service, the rest due later) is kept apart from the
// wallet: it is never spendable, the customer sees it in Account → Wallet, and the team marks payments as they come in.
import { walletMove } from "../lib/vtu.js";
import { audit } from "../lib/audit.js";

const naira = (kobo) => `₦${(Number(kobo) / 100).toLocaleString("en-NG")}`;
const bad = (msg, code = 400) => Object.assign(new Error(msg), { statusCode: code });

export default async function walletsAdminRoutes(app, { ctx }) {
  const { db } = ctx;

  app.get("/api/wallets", { config: { perm: "read" } }, async (req) => {
    const q = String(req.query?.q ?? "").trim().toLowerCase();
    const { rows: list } = await db.query(
      `SELECT c.id, c.email, c.name, coalesce(w.balance, 0)::bigint AS balance, coalesce(w.owed, 0)::bigint AS owed, w.updated_at
       FROM customers c LEFT JOIN wallets w ON w.customer_id = c.id
       WHERE ($1 = '' AND w.customer_id IS NOT NULL) OR ($1 <> '' AND (lower(c.email) LIKE '%' || $1 || '%' OR lower(coalesce(c.name, '')) LIKE '%' || $1 || '%'))
       ORDER BY w.updated_at DESC NULLS LAST LIMIT 30`, [q]);
    const { rows: [t] } = await db.query("SELECT coalesce(sum(balance), 0)::bigint AS total, count(*) FILTER (WHERE balance > 0)::int AS n, coalesce(sum(owed), 0)::bigint AS owed, count(*) FILTER (WHERE owed > 0)::int AS debtors FROM wallets");
    return { totalKobo: Number(t.total), funded: t.n, owedKobo: Number(t.owed), debtors: t.debtors,
      customers: list.map((c) => ({ id: c.id, email: c.email, name: c.name, balance: Number(c.balance), owed: Number(c.owed), updatedAt: c.updated_at })) };
  });

  app.get("/api/wallets/:customerId", { config: { perm: "read" } }, async (req) => {
    const { rows } = await db.query("SELECT amount, kind, description, balance_after, created_at FROM wallet_tx WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 50", [req.params.customerId]);
    const { rows: debts } = await db.query("SELECT amount, kind, description, owed_after, created_by, created_at FROM debt_tx WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 50", [req.params.customerId]);
    return {
      history: rows.map((r) => ({ amount: Number(r.amount), kind: r.kind, description: r.description, balanceAfter: Number(r.balance_after), at: r.created_at })),
      owedHistory: debts.map((r) => ({ amount: Number(r.amount), kind: r.kind, description: r.description, owedAfter: Number(r.owed_after), by: r.created_by, at: r.created_at })),
    };
  });

  // Money owed. action: "owed" (the customer owes more), "paid" (a payment received, cash or transfer) or
  // "from_wallet" (wallet money that should have been a debt: taken out of the wallet and recorded as owed, so it can't
  // be spent). The customer is told each time; every change is audited.
  app.post("/api/wallets/:customerId/owed", { config: { perm: "billing.manage" } }, async (req) => {
    const b = req.body ?? {};
    const action = String(b.action ?? "");
    if (!["owed", "paid", "from_wallet"].includes(action)) throw bad("choose what to record");
    const kobo = Math.round(Number(b.amountNaira) * 100);
    const reason = String(b.reason ?? "").trim().slice(0, 200);
    if (!Number.isFinite(kobo) || kobo <= 0 || kobo > 100_000_000) throw bad("enter an amount between ₦1 and ₦1,000,000");
    if (reason.length < 3) throw bad("write a short reason the customer will see, e.g. 'CAC registration — balance due'");
    const { rows: [c] } = await db.query("SELECT id, email FROM customers WHERE id = $1", [req.params.customerId]);
    if (!c) throw bad("customer not found", 404);
    const by = req.user?.name ?? req.user?.email ?? null;
    const r = await db.tx(async (t) => {
      await t.query("INSERT INTO wallets (customer_id) VALUES ($1) ON CONFLICT DO NOTHING", [c.id]);
      const { rows: [w] } = await t.query("SELECT balance, owed FROM wallets WHERE customer_id = $1 FOR UPDATE", [c.id]);
      let balance = Number(w.balance);
      if (action === "from_wallet") {
        if (kobo > balance) throw bad(`the wallet only has ${naira(balance)}`);
        balance = await walletMove(t, c.id, -kobo, "charge", `Moved to money owed: ${reason}`);
      }
      if (action === "paid" && kobo > Number(w.owed)) throw bad(`they only owe ${naira(w.owed)}`);
      const delta = action === "paid" ? -kobo : kobo;
      const owed = Number(w.owed) + delta;
      await t.query("UPDATE wallets SET owed = $2, updated_at = now() WHERE customer_id = $1", [c.id, owed]);
      const label = action === "paid" ? `Payment received: ${reason}` : reason;
      await t.query("INSERT INTO debt_tx (customer_id, amount, kind, description, owed_after, created_by) VALUES ($1,$2,$3,$4,$5,$6)", [c.id, delta, action, label, owed, by]);
      return { owed, balance };
    });
    await audit(db, req, `wallet.owed_${action}`, c.email, { amount: kobo, reason, owedAfter: r.owed });
    const subject = action === "paid" ? `Payment of ${naira(kobo)} received — thank you` : `You owe Royalman ${naira(r.owed)}`;
    const body = action === "paid"
      ? `We've received ${naira(kobo)} (${reason}). ${r.owed > 0 ? `You still owe ${naira(r.owed)}.` : "You don't owe anything now. Thank you!"}`
      : `${naira(kobo)} has been recorded as money you owe Royalman (${reason}). In total you owe ${naira(r.owed)}.${action === "from_wallet" ? ` It was taken out of your wallet, which now has ${naira(r.balance)}.` : ""}`;
    const { rows: [n] } = await db.query(
      "INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,'wallet_adjust',$2,$3,$4) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id",
      [c.id, subject, `${body}\n\nSee your account: ${ctx.cfg.portalUrl}/account/wallet`, `wallet_owed:${c.id}:${Date.now()}`]).catch(() => ({ rows: [] }));
    if (n) await ctx.mailer?.deliver(n.id).catch(() => {});
    return r;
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
