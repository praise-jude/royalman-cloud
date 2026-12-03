// Refer & earn: every customer has a link (royalmancloud.com/?ref=CODE). A new customer who signs up through it and
// pays for something (wallet top-ups don't count) worth at least the minimum earns both of them wallet credit — once
// per new customer, ever. Off until the owner switches it on (settings.referrals).
import crypto from "node:crypto";

export const REF_DEFAULTS = { on: false, reward_kobo: 100000, min_order_kobo: 500000 };
export async function referralSettings(db) {
  return { ...REF_DEFAULTS, ...((await db.query("SELECT value FROM settings WHERE key = 'referrals'")).rows[0]?.value ?? {}) };
}
const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I
export const isCode = (s) => typeof s === "string" && /^[A-Z2-9]{6,8}$/.test(s.toUpperCase());

export async function codeFor(db, customerId) {
  const { rows: [c] } = await db.query("SELECT referral_code FROM customers WHERE id = $1", [customerId]);
  if (c?.referral_code) return c.referral_code;
  for (let i = 0; i < 5; i++) {
    const code = Array.from(crypto.randomBytes(6), (b) => ALPHA[b % ALPHA.length]).join("");
    const { rows: [u] } = await db.query("UPDATE customers SET referral_code = $2 WHERE id = $1 AND referral_code IS NULL RETURNING referral_code", [customerId, code]).catch(() => ({ rows: [] }));
    if (u) return u.referral_code;
    const { rows: [again] } = await db.query("SELECT referral_code FROM customers WHERE id = $1", [customerId]);
    if (again?.referral_code) return again.referral_code;
  }
  throw new Error("couldn't make a referral code");
}

// At sign-up (new accounts only): remember who referred them. Never yourself.
export async function attachReferrer(db, newCustomerId, code) {
  if (!isCode(code)) return false;
  const { rows: [r] } = await db.query("UPDATE customers SET referred_by = (SELECT id FROM customers WHERE referral_code = $2 AND id <> $1) WHERE id = $1 AND referred_by IS NULL AND EXISTS (SELECT 1 FROM customers WHERE referral_code = $2 AND id <> $1) RETURNING referred_by", [newCustomerId, code.toUpperCase()]);
  return !!r?.referred_by;
}

// Inside the payment confirmation (lib/billing.js): the referred customer's first qualifying paid order pays both.
export async function payReferral(t, orderId) {
  const s = await referralSettings(t);
  if (!s.on) return null;
  const { rows: [o] } = await t.query(`SELECT o.id, o.number, o.customer_id, c.referred_by, c.name,
      COALESCE((SELECT sum(i.amount) FROM order_items i WHERE i.order_id = o.id AND i.kind <> 'wallet_topup'), 0) AS spend
    FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.id = $1`, [orderId]);
  if (!o?.referred_by || Number(o.spend) < Number(s.min_order_kobo)) return null;
  const amount = Number(s.reward_kobo);
  const { rows: [r] } = await t.query("INSERT INTO referral_rewards (referred_id, referrer_id, order_id, amount) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING *", [o.customer_id, o.referred_by, o.id, amount]);
  if (!r) return null;
  const credit = async (cid, description) => {
    await t.query("INSERT INTO wallets (customer_id) VALUES ($1) ON CONFLICT DO NOTHING", [cid]);
    const { rows: [w] } = await t.query("SELECT balance FROM wallets WHERE customer_id = $1 FOR UPDATE", [cid]);
    const after = Number(w.balance) + amount;
    await t.query("UPDATE wallets SET balance = $2, updated_at = now() WHERE customer_id = $1", [cid, after]);
    await t.query("INSERT INTO wallet_tx (customer_id, amount, kind, description, balance_after) VALUES ($1,$2,'credit',$3,$4)", [cid, amount, description, after]);
  };
  const naira = `₦${(amount / 100).toLocaleString("en-NG")}`;
  await credit(o.referred_by, `Referral reward · ${o.name?.split(" ")[0] || "a friend"} you referred made their first order (${naira})`);
  await credit(o.customer_id, `Welcome reward · you joined through a friend's link (${naira})`);
  return amount;
}
