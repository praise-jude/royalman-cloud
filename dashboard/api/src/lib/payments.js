// Payment adapters. A redirect back from checkout is never proof of payment: every invoice is marked paid only
// after `verify()` (server-side API call) or a signature-checked webhook confirms the exact amount and currency.
import crypto from "node:crypto";
import { safeEqual } from "./crypto.js";

export function paystack({ secretKey }) {
  const api = async (method, path, body) => {
    const res = await fetch(`https://api.paystack.co${path}`, {
      method, headers: { authorization: `Bearer ${secretKey}`, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || j.status === false) throw Object.assign(new Error(`paystack: ${j.message || res.status}`), { statusCode: 502 });
    return j.data;
  };
  return {
    kind: "paystack", testMode: secretKey.startsWith("sk_test_"),
    // amount in kobo, looked up server-side from the invoice — never from the browser.
    async initialize({ email, amount, reference, callbackUrl, metadata }) {
      const d = await api("POST", "/transaction/initialize", { email, amount, currency: "NGN", reference, callback_url: callbackUrl, metadata });
      return { authorizationUrl: d.authorization_url, reference: d.reference };
    },
    async verify(reference) {
      const d = await api("GET", `/transaction/verify/${encodeURIComponent(reference)}`);
      return { paid: d.status === "success", amount: Number(d.amount), currency: d.currency, providerTxnId: String(d.id), raw: { status: d.status, gateway_response: d.gateway_response, paid_at: d.paid_at, channel: d.channel } };
    },
    async refund({ reference, amount }) {
      const d = await api("POST", "/refund", { transaction: reference, amount });
      return { providerRef: String(d.id ?? d.transaction?.id ?? ""), status: d.status };
    },
    verifyWebhook(rawBody, signature) {
      const want = crypto.createHmac("sha512", secretKey).update(rawBody).digest("hex");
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
  };
}

export function createPayments(cfg) {
  if (cfg.paystackSecret) return paystack({ secretKey: cfg.paystackSecret });
  if (cfg.env === "production") return null;
  return paymentSimulator(cfg);
}
