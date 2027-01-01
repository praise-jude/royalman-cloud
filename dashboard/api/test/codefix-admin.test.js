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
  assert.equal((await n.me("POST", "/api/account/codefix", { files: [{ path: "a.js", code: "let a = 1" }] })).statusCode, 402);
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

test("Admin → CodeFix: choose which AI each plan uses (Fable, Opus or the free AIs)", async () => {
  admin.ctx.codefixAI = { has: { claude: true, gemini: true, groq: false } };
  const o = (await owner("GET", "/api/codefix-admin")).json();
  assert.deepEqual(o.ai.choice, { free: "free", hosting: "free", student: "opus", pro: "fable", unlimited: "fable" }, "paying plans get Claude, free stays on the free AIs");
  assert.deepEqual(o.ai.has, { claude: true, gemini: true, groq: false }, "the page shows which AIs are set up");
  const k = await customer("amaka@example.ng");
  const ask = () => k.me("POST", "/api/account/codefix", { files: [{ path: "a.js", code: "let a = 1" }], error: "x" });
  assert.equal((await ask()).statusCode, 200); assert.equal(lastOpts.strong, false, "a free account doesn't use Claude");
  assert.equal(lastOpts.model, null);
  await db.query("UPDATE customers SET unlimited = true WHERE id = $1", [k.id]);
  assert.equal((await ask()).statusCode, 200); assert.equal(lastOpts.strong, true); assert.equal(lastOpts.model, "claude-fable-5-2", "Unlimited gets Fable 5.2");
  assert.equal((await dev("POST", "/api/codefix-admin/ai", { ...o.ai.choice, unlimited: "free" })).statusCode, 403, "admins only");
  assert.equal((await owner("POST", "/api/codefix-admin/ai", { free: "free" })).statusCode, 400, "every plan must be chosen");
  assert.equal((await owner("POST", "/api/codefix-admin/ai", { ...o.ai.choice, unlimited: "best" })).statusCode, 400, "the old Best is no longer a choice");
  assert.equal((await owner("POST", "/api/codefix-admin/ai", { ...o.ai.choice, unlimited: "opus", free: "opus" })).statusCode, 200);
  assert.equal((await ask()).statusCode, 200); assert.equal(lastOpts.model, "claude-opus-5-6", "now Unlimited uses Opus 5.6");
  await owner("POST", "/api/codefix-admin/ai", { ...o.ai.choice, unlimited: "free" });
  assert.equal((await ask()).statusCode, 200); assert.equal(lastOpts.strong, false, "and the free AIs when chosen");
  await db.query("UPDATE customers SET unlimited = false WHERE id = $1", [k.id]);
  // Settings saved before Fable/Opus said "best": that becomes the plan's own Claude level (Opus for free plans).
  await db.query(`UPDATE settings SET value = jsonb_set(value, '{ai}', '{"free":"best","hosting":"free","student":"free","pro":"best","unlimited":"best"}') WHERE key = 'codefix'`);
  const old = (await owner("GET", "/api/codefix-admin")).json().ai.choice;
  assert.deepEqual(old, { free: "opus", hosting: "free", student: "free", pro: "fable", unlimited: "fable" });
  await owner("POST", "/api/codefix-admin/ai", o.ai.choice);
  const s = (await owner("GET", "/api/codefix-admin")).json().settings;
  assert.equal(s.free_daily, 5, "the other CodeFix settings are kept");
  const { rows: [a] } = await db.query("SELECT 1 FROM audit_log WHERE action = 'codefix.ai'");
  assert.ok(a, "the change is in the audit log");
});

