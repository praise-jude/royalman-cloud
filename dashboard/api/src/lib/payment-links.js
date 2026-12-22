// Payment links: a customer makes a link ("Pay ₦25,000 for 2 bags of rice"), their buyer pays by card or bank transfer
// through Korapay, and the money less our fee goes into the customer's wallet. Money that came in through links (and
// only that — not top-ups) can be withdrawn to the customer's own bank account; every withdrawal waits for staff
// approval before Korapay sends it. Off until the owner switches it on (settings.payment_links).
import crypto from "node:crypto";
import { creditWallet } from "./wallet.js";
import { walletMove } from "./vtu.js";
import { notifier } from "./virtual-accounts.js";

export const LINK_DEFAULTS = { on_sale: false, fee_pct: 3, fee_min_kobo: 5000, max_payment_kobo: 50_000_000, withdraw_fee_kobo: 10000, withdraw_min_kobo: 100000 };
export async function linkSettings(db) {
  return { ...LINK_DEFAULTS, ...((await db.query("SELECT value FROM settings WHERE key = 'payment_links'")).rows[0]?.value ?? {}) };
}
const bad = (msg, code = 400) => Object.assign(new Error(msg), { statusCode: code });
export const ngn = (k) => `₦${(Number(k) / 100).toLocaleString("en-NG", { minimumFractionDigits: Number(k) % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
// Our fee, in whole naira (Korapay only takes whole naira; its own card/transfer fee comes out of this).
export const feeFor = (amount, s) => Math.max(Number(s.fee_min_kobo), Math.ceil((amount * Number(s.fee_pct)) / 100 / 100) * 100);

export const isSlug = (s) => typeof s === "string" && /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(s);
export const newSlug = (title) => `${String(title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 28) || "pay"}-${crypto.randomBytes(3).toString("hex")}`;

// A buyer starts paying: a pending row and Korapay's checkout address.
export async function startPayment(ctx, link, { amount, name, email, phone, note, callbackUrl }) {
  const s = await linkSettings(ctx.db);
  if (!s.on_sale) throw bad("payment links aren't open", 503);
  if (!link.active) throw bad("this payment link has been switched off by its owner", 410);
  const a = link.amount != null ? Number(link.amount) : Number(amount);
  if (!Number.isInteger(a) || a % 100 !== 0 || a < 10000) throw bad("enter an amount in whole naira, at least ₦100");
  if (a > Number(s.max_payment_kobo)) throw bad(`the most one payment can be is ${ngn(s.max_payment_kobo)}`);
  if (!ctx.payments) throw bad("payments are unavailable right now", 503);
  const reference = `pl-${crypto.randomBytes(9).toString("hex")}`;
  await ctx.db.query(`INSERT INTO payment_link_payments (link_id, customer_id, reference, amount, fee, payer_name, payer_email, payer_phone, note)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [link.id, link.customer_id, reference, a, feeFor(a, s), name, email, phone ?? null, note ?? null]);
  const r = await ctx.payments.initialize({ email, amount: a, reference, callbackUrl: `${callbackUrl}${callbackUrl.includes("?") ? "&" : "?"}reference=${reference}`, metadata: { kind: "payment_link", link: link.slug } });
  return { reference, checkoutUrl: r.authorizationUrl, amount: a };
}

// Korapay says it's paid (asked by us — a redirect or webhook is never proof): credit the seller once.
export async function confirmLinkPayment(ctx, reference) {
  const { db } = ctx;
  const { rows: [p] } = await db.query("SELECT p.*, l.title, l.kind FROM payment_link_payments p JOIN payment_links l ON l.id = p.link_id WHERE p.reference = $1", [reference]);
  if (!p) return null;
  if (p.status !== "pending") return p;
  const v = await ctx.payments.verify(reference);
  if (!v.paid) return p;
  if (Number(v.amount) !== Number(p.amount) || (v.currency && v.currency !== "NGN")) {
    ctx.log?.warn?.({ reference, want: p.amount, got: v.amount }, "payment link amount mismatch");
    return p;
  }
  const net = Number(p.amount) - Number(p.fee);
  await creditWallet(db, p.customer_id, net, `Payment link "${p.title}" · ${p.payer_name} paid ${ngn(p.amount)} (fee ${ngn(p.fee)})`, { transferRef: `paylink:${reference}`, kind: "credit" });
  const { rows: [done] } = await db.query("UPDATE payment_link_payments SET status = 'paid', paid_at = now() WHERE id = $1 AND status = 'pending' RETURNING *", [p.id]);
  // A booking deposit: the booking is confirmed and the business told about it (with the booking's details) instead.
  if (done && p.kind === "booking") { await (await import("./bookings.js")).onDepositPaid(ctx, reference).catch((e) => ctx.log?.warn?.({ err: e.message }, "booking deposit")); return done; }
  if (done) await notifier(ctx)(p.customer_id, "payment_link", `${ngn(net)} received — ${p.payer_name} paid "${p.title}"`,
    `${p.payer_name} (${p.payer_email}) paid ${ngn(p.amount)} for "${p.title}".${p.note ? ` Their note: "${p.note}".` : ""} After the ${ngn(p.fee)} fee, ${ngn(net)} is in your wallet.`, `payment_link:${reference}`);
  return done ?? p;
}

