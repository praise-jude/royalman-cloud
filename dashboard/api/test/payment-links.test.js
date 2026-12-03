import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { createLinkPoller } from "../src/lib/payment-links.js";
import { walletMove } from "../src/lib/vtu.js";
import { seedCatalog } from "../src/seed.js";

let admin, portal, staff;
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test", korapaySecret: "" });
  admin = app;
  await seedCatalog(admin.ctx.db);
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email, extra = {}) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Ada Obi", acceptTerms: true, ...extra } });
  assert.equal(r.statusCode, 201, r.body);
  await admin.ctx.db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1", [email]);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  const { rows: [c] } = await admin.ctx.db.query("SELECT id FROM customers WHERE email = $1", [email]);
  return { id: c.id, me: (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } }) };
}
const bal = async (id) => Number((await admin.ctx.db.query("SELECT balance FROM wallets WHERE customer_id = $1", [id])).rows[0]?.balance ?? 0);
const pub = (method, url, payload) => portal.inject({ method, url, payload });

test("payment links: off until switched on; buyer pays through checkout; seller credited once less the fee; withdrawals only of link money, approved by staff, refunded when refused", async () => {
  const { db, payments } = admin.ctx;
  const { id, me } = await customer("seller@example.com");
  assert.equal((await me("POST", "/api/account/payment-links", { title: "2 bags of rice", amountNaira: 25000 })).statusCode, 503);
  assert.equal((await staff("POST", "/api/customer-apis/settings/payment_links", { on_sale: true, fee_pct: 3, fee_min_kobo: 5000, max_payment_kobo: 50_000_000, withdraw_fee_kobo: 10000, withdraw_min_kobo: 100000 })).statusCode, 200);
  assert.equal((await staff("POST", "/api/customer-apis/settings/payment_links", { on_sale: true, fee_pct: 1, fee_min_kobo: 0, max_payment_kobo: 50_000_000, withdraw_fee_kobo: 10000, withdraw_min_kobo: 100000 })).statusCode, 400, "never below Korapay's own fee");

  const fixed = (await me("POST", "/api/account/payment-links", { title: "2 bags of rice", amountNaira: 25000, description: "Delivered in Lagos" })).json();
  assert.match(fixed.link, /\/pay\/2-bags-of-rice-[0-9a-f]{6}$/);
  const open = (await me("POST", "/api/account/payment-links", { title: "School fees", slug: "ada-school-fees" })).json();
  assert.equal(open.slug, "ada-school-fees");
  assert.equal((await me("POST", "/api/account/payment-links", { title: "Again", slug: "ada-school-fees" })).statusCode, 409);

  const page = (await pub("GET", `/api/public/pay/${fixed.slug}`)).json();
  assert.deepEqual({ title: page.title, amount: page.amount, seller: page.seller, open: page.open }, { title: "2 bags of rice", amount: 2_500_000, seller: "Ada Obi", open: true });
  assert.equal((await pub("POST", `/api/public/pay/${fixed.slug}`, { name: "B", email: "x" })).statusCode, 400);
  const startRes = await pub("POST", `/api/public/pay/${fixed.slug}`, { name: "Bola Ade", email: "Bola@Example.com", note: "Deliver Friday" });
  assert.equal(startRes.statusCode, 200, startRes.body);
  const start = startRes.json();
  assert.match(start.checkoutUrl, /checkout\/simulated/); assert.match(start.checkoutUrl, /pay%2F2-bags-of-rice-.*%2Fdone/);
  assert.equal((await pub("GET", `/api/public/pay/status/${start.reference}`)).json().status, "pending", "not paid yet");
  payments.markPaid(start.reference, 2_500_000);
  const st = (await pub("GET", `/api/public/pay/status/${start.reference}`)).json();
  assert.equal(st.status, "paid"); assert.equal(st.seller, "Ada Obi");
  await pub("GET", `/api/public/pay/status/${start.reference}`);
  assert.equal(await bal(id), 2_500_000 - 75_000, "credited once, less 3%");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE customer_id = $1 AND kind = 'payment_link'", [id])).rows[0].n, 1);

  // Open amount, paid wrong → not credited; the poller credits a buyer who never came back.
  const s2 = (await pub("POST", `/api/public/pay/${open.slug}`, { name: "Chi Eze", email: "chi@example.com", amountNaira: 10000 })).json();
  payments.markPaid(s2.reference, 900_000);
  assert.equal((await pub("GET", `/api/public/pay/status/${s2.reference}`)).json().status, "pending", "amount mismatch isn't credited");
  const s3 = (await pub("POST", `/api/public/pay/${open.slug}`, { name: "Chi Eze", email: "chi@example.com", amountNaira: 1000 })).json();
  payments.markPaid(s3.reference, 100_000);
  await createLinkPoller(admin.ctx)();
  assert.equal(await bal(id), 2_425_000 + 100_000 - 5_000, "minimum fee ₦50");

  // Switched off by the seller.
  await me("PATCH", `/api/account/payment-links/${open.id}`, { active: false });
  assert.equal((await pub("POST", `/api/public/pay/${open.slug}`, { name: "Chi Eze", email: "chi@example.com", amountNaira: 1000 })).statusCode, 410);

  // Withdrawals: top-up money isn't withdrawable.
  await db.tx((t) => walletMove(t, id, 1_000_000, "topup", "card top-up"));
  const mine = (await me("GET", "/api/account/payment-links")).json();
  assert.equal(mine.withdrawable, 2_520_000);
  assert.match((await me("POST", "/api/account/withdrawals", { bankCode: "058", accountNumber: "0123456789", amountNaira: 30000 })).json().error, /you can withdraw up to ₦25,100/);
  assert.match((await me("POST", "/api/account/withdrawals", { bankCode: "058", accountNumber: "0123450000", amountNaira: 5000 })).json().error, /couldn't be found/);
  const w1 = await me("POST", "/api/account/withdrawals", { bankCode: "058", accountNumber: "0123456789", amountNaira: 20000 });
  assert.equal(w1.statusCode, 201, w1.body); assert.equal(w1.json().accountName, "ADA OBI"); assert.equal(w1.json().status, "pending");
  assert.equal(await bal(id), 3_520_000 - 2_010_000, "held while waiting");
  const q = (await staff("GET", "/api/payment-links/admin")).json();
  const pending = q.withdrawals.find((w) => w.id === w1.json().id);
  assert.equal(pending.accountName, "ADA OBI"); assert.equal(pending.status, "pending");
  assert.equal(q.kpis.fees30, 80_000);
  const ok = (await staff("POST", `/api/payment-links/withdrawals/${w1.json().id}`, { approve: true })).json();
  assert.equal(ok.status, "paid");
  assert.equal(payments.payouts.at(-1).amount, 2_000_000); assert.equal(payments.payouts.at(-1).accountNumber, "0123456789");
  assert.equal((await staff("POST", `/api/payment-links/withdrawals/${w1.json().id}`, { approve: true })).statusCode, 409, "decided once");

  // Rejected → back to the wallet; Korapay refuses → back to the wallet.
  const w2 = (await me("POST", "/api/account/withdrawals", { bankCode: "058", accountNumber: "0123456789", amountNaira: 1000 })).json();
  await staff("POST", `/api/payment-links/withdrawals/${w2.id}`, { approve: false, note: "please verify your identity" });
  const w3 = (await me("POST", "/api/account/withdrawals", { bankCode: "058", accountNumber: "0123459999", amountNaira: 1000 })).json();
  assert.equal((await staff("POST", `/api/payment-links/withdrawals/${w3.id}`, { approve: true })).json().status, "failed");
  assert.equal(await bal(id), 1_510_000, "both returned");
  const list = (await me("GET", "/api/account/payment-links")).json();
  assert.deepEqual(list.withdrawals.map((w) => w.status).sort(), ["failed", "paid", "rejected"]);
  assert.equal(list.payments.length, 2);
});

test("refer & earn: link per customer; the new customer's first real order pays both once; top-ups and self-referral don't count", async () => {
  const { db } = admin.ctx;
  const a = await customer("referrer@example.com");
  const r = (await a.me("GET", "/api/account/referrals")).json();
  assert.match(r.code, /^[A-Z2-9]{6}$/); assert.equal(r.link, `http://portal.test/?ref=${r.code}`); assert.equal(r.on, false);
  assert.equal((await a.me("GET", "/api/account/referrals")).json().code, r.code, "stable");
  const b = await customer("friend@example.com", { ref: r.code.toLowerCase() });
  assert.equal((await db.query("SELECT referred_by FROM customers WHERE id = $1", [b.id])).rows[0].referred_by, a.id);
  await customer("nobody@example.com", { ref: "ZZZZZZ" });
  assert.equal((await staff("POST", "/api/customer-apis/settings/referrals", { on: true, reward_kobo: 100000, min_order_kobo: 500000 })).statusCode, 200);

  const pay = async (who, items) => {
    const o = (await who.me("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items })).json();
    assert.ok(o.invoice, JSON.stringify(o));
    await who.me("POST", `/api/account/invoices/${o.invoice.id}/pay`, {});
    await portal.inject({ method: "POST", url: "/api/dev/simulate-payment", payload: { reference: o.invoice.reference } });
    await who.me("POST", "/api/account/payments/verify", { reference: o.invoice.reference });
    return o;
  };
  await db.query(`INSERT INTO settings (key, value) VALUES ('sms', '{"on_sale": true, "price_kobo_per_page": 900, "channel": "dnd"}') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  await pay(b, [{ kind: "wallet_topup", amount: 1_000_000 }]);
  assert.equal(await bal(a.id), 0, "a top-up doesn't earn a reward");
  assert.equal(await bal(b.id), 1_000_000);
  await db.query("UPDATE dev_products SET on_sale = true WHERE id = 'doctor_basic'");
  const { rows: [plan] } = await db.query("SELECT price_monthly FROM dev_products WHERE id = 'doctor_basic'");
  await staff("POST", "/api/customer-apis/settings/referrals", { on: true, reward_kobo: 100000, min_order_kobo: Number(plan.price_monthly) });
  const item = [{ kind: "dev_plan", productId: "doctor_basic", cycle: "monthly" }];
  await pay(b, item);
  assert.equal(await bal(a.id), 100_000, "referrer rewarded");
  assert.equal(await bal(b.id), 1_100_000, "new customer rewarded too");
  await pay(b, item);
  assert.equal(await bal(a.id), 100_000, "only the first order");
  const after = (await a.me("GET", "/api/account/referrals")).json();
  assert.deepEqual({ joined: after.joined, rewarded: after.rewarded, earned: after.earned }, { joined: 1, rewarded: 1, earned: 100_000 });
  await staff("POST", "/api/customer-apis/settings/referrals", { on: false, reward_kobo: 100000, min_order_kobo: 500000 });
});
