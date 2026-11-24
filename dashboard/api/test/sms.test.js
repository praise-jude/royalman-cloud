import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { pages, readNumbers, senderProblem } from "../src/lib/sms.js";

let admin, portal;
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test", korapaySecret: "" });
  admin = app;
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  pctx.smsProvider = admin.ctx.smsProvider;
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
