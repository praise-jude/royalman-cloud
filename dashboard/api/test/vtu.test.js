import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { requestId } from "../src/lib/vtu.js";

let admin, portal;
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test", korapaySecret: "" });
  admin = app;
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  pctx.vtuProvider = admin.ctx.vtuProvider; // the same pretend VTpass for both sides
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "VTU Buyer", acceptTerms: true } });
  await admin.ctx.db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1", [email]);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  return (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });
}
// One admin session for the whole file: a second sign-in of an admin with 2-step codes on would need a code.
let staffSession;
const staffLogin = async () => (staffSession ??= await login(admin, "praise@royalman.ng"));
const buy = (me, body, key = crypto.randomUUID()) => me("POST", "/api/account/vtu/buy", { idempotencyKey: key, ...body });

test("request ids start with the Lagos date and time", () => {
  assert.match(requestId(new Date("2026-11-24T23:30:00Z")), /^202611250030[0-9a-f]{12}$/);
});

test("vtu: off until switched on; wallet top-up; airtime, data, electricity token; failures refunded; pending settled; no double charge", async () => {
  const { db } = admin.ctx;
  const me = await customer("vtu1@example.com");
  assert.equal((await portal.inject({ method: "GET", url: "/api/vtu/catalog" })).json().onSale, false);
  assert.equal((await buy(me, { serviceId: "mtn", phone: "08031234567", amount: 500 })).statusCode, 503);
  assert.match((await me("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items: [{ kind: "wallet_topup", amount: 200_000 }] })).json().error, /isn't open/);

  await db.query(`UPDATE settings SET value = '{"on_sale": true, "bill_fee_kobo": 10000}' WHERE key = 'vtu'`);
  assert.equal((await buy(me, { serviceId: "mtn", phone: "08031234567", amount: 500 })).statusCode, 402, "empty wallet");
  const top = (await me("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items: [{ kind: "wallet_topup", amount: 2_000_000 }] })).json();
  await me("POST", `/api/account/invoices/${top.invoice.id}/pay`, {});
  await portal.inject({ method: "POST", url: "/api/dev/simulate-payment", payload: { reference: top.invoice.reference } });
  await me("POST", "/api/account/payments/verify", { reference: top.invoice.reference });
  assert.equal((await me("GET", "/api/account/vtu")).json().balance, 2_000_000);

  // Airtime: bad input refused before money moves; a retry with the same key is not charged twice.
  assert.match((await buy(me, { serviceId: "mtn", phone: "123", amount: 500 })).json().error, /phone/);
  assert.match((await buy(me, { serviceId: "mtn", phone: "08031234567", amount: 10 })).json().error, /₦50/);
  const a = await buy(me, { serviceId: "mtn", phone: "0803 123 4567", amount: 500 }, "airtime-0001");
  assert.equal(a.statusCode, 201, a.body);
  assert.equal(a.json().order.status, "delivered");
  assert.equal(a.json().balance, 1_950_000);
  assert.equal((await buy(me, { serviceId: "mtn", phone: "08031234567", amount: 500 }, "airtime-0001")).json().balance, 1_950_000);

  // Data plan priced by the provider.
  const plans = (await portal.inject({ method: "GET", url: "/api/vtu/plans/mtn-data" })).json().plans;
  const d = (await buy(me, { serviceId: "mtn-data", phone: "08031234567", variationCode: plans[0].code })).json();
  assert.equal(d.order.amount, plans[0].amount);
  assert.equal(d.balance, 1_950_000 - plans[0].amount);

  // Electricity: verify the meter, pay with the bill fee, get a token.
  assert.equal((await me("POST", "/api/account/vtu/verify", { serviceId: "abuja-electric", billersCode: "45000000001", meterType: "prepaid" })).json().name, "TEST CUSTOMER");
  const e = (await buy(me, { serviceId: "abuja-electric", phone: "08031234567", billersCode: "45000000001", meterType: "prepaid", amount: 2000 })).json();
  assert.equal(e.order.token, "1234-5678-9012-3456-7890");
  assert.equal(e.order.fee, 10_000);
  const afterE = 1_950_000 - plans[0].amount - 200_000 - 10_000;
  assert.equal(e.balance, afterE);

  // A failed purchase is refunded at once.
  const f = await buy(me, { serviceId: "glo", phone: "08050000000", amount: 1000 });
  assert.equal(f.statusCode, 402);
  assert.match(f.json().error, /back in your wallet/);
  assert.equal(f.json().balance, afterE);

  // A pending one is settled by the admin worker.
  const p = (await buy(me, { serviceId: "airtel", phone: "08029999999", amount: 1000 })).json();
  assert.equal(p.order.status, "pending");
  await db.query("UPDATE vtu_orders SET created_at = now() - interval '2 minutes' WHERE status = 'pending'");
  await admin.ctx.automation.tick();
  const orders = (await me("GET", "/api/account/vtu")).json().orders;
  assert.equal(orders.find((o) => o.id === p.order.id).status, "delivered");
  assert.equal((await me("GET", "/api/account/vtu")).json().balance, afterE - 100_000);
});

test("wallet: opens for top-ups when call forwarding is on sale (even with airtime and SMS off)", async () => {
  const { db } = admin.ctx;
  await db.query(`UPDATE settings SET value = jsonb_set(value, '{on_sale}', 'false') WHERE key IN ('vtu', 'sms', 'number_calls')`);
  const me = await customer("caller1@example.com");
  const order = () => me("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items: [{ kind: "wallet_topup", amount: 200_000 }] });
  assert.match((await order()).json().error, /isn't open/);
  await db.query(`UPDATE settings SET value = jsonb_set(value, '{on_sale}', 'true') WHERE key = 'number_calls'`);
  const top = (await order()).json();
  assert.ok(top.invoice?.id, JSON.stringify(top));
});

test("admin wallets: find, credit, deduct (not below zero), history, audited", async () => {
  const { db } = admin.ctx;
  const staff = await staffLogin();
  const me = await customer("banktransfer@example.com");
  await me("GET", "/api/account/vtu");
  const { rows: [c] } = await db.query("SELECT id FROM customers WHERE email = 'banktransfer@example.com'");
  const found = (await staff("GET", "/api/wallets?q=banktransfer")).json();
  assert.equal(found.customers[0].id, c.id);
  assert.match((await staff("POST", `/api/wallets/${c.id}/adjust`, { amountNaira: 5000, reason: "" })).json().error, /reason/);
  assert.equal((await staff("POST", `/api/wallets/${c.id}/adjust`, { amountNaira: 5000, reason: "Bank transfer 25 Nov" })).json().balance, 500_000);
  assert.match((await staff("POST", `/api/wallets/${c.id}/adjust`, { amountNaira: -6000, reason: "mistake" })).json().error, /doesn't have/);
  assert.equal((await staff("POST", `/api/wallets/${c.id}/adjust`, { amountNaira: -1000, reason: "Correction" })).json().balance, 400_000);
  const h = (await staff("GET", `/api/wallets/${c.id}`)).json().history;
  assert.equal(h.length, 2);
  assert.match(h[1].description, /Bank transfer 25 Nov/);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action LIKE 'wallet.%'")).rows[0].n, 2);
});

test("money owed: the Soji case — wallet money turned into a debt can't be spent; payments bring it down; customer sees it", async () => {
  const { db } = admin.ctx;
  const staff = await staffLogin();
  const readonly = await login(admin, "ada@royalman.ng");
  const me = await customer("owes@example.com");
  const { rows: [c] } = await db.query("SELECT id FROM customers WHERE email = 'owes@example.com'");
  const owed = (body) => staff("POST", `/api/wallets/${c.id}/owed`, body);

  // What was done by hand: ₦120,000 credited, ₦50,000 deducted → ₦70,000 sitting in the wallet as spendable money.
  await staff("POST", `/api/wallets/${c.id}/adjust`, { amountNaira: 120000, reason: "CAC registration" });
  await staff("POST", `/api/wallets/${c.id}/adjust`, { amountNaira: -50000, reason: "Paid cash" });

  assert.equal((await readonly("POST", `/api/wallets/${c.id}/owed`, { action: "owed", amountNaira: 1, reason: "test" })).statusCode, 403);
  assert.match((await owed({ action: "from_wallet", amountNaira: 80000, reason: "CAC balance" })).json().error, /only has ₦70,000/);
  assert.match((await owed({ action: "paid", amountNaira: 100, reason: "cash" })).json().error, /only owe ₦0/);
  assert.match((await owed({ action: "owed", amountNaira: 100, reason: "" })).json().error, /reason/);

  // The fix: move the ₦70,000 out of the wallet into money owed.
  const r = (await owed({ action: "from_wallet", amountNaira: 70000, reason: "CAC Ltd registration — balance due" })).json();
  assert.deepEqual(r, { owed: 7_000_000, balance: 0 });
  // Nothing to spend now: airtime from the wallet is refused.
  await db.query(`UPDATE settings SET value = '{"on_sale": true, "bill_fee_kobo": 10000}' WHERE key = 'vtu'`);
  assert.equal((await buy(me, { serviceId: "mtn", phone: "08031234567", amount: 500 })).statusCode, 402);

  // The customer sees what they owe, apart from the wallet.
  let w = (await me("GET", "/api/account/wallet")).json();
  assert.equal(w.balance, 0);
  assert.equal(w.owed, 7_000_000);
  assert.match(w.owedHistory[0].description, /CAC Ltd registration/);

  // Payments come in: part, then the rest; it can't go below zero.
  assert.equal((await owed({ action: "paid", amountNaira: 20000, reason: "Cash 24 Dec" })).json().owed, 5_000_000);
  assert.match((await owed({ action: "paid", amountNaira: 60000, reason: "too much" })).json().error, /only owe ₦50,000/);
  assert.equal((await owed({ action: "paid", amountNaira: 50000, reason: "Transfer 2 Jan" })).json().owed, 0);
  w = (await me("GET", "/api/account/wallet")).json();
  assert.equal(w.owed, 0);
  assert.equal(w.balance, 0, "payments of a debt never become wallet money");

  const list = (await staff("GET", "/api/wallets?q=owes@")).json();
  assert.equal(list.customers[0].owed, 0);
  const detail = (await staff("GET", `/api/wallets/${c.id}`)).json();
  assert.equal(detail.owedHistory.length, 3);
  assert.ok(detail.owedHistory.every((d) => d.by), "who recorded each change is kept");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action LIKE 'wallet.owed_%'")).rows[0].n, 3);
});
