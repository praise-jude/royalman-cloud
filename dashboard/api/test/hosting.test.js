import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { createHostQueue, createHosting } from "../src/lib/hosting.js";
import { createRouter } from "../src/runtime/router.js";
import { runJob } from "../../../scripts/linux/hostctl.mjs";

let admin, portal, db;
before(async () => {
  let cfg;
  ({ app: admin, cfg } = await makeApp({ portalUrl: "http://portal.test", appsBaseDomain: "example.com", korapaySecret: "" }));
  db = admin.ctx.db;
  await db.query("INSERT INTO settings (key, value) VALUES ('hosting_sales_open', 'true') ON CONFLICT (key) DO UPDATE SET value = 'true'");
  const { seedCatalog } = await import("../src/seed.js");
  await seedCatalog(db);
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });

test("job queue: a job file goes in, the root helper's result comes back; nothing half-written", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hostq-"));
  fs.mkdirSync(path.join(dir, "queue")); fs.mkdirSync(path.join(dir, "results"));
  const q = createHostQueue(dir, { pollMs: 20 });
  assert.equal(q.enabled, true);
  assert.equal(createHostQueue(path.join(dir, "nope")).enabled, false, "off when the server has no hosting");
  // Stand-in for hostctl: answers each queued job.
  const worker = setInterval(() => {
    for (const n of fs.readdirSync(path.join(dir, "queue")).filter((n) => n.endsWith(".json") && !n.startsWith("."))) {
      const job = JSON.parse(fs.readFileSync(path.join(dir, "queue", n), "utf8"));
      fs.rmSync(path.join(dir, "queue", n));
      const out = job.action === "boom" ? { ok: false, error: "it broke" } : { ok: true, result: { echo: job.action } };
      fs.writeFileSync(path.join(dir, "results", n), JSON.stringify(out));
    }
  }, 10);
  try {
    assert.deepEqual(await q.run({ action: "usage", user: "habc234" }), { echo: "usage" });
    await assert.rejects(q.run({ action: "boom" }), /it broke/);
    assert.deepEqual(fs.readdirSync(path.join(dir, "results")), [], "results are collected");
  } finally { clearInterval(worker); }
});

test("paid hosting order → account set up on the server, live at h-<account>.example.com, customer emailed; router sends it to nginx", async () => {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "host-cust@example.com", password: "correct-horse-battery", name: "Host Customer", acceptTerms: true } });
  const cookie = `rc_customer=${r.cookies.find((c) => c.name === "rc_customer").value}`;
  await db.query("UPDATE customers SET email_verified_at = now() WHERE email = 'host-cust@example.com'");
  const call = (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie } });
  const o = (await call("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items: [{ kind: "hosting", planId: "starter", cycle: "annual" }] })).json();
  assert.ok(o.invoice, JSON.stringify(o));
  await call("POST", `/api/account/invoices/${o.invoice.id}/pay`, {});
  await portal.inject({ method: "POST", url: "/api/dev/simulate-payment", payload: { reference: o.invoice.reference } });
  await call("POST", "/api/account/payments/verify", { reference: o.invoice.reference });
  const { rows: [svc] } = await db.query("SELECT s.* FROM hosting_services s JOIN customers c ON c.id = s.customer_id WHERE c.email = 'host-cust@example.com'");
  assert.equal(svc.status, "pending_provisioning");

  // The real hostctl actions against a recording system (nothing touches this machine).
  const ran = [];
  const sys = { run: (c, a, input) => { ran.push(c); return ""; }, write: () => {}, read: () => "[]", exists: () => false, remove: () => {}, mkdir: () => {} };
  let fail = true;
  const queue = { enabled: true, async run(job) { if (fail) { fail = false; throw new Error("server busy"); } const out = runJob(sys, job); if (!out.ok) throw new Error(out.error); return out.result; } };
  const sent = [];
  const hosting = createHosting({ db, cfg: { appsBaseDomain: "example.com", portalUrl: "http://portal.test" }, queue, mailer: () => ({ deliver: async (id) => sent.push(id) }) });

  assert.equal(await hosting.tick(), 0, "first try fails");
  let { rows: [s1] } = await db.query("SELECT * FROM hosting_services WHERE id = $1", [svc.id]);
  assert.equal(s1.status, "pending_provisioning", "back in the queue");
  assert.equal(s1.last_error, "server busy");
  assert.match(s1.account, /^h[a-z0-9]{6}$/, "the account name is kept for the retry");

  assert.equal(await hosting.tick(), 1);
  ({ rows: [s1] } = await db.query("SELECT * FROM hosting_services WHERE id = $1", [svc.id]));
  assert.equal(s1.status, "active");
  const days = (new Date(s1.paid_until) - Date.now()) / 86400000;
  assert.ok(days > 360 && days < 367, "paid a year");
  assert.ok(ran.includes("useradd") && ran.includes("chpasswd") && ran.includes("mysql"));
  const { rows: sites } = await db.query("SELECT domain, temporary, status FROM hosting_sites WHERE service_id = $1", [svc.id]);
  assert.deepEqual(sites, [{ domain: `h-${s1.account}.example.com`, temporary: true, status: "active" }]);
  assert.equal(sent.length, 1);
  assert.equal(await hosting.tick(), 0, "nothing left");

  // The router sends that address to nginx (stand-in on a free port).
  const nginx = http.createServer((req, res) => res.end(`nginx ${req.headers.host}`));
  await new Promise((r) => nginx.listen(0, "127.0.0.1", r));
  const router = createRouter({ appsBaseDomain: "example.com", routerPort: 0, hostingPort: nginx.address().port }, { db, runtime: { portOf: () => null } });
  await router.listen();
  const body = await new Promise((resolve, reject) => http.get({ host: "127.0.0.1", port: router.address().port, path: "/", headers: { host: `h-${s1.account}.example.com` } }, (res) => {
    let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve(b));
  }).on("error", reject));
  router.close(); nginx.close();
  assert.equal(body, `nginx h-${s1.account}.example.com`);
});

