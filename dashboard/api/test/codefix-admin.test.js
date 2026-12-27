import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { createContext } from "../src/context.js";
import { buildPortalApp } from "../src/portal/app.js";
import { codefixWeekly, maskEmail, sendCodefixWeekly, weekOf } from "../src/lib/codefix-report.js";

let admin, portal, owner, dev, db, lastOpts = {};
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test" });
  admin = app; db = admin.ctx.db;
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  pctx.codefixAI = { provider: "test", configured: true, maxChars: 50_000, has: { claude: true, gemini: true, groq: false }, run: async (mode, messages, onText, opts = {}) => (lastOpts = opts, "=== PROBLEM ===\nA semicolon is missing.\n=== FILE: a.js ===\nlet a = 1;\n=== CONFIDENCE ===\nhigh: clear") };
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  owner = await login(admin, "praise@royalman.ng");
  dev = await login(admin, "tobi@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Ngozi Obi", acceptTerms: true } });
  const cookie = `rc_customer=${r.cookies.find((c) => c.name === "rc_customer").value}`;
  const { rows: [c] } = await db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1 RETURNING id", [email]);
  return { id: c.id, me: (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie } }) };
}

test("Admin → CodeFix: usage, top users, money and per-account controls (extra tokens, Unlimited, switched off)", async () => {
  await db.query("INSERT INTO settings (key, value) VALUES ('codefix', '{\"on_sale\": true, \"free_daily\": 5, \"hosting_daily\": 15, \"free_tokens\": 1000, \"gift_tokens\": 0}') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value");
  const n = await customer("ngozi@example.ng");
  assert.equal((await n.me("POST", "/api/account/codefix", { files: [{ path: "a.js", code: "let a = 1" }], error: "x" })).statusCode, 200);
  assert.equal((await dev("GET", "/api/codefix-admin")).statusCode, 403, "customer details are for admins only");
  const o = (await owner("GET", "/api/codefix-admin")).json();
  assert.equal(o.today.repairs, 1); assert.ok(o.today.tokens > 0); assert.equal(o.today.people, 1);
  assert.equal(o.byDay.at(-1).repairs, 1);
  assert.deepEqual(o.doors, [{ source: "web", chats: 1 }]);
  assert.equal(o.top[0].email, "ngozi@example.ng"); assert.equal(o.top[0].plan, "Free");
  assert.deepEqual(o.plans.map((p) => p.id), ["codefix_student", "codefix_pro"]);
  assert.equal(o.plans[1].limits.tokens, 2_000_000, "Pro's token allowance is set by the migration");
  assert.equal(typeof o.money.aiUsd, "number");
  const found = (await owner("GET", "/api/codefix-admin/customers?q=ngozi")).json().customers;
  assert.equal(found.length, 1); assert.equal(found[0].plan.name, "Free"); assert.equal(found[0].plan.tokens, 1000); assert.equal(found[0].today.repairs, 1);
  // Extra tokens: an account out of today's tokens can carry on.
  await db.query("UPDATE codefix_uses SET tokens = 1000 WHERE customer_id = $1", [n.id]);
  assert.equal((await n.me("POST", "/api/account/codefix", { files: [{ path: "a.js", code: "let a = 1" }] })).statusCode, 429);
  assert.equal((await dev("POST", `/api/codefix-admin/customers/${n.id}`, { addTokens: 5000 })).statusCode, 403);
  const add = await owner("POST", `/api/codefix-admin/customers/${n.id}`, { addTokens: 5000 });
  assert.equal(add.statusCode, 200, add.body); assert.equal(add.json().bonus, 5000);
  assert.equal((await n.me("POST", "/api/account/codefix", { files: [{ path: "a.js", code: "let a = 1" }] })).statusCode, 200);
  assert.equal((await owner("POST", `/api/codefix-admin/customers/${n.id}`, { addTokens: -999_999 })).json().bonus, 0, "never below 0");
  // Switched off for abuse: refused on every door, then back on.
  assert.equal((await owner("POST", `/api/codefix-admin/customers/${n.id}`, { blocked: true })).json().blocked, true);
  const off = await n.me("POST", "/api/account/codefix", { files: [{ path: "a.js", code: "let a = 1" }] });
  assert.equal(off.statusCode, 403); assert.match(off.json().error, /switched off for this account/);
  await owner("POST", `/api/codefix-admin/customers/${n.id}`, { blocked: false, unlimited: true });
  const u = (await owner("GET", "/api/codefix-admin/customers?q=ngozi@")).json().customers[0];
  assert.equal(u.plan.name, "Unlimited"); assert.equal(u.plan.tokens, null); assert.equal(u.blocked, false);
  assert.equal((await n.me("POST", "/api/account/codefix", { files: [{ path: "a.js", code: "let a = 1" }] })).statusCode, 200);
  assert.equal((await owner("POST", `/api/codefix-admin/customers/${n.id}`, {})).statusCode, 400);
  assert.equal((await owner("POST", "/api/codefix-admin/customers/00000000-0000-0000-0000-000000000000", { blocked: true })).statusCode, 404);
  const log = await db.query("SELECT action FROM audit_log WHERE action = 'codefix.customer'");
  assert.ok(log.rows.length >= 4, "every change is in the audit log");
});

