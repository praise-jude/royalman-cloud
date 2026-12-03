// Payment adapters. A redirect back from checkout is never proof of payment: every invoice is marked paid only
// after `verify()` (server-side API call) or a signature-checked webhook confirms the exact amount and currency.
import crypto from "node:crypto";
import { safeEqual } from "./crypto.js";

// Nigerian banks and fintechs for withdrawals. Every code was accepted by Korapay's /misc/banks/resolve (2026-12-03).
export const NG_BANKS = [
  ["044", "Access Bank"], ["063", "Access Bank (Diamond)"], ["023", "Citibank"], ["050", "Ecobank"], ["214", "FCMB"], ["070", "Fidelity Bank"],
  ["011", "First Bank"], ["51318", "FairMoney"], ["058", "GTBank"], ["030", "Heritage Bank"], ["301", "Jaiz Bank"], ["082", "Keystone Bank"],
  ["50211", "Kuda"], ["303", "Lotus Bank"], ["50515", "Moniepoint"], ["100004", "OPay"], ["100002", "Paga"], ["100033", "PalmPay"],
  ["076", "Polaris Bank"], ["105", "PremiumTrust Bank"], ["101", "Providus Bank"], ["125", "Rubies"], ["221", "Stanbic IBTC"],
  ["068", "Standard Chartered"], ["232", "Sterling Bank"], ["100", "SunTrust Bank"], ["302", "TAJ Bank"], ["102", "Titan Trust Bank"],
  ["033", "UBA"], ["032", "Union Bank"], ["215", "Unity Bank"], ["566", "VFD Microfinance Bank"], ["035", "Wema Bank"], ["057", "Zenith Bank"],
  ["120001", "9PSB"],
].map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name));

