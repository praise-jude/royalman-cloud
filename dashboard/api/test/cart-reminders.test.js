import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { sweepCustomerEmails } from "../src/lib/customer-emails.js";
import { WA_KINDS } from "../src/lib/whatsapp.js";

let admin, portal, staff;
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test" });
  admin = app;
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email, verified = true) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Chika Obi", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  await admin.ctx.db.query(`UPDATE customers SET email_verified_at = ${verified ? "now()" : "NULL"} WHERE email = $1`, [email]);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  const { rows: [c] } = await admin.ctx.db.query("SELECT id FROM customers WHERE email = $1", [email]);
  return { id: c.id, me: (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } }) };
}
const cartMail = async (id) => (await admin.ctx.db.query("SELECT subject, body FROM notifications WHERE customer_id = $1 AND kind = 'cart_left'", [id])).rows;
const ITEMS = [{ kind: "domain_register", domain: "chikafoods.com.ng", years: 1, label: "chikafoods.com.ng" }, { kind: "hosting", planId: "starter", cycle: "annual", label: "Starter hosting" }];

test("a cart left for an hour gets one reminder; checking out, changing it or an order stops repeats; it follows the customer to another device", async () => {
  const { db } = admin.ctx;
  const chika = await customer("chika@example.com");
  assert.equal((await portal.inject({ method: "PUT", url: "/api/account/cart", payload: { items: ITEMS } })).statusCode, 401, "signed-in only");
  assert.equal((await chika.me("PUT", "/api/account/cart", { items: ITEMS, estimate: 3_500_000 })).statusCode, 200);
  assert.deepEqual((await chika.me("GET", "/api/account/cart")).json().items.map((i) => i.label), ["chikafoods.com.ng", "Starter hosting"], "another device gets the cart");

  await sweepCustomerEmails(admin.ctx);
  assert.equal((await cartMail(chika.id)).length, 0, "not before an hour");
  await db.query("UPDATE saved_carts SET updated_at = now() - interval '90 minutes' WHERE customer_id = $1", [chika.id]);
  // Saving the same cart again (a reload) doesn't start the hour again.
  await chika.me("PUT", "/api/account/cart", { items: ITEMS, estimate: 3_500_000 });
  await sweepCustomerEmails(admin.ctx); await sweepCustomerEmails(admin.ctx);
  const m = await cartMail(chika.id);
  assert.equal(m.length, 1, "once");
  assert.equal(m[0].subject, "You left something in your cart");
  assert.match(m[0].body, /chikafoods\.com\.ng/); assert.match(m[0].body, /Starter hosting/); assert.match(m[0].body, /₦35,000/); assert.match(m[0].body, /http:\/\/portal\.test\/cart/);
  assert.ok(!WA_KINDS.includes("cart_left"), "not sent on WhatsApp (Meta treats cart reminders as marketing)");

  // Changes the cart and leaves again: no second email within 3 days.
  await chika.me("PUT", "/api/account/cart", { items: ITEMS.slice(0, 1), estimate: 1_000_000 });
  await db.query("UPDATE saved_carts SET updated_at = now() - interval '2 hours' WHERE customer_id = $1", [chika.id]);
  await sweepCustomerEmails(admin.ctx);
  assert.equal((await cartMail(chika.id)).length, 1, "at most one every 3 days");

  // Admin Follow-ups lists it with a ready WhatsApp message (when there's a phone), then "Done" hides it.
  await db.query("UPDATE customers SET phone = '0803 111 2222' WHERE id = $1", [chika.id]);
  let f = (await staff("GET", "/api/followups")).json();
  const row = f.cart.find((x) => x.id === chika.id);
  assert.ok(row); assert.match(row.whatsapp, /^https:\/\/wa\.me\/2348031112222\?text=.*cart/);
  assert.equal((await staff("POST", `/api/followups/${chika.id}/done`, { kind: "cart" })).statusCode, 200);
  f = (await staff("GET", "/api/followups")).json();
  assert.ok(!f.cart.some((x) => x.id === chika.id));

  // Emptying the cart removes it.
  await chika.me("PUT", "/api/account/cart", { items: [] });
  assert.deepEqual((await chika.me("GET", "/api/account/cart")).json().items, []);

  // An order placed after the cart was saved: no cart reminder (the unpaid-order reminder takes over).
  const ngozi = await customer("ngozi@example.com");
  await ngozi.me("PUT", "/api/account/cart", { items: ITEMS });
  await db.query("UPDATE saved_carts SET updated_at = now() - interval '2 hours' WHERE customer_id = $1", [ngozi.id]);
  await db.query("INSERT INTO orders (number, customer_id, status, subtotal, total, idempotency_key, created_at) VALUES ('RC-C1', $1, 'pending_payment', 100, 100, 'RC-C1', now() - interval '1 hour')", [ngozi.id]);
  await sweepCustomerEmails(admin.ctx);
  assert.equal((await cartMail(ngozi.id)).length, 0);

  // Unconfirmed email: nothing.
  const emeka = await customer("emeka@example.com", false);
  await emeka.me("PUT", "/api/account/cart", { items: ITEMS });
  await db.query("UPDATE saved_carts SET updated_at = now() - interval '2 hours' WHERE customer_id = $1", [emeka.id]);
  await sweepCustomerEmails(admin.ctx);
  assert.equal((await cartMail(emeka.id)).length, 0);

  // Junk is refused.
  assert.equal((await chika.me("PUT", "/api/account/cart", { items: "x" })).statusCode, 400);
  assert.equal((await chika.me("PUT", "/api/account/cart", { items: Array.from({ length: 25 }, () => ITEMS[0]) })).statusCode, 400);
});