// Worker: buyers who never came back to the page — ask Korapay about the last day's pending payments.
export function createLinkPoller(ctx) {
  let last = 0;
  return async () => {
    if (!ctx.payments || Date.now() - last < (ctx.cfg.env === "test" ? 0 : 120_000)) return [];
    last = Date.now();
    const { rows } = await ctx.db.query("SELECT reference FROM payment_link_payments WHERE status = 'pending' AND created_at > now() - interval '24 hours' ORDER BY created_at DESC LIMIT 30");
    for (const r of rows) await confirmLinkPayment(ctx, r.reference).catch((e) => ctx.log?.warn?.({ err: e.message }, "payment link check"));
    await ctx.db.query("UPDATE payment_link_payments SET status = 'expired' WHERE status = 'pending' AND created_at < now() - interval '24 hours'");
    await checkPayouts(ctx);
    return [];
  };
}

// What can be withdrawn: money that came in through payment links school fees and website sales (and marketplace refunds), less what was already withdrawn (or is waiting),
// and never more than the wallet holds.
export async function withdrawable(db, customerId) {
  const { rows: [r] } = await db.query(`SELECT
      COALESCE((SELECT sum(amount - fee) FROM payment_link_payments WHERE customer_id = $1 AND status = 'paid'), 0)
    + COALESCE((SELECT sum(amount - fee) FROM site_deals WHERE seller_id = $1 AND status = 'completed'), 0)
    + COALESCE((SELECT sum(amount) FROM site_deals WHERE buyer_id = $1 AND status = 'refunded'), 0)
    + COALESCE((SELECT sum(amount - fee) FROM school_fee_payments WHERE customer_id = $1 AND method = 'online' AND status = 'paid'), 0)
    - COALESCE((SELECT sum(amount + fee) FROM wallet_withdrawals WHERE customer_id = $1 AND status IN ('pending', 'sending', 'paid')), 0) AS earned,
      COALESCE((SELECT balance FROM wallets WHERE customer_id = $1), 0) AS balance`, [customerId]);
  return Math.max(0, Math.min(Number(r.earned), Number(r.balance)));
}

