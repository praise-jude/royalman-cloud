import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { seedCatalog } from "../src/seed.js";

let admin, portal, cfg, staff;

// The portal talks to the admin service's registrar bridge, as in production (here via inject).
function bridge(app, token) {
  const call = async (op, args, customerId) => {
    const r = await app.inject({ method: "POST", url: "/api/service/registrar", headers: { "x-service-token": token }, payload: { op, args, customerId } });
    if (r.statusCode >= 400) throw Object.assign(new Error(r.json().error), { statusCode: r.statusCode });
    return r.json().result;
  };
  return { kind: "remote", check: (label, tlds) => call("check", { label, tlds }), forCustomer: (id) => ({ setNameservers: (domain, ns) => call("setNameservers", { domain, ns }, id), lock: (d, on) => call("lock", { domain: d, on }, id), authCode: (d) => call("authCode", { domain: d }, id), status: (d) => call("status", { domain: d }, id) }) };
}

before(async () => {
  ({ app: admin, cfg } = await makeApp({ serviceToken: "svc-test-token", portalUrl: "http://portal.test", korapaySecret: "" }));
  await seedCatalog(admin.ctx.db);
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" },
    { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: bridge(admin, "svc-test-token"), skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "API Customer", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  await admin.ctx.db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1", [email]);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  return (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });
}
const apiCall = (key, method, url, payload, headers = {}) => portal.inject({ method, url, payload, headers: { authorization: `Bearer ${key}`, ...headers } });
async function pay(call, o) {
  await call("POST", `/api/account/invoices/${o.invoice.id}/pay`, {});
  await portal.inject({ method: "POST", url: "/api/dev/simulate-payment", payload: { reference: o.invoice.reference } });
  assert.equal((await call("POST", "/api/account/payments/verify", { reference: o.invoice.reference })).json().status, "paid");
}

test("domain API: keys shown once; wallet top-up; register from the wallet once per Idempotency-Key; scoped to the key's account", async () => {
  const me = await customer("api1@example.com");
  assert.match((await me("POST", "/api/account/api-keys", { name: "My app" })).json().error, /isn't open/);
  assert.match((await me("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items: [{ kind: "wallet_topup", amount: 1_000_000 }] })).json().error, /isn't open/);
  assert.equal((await staff("PUT", "/api/billing/dev-products/domain_api", { price_monthly: 0, price_annual: 0, on_sale: true })).statusCode, 200);

  const k = (await me("POST", "/api/account/api-keys", { name: "My app" })).json();
  assert.match(k.key, /^rc_live_[A-Za-z0-9]{40}$/);
  const dev = (await me("GET", "/api/account/developer")).json();
  assert.equal(dev.keys.length, 1);
  assert.ok(!JSON.stringify(dev).includes(k.key), "the key is never shown again");

  assert.equal((await portal.inject({ method: "GET", url: "/api/v1/me" })).statusCode, 401);
  assert.equal((await apiCall("rc_live_" + "x".repeat(40), "GET", "/api/v1/me")).statusCode, 401);
  assert.equal((await apiCall(k.key, "GET", "/api/v1/me")).json().wallet.balance, 0);
  const prices = (await apiCall(k.key, "GET", "/api/v1/prices")).json().prices;
  const com = prices.find((p) => p.tld === "com");
  assert.ok(com.register > 0);

  // Top up ₦50,000 by card, then register.
  assert.match((await me("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items: [{ kind: "wallet_topup", amount: 100 }] })).json().error, /between/);
  const top = (await me("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items: [{ kind: "wallet_topup", amount: 5_000_000 }] })).json();
  const { rows: [line] } = await admin.ctx.db.query("SELECT amount, description FROM order_items WHERE kind = 'wallet_topup' AND ref->>'amount' = '5000000' LIMIT 1");
  assert.equal(Number(line.amount), 5_000_000 + 80_700, "the card fee (1.6125%) is added for the customer to pay, rounded up to whole naira");
  assert.match(line.description, /\+ ₦807 payment fee/);
  await pay(me, top);
  await me("POST", "/api/account/payments/verify", { reference: top.invoice.reference }); // a second confirmation credits nothing
  assert.equal((await apiCall(k.key, "GET", "/api/v1/wallet")).json().balance, 5_000_000);

  const domain = `apitest${Date.now()}.com`;
  assert.match((await apiCall(k.key, "POST", "/api/v1/domains", { domain }, { "idempotency-key": "order-0001" })).json().error, /registrant contact/);
  assert.equal((await me("POST", "/api/account/contacts", { name: "API Customer", email: "api1@example.com", phone: "+234 803 000 0000", address: { line1: "1 Marina", city: "Lagos", state: "Lagos" } })).statusCode, 201);
  assert.match((await apiCall(k.key, "POST", "/api/v1/domains", { domain })).json().error, /Idempotency-Key/);
  const r1 = await apiCall(k.key, "POST", "/api/v1/domains", { domain }, { "idempotency-key": "order-0001" });
  assert.equal(r1.statusCode, 201, r1.body);
  assert.equal(r1.json().wallet.balance, 5_000_000 - com.register);
  const r2 = await apiCall(k.key, "POST", "/api/v1/domains", { domain }, { "idempotency-key": "order-0001" });
  assert.equal(r2.json().wallet.balance, 5_000_000 - com.register, "a retried request is not charged again");
  assert.equal((await apiCall(k.key, "GET", `/api/v1/domains/${domain}`)).json().status, "registration_pending");
  await admin.ctx.billing.runJobs();
  assert.equal((await apiCall(k.key, "GET", `/api/v1/domains/${domain}`)).json().status, "active");
  assert.ok((await apiCall(k.key, "PUT", `/api/v1/domains/${domain}/nameservers`, { nameservers: ["ns1.example.net", "ns2.example.net"] })).statusCode < 300);

  // Not enough money: refused before anything is ordered.
  const big = await apiCall(k.key, "POST", "/api/v1/domains/" + domain + "/renew", { years: 10 }, { "idempotency-key": "renew-0001" });
  assert.equal(big.statusCode, 402);
  assert.equal((await apiCall(k.key, "GET", "/api/v1/wallet")).json().balance, 5_000_000 - com.register);

  // Another customer's key sees nothing of this account.
  const other = await customer("api2@example.com");
  const k2 = (await other("POST", "/api/account/api-keys", { name: "Other" })).json();
  assert.equal((await apiCall(k2.key, "GET", `/api/v1/domains/${domain}`)).statusCode, 404);
  assert.equal((await apiCall(k2.key, "PUT", `/api/v1/domains/${domain}/nameservers`, { nameservers: ["a.b.c", "d.e.f"] })).statusCode, 404);
  assert.deepEqual((await apiCall(k2.key, "GET", "/api/v1/domains")).json().domains, []);

  // Revoked keys stop working at once.
  assert.equal((await me("DELETE", `/api/account/api-keys/${k.id}`)).statusCode, 200);
  assert.equal((await apiCall(k.key, "GET", "/api/v1/me")).statusCode, 401);
});

test("sandbox: test keys use the same endpoints against pretend data — no registrar, no real wallet, separate from live", async () => {
  const { db } = admin.ctx;
  await staff("PUT", "/api/billing/dev-products/domain_api", { price_monthly: 0, price_annual: 0, on_sale: true });
  const me = await customer("sandbox1@example.com");
  const t = (await me("POST", "/api/account/api-keys", { name: "Dev", mode: "test" })).json();
  assert.match(t.key, /^rc_test_[A-Za-z0-9]{40}$/);
  const me1r = await apiCall(t.key, "GET", "/api/v1/me");
  const me1 = me1r.json();
  assert.equal(me1.mode, "test");
  assert.equal(me1.wallet.balance, 100_000_000);
  assert.equal((await apiCall(t.key, "GET", "/api/v1/domains/check?domain=mytakenname.com")).json().available, false);
  const free = (await apiCall(t.key, "GET", "/api/v1/domains/check?domain=freename.com.ng")).json();
  assert.equal(free.available, true);
  assert.equal(free.sandbox, true);

  const jobsBefore = (await db.query("SELECT count(*)::int AS n FROM provisioning_jobs")).rows[0].n;
  const r1 = await apiCall(t.key, "POST", "/api/v1/domains", { domain: "freename.com.ng", years: 2 }, { "idempotency-key": "sbx-0001" });
  assert.equal(r1.statusCode, 201, r1.body);
  assert.match(r1.json().order, /^TEST-/);
  const cost = free.price.register + free.price.renew;
  assert.equal(r1.json().wallet.balance, 100_000_000 - cost);
  assert.equal((await apiCall(t.key, "POST", "/api/v1/domains", { domain: "freename.com.ng", years: 2 }, { "idempotency-key": "sbx-0001" })).json().wallet.balance, 100_000_000 - cost, "a retry isn't charged twice");
  assert.equal((await apiCall(t.key, "POST", "/api/v1/domains", { domain: "freename.com.ng" }, { "idempotency-key": "sbx-0002" })).statusCode, 400, "already in the sandbox");
  assert.equal((await apiCall(t.key, "GET", "/api/v1/domains/freename.com.ng")).json().status, "active");
  assert.ok((await apiCall(t.key, "PUT", "/api/v1/domains/freename.com.ng/nameservers", { nameservers: ["a.ns.dev", "b.ns.dev"] })).json().ok);
  assert.equal((await apiCall(t.key, "POST", "/api/v1/domains/freename.com.ng/renew", { years: 1 }, { "idempotency-key": "sbx-0003" })).statusCode, 201);

  // Nothing real happened.
  assert.equal((await db.query("SELECT count(*)::int AS n FROM provisioning_jobs")).rows[0].n, jobsBefore);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM customer_domains WHERE name = 'freename.com.ng'")).rows[0].n, 0);
  const { rows: [c] } = await db.query("SELECT id FROM customers WHERE email = 'sandbox1@example.com'");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM wallet_tx WHERE customer_id = $1", [c.id])).rows[0].n, 0);
  // A live key on the same account sees none of it, and a live key can't reset the sandbox.
  const live = (await me("POST", "/api/account/api-keys", { name: "Live" })).json();
  assert.deepEqual((await apiCall(live.key, "GET", "/api/v1/domains")).json().domains, []);
  assert.equal((await apiCall(live.key, "POST", "/api/v1/sandbox/reset")).statusCode, 400);
  assert.equal((await apiCall(t.key, "POST", "/api/v1/sandbox/reset")).json().wallet.balance, 100_000_000);
  assert.deepEqual((await apiCall(t.key, "GET", "/api/v1/domains")).json().domains, []);
});
