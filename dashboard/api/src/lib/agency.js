// Agency / reseller mode (migration 047). An approved agency's clients see the agency's brand and pay its prices:
// every line of their order gets the agency's markup (wallet top-ups never do — that's just money). When the order is
// paid, the markup is credited to the agency's wallet, once (wallet_tx.agency_order_id is unique).
export const isSlug = (s) => typeof s === "string" && /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/.test(s);
export const RESERVED_SLUGS = new Set(["royalman", "admin", "api", "www", "support", "help", "account", "agency"]);
const NO_MARKUP = new Set(["wallet_topup"]);

// The active agency a client belongs to (or null).
export async function agencyOf(db, customerId) {
  const { rows: [a] } = await db.query("SELECT a.* FROM customers c JOIN agencies a ON a.id = c.agency_id WHERE c.id = $1 AND a.status = 'active' AND a.customer_id <> c.id", [customerId]);
  return a ?? null;
}

// Adds the agency's markup to the order's lines (after any discount). Returns the commission (kobo).
export function applyMarkup(lines, pct) {
  let commission = 0;
  if (!(pct > 0)) return 0;
  for (const l of lines) {
    if (NO_MARKUP.has(l.kind) || !(l.amount > 0)) continue;
    const extra = Math.round((l.amount * pct) / 100 / 100) * 100; // whole naira
    l.amount += extra; commission += extra;
  }
  return commission;
}

// Inside confirmPayment's transaction (t): pay the agency its share of a paid order.
export async function payCommission(t, orderId) {
  const { rows: [o] } = await t.query("SELECT o.id, o.number, o.agency_commission, a.customer_id AS agency_customer, a.status FROM orders o JOIN agencies a ON a.id = o.agency_id WHERE o.id = $1", [orderId]);
  if (!o || !(Number(o.agency_commission) > 0) || o.status !== "active") return null;
  if ((await t.query("SELECT 1 FROM wallet_tx WHERE agency_order_id = $1", [orderId])).rows.length) return null;
  await t.query("INSERT INTO wallets (customer_id) VALUES ($1) ON CONFLICT DO NOTHING", [o.agency_customer]);
  const { rows: [w] } = await t.query("SELECT balance FROM wallets WHERE customer_id = $1 FOR UPDATE", [o.agency_customer]);
  const after = Number(w.balance) + Number(o.agency_commission);
  await t.query("UPDATE wallets SET balance = $2, updated_at = now() WHERE customer_id = $1", [o.agency_customer, after]);
  await t.query("INSERT INTO wallet_tx (customer_id, amount, kind, description, balance_after, agency_order_id) VALUES ($1,$2,'credit',$3,$4,$5)",
    [o.agency_customer, o.agency_commission, `Agency earnings · client order ${o.number}`, after, orderId]);
  return Number(o.agency_commission);
}
