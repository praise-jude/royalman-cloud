import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { creditWallet } from "../src/lib/wallet.js";
import { walletMove } from "../src/lib/vtu.js";

let admin, staff, db;
before(async () => {
  ({ app: admin } = await makeApp());
  db = admin.ctx.db;
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await admin.close(); });

test("Money in: every source counted once (card, bank transfer before the fee, payment link, own invoice, credit by hand); spending and refunds aren't money in; filters, totals and CSV", async () => {
  const { rows: [c] } = await db.query("INSERT INTO customers (email, name) VALUES ('money@x.ng', 'Ngozi Money') RETURNING id");
  // Card: one invoice paid, with two payment events for the same reference (webhook + verify) — counted once.
  const { rows: [i] } = await db.query("INSERT INTO invoices (customer_id, amount_kobo, reference, number, status, paid_at) VALUES ($1, 250000, 'inv-money-1', 'INV-M1', 'paid', now()) RETURNING id", [c.id]);
  await db.query("INSERT INTO payments (invoice_id, provider, event, reference, amount_kobo, status, verified_at) VALUES ($1,'korapay','webhook:charge.success','ref-card-1',250000,'verified',now()), ($1,'korapay','verify','ref-card-1',250000,'verified',now())", [i.id]);
  await db.query("INSERT INTO payments (invoice_id, provider, event, reference, amount_kobo, status) VALUES ($1,'korapay','webhook:charge.failed','ref-card-2',99900,'received')", [i.id]);
  // Bank transfer of ₦1,000 with a ₦7.5 bank fee: the wallet gets ₦992.50, money in is ₦1,000.
  await creditWallet(db, c.id, 99250, "Bank transfer received from NGOZI MONEY · ₦1,000 less ₦7.5 bank fee", { transferRef: "korapay:KPY-T1", kind: "topup" });
  // Payment link: ₦5,000 paid by a buyer, ₦75 is ours.
  const { rows: [l] } = await db.query("INSERT INTO payment_links (customer_id, slug, title) VALUES ($1, 'money-shop', 'Shop') RETURNING id", [c.id]);
  await db.query("INSERT INTO payment_link_payments (link_id, customer_id, reference, amount, fee, payer_name, payer_email, status, paid_at) VALUES ($1,$2,'pl-money',500000,7500,'Bayo Buyer','b@x.ng','paid',now())", [l.id, c.id]);
  await db.query("INSERT INTO payment_link_payments (link_id, customer_id, reference, amount, fee, payer_name, payer_email) VALUES ($1,$2,'pl-unpaid',900000,100,'Nobody','n@x.ng')", [l.id, c.id]);
  // Own invoice marked paid; credit added by hand; and things that are not new money.
  await db.query("INSERT INTO owner_invoices (client_name, client_email, items, total, paid_at) VALUES ('Client Ltd','c@x.ng','[]',3000000, now())");
  await db.query("INSERT INTO owner_invoices (client_name, client_email, items, total) VALUES ('Unpaid Ltd','u@x.ng','[]',4000000)");
  await db.tx((t) => walletMove(t, c.id, 20000, "adjust", "Credit from Royalman: cash at hand"));
  await db.tx((t) => walletMove(t, c.id, -10000, "charge", "SMS"));
  await creditWallet(db, c.id, 5000, "Uptime refund", { kind: "credit" });

  const r = await staff("GET", "/api/money?q=");
  assert.equal(r.statusCode, 200, r.body);
  const m = r.json();
  const by = Object.fromEntries(m.bySource.map((b) => [b.source, b]));
  assert.equal(by.card.amount, 250000);
  assert.equal(by.card.count, 1, "two events for one payment = one payment");
  assert.equal(by.transfer.amount, 100000, "the full ₦1,000 sent, before the bank fee");
  assert.equal(by.paylink.amount, 500000);
  assert.equal(by.paylink.fee, 7500);
  assert.equal(by.invoice.amount, 3000000);
  assert.equal(by.manual.amount, 20000);
  assert.equal(m.total.amount, 250000 + 100000 + 500000 + 3000000 + 20000);
  assert.equal(m.total.count, 5, "failed payments, unpaid links/invoices, spending and refunds left out");
  const t = m.rows.find((x) => x.source === "transfer");
  assert.equal(t.payer, "NGOZI MONEY");
  assert.equal(t.reference, "KPY-T1");
  assert.equal(m.rows.find((x) => x.source === "manual").what, "cash at hand");
  assert.equal(m.summary.allTime, m.total.amount);
  assert.equal(m.summary.today, m.total.amount);
  assert.ok(m.summary.walletsHeld > 0);

  // Filters: by source, by search, and a period with nothing in it.
  assert.equal((await staff("GET", "/api/money?source=paylink")).json().total.amount, 500000);
  assert.equal((await staff("GET", "/api/money?q=bayo")).json().total.count, 1);
  assert.equal((await staff("GET", "/api/money?q=client%20ltd")).json().rows[0].what, "Invoice RDC-0001");
  assert.equal((await staff("GET", "/api/money?from=2020-01-01&to=2020-01-31")).json().total.count, 0);
  assert.equal((await staff("GET", "/api/money?limit=2")).json().rows.length, 2);

  const csv = await staff("GET", "/api/money.csv?source=transfer");
  assert.equal(csv.statusCode, 200);
  assert.match(csv.headers["content-type"], /text\/csv/);
  assert.match(csv.body, /Bank transfer,1000\.00,0\.00,Ngozi Money/);
  assert.equal(csv.body.trim().split("\r\n").length, 2, "header + one transfer");

  // Signed-out visitors get nothing.
  assert.equal((await admin.inject({ method: "GET", url: "/api/money" })).statusCode, 401);
});