// Korapay (https://developers.korapay.com). Its docs leave amount units ambiguous (verify shows "2000.00" naira,
// webhook samples look like minor units), so we send whole naira and never trust a webhook amount: the webhook only
// triggers verify(), and confirmPayment() compares the verified amount with the invoice. A unit mix-up therefore
// shows up as an amount mismatch, never as a wrongly paid invoice.
export function korapay({ secretKey, notificationUrl }) {
  const api = async (method, path, body) => {
    const res = await fetch(`https://api.korapay.com/merchant/api/v1${path}`, {
      method, headers: { authorization: `Bearer ${secretKey}`, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || j.status === false) throw Object.assign(new Error(`korapay: ${j.message || res.status}`), { statusCode: 502 });
    return j.data;
  };
  const naira = (kobo) => {
    if (!Number.isInteger(kobo / 100)) throw Object.assign(new Error("korapay: amount must be whole naira"), { statusCode: 500 });
    return kobo / 100;
  };
  const kobo = (v) => Math.round(Number.parseFloat(v ?? 0) * 100);
  return {
    kind: "korapay", testMode: secretKey.startsWith("sk_test_"),
    // amount in kobo (as stored on the invoice); Korapay takes naira.
    async initialize({ email, amount, reference, callbackUrl, metadata }) {
      const d = await api("POST", "/charges/initialize", {
        amount: naira(amount), currency: "NGN", reference, redirect_url: callbackUrl, notification_url: notificationUrl,
        customer: { email }, ...(metadata && Object.keys(metadata).length ? { metadata } : {}),
      });
      return { authorizationUrl: d.checkout_url, reference: d.reference ?? reference };
    },
    async verify(reference) {
      const d = await api("GET", `/charges/${encodeURIComponent(reference)}`);
      const paid = d.status === "success";
      return { paid, amount: paid ? kobo(d.amount_paid || d.amount) : 0, currency: d.currency, providerTxnId: String(d.payment_reference || d.reference || reference), raw: { status: d.status, amount: d.amount, amount_paid: d.amount_paid, fee: d.fee } };
    },
    async refund({ reference, amount }) {
      const ref = `rf-${reference}`.slice(0, 50);
      const d = await api("POST", "/refunds/initiate", { payment_reference: reference, reference: ref, ...(amount ? { amount: naira(amount) } : {}) });
      return { providerRef: String(d.refund_reference || ref), status: d.status };
    },
    // A permanent bank account for one customer (Virtual Bank Accounts — Korapay enables it per merchant). bank_code
    // 035 is Wema Bank in live mode; 000 is Korapay's test bank.
    async createVirtualAccount({ reference, name, email, bvn }) {
      const d = await api("POST", "/virtual-bank-account", {
        account_name: String(name).slice(0, 60), account_reference: reference, permanent: true, bank_code: secretKey.startsWith("sk_test_") ? "000" : "035",
        customer: { name: String(name).slice(0, 60), email }, kyc: { bvn },
      });
      return { accountNumber: String(d.account_number), accountName: String(d.account_name || name), bankName: String(d.bank_name || "Wema Bank") };
    },
    // Transfers into one virtual account (newest first). Amounts come back in naira; returned in kobo.
    async virtualTransactions(accountNumber) {
      const d = await api("GET", `/virtual-bank-account/transactions?account_number=${encodeURIComponent(accountNumber)}`);
      return (d?.transactions ?? []).map((t) => ({ reference: String(t.reference), status: String(t.status), amount: kobo(t.amount), fee: t.fee == null ? 0 : kobo(t.fee), currency: t.currency, at: t.transaction_date, from: t.payer_bank_account?.account_name ?? null }));
    },
    // Withdrawals to a customer's own bank (lib/payment-links.js): the bank list, the account name the bank holds,
    // a payout (amount in kobo, whole naira) and its status.
    // Korapay's bank list only takes the PUBLIC key; without one (or if it fails) we use NG_BANKS, whose codes were
    // each checked against Korapay's account lookup (which works with the secret key).
    async banks() {
      const pub = process.env.KORAPAY_PUBLIC_KEY;
      if (pub) {
        try {
          const r = await fetch("https://api.korapay.com/merchant/api/v1/misc/banks?countryCode=NG", { headers: { Authorization: `Bearer ${pub}` }, signal: AbortSignal.timeout(15000) });
          const j = await r.json();
          if (j.status && Array.isArray(j.data) && j.data.length) return j.data.map((b) => ({ code: String(b.code), name: String(b.name) })).sort((a, b) => a.name.localeCompare(b.name));
        } catch { /* fall back */ }
      }
      return NG_BANKS;
    },
    async resolveAccount({ bankCode, accountNumber }) {
      const d = await api("POST", "/misc/banks/resolve", { bank: bankCode, account: accountNumber });
      return { accountName: String(d.account_name ?? ""), bankName: String(d.bank_name ?? "") };
    },
    async payout({ reference, amount, bankCode, accountNumber, name, email, narration }) {
      const d = await api("POST", "/transactions/disburse", { reference, destination: { type: "bank_account", amount: naira(amount), currency: "NGN", narration: String(narration).slice(0, 80),
        bank_account: { bank: bankCode, account: accountNumber }, customer: { name: String(name).slice(0, 60), email } } });
      return { status: String(d?.status ?? "processing") };
    },
    async payoutStatus(reference) {
      const d = await api("GET", `/transactions/${encodeURIComponent(reference)}`);
      return { status: String(d?.status ?? "processing") };
    },
    // Korapay signs JSON.stringify(body.data) with HMAC-SHA256, not the raw body.
    verifyWebhook(_rawBody, signature, body) {
      const want = crypto.createHmac("sha256", secretKey).update(JSON.stringify(body?.data ?? null)).digest("hex");
      return safeEqual(String(signature || ""), want);
    },
  };
}

// Local development only: a fake checkout page on the portal marks the reference as paid.
export function paymentSimulator(cfg) {
  if (cfg.env === "production") throw new Error("The payment simulator cannot run in production");
  const paid = new Map(); // reference → amount
  return {
    kind: "simulator", testMode: true, paid,
    async initialize({ amount, reference, callbackUrl }) {
      return { authorizationUrl: `${cfg.portalUrl || ""}/checkout/simulated?reference=${encodeURIComponent(reference)}&amount=${amount}&next=${encodeURIComponent(callbackUrl)}`, reference };
    },
    async verify(reference) { const a = paid.get(reference); return { paid: a !== undefined, amount: a ?? 0, currency: "NGN", providerTxnId: `sim-${reference}`, raw: { simulated: true } }; },
    async refund({ reference }) { return { providerRef: `sim-refund-${reference}`, status: "processed" }; },
    verifyWebhook() { return false; },
    markPaid(reference, amount) { paid.set(reference, Number(amount)); },
    payouts: [],
    async banks() { return [{ code: "058", name: "GTBank" }, { code: "044", name: "Access Bank" }]; },
    async resolveAccount({ accountNumber }) { if (accountNumber.endsWith("0000")) throw Object.assign(new Error("korapay: account not found"), { statusCode: 502 }); return { accountName: "ADA OBI", bankName: "GTBank" }; },
    async payout(p) { if (p.accountNumber.endsWith("9999")) throw Object.assign(new Error("korapay: insufficient balance"), { statusCode: 502 }); this.payouts.push(p); return { status: "success" }; },
    async payoutStatus() { return { status: "success" }; },
  };
}

export function createPayments(cfg) {
  if (cfg.korapaySecret) return korapay({ secretKey: cfg.korapaySecret, notificationUrl: `${cfg.portalUrl}/api/billing/korapay/webhook` });
  if (cfg.env === "production") return null;
  return paymentSimulator(cfg);
}
