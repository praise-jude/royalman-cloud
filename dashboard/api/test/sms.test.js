import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { pages, quietUntil, readNumbers, senderProblem } from "../src/lib/sms.js";
import { walletMove } from "../src/lib/vtu.js";

let admin, portal;
let clock = new Date("2026-12-02T10:00:00Z"); // 11am Lagos — daytime unless a test moves it
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test", korapaySecret: "" });
  admin = app;
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  pctx.smsProvider = admin.ctx.smsProvider;
  pctx.now = () => clock;
  admin.ctx.now = () => clock;
  pctx.checkScan = async (domain, full) => { // the Website check API's scanner, faked (no network in tests)
    if (domain.startsWith("down")) throw new Error("unreachable");
    return { status: "up", health: 80, responseMs: 120, facts: { ssl: { validTo: "2027-01-01", daysLeft: 30, issuer: "R3" } }, issues: full ? [{ code: "no_sitemap", severity: "low", title: "No sitemap" }] : [] };
  };
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });

test("sms helpers: pages, numbers, sender names", () => {
  assert.equal(pages("a".repeat(160)), 1);
  assert.equal(pages("a".repeat(161)), 2);
  assert.equal(pages("Hi 😀"), 1);
  assert.equal(pages("😀".repeat(71)), 2);
  const r = readNumbers("08031234567, +2348031234567\n0805 000 1111 ; 12345 07012345678");
  assert.deepEqual(r.numbers, ["2348031234567", "2348050001111", "2347012345678"]);
  assert.equal(r.invalid, 1);
  assert.equal(senderProblem("MySchool"), null);
  assert.match(senderProblem("GTBank Ng"), /another organisation/);
  assert.match(senderProblem("ab"), /3 to 11/);
});

test("bulk sms: sender approval, quote, charge, refund what fails, no double send", async () => {
  const { db } = admin.ctx;
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "sms1@example.com", password: "correct-horse-battery", name: "Grace School", acceptTerms: true } });
  await db.query("UPDATE customers SET email_verified_at = now() WHERE email = 'sms1@example.com'");
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  const me = (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });

  assert.equal((await me("POST", "/api/account/sms/senders", { senderId: "GraceSch", usecase: "Fees reminders and school news to parents" })).statusCode, 503);
  await db.query(`UPDATE settings SET value = '{"on_sale": true, "price_kobo_per_page": 500, "channel": "dnd"}' WHERE key = 'sms'`);
  assert.equal((await me("POST", "/api/account/sms/senders", { senderId: "GraceSch", usecase: "Fees reminders and school news to parents" })).statusCode, 201);
  const send = (body, key = crypto.randomUUID()) => me("POST", "/api/account/sms/send", { idempotencyKey: key, ...body });
  assert.match((await send({ sender: "GraceSch", message: "Hello", numbers: "08031234567" })).json().error, /approved/);
  await admin.ctx.automation.tick();
  assert.equal((await me("GET", "/api/account/sms")).json().senders[0].status, "approved");

  // Wallet: top up ₦1,000 (no wallet yet — SMS on sale opens it).
  const top = (await me("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items: [{ kind: "wallet_topup", amount: 100_000 }] })).json();
  await me("POST", `/api/account/invoices/${top.invoice.id}/pay`, {});
  await portal.inject({ method: "POST", url: "/api/dev/simulate-payment", payload: { reference: top.invoice.reference } });
  await me("POST", "/api/account/payments/verify", { reference: top.invoice.reference });

  const msg = "Dear parent, school resumes on Monday 8am. Fees are due. - Grace School";
  const numbers = ["08031234567", "08051234567", "abc"].join("\n");
  const q = (await me("POST", "/api/account/sms/quote", { message: msg, numbers })).json();
  assert.deepEqual(q, { recipients: 2, invalid: 1, pages: 1, cost: 1000 });
  const s1 = (await send({ sender: "GraceSch", message: msg, numbers }, "camp-0001")).json();
  assert.equal(s1.sent, 2);
  assert.equal(s1.balance, 99_000);
  assert.equal((await send({ sender: "GraceSch", message: msg, numbers }, "camp-0001")).json().balance, 99_000, "a retry doesn't send or charge again");
  assert.equal(admin.ctx.smsProvider.sent.length, 1);

  // A refused batch is refunded.
  const many = Array.from({ length: 150 }, (_, i) => `0803${String(1000001 + i)}`);
  many[120] = "08030000000";
  const s2 = (await send({ sender: "GraceSch", message: msg, numbers: many.join(",") })).json();
  assert.equal(s2.sent, 100);
  assert.equal(s2.failed, 50);
  assert.equal(s2.status, "partial");
  assert.equal(s2.balance, 99_000 - 150 * 500 + 50 * 500);
  assert.equal((await send({ sender: "GraceSch", message: msg, numbers: Array.from({ length: 300 }, (_, i) => `0803${String(2000001 + i)}`).join(",") })).statusCode, 402, "not enough in the wallet");
});