test("Admin → CodeFix: choose which AI each plan uses (best = Claude first, free = free AIs only)", async () => {
  admin.ctx.codefixAI = { has: { claude: true, gemini: true, groq: false } };
  const o = (await owner("GET", "/api/codefix-admin")).json();
  assert.deepEqual(o.ai.choice, { free: "free", hosting: "free", student: "free", pro: "best", unlimited: "best" }, "today's behaviour is the default");
  assert.deepEqual(o.ai.has, { claude: true, gemini: true, groq: false }, "the page shows which AIs are set up");
  const k = await customer("amaka@example.ng");
  const ask = () => k.me("POST", "/api/account/codefix", { files: [{ path: "a.js", code: "let a = 1" }], error: "x" });
  await db.query("UPDATE customers SET unlimited = true WHERE id = $1", [k.id]);
  assert.equal((await ask()).statusCode, 200); assert.equal(lastOpts.strong, true, "Unlimited gets the best AI by default");
  assert.equal((await dev("POST", "/api/codefix-admin/ai", { ...o.ai.choice, unlimited: "free" })).statusCode, 403, "admins only");
  assert.equal((await owner("POST", "/api/codefix-admin/ai", { free: "free" })).statusCode, 400, "every plan must be chosen");
  assert.equal((await owner("POST", "/api/codefix-admin/ai", { ...o.ai.choice, unlimited: "free", free: "best" })).statusCode, 200);
  assert.equal((await ask()).statusCode, 200); assert.equal(lastOpts.strong, false, "now Unlimited uses the free AIs");
  await db.query("UPDATE customers SET unlimited = false WHERE id = $1", [k.id]);
  assert.equal((await ask()).statusCode, 200); assert.equal(lastOpts.strong, true, "and Free gets the best AI");
  const s = (await owner("GET", "/api/codefix-admin")).json().settings;
  assert.equal(s.free_daily, 5, "the other CodeFix settings are kept");
  const { rows: [a] } = await db.query("SELECT 1 FROM audit_log WHERE action = 'codefix.ai'");
  assert.ok(a, "the change is in the audit log");
});

test("CodeFix weekly report: last week's numbers to the team on Monday from 8 am Lagos, once", async () => {
  // Monday 8 June 2026, 09:00 Lagos (08:00 UTC): last week is Mon 1 to Sun 7 June.
  const mon = Date.UTC(2026, 5, 8, 8, 0);
  const w = weekOf(mon);
  assert.equal(w.key, "2026-06-01");
  assert.equal(w.from.toISOString(), "2026-05-31T23:00:00.000Z", "Monday midnight in Lagos");
  assert.equal(w.to.toISOString(), "2026-06-07T23:00:00.000Z");
  assert.equal(maskEmail("ngozi@example.ng"), "ng***@example.ng");
  const k = await customer("weekly@example.ng");
  await db.query("INSERT INTO codefix_uses (customer_id, tokens, repair, created_at) VALUES ($1, 4000, true, $2), ($1, 1000, false, $2), ($1, 9000, true, $3)",
    [k.id, new Date(Date.UTC(2026, 5, 3, 10)), new Date(Date.UTC(2026, 5, 8, 10))]);
  const r = await codefixWeekly(db, {}, mon);
  assert.equal(r.subject, "CodeFix last week: 1 repair, 1 person, ₦0 in");
  assert.match(r.body, /Week 2026-06-01 to 2026-06-07 \(Lagos\)/);
  assert.match(r.body, /AI tokens: 5k/, "only last week's uses count (not Monday's)");
  assert.match(r.body, /People: 1, of them 1 new/);
  assert.match(r.body, /we\*\*\*@example\.ng — 1 repair, 5k tokens/);
  assert.doesNotMatch(r.body, /weekly@example/, "emails are shortened");
  const ctx = { db, cfg: {} };
  assert.equal(await sendCodefixWeekly(ctx, Date.UTC(2026, 5, 8, 6, 0)), false, "not before 8 am Lagos");
  assert.equal(await sendCodefixWeekly(ctx, Date.UTC(2026, 5, 9, 9, 0)), false, "only on Mondays");
  assert.equal(await sendCodefixWeekly(ctx, mon), true);
  assert.equal(await sendCodefixWeekly(ctx, mon + 3600_000), false, "once a week");
  const { rows } = await db.query("SELECT channel, kind FROM notifications WHERE dedupe_key = 'codefix_weekly:2026-06-01'");
  assert.deepEqual(rows, [{ channel: "staff", kind: "codefix_weekly" }], "sent as a team alert (email and Telegram)");
});
