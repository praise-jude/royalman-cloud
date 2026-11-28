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

test("H3: backups (one task at a time, download, restore), one-click WordPress, night schedule, traffic, stuck tasks", async () => {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "h3@example.com", password: "correct-horse-battery", name: "Three", acceptTerms: true } });
  const cookie = `rc_customer=${r.cookies.find((c) => c.name === "rc_customer").value}`;
  await db.query("UPDATE customers SET email_verified_at = now() WHERE email = 'h3@example.com'");
  const { rows: [svc] } = await db.query(`INSERT INTO hosting_services (customer_id, plan_id, status, billing_cycle, account, paid_until)
    SELECT id, 'business', 'active', 'annual', 'hthree1', now() + interval '200 days' FROM customers WHERE email = 'h3@example.com' RETURNING *`);
  const { rows: [tmpSite] } = await db.query("INSERT INTO hosting_sites (service_id, domain, temporary, status) VALUES ($1, 'h-hthree1.example.com', true, 'active') RETURNING id", [svc.id]);

  // Stand-in server: answers like hostctl; a backup can be held open to test "one task at a time".
  const jobs = [];
  let gate = null;
  const fake = { enabled: true, async run(job) {
    jobs.push(job);
    if (job.action === "backup") { if (gate) await gate; return { file: `${job.stamp}-${job.kind}.tar.gz`, sizeMb: 2.5, databases: ["hthree1_shop"], removed: [] }; }
    if (job.action === "restore") return { restored: job.what, safety: `${job.stamp}-safety.tar.gz`, safetyMb: 2.5, safetyDatabases: [], removed: [], databases: ["hthree1_shop"] };
    if (job.action === "install_wordpress") return { url: `https://${job.domain}`, adminUrl: `https://${job.domain}/wp-admin/`, database: `${job.user}_${job.dbName}` };
    if (job.action === "usage") return { diskMb: 100, trafficMb: 310 * 1024, requests: 9 };
    return {};
  } };
  const backupsDir = fs.mkdtempSync(path.join(os.tmpdir(), "hbk-"));
  const acfg = { ...admin.ctx.cfg, service: "portal", portalUrl: "http://portal.test", appsBaseDomain: "example.com", hostingBackupsDir: backupsDir };
  const p3ctx = await createContext(acfg, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  p3ctx.ownsDb = false; p3ctx.hostQueue = fake;
  const portal3 = await buildPortalApp(acfg, { ctx: p3ctx });
  const c3 = (method, url, payload) => portal3.inject({ method, url, payload, headers: { cookie } });
  const idle = async () => { for (let i = 0; i < 200; i++) { if (!(await db.query("SELECT job FROM hosting_services WHERE id = $1", [svc.id])).rows[0].job) return; await new Promise((res) => setTimeout(res, 10)); } throw new Error("task never finished"); };
  const panel = async () => (await c3("GET", "/api/account/hosting")).json().find((h) => h.id === svc.id);
  try {
    let release; gate = new Promise((res) => (release = res));
    const b = await c3("POST", `/api/account/hosting/${svc.id}/backups`);
    assert.equal(b.statusCode, 202, b.body);
    assert.equal(b.json().job, "backup");
    const busy = await c3("POST", `/api/account/hosting/${svc.id}/sites/${tmpSite.id}/wordpress`, { title: "Shop", adminUser: "owner" });
    assert.equal(busy.statusCode, 409, "a second task waits for the first");
    release(); gate = null; await idle();
    let p = await panel();
    assert.equal(p.backups.length, 1);
    assert.equal(p.backups[0].kind, "manual");
    assert.equal(p.limits.backups, "Daily · 7 days kept");
    assert.ok(p.lastBackupAt);
    assert.match(jobs.find((j) => j.action === "backup").stamp, /^\d{8}-\d{6}$/);
    assert.deepEqual(jobs.find((j) => j.action === "backup").keep, { daily: 7, weekly: 4, manual: 3, safety: 1 }, "kept as the plan says");

    // Download streams the archive; nobody else can.
    const file = `${jobs.find((j) => j.action === "backup").stamp}-manual.tar.gz`;
    fs.mkdirSync(path.join(backupsDir, "hthree1")); fs.writeFileSync(path.join(backupsDir, "hthree1", file), "ARCHIVE");
    const dl = await c3("GET", `/api/account/hosting/${svc.id}/backups/${p.backups[0].id}/download`);
    assert.equal(dl.statusCode, 200); assert.equal(dl.body, "ARCHIVE");
    assert.match(dl.headers["content-disposition"], /filename="hthree1-\d{8}-\d{6}-manual\.tar\.gz"/);
    const o = await portal3.inject({ method: "POST", url: "/api/account/register", payload: { email: "h3-nosy@example.com", password: "correct-horse-battery", name: "Nosy", acceptTerms: true } });
    const nosy = `rc_customer=${o.cookies.find((c) => c.name === "rc_customer").value}`;
    assert.equal((await portal3.inject({ method: "GET", url: `/api/account/hosting/${svc.id}/backups/${p.backups[0].id}/download`, headers: { cookie: nosy } })).statusCode, 404);

    // Restore: everything, with a safety copy recorded.
    assert.equal((await c3("POST", `/api/account/hosting/${svc.id}/backups/${p.backups[0].id}/restore`, { what: "everything" })).statusCode, 400);
    assert.equal((await c3("POST", `/api/account/hosting/${svc.id}/backups/${p.backups[0].id}/restore`, { what: "all" })).statusCode, 202);
    await idle();
    assert.deepEqual({ ...jobs.at(-1), stamp: "x", keep: "x" }, { action: "restore", user: "hthree1", file, what: "all", stamp: "x", keep: "x" });
    p = await panel();
    assert.deepEqual(p.backups.map((x) => x.kind).sort(), ["manual", "safety"]);

    // WordPress: bad input refused; the admin password is returned once; the database is recorded.
    assert.equal((await c3("POST", `/api/account/hosting/${svc.id}/sites/${tmpSite.id}/wordpress`, { title: "Shop", adminUser: "x;" })).statusCode, 400);
    const wpr = await c3("POST", `/api/account/hosting/${svc.id}/sites/${tmpSite.id}/wordpress`, { title: "Ada's Kitchen", adminUser: "Owner" });
    assert.equal(wpr.statusCode, 202, wpr.body);
    assert.match(wpr.json().adminPassword, /^[A-Za-z0-9]{20}$/);
    assert.equal(wpr.json().adminUrl, "https://h-hthree1.example.com/wp-admin/");
    await idle();
    const wj = jobs.find((j) => j.action === "install_wordpress");
    assert.equal(wj.adminUser, "owner"); assert.equal(wj.adminEmail, "h3@example.com"); assert.equal(wj.dbName, "wp");
    assert.notEqual(wj.dbPassword, wj.adminPassword);
    p = await panel();
    assert.equal(p.sites[0].appStatus, "installed");
    assert.ok(p.databases.includes("hthree1_wp"));
    assert.ok(!JSON.stringify(p).includes(wpr.json().adminPassword), "never shown again");
    assert.equal((await c3("POST", `/api/account/hosting/${svc.id}/sites/${tmpSite.id}/wordpress`, { title: "Again", adminUser: "owner" })).statusCode, 409);

    // Night schedule (02:00 UTC today — the database clock is the real one): a daily backup; traffic added up and the
    // customer warned past the plan.
    const today = new Date().toISOString().slice(0, 10);
    await db.query("UPDATE hosting_services SET last_backup_at = $2::timestamptz - interval '2 days', disk_checked_at = NULL WHERE id = $1", [svc.id, `${today}T02:00:00Z`]);
    await db.query("UPDATE hosting_services SET last_backup_at = now() WHERE id <> $1", [svc.id]); // other tests' accounts aren't due
    const t = Date.parse(`${today}T02:00:00Z`);
    const hosting = createHosting({ db, cfg: { appsBaseDomain: "example.com", portalUrl: "http://portal.test" }, queue: fake, mailer: () => ({ deliver: async () => {} }), now: () => t });
    await hosting.lifecycle();
    await hosting.scheduledBackup();
    await idle();
    assert.equal(jobs.filter((j) => j.action === "backup").at(-1).kind, "daily");
    const { rows: [after] } = await db.query("SELECT traffic_mb, traffic_month FROM hosting_services WHERE id = $1", [svc.id]);
    assert.deepEqual({ mb: Number(after.traffic_mb), month: after.traffic_month }, { mb: 310 * 1024, month: today.slice(0, 7) });
    assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE customer_id = $1 AND kind = 'hosting_traffic'", [svc.customer_id])).rows[0].n, 1);
    const daytime = createHosting({ db, cfg: {}, queue: fake, now: () => Date.parse(`${today}T13:00:00Z`) });
    await db.query("UPDATE hosting_services SET last_backup_at = now() - interval '2 days' WHERE id = $1", [svc.id]);
    await daytime.lifecycle();
    assert.equal(daytime.scheduledBackup(), null, "no scheduled backups in the daytime");

    // A task left over from a restart is cleared.
    await db.query("UPDATE hosting_services SET job = 'restore', job_started_at = now() - interval '3 hours', last_backup_at = now() WHERE id = $1", [svc.id]);
    await createHosting({ db, cfg: {}, queue: fake, now: () => Date.now() }).lifecycle();
    const { rows: [cleared] } = await db.query("SELECT job, job_error FROM hosting_services WHERE id = $1", [svc.id]);
    assert.deepEqual(cleared, { job: null, job_error: "interrupted — please try again" });
  } finally { await portal3.close(); }
});

