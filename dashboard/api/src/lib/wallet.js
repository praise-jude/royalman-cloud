// Naira wallet (migration 022): topped up through Korapay (a 'wallet_topup' order item), spent by the Domain API.
// Every movement is a wallet_tx row with the balance after it; the balance can never go below zero (CHECK), and
// unique indexes stop a retried request from charging the same invoice or crediting the same top-up twice.
export const MIN_TOPUP = 100_000;        // ₦1,000 in kobo
export const MAX_TOPUP = 100_000_000;    // ₦1,000,000

const bad = (msg, code = 400) => Object.assign(new Error(msg), { statusCode: code });

export async function balance(db, customerId) {
  const { rows: [w] } = await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [customerId]);
  return Number(w?.balance ?? 0);
}

// Inside the caller's transaction (t). Returns the new balance, or null if this top-up was already credited.
export async function creditTopup(t, customerId, amount, orderItemId, description) {
  await t.query("INSERT INTO wallets (customer_id) VALUES ($1) ON CONFLICT DO NOTHING", [customerId]);
  const { rows: [w] } = await t.query("SELECT balance FROM wallets WHERE customer_id = $1 FOR UPDATE", [customerId]);
  const { rows: [already] } = await t.query("SELECT 1 FROM wallet_tx WHERE order_item_id = $1 AND kind = 'topup'", [orderItemId]);
  if (already) return null;
  const after = Number(w.balance) + Number(amount);
  await t.query("UPDATE wallets SET balance = $2, updated_at = now() WHERE customer_id = $1", [customerId, after]);
  await t.query("INSERT INTO wallet_tx (customer_id, amount, kind, description, order_item_id, balance_after) VALUES ($1,$2,'topup',$3,$4,$5)", [customerId, amount, description, orderItemId, after]);
  return after;
}

// Pays an unpaid order's invoice from the wallet, then confirms it through the normal payment path (the same one
// Korapay uses), so a paid domain is registered exactly like one bought on the website. If the payment can't be
// confirmed the money goes straight back.
export async function payOrderFromWallet(ctx, customerId, order) {
  const inv = order.invoice;
  if (!inv) throw bad("this order has no invoice");
  if (inv.status === "paid") return { alreadyPaid: true };
  if (inv.status === "cancelled") throw bad("this order was cancelled — please place a new one");
  const amount = Number(inv.amount_kobo);
  const charged = await ctx.db.tx(async (t) => {
    await t.query("INSERT INTO wallets (customer_id) VALUES ($1) ON CONFLICT DO NOTHING", [customerId]);
    const { rows: [w] } = await t.query("SELECT balance FROM wallets WHERE customer_id = $1 FOR UPDATE", [customerId]);
    const { rows: [prior] } = await t.query("SELECT id FROM wallet_tx WHERE invoice_id = $1 AND kind = 'charge'", [inv.id]);
    if (prior) return { id: prior.id, again: true };
    if (Number(w.balance) < amount) throw bad(`not enough in your wallet: this costs ₦${(amount / 100).toLocaleString("en-NG")}, your balance is ₦${(Number(w.balance) / 100).toLocaleString("en-NG")} — top up in your account`, 402);
    const after = Number(w.balance) - amount;
    await t.query("UPDATE wallets SET balance = $2, updated_at = now() WHERE customer_id = $1", [customerId, after]);
    const { rows: [tx] } = await t.query("INSERT INTO wallet_tx (customer_id, amount, kind, description, invoice_id, balance_after) VALUES ($1,$2,'charge',$3,$4,$5) RETURNING id",
      [customerId, -amount, `Order ${order.number} (${inv.number})`, inv.id, after]);
    return { id: tx.id, again: false };
  });
  const r = await ctx.billing.confirmPayment({ reference: inv.reference, amount, currency: inv.currency ?? "NGN", providerTxnId: `wallet:${charged.id}`, source: "wallet", raw: { walletTx: charged.id } });
  if (r.error) {
    await ctx.db.tx(async (t) => {
      const { rows: [w] } = await t.query("SELECT balance FROM wallets WHERE customer_id = $1 FOR UPDATE", [customerId]);
      const after = Number(w.balance) + amount;
      await t.query("UPDATE wallets SET balance = $2, updated_at = now() WHERE customer_id = $1", [customerId, after]);
      await t.query("INSERT INTO wallet_tx (customer_id, amount, kind, description, invoice_id, balance_after) VALUES ($1,$2,'refund',$3,$4,$5)", [customerId, amount, `Refund: ${r.error}`, inv.id, after]);
    });
    throw bad(`payment could not be completed (${r.error}) — your wallet was refunded`, 409);
  }
  return { paid: true, walletTx: charged.id };
}

// Money we give back (an uptime refund, a bank transfer received): kind 'credit' (or 'topup' for a transfer).
// Each source can credit only once — slaCreditId / transferRef are unique on wallet_tx. Returns the new balance, or
// null if it was already credited.
export async function creditWallet(db, customerId, amount, description, { slaCreditId = null, transferRef = null, kind = "credit" } = {}) {
  return db.tx(async (t) => {
    await t.query("INSERT INTO wallets (customer_id) VALUES ($1) ON CONFLICT DO NOTHING", [customerId]);
    const { rows: [w] } = await t.query("SELECT balance FROM wallets WHERE customer_id = $1 FOR UPDATE", [customerId]);
    if (slaCreditId && (await t.query("SELECT 1 FROM wallet_tx WHERE sla_credit_id = $1", [slaCreditId])).rows.length) return null;
    if (transferRef && (await t.query("SELECT 1 FROM wallet_tx WHERE transfer_ref = $1", [transferRef])).rows.length) return null;
    const after = Number(w.balance) + Number(amount);
    await t.query("UPDATE wallets SET balance = $2, updated_at = now() WHERE customer_id = $1", [customerId, after]);
    await t.query("INSERT INTO wallet_tx (customer_id, amount, kind, description, balance_after, sla_credit_id, transfer_ref) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [customerId, amount, kind, String(description).slice(0, 300), after, slaCreditId, transferRef]);
    return after;
  });
}