export async function requestWithdrawal(ctx, customer, { bankCode, accountNumber, amount }) {
  const { db } = ctx;
  const s = await linkSettings(db);
  const market = (await db.query("SELECT value FROM settings WHERE key = 'site_market'")).rows[0]?.value;
  const fees = (await db.query("SELECT value FROM settings WHERE key = 'school_fees'")).rows[0]?.value;
  if (!s.on_sale && !market?.on_sale && !fees?.on_sale) throw bad("withdrawals aren't open", 503);
  if (!customer.email_verified_at) throw bad("confirm your account email first", 403);
  if (!Number.isInteger(amount) || amount % 100 !== 0) throw bad("enter whole naira");
  if (amount < Number(s.withdraw_min_kobo)) throw bad(`the smallest withdrawal is ${ngn(s.withdraw_min_kobo)}`);
  const { rows: [open] } = await db.query("SELECT count(*)::int AS n FROM wallet_withdrawals WHERE customer_id = $1 AND status IN ('pending', 'sending')", [customer.id]);
  if (open.n >= 3) throw bad("you already have withdrawals waiting — wait for them first", 409);
  const fee = Number(s.withdraw_fee_kobo);
  const can = await withdrawable(db, customer.id);
  if (amount + fee > can) throw bad(`you can withdraw up to ${ngn(Math.max(0, can - fee))} (money received through payment links, school fees and website sales, less the ${ngn(fee)} withdrawal fee)`);
  let acct;
  try { acct = await ctx.payments.resolveAccount({ bankCode, accountNumber }); } catch { throw bad("that bank account couldn't be found — check the number and bank"); }
  const banks = await ctx.payments.banks().catch(() => []);
  const bankName = banks.find((b) => b.code === bankCode)?.name || acct.bankName || bankCode;
  const reference = `wd-${crypto.randomBytes(9).toString("hex")}`;
  return db.tx(async (t) => {
    await walletMove(t, customer.id, -(amount + fee), "charge", `Withdrawal to ${bankName} ••${accountNumber.slice(-4)} (${ngn(amount)} + ${ngn(fee)} fee) — waiting for approval`);
    const { rows: [w] } = await t.query(`INSERT INTO wallet_withdrawals (customer_id, amount, fee, bank_code, bank_name, account_number, account_name, reference)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [customer.id, amount, fee, bankCode, bankName, accountNumber, acct.accountName, reference]);
    await t.query("INSERT INTO notifications (kind, subject, body, channel) VALUES ('withdrawal', $1, $2, 'staff')",
      [`Withdrawal to approve: ${ngn(amount)} for ${customer.email}`, `${customer.name} <${customer.email}> asks for ${ngn(amount)} to ${bankName} ${accountNumber} (${acct.accountName}). Approve or reject in Admin → Payment links.`]);
    return w;
  });
}

const backToWallet = (t, w, why) => walletMove(t, w.customer_id, Number(w.amount) + Number(w.fee), "refund", `Withdrawal of ${ngn(w.amount)} returned to your wallet — ${why}`);

// Staff decide. Approve → Korapay sends it; a payout Korapay refuses goes back to the wallet.
export async function decideWithdrawal(ctx, id, { approve, by, note }) {
  const { db } = ctx;
  const { rows: [w] } = await db.query("UPDATE wallet_withdrawals SET status = $2, decided_by = $3, decided_at = now(), note = $4 WHERE id = $1 AND status = 'pending' RETURNING *",
    [id, approve ? "sending" : "rejected", by, note ?? null]);
  if (!w) throw bad("that withdrawal isn't waiting any more", 409);
  const notify = notifier(ctx);
  const { rows: [c] } = await db.query("SELECT name, email FROM customers WHERE id = $1", [w.customer_id]);
  if (!approve) {
    await db.tx((t) => backToWallet(t, w, note ? `not approved: ${note}` : "not approved"));
    await notify(w.customer_id, "withdrawal", `Withdrawal of ${ngn(w.amount)} not approved`, `Your withdrawal to ${w.bank_name} ••${w.account_number.slice(-4)} wasn't approved${note ? `: ${note}` : ""}. The money is back in your wallet.`, `withdrawal:${w.id}:rejected`);
    return { ...w, status: "rejected" };
  }
  try {
    const r = await ctx.payments.payout({ reference: w.reference, amount: Number(w.amount), bankCode: w.bank_code, accountNumber: w.account_number, name: w.account_name, email: c.email, narration: `Royalman wallet withdrawal ${w.reference.slice(-6)}` });
    if (r.status === "success") return finishPayout(ctx, w, true);
    if (r.status === "failed") return finishPayout(ctx, w, false, "the bank refused it");
    return { ...w, status: "sending" };
  } catch (e) {
    return finishPayout(ctx, w, false, e.message.replace(/^korapay: /, ""));
  }
}
async function finishPayout(ctx, w, ok, why = "") {
  const { db } = ctx;
  const notify = notifier(ctx);
  if (ok) {
    const { rows: [d] } = await db.query("UPDATE wallet_withdrawals SET status = 'paid' WHERE id = $1 AND status = 'sending' RETURNING *", [w.id]);
    if (d) await notify(w.customer_id, "withdrawal", `${ngn(w.amount)} sent to your bank`, `${ngn(w.amount)} is on its way to ${w.bank_name} ••${w.account_number.slice(-4)} (${w.account_name}). Bank transfers usually arrive within minutes.`, `withdrawal:${w.id}:paid`);
    return d ?? w;
  }
  const d = await db.tx(async (t) => {
    const { rows: [x] } = await t.query("UPDATE wallet_withdrawals SET status = 'failed', note = $2 WHERE id = $1 AND status = 'sending' RETURNING *", [w.id, String(why).slice(0, 300)]);
    if (x) await backToWallet(t, x, "the transfer didn't go through");
    return x;
  });
  if (d) await notify(w.customer_id, "withdrawal", `Withdrawal of ${ngn(w.amount)} didn't go through`, `The transfer to ${w.bank_name} ••${w.account_number.slice(-4)} didn't go through, so the money is back in your wallet. You can try again.`, `withdrawal:${w.id}:failed`);
  return d ?? w;
}
// Payouts Korapay was still processing.
async function checkPayouts(ctx) {
  const { rows } = await ctx.db.query("SELECT * FROM wallet_withdrawals WHERE status = 'sending' AND decided_at < now() - interval '1 minute' LIMIT 20");
  for (const w of rows) {
    const r = await ctx.payments.payoutStatus(w.reference).catch(() => null);
    if (r?.status === "success") await finishPayout(ctx, w, true);
    else if (r?.status === "failed") await finishPayout(ctx, w, false, "the bank refused it");
  }
}
