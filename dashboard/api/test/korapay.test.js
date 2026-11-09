import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { korapay, createPayments } from "../src/lib/payments.js";

// Korapay's API is replaced by a stand-in that records each call and answers with the given data.
const realFetch = globalThis.fetch;
let calls = [];
const answer = (data, ok = true) => {
  globalThis.fetch = async (url, init) => {
    calls.push({ url, method: init.method, auth: init.headers.authorization, body: init.body ? JSON.parse(init.body) : undefined });
    return { ok, json: async () => (ok ? { status: true, data } : { status: false, message: data }) };
  };
};
afterEach(() => { globalThis.fetch = realFetch; calls = []; });
const kp = korapay({ secretKey: "sk_test_abc", notificationUrl: "https://shop.example/api/billing/korapay/webhook" });

test("initialize sends whole naira, the webhook URL and the customer, and returns the checkout URL", async () => {
  answer({ reference: "INV-1", checkout_url: "https://checkout.korapay.com/INV-1/pay" });
  const r = await kp.initialize({ email: "a@b.co", amount: 1250000, reference: "INV-1", callbackUrl: "https://shop.example/account/payment-return", metadata: { invoice: "RC-1" } });
  assert.equal(r.authorizationUrl, "https://checkout.korapay.com/INV-1/pay");
  assert.equal(calls[0].url, "https://api.korapay.com/merchant/api/v1/charges/initialize");
  assert.equal(calls[0].auth, "Bearer sk_test_abc");
  assert.deepEqual(calls[0].body, {
    amount: 12500, currency: "NGN", reference: "INV-1", redirect_url: "https://shop.example/account/payment-return",
    notification_url: "https://shop.example/api/billing/korapay/webhook", customer: { email: "a@b.co" }, metadata: { invoice: "RC-1" },
  });
  assert.equal(kp.testMode, true);
});

test("initialize refuses an amount with kobo instead of rounding it", async () => {
  answer({});
  await assert.rejects(kp.initialize({ email: "a@b.co", amount: 1250050, reference: "INV-2", callbackUrl: "x" }), /whole naira/);
  assert.equal(calls.length, 0);
});

test("verify turns Korapay's naira strings into kobo and only counts a successful charge", async () => {
  answer({ reference: "INV-1", status: "success", amount: "12500.00", amount_paid: "12500.00", fee: "180.00", currency: "NGN" });
  assert.deepEqual((({ paid, amount, currency }) => ({ paid, amount, currency }))(await kp.verify("INV-1")), { paid: true, amount: 1250000, currency: "NGN" });
  assert.equal(calls[0].url, "https://api.korapay.com/merchant/api/v1/charges/INV-1");
  answer({ reference: "INV-1", status: "failed", amount: "12500.00", amount_paid: 0, currency: "NGN" });
  assert.equal((await kp.verify("INV-1")).paid, false);
});

test("API errors surface as 502", async () => {
  answer("Invalid authorization key", false);
  await assert.rejects(kp.verify("INV-1"), (e) => e.statusCode === 502 && /Invalid authorization key/.test(e.message));
});

test("webhook signature is HMAC-SHA256 of JSON.stringify(data) with the secret key", () => {
  const body = { event: "charge.success", data: { reference: "INV-1", currency: "NGN", amount: 12500, status: "success" } };
  const sig = crypto.createHmac("sha256", "sk_test_abc").update(JSON.stringify(body.data)).digest("hex");
  assert.equal(kp.verifyWebhook(null, sig, body), true);
  assert.equal(kp.verifyWebhook(null, sig, { ...body, data: { ...body.data, amount: 1 } }), false);
  assert.equal(kp.verifyWebhook(null, undefined, body), false);
});

test("Korapay is the only payment provider: production without its key has no payments", () => {
  assert.equal(createPayments({ env: "production", korapaySecret: "sk_live_x", portalUrl: "https://s" }).kind, "korapay");
  assert.equal(createPayments({ env: "production", paystackSecret: "sk_live_y" }), null);
  assert.equal(createPayments({ env: "production" }), null);
});