test("Admin → CodeFix: the Claude key is checked with Anthropic, kept sealed and never shown", async () => {
  const good = "sk-ant-api03-" + "A".repeat(40) + "wxyz";
  const seen = [];
  // This SDK sends the key as "Authorization: Bearer <key>" (older ones used x-api-key).
  const keyOf = (h) => { const g = (n) => (typeof h?.get === "function" ? h.get(n) : h?.[n]); return g("x-api-key") ?? String(g("authorization") ?? "").replace(/^Bearer /, ""); };
  admin.ctx.anthropicFetch = async (url, o) => {
    seen.push({ url: String(url), key: keyOf(o?.headers) });
    return keyOf(o?.headers) === good ? Response.json({ data: [], has_more: false, first_id: null, last_id: null })
      : Response.json({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, { status: 401 });
  };
  assert.equal((await dev("POST", "/api/codefix-admin/claude-key", { key: good })).statusCode, 403, "admins only");
  assert.equal((await owner("POST", "/api/codefix-admin/claude-key", { key: "hello" })).statusCode, 400, "must look like a Claude key");
  const bad = await owner("POST", "/api/codefix-admin/claude-key", { key: "sk-ant-api03-" + "B".repeat(40) });
  assert.equal(bad.statusCode, 400); assert.match(bad.json().error, /isn't valid/);
  assert.equal((await db.query("SELECT value ? 'claude_key' AS k FROM settings WHERE key = 'codefix'")).rows[0]?.k ?? false, false, "a refused key isn't saved");
  const ok = await owner("POST", "/api/codefix-admin/claude-key", { key: good });
  assert.equal(ok.statusCode, 200); assert.equal(ok.json().claudeKey, "saved");
  assert.ok(seen.every((x) => x.url.includes("api.anthropic.com/v1/models")), "only the free model list is asked");
  const raw = JSON.stringify((await db.query("SELECT value FROM settings WHERE key = 'codefix'")).rows[0].value);
  assert.ok(raw.includes("claude_key") && !raw.includes(good), "kept sealed, never in plain text");
  const page = await owner("GET", "/api/codefix-admin");
  assert.ok(!page.body.includes(good) && !page.body.includes("claude_key"), "never sent back to the page");
  assert.equal(page.json().ai.claudeKey, "saved");
  assert.equal(page.json().settings.claudeKeySaved, true);
  const { rows: [l] } = await db.query("SELECT string_agg(detail::text, ' ') AS d FROM audit_log WHERE action = 'codefix.claude_key'");
  assert.ok(l && !l.d.includes(good), "audited without the key");
  assert.equal((await owner("POST", "/api/codefix-admin/claude-key", { clear: true })).json().claudeKey, null);
  assert.equal((await owner("GET", "/api/codefix-admin")).json().ai.claudeKey, null, "removed");
  delete admin.ctx.anthropicFetch;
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

test("Admin → CodeFix: shared lessons listed (never who gave them) and deleted", async () => {
  const k = await customer("lesson-giver@example.ng");
  await db.query("INSERT INTO codefix_lessons (customer_id, language, problem, fix, worked) VALUES ($1, 'React', 'React list renders nothing because map has no return.', 'Return the element from the map callback or use parentheses.', 3)", [k.id]);
  assert.equal((await dev("GET", "/api/codefix-admin/lessons")).statusCode, 403, "admins only");
  const r = (await owner("GET", "/api/codefix-admin/lessons?q=map")).json();
  assert.equal(r.total, 1); assert.equal(r.worked, 3);
  assert.equal(r.lessons[0].problem, "React list renders nothing because map has no return.");
  assert.ok(!JSON.stringify(r).includes(k.id) && !JSON.stringify(r).includes("lesson-giver"), "who gave it is never shown");
  assert.equal((await owner("GET", "/api/codefix-admin/lessons?q=django")).json().lessons.length, 0);
  assert.equal((await owner("DELETE", `/api/codefix-admin/lessons/${r.lessons[0].id}`)).statusCode, 200);
  assert.equal((await owner("DELETE", `/api/codefix-admin/lessons/${r.lessons[0].id}`)).statusCode, 404);
  assert.equal((await owner("GET", "/api/codefix-admin/lessons")).json().total, 0);
  assert.ok((await db.query("SELECT 1 FROM audit_log WHERE action = 'codefix.lesson_deleted'")).rows.length, "audited");
});

test("CodeFix account menu: who, plan, usage and links in every app; feedback reaches Admin; guest passes from paying customers, once per person", async () => {
  await db.query("INSERT INTO settings (key, value) VALUES ('codefix', '{\"on_sale\": true, \"free_daily\": 5, \"hosting_daily\": 15}') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value");
  const told = [];
  portal.ctx.automation = { notify: async (t) => { told.push(t); } };
  const a = await customer("menu-owner@example.ng");
  const acc = (await a.me("GET", "/api/account/codefix/account")).json();
  assert.equal(acc.email, "menu-owner@example.ng"); assert.equal(acc.plan.id, "free");
  assert.ok(acc.usage.resetsAt, "usage says when it resets");
  assert.match(acc.links.apps.vscode, /marketplace\.visualstudio\.com/); assert.match(acc.links.apps.windows, /github\.com\/.+\.exe$/);
  assert.equal(acc.guestPasses.canShare, false, "free accounts can't share passes");
  assert.equal((await a.me("POST", "/api/account/codefix/guest-passes")).statusCode, 403);

  // The same menu with a CodeFix key (VS Code, Chrome, Windows).
  const { token } = (await a.me("POST", "/api/account/codefix/tokens", { name: "Laptop" })).json();
  const call = (m, u, p) => portal.inject({ method: m, url: u, payload: p, headers: { authorization: `Bearer ${token}` } });
  assert.equal((await call("GET", "/api/codefix/v1/account")).json().email, "menu-owner@example.ng");
  assert.equal((await call("POST", "/api/codefix/v1/feedback", { message: "x" })).statusCode, 400, "a few words needed");
  assert.equal((await call("POST", "/api/codefix/v1/feedback", { message: "The preview button is great", kind: "praise", source: "vscode", version: "0.7.6" })).statusCode, 200);
  assert.equal((await a.me("POST", "/api/account/codefix/feedback", { message: "Please add dark mode", kind: "idea" })).statusCode, 200);
  assert.match(told.join("\n"), /CodeFix feedback \(vscode 0\.7\.6\).*preview button/);
  const fb = (await owner("GET", "/api/codefix-admin/feedback")).json();
  assert.equal(fb.unread, 2); assert.equal(fb.feedback[0].message, "Please add dark mode");
  assert.equal((await owner("POST", `/api/codefix-admin/feedback/${fb.feedback[0].id}/read`)).statusCode, 200);
  assert.equal((await owner("GET", "/api/codefix-admin/feedback")).json().unread, 1);
  assert.equal((await a.me("GET", "/api/codefix-admin/feedback")).statusCode >= 401, true, "customers can't read it");

  // Paying: share up to 3 a month; a friend gets Pro for 7 days, once.
  await db.query("INSERT INTO dev_subscriptions (customer_id, product_id, paid_until) VALUES ($1, 'codefix_pro', now() + interval '30 days')", [a.id]);
  const p1 = (await call("POST", "/api/codefix/v1/guest-passes")).json();
  assert.match(p1.url, /^http:\/\/portal\.test\/codefix\/guest\/[\w-]+$/);
  const p2 = (await a.me("POST", "/api/account/codefix/guest-passes")).json();
  const p3 = (await a.me("POST", "/api/account/codefix/guest-passes")).json();
  assert.equal((await a.me("POST", "/api/account/codefix/guest-passes")).statusCode, 409, "3 a month");
  assert.equal((await a.me("DELETE", `/api/account/codefix/guest-passes/${p3.code}`)).statusCode, 200, "an unused pass can be cancelled");
  assert.equal((await portal.inject({ method: "GET", url: `/api/public/codefix/guest/${p3.code}` })).statusCode, 404);
  const look = (await portal.inject({ method: "GET", url: `/api/public/codefix/guest/${p1.code}` })).json();
  assert.deepEqual(look, { from: "Ngozi", days: 7, used: false });
  assert.equal((await a.me("POST", `/api/account/codefix/guest/${p1.code}`)).statusCode, 409, "not your own");
  const f = await customer("menu-friend@example.ng");
  const took = await f.me("POST", `/api/account/codefix/guest/${p1.code}`);
  assert.equal(took.statusCode, 200, took.body);
  const fa = (await f.me("GET", "/api/account/codefix/account")).json();
  assert.equal(fa.plan.id, "pro"); assert.equal(fa.plan.guest, true); assert.equal(fa.guestPasses.canShare, false, "a guest can't pass it on");
  assert.equal((await f.me("POST", `/api/account/codefix/guest/${p2.code}`)).statusCode, 409, "once per person");
  const g = await customer("menu-third@example.ng");
  assert.equal((await g.me("POST", `/api/account/codefix/guest/${p1.code}`)).statusCode, 409, "a used pass is used");
  assert.equal((await a.me("DELETE", `/api/account/codefix/guest-passes/${p1.code}`)).statusCode, 404, "a used pass can't be cancelled");
  const mine = (await a.me("GET", "/api/account/codefix/account")).json().guestPasses;
  assert.equal(mine.left, 1); assert.equal(mine.passes.find((x) => x.code === p1.code).used, true);
});
