import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { seedCatalog } from "../src/seed.js";
import { createCron } from "../src/lib/cron.js";

let admin, portal, cfg, staff;
const publicDns = async () => [{ address: "93.184.216.34", family: 4 }];

before(async () => {
  ({ app: admin, cfg } = await makeApp({ serviceToken: "svc-test-token", portalUrl: "http://portal.test", korapaySecret: "" }));
  await seedCatalog(admin.ctx.db);
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" },
    { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  pctx.resolveHost = publicDns;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Cron Customer", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  await admin.ctx.db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1", [email]);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  return (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });
}
async function pay(call, o) {
  await call("POST", `/api/account/invoices/${o.invoice.id}/pay`, {});
  await portal.inject({ method: "POST", url: "/api/dev/simulate-payment", payload: { reference: o.invoice.reference } });
  assert.equal((await call("POST", "/api/account/payments/verify", { reference: o.invoice.reference })).json().status, "paid");
}

test("cron: free plan is hourly and 2 jobs; a job runs with its secret header, retries on Pro, emails once on failure and once on recovery", async () => {
  const { db } = admin.ctx;
  const me = await customer("cron1@example.com");
  const job = { name: "Nightly sync", url: "https://api.example.com/sync", method: "POST", schedule: "0 2 * * *", headers: "Authorization: Bearer secret-123\nX-Source: royalman", body: "{\"full\":true}" };
  assert.match((await me("POST", "/api/account/cron/jobs", { ...job, schedule: "*/5 * * * *" })).json().error, /at most once an hour/);
  assert.match((await me("POST", "/api/account/cron/jobs", { ...job, schedule: "61 * * * *" })).json().error, /minute/);
  const j = (await me("POST", "/api/account/cron/jobs", job)).json();
  assert.equal(j.scheduleText, "every day at 02:00");
  assert.deepEqual(j.headerNames, ["Authorization", "X-Source"]);
  const { rows: [raw] } = await db.query("SELECT headers_sealed FROM cron_jobs WHERE id = $1", [j.id]);
  assert.ok(!raw.headers_sealed.includes("secret-123"), "header values are encrypted at rest");
  assert.equal((await me("POST", "/api/account/cron/jobs", { ...job, name: "Two" })).statusCode, 201);
  assert.match((await me("POST", "/api/account/cron/jobs", { ...job, name: "Three" })).json().error, /free plan has 2 jobs/);

  let answer = 500;
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push({ url, ...opts }); return new Response("nope", { status: answer }); };
  let t = Date.now();
  const cron = createCron({ db, sealer: admin.ctx.sealer, fetchImpl, resolve: publicDns, now: () => t, sleep: async () => {} });
  assert.equal((await me("POST", `/api/account/cron/jobs/${j.id}/run`)).statusCode, 200);
  t = Date.now() + 1000;
  await cron.tick();
  const mine = calls.filter((c) => c.url === "https://api.example.com/sync");
  assert.equal(mine.length, 1, "free plan: no retries");
  assert.equal(mine[0].headers.Authorization, "Bearer secret-123");
  assert.equal(mine[0].body, "{\"full\":true}");
  let runs = (await me("GET", `/api/account/cron/jobs/${j.id}/runs`)).json();
  assert.equal(runs[0].ok, false);
  assert.equal(runs[0].status, 500);
  const { rows: [c] } = await db.query("SELECT id FROM customers WHERE email = 'cron1@example.com'");
  const mails = async () => (await db.query("SELECT kind FROM notifications WHERE customer_id = $1 AND kind LIKE 'cron%' ORDER BY created_at", [c.id])).rows.map((r) => r.kind);
  assert.deepEqual(await mails(), ["cron_failed"]);

  // Pro: every minute, 2 retries.
  const p = (await staff("GET", "/api/billing/dev-products")).json().find((x) => x.id === "cron_pro");
  await staff("PUT", "/api/billing/dev-products/cron_pro", { price_monthly: p.price_monthly, price_annual: p.price_annual, on_sale: true });
  const o = (await me("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items: [{ kind: "dev_plan", productId: "cron_pro", cycle: "monthly" }] })).json();
  await pay(me, o);
  assert.equal((await me("GET", "/api/account/cron")).json().plan.pro, true);
  assert.equal((await me("PUT", `/api/account/cron/jobs/${j.id}`, { ...job, schedule: "* * * * *" })).statusCode, 200);
  calls.length = 0;
  await me("POST", `/api/account/cron/jobs/${j.id}/run`);
  t += 1000;
  await cron.tick();
  assert.equal(calls.filter((x) => x.url === "https://api.example.com/sync").length, 3, "Pro: 1 try + 2 retries");
  assert.deepEqual(await mails(), ["cron_failed"], "no second failure email while it keeps failing");
  answer = 200;
  await me("POST", `/api/account/cron/jobs/${j.id}/run`);
  t += 1000;
  await cron.tick();
  assert.deepEqual(await mails(), ["cron_failed", "cron_ok"]);
  runs = (await me("GET", `/api/account/cron/jobs/${j.id}/runs`)).json();
  assert.equal(runs[0].ok, true);

  // Another customer can't see or run it.
  const other = await customer("cron2@example.com");
  assert.equal((await other("POST", `/api/account/cron/jobs/${j.id}/run`)).statusCode, 404);
  assert.equal((await other("GET", `/api/account/cron/jobs/${j.id}/runs`)).statusCode, 404);
});

test("webhooks: any body is stored exactly, cookies and auth are not, and events are forwarded with retries", async () => {
  const { db } = admin.ctx;
  const me = await customer("hook1@example.com");
  const inbox = (await me("POST", "/api/account/cron/inboxes", { name: "Korapay", forwardUrl: "https://app.example.com/webhooks/kora" })).json();
  assert.match(inbox.url, /\/api\/hooks\/[A-Za-z0-9_-]{24}$/);
  assert.match((await me("POST", "/api/account/cron/inboxes", { name: "Second" })).json().error, /free plan has 1 inbox/);
  const path = new URL(inbox.url).pathname;
  const payload = JSON.stringify({ event: "charge.success", data: { amount: 250000 } });
  const r = await portal.inject({ method: "POST", url: `${path}?src=kora`, payload, headers: { "content-type": "application/json", "x-korapay-signature": "abc", cookie: "secret=1", authorization: "Bearer x" } });
  assert.equal(r.statusCode, 200);
  assert.equal((await portal.inject({ method: "POST", url: "/api/hooks/nope", payload: "x" })).statusCode, 404);
  const events = (await me("GET", `/api/account/cron/inboxes/${inbox.id}/events`)).json();
  assert.equal(events.length, 1);
  assert.equal(events[0].body, payload, "the raw body is kept byte for byte");
  assert.equal(events[0].query, "src=kora");
  assert.equal(events[0].headers["x-korapay-signature"], "abc");
  assert.ok(!events[0].headers.cookie && !events[0].headers.authorization);

  let answer = 502;
  const calls = [];
  const fetchImpl = async (url, opts) => { if (url.startsWith("https://app.example.com")) calls.push({ url, ...opts }); return new Response("", { status: answer }); };
  let t = Date.now() + 1000;
  const cron = createCron({ db, sealer: admin.ctx.sealer, fetchImpl, resolve: publicDns, now: () => t, sleep: async () => {} });
  await cron.tick();
  assert.equal(calls.length, 1);
  assert.equal(Buffer.from(calls[0].body).toString(), payload);
  assert.equal(calls[0].headers["x-korapay-signature"], "abc");
  let ev = (await me("GET", `/api/account/cron/inboxes/${inbox.id}/events`)).json()[0];
  assert.equal(ev.forward.state, "pending");
  answer = 200;
  await cron.tick();
  assert.equal(calls.length, 1, "not before the retry time");
  t += 61_000;
  await cron.tick();
  ev = (await me("GET", `/api/account/cron/inboxes/${inbox.id}/events`)).json()[0];
  assert.equal(ev.forward.state, "ok");
  assert.equal(ev.forward.attempts, 2);
  assert.equal((await me("POST", `/api/account/cron/events/${ev.id}/replay`)).statusCode, 200);
  const other = await customer("hook2@example.com");
  assert.equal((await other("GET", `/api/account/cron/inboxes/${inbox.id}/events`)).statusCode, 404);
  assert.equal((await other("POST", `/api/account/cron/events/${ev.id}/replay`)).statusCode, 404);
});