test("H2: customer panel — passwords shown once, databases, own domain with HTTPS; renewals; pause and resume; admin sales switch", async () => {
  const { login } = await import("./helpers.js");
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "panel@example.com", password: "correct-horse-battery", name: "Panel", acceptTerms: true } });
  const cookie = `rc_customer=${r.cookies.find((c) => c.name === "rc_customer").value}`;
  await db.query("UPDATE customers SET email_verified_at = now() WHERE email = 'panel@example.com'");
  const { rows: [svc] } = await db.query(`INSERT INTO hosting_services (customer_id, plan_id, status, billing_cycle, account, paid_until)
    SELECT id, 'starter', 'active', 'annual', 'hpanel1', now() + interval '200 days' FROM customers WHERE email = 'panel@example.com' RETURNING *`);
  await db.query("INSERT INTO hosting_sites (service_id, domain, temporary, status) VALUES ($1, 'h-hpanel1.example.com', true, 'active')", [svc.id]);

  // Stand-ins for the server queue and Cloudflare; the real hostctl validation still runs on every job.
  const jobs = [];
  const sys = { run: () => "1\t/x", write: () => {}, read: () => "[]", exists: () => false, remove: () => {}, mkdir: () => {} };
  const fake = { enabled: true, async run(job) { jobs.push(job); const out = runJob(sys, job); if (!out.ok) throw new Error(out.error); return out.result; } };
  const cf = { configured: true, target: "sites.example.com", async add(h) { return { cfId: `cf-${h}`, status: "pending", error: null }; }, async check(id) { return { cfId: id, status: "active", error: null }; }, async remove() {} };
  const acfg = admin.ctx.cfg;
  const p2ctx = await createContext({ ...acfg, service: "portal", portalUrl: "http://portal.test", appsBaseDomain: "example.com" }, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  p2ctx.ownsDb = false; p2ctx.hostQueue = fake; p2ctx.customDomains = cf;
  const portal2 = await buildPortalApp({ ...acfg, portalUrl: "http://portal.test", appsBaseDomain: "example.com" }, { ctx: p2ctx });
  const c2 = (method, url, payload) => portal2.inject({ method, url, payload, headers: { cookie } });
  try {
    const list = (await c2("GET", "/api/account/hosting")).json();
    assert.equal(list.length, 1);
    assert.deepEqual(list[0].sftp, { host: "ssh.example.com", port: 22, user: "hpanel1", folder: "sites/<your domain>/public_html" });
    assert.equal(list[0].sites[0].live, true);

    const pw = (await c2("POST", `/api/account/hosting/${svc.id}/sftp-password`)).json();
    assert.match(pw.password, /^[A-Za-z0-9]{20}$/);
    assert.equal(jobs.at(-1).action, "set_sftp_password");
    assert.ok(!JSON.stringify((await c2("GET", "/api/account/hosting")).json()).includes(pw.password), "never shown again");
    assert.equal((await c2("POST", `/api/account/hosting/${svc.id}/db-password`)).statusCode, 200);

    const dbr = await c2("POST", `/api/account/hosting/${svc.id}/databases`, { name: "Shop" });
    assert.equal(dbr.statusCode, 201, dbr.body);
    assert.equal(dbr.json().database, "hpanel1_shop");
    assert.equal((await c2("POST", `/api/account/hosting/${svc.id}/databases`, { name: "1bad;" })).statusCode, 400);

    const site = await c2("POST", `/api/account/hosting/${svc.id}/sites`, { domain: "www.panelshop.com.ng" });
    assert.equal(site.statusCode, 201, site.body);
    const own = site.json().sites.find((s) => s.domain === "www.panelshop.com.ng");
    assert.equal(own.live, false, "waiting for the DNS record");
    assert.equal((await c2("POST", `/api/account/hosting/${svc.id}/sites`, { domain: "www.second.com.ng" })).json().error, "your Starter plan includes 1 website — upgrade for more");
    assert.equal((await c2("POST", `/api/account/hosting/${svc.id}/sites/${own.id}/check`)).json().sites.find((s) => s.id === own.id).live, true);

    // Another customer sees nothing.
    const o = await portal2.inject({ method: "POST", url: "/api/account/register", payload: { email: "nosy@example.com", password: "correct-horse-battery", name: "Nosy", acceptTerms: true } });
    const nosy = `rc_customer=${o.cookies.find((c) => c.name === "rc_customer").value}`;
    assert.deepEqual((await portal2.inject({ method: "GET", url: "/api/account/hosting", headers: { cookie: nosy } })).json(), []);
    assert.equal((await portal2.inject({ method: "POST", url: `/api/account/hosting/${svc.id}/sftp-password`, headers: { cookie: nosy } })).statusCode, 404);

    // Renewal adds a year to the current end date, even while hosting sales are closed.
    await db.query("UPDATE settings SET value = 'false' WHERE key = 'hosting_sales_open'");
    const before = svc.paid_until;
    const ord = (await c2("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items: [{ kind: "hosting", renewOf: svc.id, cycle: "annual" }] })).json();
    assert.match(ord.items[0].description, /^Renew Starter hosting/);
    assert.equal((await c2("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items: [{ kind: "hosting", planId: "starter", cycle: "annual" }] })).statusCode, 400, "new hosting is closed");
    await c2("POST", `/api/account/invoices/${ord.invoice.id}/pay`, {});
    await portal2.inject({ method: "POST", url: "/api/dev/simulate-payment", payload: { reference: ord.invoice.reference } });
    await c2("POST", "/api/account/payments/verify", { reference: ord.invoice.reference });
    const { rows: [after] } = await db.query("SELECT paid_until FROM hosting_services WHERE id = $1", [svc.id]);
    const added = (new Date(after.paid_until) - new Date(before)) / 86400000;
    assert.ok(added > 360 && added < 367, `a year added (${added})`);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM hosting_services WHERE customer_id = $1", [svc.customer_id])).rows[0].n, 1, "no second account");

    // Lifecycle: reminder before the end; paused 7 days after; back on after paying.
    let t = new Date(after.paid_until).getTime() - 3 * 86400000;
    const sent = [];
    const hosting = createHosting({ db, cfg: { appsBaseDomain: "example.com", portalUrl: "http://portal.test" }, queue: fake, mailer: () => ({ deliver: async (id) => sent.push(id) }), domains: cf, now: () => t });
    await hosting.lifecycle();
    const kinds = async () => (await db.query("SELECT kind FROM notifications WHERE customer_id = $1 AND kind LIKE 'hosting_%' ORDER BY created_at", [svc.customer_id])).rows.map((x) => x.kind);
    assert.ok((await kinds()).includes("hosting_due"));
    t += 5 * 86400000; await hosting.lifecycle();
    assert.equal((await db.query("SELECT status FROM hosting_services WHERE id = $1", [svc.id])).rows[0].status, "active", "inside the grace period");
    t += 8 * 86400000; await hosting.lifecycle();
    let { rows: [s3] } = await db.query("SELECT status, suspend_reason FROM hosting_services WHERE id = $1", [svc.id]);
    assert.deepEqual(s3, { status: "suspended", suspend_reason: "unpaid" });
    assert.equal(jobs.filter((j) => j.action === "suspend" && j.user === "hpanel1").length, 1);
    await db.query("UPDATE hosting_services SET paid_until = $2::timestamptz + interval '30 days' WHERE id = $1", [svc.id, new Date(t).toISOString()]);
    await hosting.lifecycle();
    ({ rows: [s3] } = await db.query("SELECT status, suspend_reason FROM hosting_services WHERE id = $1", [svc.id]));
    assert.deepEqual(s3, { status: "active", suspend_reason: null });
    assert.deepEqual((await kinds()).filter((k) => k === "hosting_due" || k === "hosting_paused" || k === "hosting_back"), ["hosting_due", "hosting_paused", "hosting_back"]);

    // Admin: the switch refuses while the server isn't ready, unless overridden; the list shows the account.
    const staff = await login(admin, "praise@royalman.ng");
    const info = (await staff("GET", "/api/hosting")).json();
    assert.equal(info.ready, false);
    assert.ok(info.accounts.some((a) => a.account === "hpanel1"));
    assert.equal((await staff("POST", "/api/hosting/sales", { open: true })).statusCode, 409);
    assert.equal((await staff("POST", "/api/hosting/sales", { open: true, override: true })).json().salesOpen, true);
    assert.equal((await staff("POST", "/api/hosting/sales", { open: false })).json().salesOpen, false);
  } finally { await portal2.close(); }
});