test("disk guard: no new backups while the server disk is nearly full; logs: own sites only", async () => {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "guard@example.com", password: "correct-horse-battery", name: "Guard", acceptTerms: true } });
  const cookie = `rc_customer=${r.cookies.find((c) => c.name === "rc_customer").value}`;
  await db.query("UPDATE customers SET email_verified_at = now() WHERE email = 'guard@example.com'");
  const { rows: [svc] } = await db.query(`INSERT INTO hosting_services (customer_id, plan_id, status, billing_cycle, account, paid_until, last_backup_at)
    SELECT id, 'starter', 'active', 'annual', 'hguard1', now() + interval '200 days', now() - interval '30 days' FROM customers WHERE email = 'guard@example.com' RETURNING *`);
  const { rows: [site] } = await db.query("INSERT INTO hosting_sites (service_id, domain, temporary, status) VALUES ($1, 'h-hguard1.example.com', true, 'active') RETURNING id", [svc.id]);
  const jobs = [];
  const fake = { enabled: true, async run(job) { jobs.push(job); return job.action === "tail_log" ? { lines: ["GET / 200"] } : {}; } };
  let used = 95;
  const acfg = { ...admin.ctx.cfg, service: "portal", portalUrl: "http://portal.test", appsBaseDomain: "example.com" };
  const pctx = await createContext(acfg, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false; pctx.hostQueue = fake; pctx.diskUsedPct = () => used;
  const p = await buildPortalApp(acfg, { ctx: pctx });
  const call = (method, url, payload) => p.inject({ method, url, payload, headers: { cookie } });
  try {
    const b = await call("POST", `/api/account/hosting/${svc.id}/backups`);
    assert.equal(b.statusCode, 507);
    assert.match(b.json().error, /short on disk space/);
    assert.equal((await db.query("SELECT job FROM hosting_services WHERE id = $1", [svc.id])).rows[0].job, null, "nothing claimed");

    const night = createHosting({ db, cfg: {}, queue: fake, now: () => Date.parse(`${new Date().toISOString().slice(0, 10)}T02:00:00Z`), diskUsedPct: () => 86 });
    await db.query("UPDATE hosting_services SET last_backup_at = now() WHERE id <> $1", [svc.id]);
    await night.lifecycle();
    assert.equal(night.scheduledBackup(), null, "nightly backups pause over 85%");
    assert.ok(!jobs.some((j) => j.action === "backup"));

    const l = await call("GET", `/api/account/hosting/${svc.id}/logs?log=access&site=${site.id}`);
    assert.equal(l.statusCode, 200, l.body);
    assert.deepEqual(l.json(), { lines: ["GET / 200"] });
    assert.deepEqual(jobs.at(-1), { action: "tail_log", user: "hguard1", log: "access", domain: "h-hguard1.example.com", lines: 200 });
    assert.equal((await call("GET", `/api/account/hosting/${svc.id}/logs?log=php`)).statusCode, 200);
    assert.equal((await call("GET", `/api/account/hosting/${svc.id}/logs?log=error&site=00000000-0000-4000-8000-000000000000`)).statusCode, 404);
    assert.equal((await call("GET", `/api/account/hosting/${svc.id}/logs?log=shadow`)).statusCode, 400);
  } finally { await p.close(); }
});

