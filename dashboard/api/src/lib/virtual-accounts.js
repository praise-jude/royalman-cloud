// Pay by bank transfer to your own account number (migration 045). Korapay's Virtual Bank Accounts give each customer
// a permanent account at a Nigerian bank; any transfer to it reaches us as a signed Korapay webhook. We then ask
// Korapay for that charge ourselves (never trusting the webhook's amount) and credit the wallet once per transfer.
// Off until the owner switches it on (settings.virtual_accounts) — Korapay has to enable Virtual Accounts first.
const bad = (msg, code = 400) => Object.assign(new Error(msg), { statusCode: code });
import { creditWallet } from "./wallet.js";

// Korapay's fee on each transfer (it reports it, in naira) is the customer's: the wallet gets the amount less the fee.
// Kept sane: never negative, never more than 5% of the transfer.
const feeOf = (amountKobo, feeNaira) => Math.min(Math.max(0, Math.round(Number(feeNaira || 0) * 100)), Math.floor(amountKobo * 0.05));
const ngn = (k) => `₦${(k / 100).toLocaleString("en-NG", { minimumFractionDigits: k % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const receivedText = (amount, fee, from) => `Bank transfer received${from ? ` from ${from}` : ""} · ${ngn(amount)}${fee ? ` less ${ngn(fee)} bank fee` : ""}`;
const receivedBody = (amount, fee, after) => `We received your bank transfer of ${ngn(amount)}${fee ? `. The bank charge of ${ngn(fee)} was taken, so ${ngn(amount - fee)} was added` : ""}. Your Royalman wallet balance is now ${ngn(after)}.`;
export const isBvn = (b) => typeof b === "string" && /^\d{11}$/.test(b);
export async function vaEnabled(db) { return (await db.query("SELECT value FROM settings WHERE key = 'virtual_accounts'")).rows[0]?.value?.enabled === true; }
export async function myAccount(db, customerId) {
  const { rows: [a] } = await db.query("SELECT account_number, account_name, bank_name, created_at FROM virtual_accounts WHERE customer_id = $1", [customerId]);
  return a ? { number: a.account_number, name: a.account_name, bank: a.bank_name, createdAt: a.created_at } : null;
}

// Makes the customer's account (once). payments must be the Korapay adapter with createVirtualAccount().
export async function openAccount({ db, payments, customer, bvn }) {
  if (!(await vaEnabled(db))) throw bad("bank-transfer accounts aren't open yet", 503);
  if (!payments?.createVirtualAccount) throw bad("payments aren't set up on this server", 503);
  if (!isBvn(bvn)) throw bad("your BVN is 11 digits — dial *565*0# to see it");
  const had = await myAccount(db, customer.id);
  if (had) return had;
  const reference = `rcva-${customer.id}`;
  const a = await payments.createVirtualAccount({ reference, name: customer.name || customer.email, email: customer.email, bvn });
  await db.query("INSERT INTO virtual_accounts (customer_id, account_reference, account_number, account_name, bank_name) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (customer_id) DO NOTHING",
    [customer.id, reference, a.accountNumber, a.accountName, a.bankName]);
  return myAccount(db, customer.id);
}

// From the Korapay webhook: a charge on a virtual account. Returns a result for the webhook log.
export async function creditTransfer({ db, payments, data, notify }) {
  const accountRef = data?.virtual_bank_account_details?.virtual_bank_account?.account_reference ?? data?.virtual_bank_account?.account_reference ?? null;
  if (!accountRef) return null; // not a bank-transfer-account payment
  const { rows: [va] } = await db.query("SELECT customer_id FROM virtual_accounts WHERE account_reference = $1", [accountRef]);
  if (!va) return { error: `unknown account ${accountRef}` };
  const v = await payments.verify(data.reference);
  if (!v.paid || v.currency !== "NGN" || !(v.amount > 0)) return { retry: true, status: v.raw?.status ?? null };
  const fee = feeOf(v.amount, v.raw?.fee ?? data.fee);
  const after = await creditWallet(db, va.customer_id, v.amount - fee, receivedText(v.amount, fee), { transferRef: `korapay:${data.reference}`, kind: "topup" });
  if (after !== null) await notify?.(va.customer_id, "wallet_transfer", `${ngn(v.amount - fee)} added to your wallet`, receivedBody(v.amount, fee, after), `wallet_transfer:${data.reference}`);
  return { ok: true, credited: after !== null, amount: v.amount - fee, fee };
}

// A message to the customer (Messages in their account + email), sent once per dedupe key.
export const notifier = (ctx) => async (customerId, kind, subject, body, key) => {
  const { rows } = await ctx.db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id", [customerId, kind, subject, body, key]);
  if (rows.length) await ctx.mailer?.deliver?.(rows[0].id).catch(() => {});
};

// The webhook for transfers goes to the address set in the Korapay dashboard (shared with another business), so we
// also ask Korapay ourselves every couple of minutes. Same once-only key as the webhook (korapay:<reference>): a
// transfer is credited exactly once whichever way it arrives.
export async function syncTransfers({ db, payments, notify, log }) {
  if (!payments?.virtualTransactions || !(await vaEnabled(db))) return 0;
  const { rows } = await db.query("SELECT customer_id, account_number FROM virtual_accounts ORDER BY created_at");
  let credited = 0;
  for (const a of rows) {
    let list = [];
    try { list = await payments.virtualTransactions(a.account_number); } catch (e) { log?.warn({ err: e.message }, "virtual account transactions not read"); continue; }
    for (const t of list) {
      if (t.status !== "success" || t.currency !== "NGN" || !(t.amount > 0)) continue;
      const fee = feeOf(t.amount, (t.fee ?? 0) / 100);
      const after = await creditWallet(db, a.customer_id, t.amount - fee, receivedText(t.amount, fee, t.from), { transferRef: `korapay:${t.reference}`, kind: "topup" });
      if (after === null) continue;
      credited++;
      await notify?.(a.customer_id, "wallet_transfer", `${ngn(t.amount - fee)} added to your wallet`, receivedBody(t.amount, fee, after), `wallet_transfer:${t.reference}`);
    }
  }
  return credited;
}
