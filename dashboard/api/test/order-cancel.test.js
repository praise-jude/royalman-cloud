import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { payOrderFromWallet } from "../src/lib/wallet.js";

let admin, staff;
before(async () => {
  const { app } = await makeApp({ portalUrl: "http://portal.test" });
  admin = app;
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await admin.close(); });

test("cancel an unpaid order: invoice closed, can't be paid from the wallet; paid orders can't be cancelled; a late payment reopens it", async () => {
  const { db } = admin.ctx;
  const { rows: [c] } = await db.query("INSERT INTO customers (email, name, password_hash) VALUES ('late@example.com', 'Late', 'x') RETURNING id");
  const { rows: [o] } = await db.query("INSERT INTO orders (number, customer_id, subtotal, total, idempotency_key) VALUES ('RC-9001', $1, 1000000, 1000000, 'cancel-test') RETURNING id", [c.id]);
  await db.query("INSERT INTO invoices (customer_id, order_id, number, amount_kobo, reference) VALUES ($1, $2, 'INV-9001', 1000000, 'ref-cancel-test')", [c.id, o.id]);

  assert.equal((await staff("POST", `/api/billing/orders/${o.id}/cancel`, {})).statusCode, 200);
  const state = async () => (await db.query("SELECT o.status, i.status AS invoice FROM orders o JOIN invoices i ON i.order_id = o.id WHERE o.id = $1", [o.id])).rows[0];
  assert.deepEqual(await state(), { status: "cancelled", invoice: "cancelled" });
  assert.equal((await staff("POST", `/api/billing/orders/${o.id}/cancel`, {})).statusCode, 409);

  const { rows: [invoice] } = await db.query("SELECT * FROM invoices WHERE order_id = $1", [o.id]);
  await assert.rejects(payOrderFromWallet(admin.ctx, c.id, { id: o.id, number: "RC-9001", invoice }), /cancelled/);

  // The customer's bank transfer arrives anyway: the money is recorded and the order is live again.
  await admin.ctx.billing.confirmPayment({ reference: "ref-cancel-test", amount: 1000000, currency: "NGN", source: "webhook" });
  assert.equal((await state()).invoice, "paid");
  assert.notEqual((await state()).status, "cancelled");
  assert.equal((await staff("POST", `/api/billing/orders/${o.id}/cancel`, {})).statusCode, 409, "paid orders stay");
});