test("deploy from GitHub: connect (repo checked first), deploy, push → redeploy, failed commit not retried, hook, token sealed, disconnect", async () => {
  const { normaliseRepo, remoteHead } = await import("../src/lib/hosting-git.js");
  assert.equal(normaliseRepo("https://github.com/Ada/my-site.git"), "Ada/my-site");
  assert.equal(normaliseRepo("git@github.com:ada/shop.git"), "ada/shop");
  assert.equal(normaliseRepo("github.com/ada/shop/tree/main"), "ada/shop");
  assert.equal(normaliseRepo("ada/../etc"), null);
  // The refs list GitHub serves to git (pkt-lines); the token goes in a header.
  const S1 = "1".repeat(40), S2 = "2".repeat(40), S3 = "3".repeat(40);
  let seen;
  const refs = (sha) => async (url, opts) => { seen = { url, opts }; return new Response(`001e# service=git-upload-pack\n0000015b${"f".repeat(40)} HEAD\0multi_ack\n003f${sha} refs/heads/main\n003f${"e".repeat(40)} refs/heads/mainline\n0000`); };
  assert.equal(await remoteHead("ada/shop", "main", "github_pat_x", { fetchImpl: refs(S1) }), S1);
  assert.match(seen.opts.headers.authorization, /^Basic /); assert.ok(!seen.url.includes("github_pat"));
  await assert.rejects(remoteHead("ada/shop", "dev", null, { fetchImpl: refs(S1) }), /no branch "dev"/);
  await assert.rejects(remoteHead("ada/nope", "main", null, { fetchImpl: async () => new Response("", { status: 404 }) }), /if it's private add a read-only token/);

  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "git@example.com", password: "correct-horse-battery", name: "Git", acceptTerms: true } });
  const cookie = `rc_customer=${r.cookies.find((c) => c.name === "rc_customer").value}`;
  await db.query("UPDATE customers SET email_verified_at = now() WHERE email = 'git@example.com'");
  const { rows: [svc] } = await db.query(`INSERT INTO hosting_services (customer_id, plan_id, status, billing_cycle, account, paid_until, last_backup_at, disk_checked_at)
    SELECT id, 'starter', 'active', 'annual', 'hgitgit', now() + interval '200 days', now(), now() FROM customers WHERE email = 'git@example.com' RETURNING *`);
  const { rows: [site] } = await db.query("INSERT INTO hosting_sites (service_id, domain, temporary, status) VALUES ($1, 'h-hgitgit.example.com', true, 'active') RETURNING id", [svc.id]);
  let head = S1, failNext = false;
  const jobs = [];
  const deploys = () => jobs.filter((j) => j.action === "git_deploy").length;
  const fake = { enabled: true, async run(job) { jobs.push(job); if (job.action !== "git_deploy") return {}; if (failNext) { failNext = false; throw new Error('no folder "dist" in the repo'); } return { sha: head, message: `commit ${head[0]}`, sizeMb: 1 }; } };
  const acfg = { ...admin.ctx.cfg, service: "portal", portalUrl: "http://portal.test", appsBaseDomain: "example.com" };
  const gctx = await createContext(acfg, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  const TOKEN = "github_pat_" + "Z".repeat(30);
  gctx.ownsDb = false; gctx.hostQueue = fake;
  gctx.gitHead = async (repo, branch, token) => { if (repo === "ada/secret" && token !== TOKEN) throw Object.assign(new Error("we can't see ada/secret"), { statusCode: 400 }); return head; };
  const p = await buildPortalApp(acfg, { ctx: gctx });
  const call = (method, url, payload) => p.inject({ method, url, payload, headers: { cookie } });
  const idle = async () => { for (let i = 0; i < 200; i++) { if (!(await db.query("SELECT job FROM hosting_services WHERE id = $1", [svc.id])).rows[0].job) return; await new Promise((res) => setTimeout(res, 10)); } throw new Error("task never finished"); };
  const git = async () => (await call("GET", "/api/account/hosting")).json().find((h) => h.id === svc.id).sites[0].git;
  const url = `/api/account/hosting/${svc.id}/sites/${site.id}/git`;
  // Other tests' accounts stay out of the worker's way.
  await db.query("UPDATE hosting_services SET last_backup_at = now(), disk_checked_at = now() WHERE id <> $1", [svc.id]);
  try {
    assert.equal((await call("PUT", url, { repo: "not a repo" })).statusCode, 400);
    const priv = await call("PUT", url, { repo: "ada/secret" });
    assert.equal(priv.statusCode, 400); assert.match(priv.json().error, /can't see/);
    assert.equal(deploys(), 0, "nothing deployed when the repo can't be read");

    const c = await call("PUT", url, { repo: "https://github.com/ada/secret", branch: "main", dir: "/dist/", token: TOKEN });
    assert.equal(c.statusCode, 202, c.body);
    await idle();
    assert.deepEqual(jobs.at(-1), { action: "git_deploy", user: "hgitgit", domain: "h-hgitgit.example.com", repo: "ada/secret", branch: "main", dir: "dist", token: TOKEN });
    let g = await git();
    assert.equal(g.status, "live"); assert.equal(g.sha, S1); assert.equal(g.private, true); assert.equal(g.dir, "dist");
    assert.match(g.hookUrl, /^http:\/\/portal\.test\/api\/hooks\/hosting-git\/[A-Za-z0-9_-]{32}$/);
    const { rows: [row] } = await db.query("SELECT git_token_enc FROM hosting_sites WHERE id = $1", [site.id]);
    assert.ok(row.git_token_enc && !row.git_token_enc.includes(TOKEN), "token sealed at rest");
    assert.ok(!(await call("GET", "/api/account/hosting")).body.includes(TOKEN), "never shown back");

    // The worker: same commit → nothing; a push → deployed with the saved token.
    const worker = createHosting({ db, cfg: { appsBaseDomain: "example.com", portalUrl: "http://portal.test" }, queue: fake, sealer: admin.ctx.sealer, mailer: () => ({ deliver: async () => {} }), gitHead: gctx.gitHead });
    await db.query("UPDATE hosting_sites SET git_checked_at = NULL WHERE id = $1", [site.id]);
    await worker.lifecycle(); await idle();
    assert.equal(deploys(), 1, "no new commit, no deploy");
    head = S2;
    await worker.lifecycle(); await idle();
    assert.equal(deploys(), 1, "checked at most every 3 minutes");
    // The push hook asks for a check now.
    const hook = await p.inject({ method: "POST", url: new URL(g.hookUrl).pathname, payload: { ref: "refs/heads/main" } });
    assert.equal(hook.statusCode, 200, hook.body);
    assert.equal((await p.inject({ method: "POST", url: "/api/hooks/hosting-git/" + "x".repeat(32), payload: {} })).statusCode, 404);
    await worker.lifecycle(); await idle();
    g = await git(); assert.equal(g.sha, S2); assert.equal(jobs.at(-1).token, TOKEN);

    // A commit that fails: the site keeps the last good one, customer emailed once, not retried until a newer commit.
    head = S3; failNext = true;
    await db.query("UPDATE hosting_sites SET git_checked_at = NULL WHERE id = $1", [site.id]);
    await worker.lifecycle(); await idle(); await new Promise((res) => setTimeout(res, 100));
    g = await git(); assert.equal(g.status, "failed"); assert.equal(g.sha, S2); assert.match(g.error, /no folder/);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE customer_id = $1 AND kind = 'hosting_git_failed'", [svc.customer_id])).rows[0].n, 1);
    const before = deploys();
    await db.query("UPDATE hosting_sites SET git_checked_at = NULL WHERE id = $1", [site.id]);
    await worker.lifecycle(); await idle();
    assert.equal(deploys(), before, "the failed commit isn't retried by itself");
    // "Deploy now" retries it.
    assert.equal((await call("POST", `${url}/deploy`)).statusCode, 202);
    await idle(); g = await git(); assert.equal(g.status, "live"); assert.equal(g.sha, S3);

    // Disconnect keeps the files and forgets the token; WordPress sites can't be connected.
    assert.equal((await call("DELETE", url)).statusCode, 200);
    assert.equal(await git(), null);
    assert.equal((await db.query("SELECT git_token_enc FROM hosting_sites WHERE id = $1", [site.id])).rows[0].git_token_enc, null);
    await db.query("UPDATE hosting_sites SET app = 'wordpress', app_status = 'installed' WHERE id = $1", [site.id]);
    assert.equal((await call("PUT", url, { repo: "ada/shop" })).statusCode, 409);
  } finally { await p.close(); }
});
