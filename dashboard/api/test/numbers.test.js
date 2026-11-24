import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";

let admin, portal, cfg;
const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const PUB_B64 = publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("base64");

before(async () => {
  ({ app: admin, cfg } = await makeApp({ serviceToken: "svc-test-token", portalUrl: "http://portal.test", korapaySecret: "" }));
  const pcfg = { ...cfg, service: "portal", portalUrl: "http://portal.test", providers: { ...cfg.providers, telnyx: { ...cfg.providers.telnyx, publicKey: PUB_B64 } } };
  const pctx = await createContext(pcfg, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp(pcfg, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Number Customer", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  await admin.ctx.db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1", [email]);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  return (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });
}
const order = (call, items) => call("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items });
async function pay(call, o) {
  await call("POST", `/api/account/invoices/${o.invoice.id}/pay`, {});
  await portal.inject({ method: "POST", url: "/api/dev/simulate-payment", payload: { reference: o.invoice.reference } });
  assert.equal((await call("POST", "/api/account/payments/verify", { reference: o.invoice.reference })).json().status, "paid");
}
function webhook(body, { sign = true, ts = Math.floor(Date.now() / 1000) } = {}) {
  const raw = JSON.stringify(body);
  const sig = crypto.sign(null, Buffer.from(`${ts}|${raw}`), privateKey).toString("base64");
  return portal.inject({ method: "POST", url: "/api/numbers/telnyx/webhook", payload: raw,
    headers: { "content-type": "application/json", "telnyx-timestamp": String(ts), "telnyx-signature-ed25519": sign ? sig : Buffer.alloc(64).toString("base64") } });
}
const sms = (to, text, id) => ({ data: { id, event_type: "message.received", payload: { id, from: { phone_number: "+14155550100" }, to: [{ phone_number: to }], text } } });

test("phone numbers: sold only when on; paid → number ordered; signed texts land in the inbox and by email; renew, pause, release", async () => {
  const { db } = admin.ctx;
  const me = await customer("num1@example.com");
  assert.deepEqual((await portal.inject({ method: "GET", url: "/api/numbers/products" })).json().products, []);
  assert.match((await order(me, [{ kind: "number", productId: "us-local" }])).json().error, /aren't on sale/);
  await db.query("UPDATE number_products SET on_sale = true WHERE id = 'us-local'");
  assert.equal((await portal.inject({ method: "GET", url: "/api/numbers/products" })).json().products[0].price, 500_000);
  assert.match((await order(me, [{ kind: "number", productId: "us-local", areaCode: "12" }])).json().error, /3 digits/);

  const o = (await order(me, [{ kind: "number", productId: "us-local", areaCode: "212", months: 3 }])).json();
  assert.equal(o.total, 1_500_000);
  await pay(me, o);
  await admin.ctx.numberSales.tick();
  let [n] = (await me("GET", "/api/account/numbers")).json().numbers;
  assert.equal(n.status, "active");
  assert.match(n.number, /^\+1212555\d{4}$/);
  assert.equal((await db.query("SELECT status FROM order_items WHERE id = (SELECT order_item_id FROM phone_numbers WHERE id = $1)", [n.id])).rows[0].status, "done");

  // Texts: only correctly signed webhooks count; each message once; emailed.
  assert.equal((await webhook(sms(n.number, "hi", "m1"), { sign: false })).statusCode, 401);
  assert.equal((await webhook(sms(n.number, "old", "m0"), { ts: Math.floor(Date.now() / 1000) - 3600 })).statusCode, 401, "replayed old events refused");
  assert.equal((await webhook(sms(n.number, "Your code is 123456", "m1"))).statusCode, 200);
  await webhook(sms(n.number, "Your code is 123456", "m1"));
  const texts = (await me("GET", `/api/account/numbers/${n.id}/texts`)).json().texts;
  assert.equal(texts.length, 1);
  assert.equal(texts[0].body, "Your code is 123456");
  assert.equal((await db.query("SELECT count(*)::int AS c FROM notifications WHERE kind = 'number_sms'")).rows[0].c, 1);
  assert.equal((await me("PATCH", `/api/account/numbers/${n.id}`, { emailSms: false })).statusCode, 200);
  await webhook(sms(n.number, "second", "m2"));
  assert.equal((await db.query("SELECT count(*)::int AS c FROM notifications WHERE kind = 'number_sms'")).rows[0].c, 1, "email off");

  // Someone else sees nothing.
  const other = await customer("num2@example.com");
  assert.equal((await other("GET", `/api/account/numbers/${n.id}/texts`)).statusCode, 404);
  assert.match((await order(other, [{ kind: "number", renewOf: n.id }])).json().error, /your own/);

  // Unpaid: paused after the grace (texts dropped), back on after renewing (even off sale), released 14 days on.
  await db.query("UPDATE phone_numbers SET paid_until = now() - interval '4 days' WHERE id = $1", [n.id]);
  await admin.ctx.numberSales.tick();
  assert.equal((await me("GET", "/api/account/numbers")).json().numbers[0].status, "suspended");
  await webhook(sms(n.number, "while paused", "m3"));
  assert.equal((await me("GET", `/api/account/numbers/${n.id}/texts`)).json().texts.length, 2);
  await db.query("UPDATE number_products SET on_sale = false");
  const r = (await order(me, [{ kind: "number", renewOf: n.id }])).json();
  await pay(me, r);
  await admin.ctx.numberSales.tick();
  assert.equal((await me("GET", "/api/account/numbers")).json().numbers[0].status, "active");

  await db.query("UPDATE phone_numbers SET status = 'suspended', paid_until = now() - interval '18 days', suspended_at = now() - interval '15 days' WHERE id = $1", [n.id]);
  await admin.ctx.numberSales.tick();
  assert.deepEqual((await me("GET", "/api/account/numbers")).json().numbers, []);
  assert.equal((await db.query("SELECT status FROM phone_numbers WHERE id = $1", [n.id])).rows[0].status, "released");
});
