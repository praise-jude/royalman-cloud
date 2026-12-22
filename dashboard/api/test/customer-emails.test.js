import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "./helpers.js";
import { sendWelcome, sweepCustomerEmails } from "../src/lib/customer-emails.js";

let admin;
before(async () => { ({ app: admin } = await makeApp({ portalUrl: "http://portal.test" })); });
after(async () => { await admin.close(); });

const sent = async (kind) => (await admin.ctx.db.query("SELECT subject, body, customer_id FROM notifications WHERE kind = $1", [kind])).rows;

test("welcome, unpaid-order reminders and the review request go out once each, and only when they should", async () => {
  const { db } = admin.ctx;
  const mk = async (email) => (await db.query("INSERT INTO customers (email, name, password_hash, email_verified_at) VALUES ($1, 'Ada Obi', 'x', now()) RETURNING id", [email])).rows[0].id;
  const ada = await mk("ada-mail@example.com"), bola = await mk("bola-mail@example.com");

  await sendWelcome(admin.ctx, ada);
  await sendWelcome(admin.ctx, ada);
  const w = await sent("welcome");
  assert.equal(w.length, 1, "welcome is sent once");
  assert.match(w[0].body, /Hello Ada/);

  const order = async (num, cust, status, hoursAgo, paidDaysAgo = null) => {
    const { rows: [o] } = await db.query(
      `INSERT INTO orders (number, customer_id, status, subtotal, total, idempotency_key, created_at, paid_at)
       VALUES ($1, $2, $3, 1000000, 1000000, $1, now() - ($4 || ' hours')::interval, CASE WHEN $5::int IS NULL THEN NULL ELSE now() - ($5 || ' days')::interval END) RETURNING id`, [num, cust, status, String(hoursAgo), paidDaysAgo]);
    await db.query("INSERT INTO invoices (customer_id, order_id, number, amount_kobo, reference, status) VALUES ($1, $2, $3, 1000000, $3, $4)", [cust, o.id, `INV-${num}`, status === "pending_payment" ? "pending" : "paid"]);
    return o.id;
  };
  await order("RC-E1", bola, "pending_payment", 30);   // 30 hours old, unpaid: first reminder
  await order("RC-E2", bola, "pending_payment", 5);    // 5 hours old: the one-hour reminder
  await order("RC-E5", ada, "pending_payment", 0.5);   // half an hour: too fresh
  await order("RC-E3", bola, "pending_payment", 24 * 10); // too old
  await order("RC-E4", ada, "completed", 24 * 8, 8);   // first paid order 8 days ago: review request

  await sweepCustomerEmails(admin.ctx);
  await sweepCustomerEmails(admin.ctx);
  const u = await sent("order_unpaid");
  assert.equal(u.length, 1, "only the 30-hour-old unpaid order, once");
  assert.match(u[0].subject, /RC-E1/);
  const w1 = await sent("order_waiting");
  assert.equal(w1.length, 1, "the one-hour reminder, once");
  assert.match(w1[0].subject, /RC-E2/);
  assert.match(w1[0].body, /hasn't been paid|has not been paid/);
  const r = await sent("review_request");
  assert.equal(r.length, 1);
  assert.equal(r[0].customer_id, ada);

  // Later the same order is 4 days old: one more, final reminder; a customer who reviewed isn't asked.
  await db.query("UPDATE orders SET created_at = now() - interval '4 days' WHERE number = 'RC-E1'");
  await db.query("INSERT INTO reviews (customer_id, rating, body, display_name) VALUES ($1, 5, 'great', 'Ada O.')", [ada]);
  await db.query("DELETE FROM notifications WHERE kind = 'review_request'");
  await sweepCustomerEmails(admin.ctx);
  assert.equal((await sent("order_unpaid")).length, 2);
  assert.equal((await sent("review_request")).length, 0, "reviewed customers are left alone");
});

test("amounts to pay are always whole naira (Korapay refuses kobo)", async () => {
  const { topupFee, wholeNaira } = await import("../src/lib/billing.js");
  assert.equal(await topupFee(admin.ctx.db, 100_000), 1700, "₦1,000 top-up: ₦16.13 becomes ₦17");
  assert.equal(wholeNaira(1_234_501), 1_234_600);
  assert.equal(wholeNaira(1_200_000), 1_200_000);
});
