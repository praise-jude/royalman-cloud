import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { seedCatalog } from "../src/seed.js";
import { createUptime } from "../src/lib/uptime.js";
import { createDevPlans } from "../src/lib/dev-plans.js";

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
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Dev Customer", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  await admin.ctx.db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1", [email]);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  return (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });
}
const order = (call, items) => call("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items });
async function pay(call, o) {
  await call("POST", `/api/account/invoices/${o.invoice.id}/pay`, {});
  await portal.inject({ method: "POST", url: "/api/dev/simulate-payment", payload: { reference: o.invoice.reference } });
  assert.equal((await call("POST", "/api/account/payments/verify", { reference: o.invoice.reference })).json().status, "paid");
}

test("monitoring: free limits; Pro is off sale until switched on; buying it unlocks 1-minute checks, keywords, webhooks and status pages", async () => {
  const me = await customer("dev1@example.com");
  let s = (await me("GET", "/api/account/monitors")).json();
  assert.equal(s.plan.pro, false);
  assert.equal(s.plan.limits.monitors, 5);
  assert.equal(s.pro.onSale, false);

  for (let i = 1; i <= 5; i++) assert.equal((await me("POST", "/api/account/monitors", { url: `site${i}.example.com` })).statusCode, 201);
  assert.match((await me("POST", "/api/account/monitors", { url: "site6.example.com" })).json().error, /free plan monitors up to 5/);
  const first = (await me("GET", "/api/account/monitors")).json().monitors[0];
  assert.match((await me("PATCH", `/api/account/monitors/${first.id}`, { intervalS: 60 })).json().error, /Monitoring Pro/);
  assert.match((await me("PATCH", `/api/account/monitors/${first.id}`, { keyword: "Welcome" })).json().error, /Monitoring Pro/);
  assert.match((await me("PUT", "/api/account/monitoring/alerts", { email: true, webhookUrl: "https://hooks.example.com/x" })).json().error, /Monitoring Pro/);
  assert.match((await me("POST", "/api/account/status-pages", { slug: "acme", title: "Acme", monitorIds: [] })).json().error, /Monitoring Pro/);

  // Not on sale yet: refused at checkout.
  assert.match((await order(me, [{ kind: "dev_plan", productId: "monitoring_pro", cycle: "monthly" }])).json().error, /isn't on sale/);
  const p = (await staff("GET", "/api/billing/dev-products")).json().find((x) => x.id === "monitoring_pro");
  assert.equal((await staff("PUT", "/api/billing/dev-products/monitoring_pro", { price_monthly: p.price_monthly, price_annual: p.price_annual, on_sale: true })).statusCode, 200);

  const o = (await order(me, [{ kind: "dev_plan", productId: "monitoring_pro", cycle: "monthly" }])).json();
  assert.equal(o.total, p.price_monthly, "the server prices the plan");
  await pay(me, o);
  s = (await me("GET", "/api/account/monitors")).json();
  assert.equal(s.plan.pro, true);
  assert.equal(s.plan.limits.monitors, 50);

  assert.equal((await me("PATCH", `/api/account/monitors/${first.id}`, { intervalS: 60, keyword: "Welcome", name: "Shop" })).json().intervalS, 60);
  assert.equal((await me("POST", "/api/account/monitors", { url: "site6.example.com" })).statusCode, 201);
  assert.match((await me("PUT", "/api/account/monitoring/alerts", { email: true, webhookUrl: "http://hooks.example.com/x" })).json().error, /https/);
  assert.equal((await me("PUT", "/api/account/monitoring/alerts", { email: false, webhookUrl: "https://hooks.example.com/x" })).statusCode, 200);

  assert.match((await me("POST", "/api/account/status-pages", { slug: "admin", title: "Admin page", monitorIds: [] })).json().error, /reserved/);
  const page = (await me("POST", "/api/account/status-pages", { slug: "acme-status", title: "Acme status", monitorIds: [first.id, crypto.randomUUID()] })).json();
  assert.deepEqual(page.monitorIds, [first.id], "only the customer's own monitors are kept");
  const other = await customer("dev2@example.com");
  assert.equal((await other("PUT", `/api/account/status-pages/${page.id}`, { title: "hijack", monitorIds: [] })).statusCode, 404);
  const pub = (await portal.inject({ method: "GET", url: "/api/public/status-pages/acme-status" })).json();
  assert.equal(pub.title, "Acme status");
  assert.equal(pub.monitors[0].name, "Shop");
  assert.ok(!JSON.stringify(pub).includes("site1.example.com"), "the public page shows names, not addresses");

  // Plan runs out: back to free limits, nothing deleted, status page offline.
  await admin.ctx.db.query("UPDATE dev_subscriptions SET paid_until = now() - interval '1 hour'");
  await createDevPlans({ db: admin.ctx.db }).tick();
  s = (await me("GET", "/api/account/monitors")).json();
  assert.equal(s.plan.pro, false);
  assert.equal(s.monitors.length, 6);
  assert.equal(s.monitors.filter((m) => m.paused).length, 1, "the newest one over the limit is paused");
  assert.ok(s.monitors.every((m) => m.intervalS === 300 && m.keyword === null));
  assert.equal((await portal.inject({ method: "GET", url: "/api/public/status-pages/acme-status" })).statusCode, 404);
  await staff("PUT", "/api/billing/dev-products/monitoring_pro", { price_monthly: p.price_monthly, price_annual: p.price_annual, on_sale: false });
  assert.equal((await order(me, [{ kind: "dev_plan", productId: "monitoring_pro", cycle: "annual" }])).statusCode, 201, "someone who had the plan can still renew it");
});

test("checks: keyword missing counts as down; an outage is an incident, sent to the webhook and closed when back", async () => {
  const { db } = admin.ctx;
  const { rows: [c] } = await db.query("INSERT INTO customers (email, name, password_hash) VALUES ('hook@example.com', 'Hook', 'x') RETURNING id");
  const { rows: [m] } = await db.query("INSERT INTO uptime_monitors (customer_id, url, name, keyword, interval_s) VALUES ($1, 'https://shop.example.com/', 'Shop', 'Welcome', 60) RETURNING *", [c.id]);
  await db.query("INSERT INTO uptime_alert_settings (customer_id, email, webhook_url) VALUES ($1, false, 'https://hooks.example.com/x')", [c.id]);
  let page = "Sorry, something went wrong";
  const posts = [];
  const fetchImpl = async (url, opts) => {
    if (opts.method === "POST") { posts.push(JSON.parse(opts.body)); return new Response("ok"); }
    return new Response(page, { status: 200 });
  };
  let t = Date.parse("2026-11-23T10:00:00Z");
  const up = createUptime({ db, fetchImpl, resolve: publicDns, now: () => t });
  const run = async () => { const { rows: [x] } = await db.query("SELECT * FROM uptime_monitors WHERE id = $1", [m.id]); return up.check(x); };
  assert.equal((await run()).ok, false);
  t += 60000;
  assert.equal((await run()).status, "down");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].event, "down");
  assert.match(posts[0].text, /Shop is DOWN — the page doesn't contain "Welcome"/);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM uptime_incidents WHERE monitor_id = $1 AND ended_at IS NULL", [m.id])).rows[0].n, 1);
  page = "Welcome to the shop";
  t += 60000;
  assert.equal((await run()).status, "up");
  assert.equal(posts[1].event, "up");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM uptime_incidents WHERE monitor_id = $1 AND ended_at IS NOT NULL", [m.id])).rows[0].n, 1);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM uptime_checks WHERE monitor_id = $1", [m.id])).rows[0].n, 3);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE customer_id = $1", [c.id])).rows[0].n, 0, "email alerts were switched off");
});