test("SMS API and Website check API: sandbox for test keys, closed until on sale, charged per use, refunded when a check can't run", async () => {
  const { db } = admin.ctx;
  await db.query("UPDATE dev_products SET on_sale = false WHERE id = 'domain_api'");
  await db.query(`UPDATE settings SET value = '{"on_sale": false, "price_kobo_per_page": 500, "channel": "dnd"}' WHERE key = 'sms'`);
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "smsapi@example.com", password: "correct-horse-battery", name: "Dev Shop", acceptTerms: true } });
  await db.query("UPDATE customers SET email_verified_at = now() WHERE email = 'smsapi@example.com'");
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  const me = (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });
  const call = (key, method, url, payload, headers = {}) => portal.inject({ method, url, payload, headers: { authorization: `Bearer ${key}`, ...headers } });
  const { rows: [c] } = await db.query("SELECT id FROM customers WHERE email = 'smsapi@example.com'");

  // Nothing on sale: no keys. The check API on sale alone opens them.
  assert.match((await me("POST", "/api/account/api-keys", { name: "App" })).json().error, /isn't open/);
  await db.query(`INSERT INTO settings (key, value) VALUES ('check_api', '{"on_sale": true, "price_full_kobo": 5000, "price_quick_kobo": 1000}') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  const test = (await me("POST", "/api/account/api-keys", { name: "Dev", mode: "test" })).json().key;
  const live = (await me("POST", "/api/account/api-keys", { name: "Live" })).json().key;
  assert.match(live, /^rc_live_/);

  // SMS sandbox works while SMS is off; nothing is sent and the real wallet isn't touched.
  const sentBefore = admin.ctx.smsProvider.sent.length;
  assert.equal((await call(test, "POST", "/api/v1/sms", { to: ["08031234567"], from: "Other", message: "Hi" })).statusCode, 400);
  const sb = await call(test, "POST", "/api/v1/sms", { to: ["08031234567", "08051234567"], from: "TestSender", message: "Your code is 1234" }, { "idempotency-key": "sbx-sms-01" });
  assert.equal(sb.statusCode, 201, sb.body);
  assert.equal(sb.json().wallet.balance, 100_000_000 - 1000);
  assert.equal(admin.ctx.smsProvider.sent.length, sentBefore);
  assert.deepEqual((await call(live, "POST", "/api/v1/sms/quote", { to: "08031234567, 0805", message: "a".repeat(161) })).json(), { recipients: 1, invalid: 1, pages: 2, cost: 1000, currency: "NGN", unit: "kobo" });
  assert.equal((await call(live, "POST", "/api/v1/sms", { to: ["08031234567"], from: "DevShop", message: "Hi" }, { "idempotency-key": "live-sms-01" })).statusCode, 503);

  // Live SMS: approved sender, Idempotency-Key, paid from the wallet once.
  await db.query(`UPDATE settings SET value = '{"on_sale": true, "price_kobo_per_page": 500, "channel": "dnd"}' WHERE key = 'sms'`);
  await db.query("INSERT INTO sms_senders (customer_id, sender_id, usecase, status) VALUES ($1, 'DevShop', 'Order updates', 'approved')", [c.id]);
  await db.tx((t) => walletMove(t, c.id, 100_000, "adjust", "test credit"));
  assert.deepEqual((await call(live, "GET", "/api/v1/sms/senders")).json().senders.filter((x) => x === "DevShop"), ["DevShop"]);
  assert.equal((await call(live, "POST", "/api/v1/sms", { to: ["08031234567"], from: "NotMine", message: "Hi" }, { "idempotency-key": "live-sms-01" })).statusCode, 400);
  assert.match((await call(live, "POST", "/api/v1/sms", { to: ["08031234567"], from: "DevShop", message: "Hi" })).json().error, /Idempotency-Key/);
  const s1 = await call(live, "POST", "/api/v1/sms", { to: ["08031234567"], from: "DevShop", message: "Your order has shipped" }, { "idempotency-key": "live-sms-01" });
  assert.equal(s1.statusCode, 201, s1.body);
  assert.equal(s1.json().sent, 1);
  assert.equal(s1.json().wallet.balance, 99_500);
  assert.equal((await call(live, "POST", "/api/v1/sms", { to: ["08031234567"], from: "DevShop", message: "Your order has shipped" }, { "idempotency-key": "live-sms-01" })).json().wallet.balance, 99_500, "a retry isn't sent or charged again");
  assert.equal(admin.ctx.smsProvider.sent.length, sentBefore + 1);
  assert.equal((await call(live, "GET", `/api/v1/sms/${s1.json().id}`)).json().status, "sent");

  // Website checks: sandbox from the test balance, live from the wallet, refunded when it can't run.
  assert.deepEqual((await call(live, "GET", "/api/v1/checks/prices")).json(), { full: 5000, quick: 1000, currency: "NGN", unit: "kobo" });
  assert.equal((await call(live, "POST", "/api/v1/checks", { domain: "not a domain" })).statusCode, 400);
  const sc = (await call(test, "POST", "/api/v1/checks", { domain: "https://Example.com/page", type: "quick" })).json();
  assert.equal(sc.domain, "example.com");
  assert.equal(sc.sandbox, true);
  assert.equal(sc.wallet.balance, 100_000_000 - 1000 - 1000);
  const full = (await call(live, "POST", "/api/v1/checks", { domain: "example.com" })).json();
  assert.equal(full.health, 80);
  assert.equal(full.issues[0].code, "no_sitemap");
  assert.equal(full.ssl.daysLeft, 30);
  assert.equal(full.wallet.balance, 94_500);
  const failed = await call(live, "POST", "/api/v1/checks", { domain: "down.example.com", type: "quick" });
  assert.equal(failed.statusCode, 424);
  assert.match(failed.json().error, /weren't charged/);
  assert.equal((await call(live, "GET", "/api/v1/wallet")).json().balance, 94_500);

  // Switched off: live refused, sandbox still works.
  await db.query(`UPDATE settings SET value = value || '{"on_sale": false}' WHERE key = 'check_api'`);
  assert.equal((await call(live, "POST", "/api/v1/checks", { domain: "example.com" })).statusCode, 503);
  assert.equal((await call(test, "POST", "/api/v1/checks", { domain: "example.com" })).statusCode, 200);
});

test("quiet hours: bulk SMS 8pm–8am waits for 8am, charged only when sent, can be cancelled; single messages go at once", async () => {
  assert.equal(quietUntil(new Date("2026-12-02T10:00:00Z")), null);
  assert.equal(quietUntil(new Date("2026-12-02T19:30:00Z")).toISOString(), "2026-12-03T07:00:00.000Z"); // 8:30pm Lagos → 8am tomorrow
  assert.equal(quietUntil(new Date("2026-12-02T05:00:00Z")).toISOString(), "2026-12-02T07:00:00.000Z"); // 6am Lagos → 8am today
  assert.equal(quietUntil(new Date("2026-12-02T23:30:00Z")).toISOString(), "2026-12-03T07:00:00.000Z"); // 00:30 Lagos

  const { db } = admin.ctx;
  await db.query(`UPDATE settings SET value = '{"on_sale": true, "price_kobo_per_page": 900, "channel": "dnd"}' WHERE key = 'sms'`);
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "night@example.com", password: "correct-horse-battery", name: "Night Shop", acceptTerms: true } });
  await db.query("UPDATE customers SET email_verified_at = now() WHERE email = 'night@example.com'");
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  const me = (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });
  const { rows: [c] } = await db.query("SELECT id FROM customers WHERE email = 'night@example.com'");
  await db.query("INSERT INTO sms_senders (customer_id, sender_id, usecase, status) VALUES ($1, 'NightShop', 'Promos', 'approved')", [c.id]);
  await db.tx((t) => walletMove(t, c.id, 10_000, "adjust", "test credit"));
  const bal = async () => Number((await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [c.id])).rows[0].balance);
  const sentBefore = admin.ctx.smsProvider.sent.length;
  clock = new Date("2026-12-02T20:30:00Z"); // 9:30pm Lagos
  try {
    const send = (numbers, key) => me("POST", "/api/account/sms/send", { idempotencyKey: key, sender: "NightShop", message: "Sale tomorrow!", numbers });
    assert.equal((await send("08031234567,08051234567,08061234567,08071234567,08081234567,08091234567,08011234567,08021234567,08041234567,08101234567,08111234567,08121234567", "night-big-01")).statusCode, 402, "can't schedule more than the wallet holds");
    const a = (await send("08031234567,08051234567", "night-0001")).json();
    assert.equal(a.status, "scheduled");
    assert.equal(a.sendAt, "2026-12-03T07:00:00.000Z");
    assert.equal(await bal(), 10_000, "nothing charged yet");
    const b = (await send("08031234567,08061234567", "night-0002")).json();
    const one = (await send("08031234567", "night-0003")).json(); // a single message (e.g. a code) goes now
    assert.equal(one.status, "sent");
    assert.equal(await bal(), 9_100);
    const { rows: [bid] } = await db.query("SELECT id FROM sms_campaigns WHERE idem_key = 'night-0002'");
    assert.ok((await me("POST", `/api/account/sms/${bid.id}/cancel`, {})).json().ok);
    assert.equal((await me("POST", `/api/account/sms/${bid.id}/cancel`, {})).statusCode, 409);

    await admin.ctx.automation.tick(); // still night: nothing goes
    assert.equal(admin.ctx.smsProvider.sent.length, sentBefore + 1);
    clock = new Date("2026-12-03T07:05:00Z"); // 8:05am Lagos
    await db.query("UPDATE sms_campaigns SET send_at = now() - interval '1 minute' WHERE idem_key = 'night-0001'");
    await admin.ctx.automation.tick();
    const list = (await me("GET", "/api/account/sms")).json().campaigns;
    assert.equal(list.find((x) => x.sendAt && x.status === "sent").recipients, 2);
    assert.equal(list.filter((x) => x.status === "cancelled").length, 1);
    assert.equal(await bal(), 9_100 - 1_800, "charged at 8am");
    assert.equal(admin.ctx.smsProvider.sent.length, sentBefore + 2);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM sms_campaigns WHERE customer_id = $1 AND numbers IS NOT NULL", [c.id])).rows[0].n, 0, "numbers aren't kept after sending");
  } finally { clock = new Date("2026-12-02T10:00:00Z"); }
});

test("Termii credit: read for the admin overview, alerted once when low, reset after a top-up", async () => {
  const { createSmsBalanceAlert } = await import("../src/lib/sms.js");
  const { db } = admin.ctx;
  const sent = [];
  const ctx = { ...admin.ctx, automation: { notify: async (t) => sent.push(t) } };
  await db.query(`UPDATE settings SET value = value || '{"on_sale": true}' WHERE key = 'sms'`);
  const p = admin.ctx.smsProvider;
  const check = createSmsBalanceAlert(ctx);
  p.credit = 300; await check(); await check();
  assert.equal(sent.length, 1, "one alert per level");
  assert.match(sent[0], /₦300/);
  assert.equal((await db.query("SELECT value FROM settings WHERE key = 'sms_balance'")).rows[0].value.alerted, "critical");
  p.credit = 9000; await check();
  assert.equal((await db.query("SELECT value FROM settings WHERE key = 'sms_balance'")).rows[0].value.alerted, "ok");
  p.credit = 1500; await check();
  assert.equal(sent.length, 2);
  // Alerted even while SMS sales are closed (the owner watches every supplier balance on Telegram).
  p.credit = 9000; await check();
  await db.query(`UPDATE settings SET value = value || '{"on_sale": false}' WHERE key = 'sms'`);
  p.credit = 1200; await check();
  assert.equal(sent.length, 3, "low balance alerted with SMS sales off");
  assert.match(sent[2], /₦1,200/);
  await db.query(`UPDATE settings SET value = value || '{"on_sale": true}' WHERE key = 'sms'`);
  p.credit = 5000;
  const r = await admin.inject({ method: "GET", url: "/api/supplier-balances" });
  assert.ok([200, 401, 403].includes(r.statusCode));
});
