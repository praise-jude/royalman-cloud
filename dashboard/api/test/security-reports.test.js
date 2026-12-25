import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { createSecurityReportWorker, lastMonth } from "../src/lib/security-reports.js";

let admin, portal, db;
const resolve = async () => [{ address: "203.0.113.10", family: 4 }];

before(async () => {
  let cfg;
  ({ app: admin, cfg } = await makeApp({ portalUrl: "http://portal.test" }));
  db = admin.ctx.db;
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  pctx.resolveHost = resolve;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const reg = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "a-long-password-1", name: "Ada Shop", acceptTerms: true } });
  assert.ok(reg.statusCode < 300, reg.body);
  const cookie = reg.headers["set-cookie"] ?? (await portal.inject({ method: "POST", url: "/api/account/login", payload: { email, password: "a-long-password-1" } })).headers["set-cookie"];
  const c = [].concat(cookie)[0].split(";")[0];
  const { rows: [row] } = await db.query("SELECT id FROM customers WHERE email = $1", [email]);
  return { id: row.id, call: (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: c } }) };
}

test("last month in Lagos time", () => {
  const m = lastMonth(new Date("2027-01-01T00:30:00Z")); // 01:30 on 1 January in Lagos
  assert.equal(m.period, "2026-12");
  assert.equal(m.name, "December 2026");
  assert.equal(new Date(m.from).toISOString(), "2026-11-30T23:00:00.000Z");
  assert.equal(new Date(m.to).toISOString(), "2026-12-31T23:00:00.000Z");
  assert.equal(lastMonth(new Date("2026-11-30T23:30:00Z")).period, "2026-11"); // already 1 December in Lagos
});

test("monthly security report: real uptime, outages, SSL and findings; once a month; can be turned off", async () => {
  const ada = await customer("ada-secreport@example.com");
  const bo = await customer("bo-secreport@example.com");
  const add = async (c, url, name = null) => (await db.query("INSERT INTO uptime_monitors (customer_id, url, name, created_at) VALUES ($1,$2,$3,'2026-11-20') RETURNING id", [c.id, url, name])).rows[0].id;
  const shop = await add(ada, "https://shop.example.com/", "My shop");
  await add(ada, "https://shop.example.com/about"); // same website: once in the report
  const blog = await add(ada, "https://blog.example.com/");
  await add(bo, "https://bo.example.com/");
  // December: 4 checks of the shop, 1 failed; one 30-minute outage (and one from November that isn't counted).
  for (const [at, ok] of [["2026-12-02T10:00Z", true], ["2026-12-10T10:00Z", false], ["2026-12-20T10:00Z", true], ["2026-12-28T10:00Z", true], ["2026-11-25T10:00Z", false]])
    await db.query("INSERT INTO uptime_checks (monitor_id, at, ok) VALUES ($1,$2,$3)", [shop, at, ok]);
  await db.query("INSERT INTO uptime_incidents (monitor_id, started_at, ended_at, reason) VALUES ($1,'2026-12-10T10:00Z','2026-12-10T10:30Z','timeout'), ($1,'2026-11-25T10:00Z','2026-11-25T12:00Z','timeout')", [shop]);

  // Bo turns the report off.
  const off = await bo.call("PUT", "/api/account/monitoring/alerts", { email: true, webhookUrl: null, securityReport: false });
  assert.equal(off.statusCode, 200, off.body);
  assert.equal((await bo.call("GET", "/api/account/monitors")).json().alerts.securityReport, false);
  assert.equal((await ada.call("GET", "/api/account/monitors")).json().alerts.securityReport, true);

  const checked = [];
  const guard = async (host) => {
    checked.push(host);
    if (host === "blog.example.com") throw new Error("This website blocks automated checks");
    return { score: 72, facts: { reachable: true, https: true, certDays: 9 }, issues: [
      { severity: "high", title: "Login cookies are not protected", advice: "Set session cookies with Secure, HttpOnly and SameSite." },
      { severity: "low", title: "No rules on what the page may load", advice: "Add a Content-Security-Policy header." }] };
  };
  const ctx = { ...admin.ctx, now: () => new Date("2027-01-01T08:00:00Z"), securityGuard: guard };
  const run = createSecurityReportWorker(ctx);
  // Not on the 1st–3rd: nothing.
  await createSecurityReportWorker({ ...ctx, now: () => new Date("2027-01-05T08:00:00Z") })();
  assert.equal(checked.length, 0);

  await run();
  const { rows } = await db.query("SELECT customer_id, subject, body FROM notifications WHERE kind = 'security_report'");
  assert.equal(rows.length, 1, "only Ada (Bo turned it off)");
  const [n] = rows;
  assert.equal(n.customer_id, ada.id);
  assert.match(n.subject, /December 2026 \(1 website needs attention\)/);
  assert.deepEqual(checked.sort(), ["blog.example.com", "shop.example.com"]);
  assert.match(n.body, /My shop \(shop\.example\.com\)\n• Uptime: 75% — 1 outage, about 30 minutes down in all/);
  assert.match(n.body, /SSL certificate: valid for 9 more days — renew it now/);
  assert.match(n.body, /Security score: 72\/100 — 1 thing to fix:\n {3}– Login cookies are not protected\. Set session cookies/);
  assert.doesNotMatch(n.body, /Content-Security-Policy/); // minor settings are counted, not listed
  assert.match(n.body, /blog\.example\.com\n• Uptime: not measured[^\n]*\n• Security: we couldn't check it this time \(This website blocks automated checks\)/);
  assert.match(n.body, /nothing on your website was changed/);
  assert.equal(blog.length > 0, true);

  // Once a month.
  checked.length = 0;
  await run();
  assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE kind = 'security_report'")).rows[0].n, 1);
  assert.equal(checked.length, 0);
});
