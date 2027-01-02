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

    // The owner's own account never pays: paused hosting (from before this rule) comes back by itself with a year
    // added, and later it renews itself instead of being paused. Someone else's late hosting is still paused.
    t += 60 * 86400000;
    await db.query("UPDATE customers SET owner_free = true WHERE id = $1", [svc.customer_id]);
    await db.query("UPDATE hosting_services SET status = 'suspended', suspend_reason = 'unpaid', paid_until = $2::timestamptz - interval '13 days' WHERE id = $1", [svc.id, new Date(t).toISOString()]);
    await hosting.lifecycle();
    let { rows: [mine] } = await db.query("SELECT status, suspend_reason, paid_until FROM hosting_services WHERE id = $1", [svc.id]);
    assert.equal(mine.status, "active", "the owner's paused hosting is back");
    let ahead = (new Date(mine.paid_until) - t) / 86400000;
    assert.ok(ahead > 360 && ahead < 367, `a year ahead (${ahead})`);
    t += 340 * 86400000; await hosting.lifecycle();
    ({ rows: [mine] } = await db.query("SELECT status, paid_until FROM hosting_services WHERE id = $1", [svc.id]));
    ahead = (new Date(mine.paid_until) - t) / 86400000;
    assert.equal(mine.status, "active"); assert.ok(ahead > 360, `renewed itself before the end (${ahead} days ahead)`);
    assert.equal(jobs.filter((j) => j.action === "suspend" && j.user === "hpanel1").length, 1, "never paused again");
    await db.query("UPDATE customers SET owner_free = false WHERE id = $1", [svc.customer_id]);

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
    // Sundays make the weekly one (the plan is daily, so every other night is a daily).
    assert.equal(jobs.filter((j) => j.action === "backup").at(-1).kind, new Date(t).getUTCDay() === 0 ? "weekly" : "daily");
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
    const { action, user, domain, repo, branch, dir, token } = jobs.at(-1);
    assert.deepEqual({ action, user, domain, repo, branch, dir, token }, { action: "git_deploy", user: "hgitgit", domain: "h-hgitgit.example.com", repo: "ada/secret", branch: "main", dir: "dist", token: TOKEN });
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

test("deploy from GitHub: secret keys, an app with settings, history with logs, one-click rollback (not undone by itself), preview links per branch", async () => {
  const S = (c) => c.repeat(40);
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "gitbuild@example.com", password: "correct-horse-battery", name: "Build", acceptTerms: true } });
  const cookie = `rc_customer=${r.cookies.find((c) => c.name === "rc_customer").value}`;
  await db.query("UPDATE customers SET email_verified_at = now() WHERE email = 'gitbuild@example.com'");
  const { rows: [svc] } = await db.query(`INSERT INTO hosting_services (customer_id, plan_id, status, billing_cycle, account, paid_until, last_backup_at, disk_checked_at)
    SELECT id, 'starter', 'active', 'annual', 'hgitbld', now() + interval '200 days', now(), now() FROM customers WHERE email = 'gitbuild@example.com' RETURNING *`);
  const { rows: [site] } = await db.query("INSERT INTO hosting_sites (service_id, domain, temporary, status) VALUES ($1, 'h-hgitbld.example.com', true, 'active') RETURNING id", [svc.id]);
  let refs = new Map([["main", S("1")]]), n = 0;
  const jobs = [];
  const rel = (k, sha) => `20261129-00000${k}-${sha.slice(0, 7)}`;
  const fake = { enabled: true, async run(job) {
    jobs.push(job);
    if (job.action === "git_deploy" && job.preview) {
      if (job.branch === "broken") throw Object.assign(new Error("the build stopped with an error (exit code 1)"), { log: "▸ $ npm run build\nerror TS2304: Cannot find name 'x'" });
      return { sha: refs.get(job.branch), message: `on ${job.branch}`, sizeMb: 1, runtime: "static", framework: "Vite", spa: true, log: "▸ Preview ready" };
    }
    if (job.action === "git_deploy") {
      n++;
      const sha = refs.get(job.branch);
      return { sha, message: `commit ${n}`, sizeMb: 2, release: rel(n, sha), runtime: "node", framework: "Next.js", start: "npm run start", spa: false, log: `▸ Detected Next.js\nbuild ${n} ok`, removed: n === 4 ? [rel(1, S("1"))] : [] };
    }
    if (job.action === "git_activate") return { release: job.release, log: "▸ The app is answering" };
    if (job.action === "preview_remove") return { removed: job.slug };
    return {};
  } };
  const acfg = { ...admin.ctx.cfg, service: "portal", portalUrl: "http://portal.test", appsBaseDomain: "example.com" };
  const gctx = await createContext(acfg, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  gctx.ownsDb = false; gctx.hostQueue = fake;
  const head = async (repo, branch) => { if (!refs.has(branch)) throw Object.assign(new Error(`there's no branch "${branch}"`), { statusCode: 400 }); return refs.get(branch); };
  gctx.gitHead = head;
  const p = await buildPortalApp(acfg, { ctx: gctx });
  const call = (method, url, payload) => p.inject({ method, url, payload, headers: { cookie } });
  const idle = async () => { for (let i = 0; i < 300; i++) { if (!(await db.query("SELECT job FROM hosting_services WHERE id = $1", [svc.id])).rows[0].job) return; await new Promise((res) => setTimeout(res, 10)); } throw new Error("task never finished"); };
  const git = async () => (await call("GET", "/api/account/hosting")).json().find((h) => h.id === svc.id).sites[0].git;
  const base = `/api/account/hosting/${svc.id}/sites/${site.id}`;
  const worker = createHosting({ db, cfg: { appsBaseDomain: "example.com", portalUrl: "http://portal.test" }, queue: fake, sealer: admin.ctx.sealer, mailer: () => ({ deliver: async () => {} }), gitHead: head, gitRefs: async () => new Map(refs) });
  const tick = async () => { await db.query("UPDATE hosting_sites SET git_checked_at = NULL WHERE id = $1", [site.id]); await worker.lifecycle(); await idle(); };
  const deploys = () => jobs.filter((j) => j.action === "git_deploy" && !j.preview);
  await db.query("UPDATE hosting_services SET last_backup_at = now(), disk_checked_at = now() WHERE id <> $1", [svc.id]);
  try {
    // Secret keys: names only come back, values sealed; server-owned names and multi-line values refused.
    assert.equal((await call("PUT", `${base}/env`, { key: "DATABASE_URL", value: "postgres://u:p@h/db" })).statusCode, 200);
    for (const bad of [{ key: "PATH", value: "x" }, { key: "1X", value: "x" }, { key: "APP_START", value: "x" }, { key: "OK", value: "a\nb" }]) assert.equal((await call("PUT", `${base}/env`, bad)).statusCode, 400, JSON.stringify(bad));
    const { rows: [sealed] } = await db.query("SELECT value_enc FROM hosting_env WHERE site_id = $1", [site.id]);
    assert.ok(!sealed.value_enc.includes("postgres://"), "sealed at rest");

    // Connect as an app with a start command and preview links on.
    const c = await call("PUT", `${base}/git`, { repo: "ada/app", mode: "app", start: "npm start", previews: true });
    assert.equal(c.statusCode, 202, c.body);
    assert.ok(!c.body.includes("postgres://"), "the value is never shown back");
    await idle();
    const j1 = deploys().at(-1);
    assert.equal(j1.mode, "app"); assert.equal(j1.start, "npm start"); assert.deepEqual(j1.env, { DATABASE_URL: "postgres://u:p@h/db" });
    assert.ok(j1.port >= 21000 && j1.port <= 29999); assert.equal(j1.plan.ram_mb > 0, true); assert.equal(j1.live, undefined);
    let g = await git();
    assert.equal(g.status, "live"); assert.equal(g.runtime, "node"); assert.equal(g.framework, "Next.js"); assert.equal(g.port, j1.port);
    assert.deepEqual(g.env.map((e) => e.key), ["DATABASE_URL"]);
    assert.equal(g.deploys.length, 1); assert.equal(g.deploys[0].live, true); assert.equal(g.deploys[0].trigger, "connect"); assert.equal(g.deploys[0].canRollback, false);
    const first = g.deploys[0].id;
    assert.match((await call("GET", `${base}/git/deploys/${first}/log`)).json().log, /build 1 ok/);

    // A push: deployed, handing the live version's settings over in case the new one won't start.
    refs.set("main", S("2"));
    await tick();
    const j2 = deploys().at(-1);
    assert.equal(j2.live, rel(1, S("1"))); assert.deepEqual(j2.liveSettings, { runtime: "node", start: "npm run start", spa: false });
    g = await git();
    assert.equal(g.sha, S("2")); assert.equal(g.deploys[0].live, true); assert.equal(g.deploys[0].trigger, "push"); assert.equal(g.deploys[1].canRollback, true);

    // Rollback to the first version: the app restarts on it, with today's secret keys.
    assert.equal((await call("POST", `${base}/git/deploys/${first}/rollback`)).statusCode, 202);
    await idle();
    const act = jobs.at(-1);
    assert.equal(act.action, "git_activate"); assert.equal(act.release, rel(1, S("1"))); assert.equal(act.start, "npm run start"); assert.deepEqual(act.env, { DATABASE_URL: "postgres://u:p@h/db" });
    g = await git();
    assert.equal(g.sha, S("1")); assert.equal(g.rolledBack, true); assert.equal(g.deploys[0].kind, "rollback"); assert.equal(g.deploys[0].live, true);
    assert.equal((await call("POST", `${base}/git/deploys/${first}/rollback`)).statusCode, 400, "already live");
    // …and the newest commit isn't put straight back by the next check.
    await tick();
    assert.equal(deploys().length, 2, "a rollback isn't undone by itself");

    // Preview links: a new branch gets one at its own address; a broken branch fails once and isn't retried; a deleted branch loses it.
    refs.set("feature/menu", S("3"));
    await tick();
    const pj = jobs.at(-1);
    assert.equal(pj.action, "git_deploy"); assert.equal(pj.branch, "feature/menu"); assert.equal(pj.preview.slug, "feature-menu");
    assert.match(pj.preview.host, /^feature-menu--[a-z2-9]{6}\.example\.com$/);
    g = await git();
    assert.deepEqual(g.previews.map((x) => [x.branch, x.status, x.url]), [["feature/menu", "live", `https://${pj.preview.host}`]]);
    assert.equal(deploys().length, 2, "the live site isn't redeployed for a preview");
    refs.set("broken", S("4"));
    await tick();
    g = await git();
    const broken = g.previews.find((x) => x.branch === "broken");
    assert.equal(broken.status, "failed"); assert.match(broken.error, /exit code 1/);
    const failedLog = g.deploys.find((d) => d.kind === "preview" && d.status === "failed");
    assert.match((await call("GET", `${base}/git/deploys/${failedLog.id}/log`)).json().log, /Cannot find name 'x'/);
    const before = jobs.length;
    await tick();
    assert.equal(jobs.length, before, "a failed preview commit isn't retried until a new push");
    refs.delete("feature/menu");
    await tick();
    assert.equal(jobs.at(-1).action, "preview_remove"); assert.equal(jobs.at(-1).slug, "feature-menu");
    assert.deepEqual((await git()).previews.map((x) => x.branch), ["broken"]);

    // A new push after the rollback goes live as usual; once the oldest release is gone it can't be put back.
    refs.set("main", S("5"));
    await tick();
    g = await git(); assert.equal(g.sha, S("5")); assert.equal(g.rolledBack, false);
    refs.set("main", S("6"));
    await tick();
    g = await git();
    assert.equal(g.deploys.find((d) => d.id === first).kept, false);
    assert.equal((await call("POST", `${base}/git/deploys/${first}/rollback`)).statusCode, 400);

    // Previews off: the rest go. Secret key removed.
    assert.equal((await call("PUT", `${base}/git`, { repo: "ada/app", previews: false })).statusCode, 202);
    await idle();
    for (let i = 0; i < 300 && (await git()).previews.length; i++) await new Promise((res) => setTimeout(res, 20));
    assert.deepEqual((await git()).previews, []);
    assert.equal((await call("DELETE", `${base}/env/DATABASE_URL`)).statusCode, 200);
    assert.deepEqual((await git()).env, []);
  } finally { await p.close(); }
});

test("global CDN: one Cloudflare rule lists exactly the sites with it on (the owner's own rule untouched); deploys and the panel clear the cache; admin can turn it off for everyone", async () => {
  const { createCdn, CDN_REF } = await import("../src/lib/cdn.js");
  // A fake Cloudflare zone: the owner's rule plus whatever we add.
  const zone = { id: "rs1", rules: [{ id: "own", ref: "own", description: "Cache public pages", expression: '(http.host in {"royalmancloud.com"})' }] };
  const calls = [];
  const fetchImpl = async (url, opts) => {
    const path = url.replace(/^.*\/zones\/z1/, ""), body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ method: opts.method, path, body });
    if (opts.method === "GET") return Response.json({ success: true, result: zone });
    if (opts.method === "POST" && path === "/rulesets/rs1/rules") { zone.rules.push({ ...body, id: "mine" }); return Response.json({ success: true, result: zone }); }
    if (opts.method === "PATCH") { Object.assign(zone.rules.find((r) => r.id === "mine"), body); return Response.json({ success: true, result: zone }); }
    if (opts.method === "DELETE") { zone.rules = zone.rules.filter((r) => r.id !== "mine"); return Response.json({ success: true, result: zone }); }
    if (path === "/purge_cache") return Response.json({ success: true, result: { id: "p" } });
    return Response.json({ success: false, errors: [{ message: "unexpected" }] });
  };
  const cdn = createCdn({ cloudflare: { zoneId: "z1", apiToken: "t" } }, { db, fetchImpl });
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "cdn@example.com", password: "correct-horse-battery", name: "Cdn", acceptTerms: true } });
  const cookie = `rc_customer=${r.cookies.find((c) => c.name === "rc_customer").value}`;
  await db.query("UPDATE customers SET email_verified_at = now() WHERE email = 'cdn@example.com'");
  const { rows: [svc] } = await db.query(`INSERT INTO hosting_services (customer_id, plan_id, status, billing_cycle, account, paid_until, last_backup_at, disk_checked_at)
    SELECT id, 'starter', 'active', 'annual', 'hcdncdn', now() + interval '200 days', now(), now() FROM customers WHERE email = 'cdn@example.com' RETURNING *`);
  const { rows: [site] } = await db.query("INSERT INTO hosting_sites (service_id, domain, temporary, status) VALUES ($1, 'h-hcdncdn.example.com', true, 'active') RETURNING id", [svc.id]);
  const jobs = [];
  const fake = { enabled: true, async run(job) { jobs.push(job); return job.action === "git_deploy" ? { sha: "a".repeat(40), message: "m", sizeMb: 1, release: "20261129-000001-aaaaaaa", runtime: "static", log: "" } : {}; } };
  const acfg = { ...admin.ctx.cfg, service: "portal", portalUrl: "http://portal.test", appsBaseDomain: "example.com" };
  const gctx = await createContext(acfg, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  gctx.ownsDb = false; gctx.hostQueue = fake; gctx.cdn = cdn; gctx.gitHead = async () => "a".repeat(40);
  const p = await buildPortalApp(acfg, { ctx: gctx });
  const call = (method, url, payload) => p.inject({ method, url, payload, headers: { cookie } });
  const base = `/api/account/hosting/${svc.id}/sites/${site.id}`;
  const siteView = async () => (await call("GET", "/api/account/hosting")).json().find((h) => h.id === svc.id).sites[0];
  try {
    assert.deepEqual((await siteView()).cdn, { available: true, on: true, ttl: 600, ttls: [60, 600, 3600, 86400], purgedAt: null, kind: "files" }, "on by default for every customer");
    // The worker puts the default on the server by itself.
    const worker = createHosting({ db, cfg: { appsBaseDomain: "example.com", portalUrl: "http://portal.test" }, queue: fake, cdn, mailer: () => ({ deliver: async () => {} }) });
    await db.query("UPDATE hosting_services SET last_backup_at = now(), disk_checked_at = now()");
    await worker.lifecycle();
    assert.ok(jobs.some((j) => j.action === "set_site_cdn" && j.domain === "h-hcdncdn.example.com" && j.ttl === 600));
    assert.equal((await db.query("SELECT cdn_applied FROM hosting_sites WHERE id = $1", [site.id])).rows[0].cdn_applied, 600);
    await worker.lifecycle();
    assert.equal(jobs.filter((j) => j.action === "set_site_cdn" && j.domain === "h-hcdncdn.example.com").length, 1, "applied once");
    assert.equal((await call("PUT", `${base}/cdn`, { on: true, ttl: 77 })).statusCode, 400);
    const on = await call("PUT", `${base}/cdn`, { on: true, ttl: 600 });
    assert.equal(on.statusCode, 200, on.body);
    assert.deepEqual(jobs.at(-1), { action: "set_site_cdn", user: "hcdncdn", domain: "h-hcdncdn.example.com", ttl: 600 });
    const mine = zone.rules.find((x) => x.ref === CDN_REF);
    assert.match(mine.expression, /"h-hcdncdn\.example\.com"/);
    assert.deepEqual(mine.action_parameters.edge_ttl, { mode: "bypass_by_default" }, "only what nginx marks is cached");
    assert.equal(zone.rules.find((x) => x.id === "own").expression, '(http.host in {"royalmancloud.com"})', "the owner's own rule is untouched");
    assert.ok(calls.some((c) => c.path === "/purge_cache" && c.body.hosts[0] === "h-hcdncdn.example.com"));
    assert.equal((await siteView()).cdn.on, true);
    // A deploy clears Cloudflare's copy once the new version is live.
    const purges = () => calls.filter((c) => c.path === "/purge_cache").length;
    const before = purges();
    assert.equal((await call("PUT", `${base}/git`, { repo: "ada/site" })).statusCode, 202);
    for (let i = 0; i < 300 && purges() === before; i++) await new Promise((res) => setTimeout(res, 10));
    assert.equal(purges(), before + 1);
    // "Clear cache".
    assert.equal((await call("POST", `${base}/cdn/purge`)).statusCode, 200);
    assert.ok((await siteView()).cdn.purgedAt);
    // A paused account drops out of the rule at the next sync; nothing left → the rule goes.
    await db.query("UPDATE hosting_services SET status = 'suspended' WHERE id = $1", [svc.id]);
    const listed = () => (zone.rules.find((x) => x.ref === CDN_REF)?.expression ?? "").includes('"h-hcdncdn.example.com"');
    await cdn.sync();
    assert.equal(listed(), false);
    await db.query("UPDATE hosting_services SET status = 'active' WHERE id = $1", [svc.id]);
    await cdn.sync();
    assert.equal(listed(), true);
    // Admin: off for everyone.
    admin.ctx.cdn = cdn;
    await db.query("INSERT INTO settings (key, value) VALUES ('hosting_cdn_enabled', 'false') ON CONFLICT (key) DO UPDATE SET value = 'false'");
    await cdn.sync();
    assert.equal(zone.rules.some((x) => x.ref === CDN_REF), false);
    assert.equal((await siteView()).cdn.available, false);
    assert.equal((await call("PUT", `${base}/cdn`, { on: true })).statusCode, 503);
    assert.equal((await cdn.status()).enabled, false);
  } finally {
    await db.query("DELETE FROM settings WHERE key IN ('hosting_cdn_enabled', 'hosting_cdn_status')");
    await db.query("UPDATE hosting_sites SET cdn = false WHERE id = $1", [site.id]);
    await p.close();
  }
});

test("uptime promise: outages counted from real checks (and while the checker was away); under 99.9% a month, the wallet is credited once with an email", async () => {
  const { createHostingUptime, creditPct } = await import("../src/lib/hosting-uptime.js");
  assert.equal(creditPct(99.95), 0); assert.equal(creditPct(99.5), 10); assert.equal(creditPct(98), 25); assert.equal(creditPct(90), 50);
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "sla@example.com", password: "correct-horse-battery", name: "Sla", acceptTerms: true } });
  const { rows: [svc] } = await db.query(`INSERT INTO hosting_services (customer_id, plan_id, status, billing_cycle, account, paid_until, last_backup_at, disk_checked_at, created_at)
    SELECT id, 'starter', 'active', 'monthly', 'hslasla', now() + interval '200 days', now(), now(), '2026-09-01' FROM customers WHERE email = 'sla@example.com' RETURNING *`);
  const { rows: [site] } = await db.query("INSERT INTO hosting_sites (service_id, domain, temporary, status) VALUES ($1, 'h-hslasla.example.com', true, 'active') RETURNING id", [svc.id]);
  // Only this test's site is checked.
  await db.query("UPDATE hosting_sites SET status = 'removed' WHERE id <> $1 AND status = 'active'", [site.id]).catch(() => db.query("UPDATE hosting_services SET status = 'suspended' WHERE id <> $1 AND status = 'active'", [svc.id]));
  let t = Date.parse("2026-10-10T10:00:00Z"), answer = 204;
  const hits = [], notes = [];
  const u = createHostingUptime({ db, cfg: { portalUrl: "http://portal.test" }, now: () => t, notify: async (...a) => notes.push(a),
    fetchImpl: async (url) => { hits.push(url); if (answer === 0) throw new Error("timeout"); return new Response(null, { status: answer }); } });
  await db.query("DELETE FROM settings WHERE key IN ('hosting_uptime_round', 'hosting_sla_month')");
  await u.round();
  assert.equal(hits[0], "https://h-hslasla.example.com/__royalman_up", "our own check address, not the customer's page");
  // Down 3 hours (2 failures in a row open it, a success closes it).
  answer = 0; t += 2 * 60_000; await u.round(); t += 2 * 60_000; await u.round();
  const { rows: [open] } = await db.query("SELECT * FROM hosting_outages WHERE site_id = $1 AND ended_at IS NULL", [site.id]);
  assert.ok(open, "outage opened after 2 failures");
  t += 3 * 3600_000; answer = 204; await u.round();
  // The checker away for an hour counts too.
  t += 3600_000; await u.round();
  const { rows: outs } = await db.query("SELECT cause, started_at, ended_at FROM hosting_outages WHERE site_id = $1 ORDER BY started_at", [site.id]);
  assert.equal(outs[0].cause, "check"); assert.ok(outs.some((o) => o.cause === "server"), "time the checker was away counts too (overlaps are merged below)");
  const min = await u.downtime(svc.id, Date.parse("2026-09-30T23:00:00Z"), Date.parse("2026-10-31T23:00:00Z"));
  assert.ok(min > 240 && min < 250, `about 4 hours down: ${min}`);
  // 1 November (Lagos): October was ~99.46% → 10% of the month's price back, once.
  t = Date.parse("2026-11-01T06:00:00Z");
  const credits = await u.monthly();
  assert.equal(credits.length, 1); assert.equal(credits[0].credit_pct, 10); assert.equal(credits[0].month, "2026-10");
  const { rows: [plan] } = await db.query("SELECT price_monthly FROM hosting_plans WHERE id = 'starter'");
  assert.equal(Number(credits[0].credit_kobo), Math.round(Number(plan.price_monthly) / 10 / 100) * 100);
  const { rows: [w] } = await db.query("SELECT w.balance, (SELECT count(*)::int FROM wallet_tx x WHERE x.customer_id = w.customer_id AND x.kind = 'credit') AS n FROM wallets w WHERE w.customer_id = $1", [svc.customer_id]);
  assert.equal(Number(w.balance), Number(credits[0].credit_kobo)); assert.equal(w.n, 1);
  const credit = notes.filter((n) => n[1] === "hosting_sla_credit");
  assert.equal(credit.length, 1); assert.match(credit[0][2], /credited ₦/);
  assert.deepEqual(notes.filter((n) => n[1] !== "hosting_sla_credit").map((n) => n[1]), ["hosting_down", "hosting_up"], "the customer is told when it goes down and when it is back");
  assert.deepEqual(await u.monthly(), [], "never twice");
  // The panel shows this month and the refund.
  const cookie = `rc_customer=${r.cookies.find((c) => c.name === "rc_customer").value}`;
  await db.query("UPDATE customers SET email_verified_at = now() WHERE email = 'sla@example.com'");
  const h = (await portal.inject({ method: "GET", url: "/api/account/hosting", headers: { cookie } })).json().find((x) => x.id === svc.id);
  assert.equal(h.uptime.promise, 99.9); assert.equal(h.uptime.credits[0].month, "2026-10"); assert.equal(h.uptime.credits[0].pct, 10);
});

test("light-data: the 3G score weighs the home page and its own files (other sites' files ignored), with tips", async () => {
  const { measure, resources, grade } = await import("../src/lib/page-weight.js");
  const html = `<html><link rel="stylesheet" href="/s.css"><script src="/app.js"></script><img src="/hero.png"><img srcset="/a.jpg 1x, /b.jpg 2x"><img src="https://cdn.other.com/x.png"><div style="background:url('/bg.jpg')"></div></html>`;
  assert.deepEqual(resources(html, "https://ada.com.ng/").map((u) => new URL(u).pathname).sort(), ["/app.js", "/b.jpg", "/bg.jpg", "/hero.png", "/s.css"]);
  // Next.js images: weighed at the phone-sized copy, not the 3840 px fallback in src.
  const nextImg = `<img sizes="100vw" srcSet="/_next/image?url=p.jpg&amp;w=640&amp;q=75 640w, /_next/image?url=p.jpg&amp;w=1080&amp;q=75 1080w, /_next/image?url=p.jpg&amp;w=3840&amp;q=75 3840w" src="/_next/image?url=p.jpg&amp;w=3840&amp;q=75"/>`;
  assert.deepEqual(resources(nextImg, "https://ada.com.ng/").map((u) => new URL(u).searchParams.get("w")), ["1080"]);
  const sizes = { "/": html.length, "/s.css": 20_000, "/app.js": 900_000, "/hero.png": 1_300_000, "/b.jpg": 100_000, "/bg.jpg": 80_000 };
  const types = { css: "text/css", js: "application/javascript", png: "image/png", jpg: "image/jpeg" };
  const fetchImpl = async (url) => {
    const p = new URL(url).pathname;
    if (p === "/") return new Response(html, { headers: { "content-type": "text/html" } });
    return new Response(null, { headers: { "content-length": String(sizes[p]), "content-type": types[p.split(".").pop()] } });
  };
  const w = await measure("ada.com.ng", { fetchImpl });
  assert.equal(w.requests, 6); assert.equal(w.grade, "B"); assert.equal(w.label, "OK on 3G");
  assert.equal(w.heaviest[0].path, "/hero.png");
  assert.ok(w.tips.some((x) => /over 300 KB/.test(x))); assert.ok(w.tips.some((x) => /JavaScript/.test(x)));
  assert.equal(grade(500_000, 10).grade, "A"); assert.equal(grade(9_000_000, 10).grade, "D");
});

test("business-in-a-box: the page lists every part with today's price; the discount comes off only when one new order has them all", async () => {
  const { isBox, boxSettings } = await import("../src/lib/business-box.js");
  const all = [{ kind: "domain_register", ref: {} }, { kind: "hosting", ref: {} }, { kind: "number", ref: {} },
    ...["cac-business-name", "website-starter", "business-email"].map((packageId) => ({ kind: "service", ref: { packageId } }))];
  assert.equal(isBox(all), true);
  assert.equal(isBox(all.filter((l) => l.kind !== "number")), false, "a part missing: no bundle");
  assert.equal(isBox(all.map((l) => (l.kind === "hosting" ? { ...l, ref: { renewOf: "x" } } : l))), false, "renewals don't count");
  await db.query("DELETE FROM settings WHERE key = 'business_box'");
  assert.deepEqual(await boxSettings(db), { enabled: true, discountPct: 0 }, "no discount until the owner sets one");
  await db.query("INSERT INTO settings (key, value) VALUES ('business_box', '{\"enabled\":true,\"discountPct\":99}')");
  assert.equal((await boxSettings(db)).discountPct, 30, "capped");
  const r = await portal.inject({ method: "GET", url: "/api/public/business-box" });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.json().parts.map((p) => p.key), ["cac-business-name", "website-starter", "business-email", "hosting", "number"]);
  await db.query("DELETE FROM settings WHERE key = 'business_box'");
});

test("bank transfer to your own account number: off until switched on; BVN never stored; a transfer credits the wallet once, at the amount Korapay confirms", async () => {
  const { openAccount, creditTransfer } = await import("../src/lib/virtual-accounts.js");
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "va@example.com", password: "correct-horse-battery", name: "Ada Obi", acceptTerms: true } });
  const { rows: [customer] } = await db.query("SELECT * FROM customers WHERE email = 'va@example.com'");
  let made = null;
  const payments = {
    kind: "korapay",
    async createVirtualAccount(a) { made = a; return { accountNumber: "9900112233", accountName: "Ada Obi", bankName: "Wema Bank" }; },
    async verify(ref) { return ref === "pending" ? { paid: false, raw: { status: "processing" } } : { paid: true, amount: 2_500_000, currency: "NGN", raw: { status: "success", fee: "375.00" } }; },
  };
  await db.query("DELETE FROM settings WHERE key = 'virtual_accounts'");
  await assert.rejects(openAccount({ db, payments, customer, bvn: "12345678901" }), /aren't open yet/);
  await db.query("INSERT INTO settings (key, value) VALUES ('virtual_accounts', '{\"enabled\":true}')");
  await assert.rejects(openAccount({ db, payments, customer, bvn: "123" }), /11 digits/);
  const acct = await openAccount({ db, payments, customer, bvn: "12345678901" });
  assert.deepEqual({ number: acct.number, bank: acct.bank }, { number: "9900112233", bank: "Wema Bank" });
  assert.equal(made.reference, `rcva-${customer.id}`);
  const { rows: [row] } = await db.query("SELECT * FROM virtual_accounts WHERE customer_id = $1", [customer.id]);
  assert.ok(!JSON.stringify(row).includes("12345678901"), "the BVN isn't kept");
  assert.equal((await openAccount({ db, payments, customer, bvn: "12345678901" })).number, "9900112233", "one account per customer");
  // A transfer: the webhook names the account; the amount comes from Korapay's own record.
  const notes = [];
  const data = { reference: "KPY-tr-1", amount: 999_999, virtual_bank_account_details: { virtual_bank_account: { account_reference: `rcva-${customer.id}` } } };
  const out = await creditTransfer({ db, payments, data, notify: async (...a) => notes.push(a) });
  assert.deepEqual(out, { ok: true, credited: true, amount: 2_462_500, fee: 37_500 }, "Korapay's fee is taken from the transfer");
  assert.equal((await creditTransfer({ db, payments, data, notify: async (...a) => notes.push(a) })).credited, false, "a retried webhook doesn't pay twice");
  const { rows: [w] } = await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [customer.id]);
  assert.equal(Number(w.balance), 2_462_500); assert.equal(notes.length, 1);
  assert.match(notes[0][3], /bank charge of ₦375 was taken, so ₦24,625 was added/);
  assert.deepEqual(await creditTransfer({ db, payments, data: { ...data, reference: "pending" } }), { retry: true, status: "processing" });
  assert.equal(await creditTransfer({ db, payments, data: { reference: "KPY-card" } }), null, "an ordinary card payment isn't touched");
  // The customer's wallet page.
  const cookie = `rc_customer=${r.cookies.find((c) => c.name === "rc_customer").value}`;
  const wv = (await portal.inject({ method: "GET", url: "/api/account/wallet", headers: { cookie } })).json();
  assert.equal(wv.balance, 2_462_500); assert.equal(wv.bank.account.number, "9900112233"); assert.equal(wv.tx[0].kind, "topup");
  await db.query("DELETE FROM settings WHERE key = 'virtual_accounts'");
});

test("WhatsApp: link by sending LINK <code>; commands answer at once; alerts go out once (free inside 24 h, template outside, nothing without one); Meta's signature is checked", async () => {
  const crypto = await import("node:crypto");
  const { createWhatsApp, whatsappActions } = await import("../src/lib/whatsapp.js");
  const sent = [];
  const fetchImpl = async (url, opts) => { sent.push(JSON.parse(opts.body)); return Response.json({ messages: [{ id: "wamid" }] }); };
  const wcfg = { portalUrl: "http://portal.test", whatsapp: { token: "t", phoneNumberId: "pn1", appSecret: "app-secret", verifyToken: "vt", displayNumber: "2348000000001", template: "" } };
  let t = Date.now();
  const wa = createWhatsApp(wcfg, { db, fetchImpl, now: () => t });
  const purged = [];
  const actions = whatsappActions({ db, cfg: wcfg, hostQueue: { enabled: true, run: async (j) => ({ restarted: ["PHP", "ada.com.ng"] }) }, cdn: { configured: true, purge: async (h) => purged.push(...h) } });
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "wa@example.com", password: "correct-horse-battery", name: "Ada Obi", acceptTerms: true } });
  const cookie = `rc_customer=${r.cookies.find((c) => c.name === "rc_customer").value}`;
  await db.query("UPDATE customers SET email_verified_at = now() WHERE email = 'wa@example.com'");
  const { rows: [cust] } = await db.query("SELECT id FROM customers WHERE email = 'wa@example.com'");
  // The portal with WhatsApp set up.
  const acfg = { ...admin.ctx.cfg, service: "portal", portalUrl: "http://portal.test", ...wcfg };
  const gctx = await createContext(acfg, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  gctx.ownsDb = false; gctx.whatsapp = wa; gctx.whatsappActions = actions;
  const p = await buildPortalApp(acfg, { ctx: gctx });
  try {
    const link = (await p.inject({ method: "POST", url: "/api/account/whatsapp/link", headers: { cookie } })).json();
    assert.match(link.code, /^\d{6}$/); assert.equal(link.url, `https://wa.me/2348000000001?text=LINK%20${link.code}`);
    // Meta delivers the customer's message (signed).
    const deliver = async (from, text, id) => {
      const raw = JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ id, from, type: "text", text: { body: text } }] } }] }] });
      const sig = "sha256=" + crypto.createHmac("sha256", "app-secret").update(raw).digest("hex");
      return p.inject({ method: "POST", url: "/api/hooks/whatsapp", payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": sig } });
    };
    assert.equal((await p.inject({ method: "POST", url: "/api/hooks/whatsapp", payload: "{}", headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=bad" } })).statusCode, 401);
    assert.equal((await deliver("2348031112222", "link 000000", "m0")).statusCode, 200);
    assert.match(sent.at(-1).text.body, /isn't valid/);
    await deliver("2348031112222", `LINK ${link.code}`, "m1");
    assert.match(sent.at(-1).text.body, /linked/); assert.equal(sent.at(-1).to, "2348031112222");
    const v = (await p.inject({ method: "GET", url: "/api/account/whatsapp", headers: { cookie } })).json();
    assert.equal(v.linked, true); assert.equal(v.number, "+234 ••• 2222");
    await deliver("2348031112222", `LINK ${link.code}`, "m1");
    assert.equal(sent.filter((m) => /linked/.test(m.text?.body ?? "")).length, 1, "the same message twice is handled once");
    // Commands.
    await deliver("2348031112222", "Status", "m2"); assert.match(sent.at(-1).text.body, /Wallet: ₦/);
    await deliver("2348031112222", "restart", "m3"); assert.match(sent.at(-1).text.body, /Done|no active hosting/);
    await deliver("2348031112222", "renew", "m4"); assert.match(sent.at(-1).text.body, /Nothing is due|Renew in one tap/);
    await deliver("2348031112222", "hello", "m5"); assert.match(sent.at(-1).text.body, /STATUS/);
    await deliver("2349990000000", "status", "m6"); assert.match(sent.at(-1).text.body, /Link WhatsApp/, "an unknown number is told how to link");
    // Alerts: inside 24 h → free text; outside without a template → nothing; with a template → the template.
    await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1, 'hosting_down', 'ada.com.ng is down', 'We are on it.', 'wa-test-1')", [cust.id]);
    const before = sent.length;
    assert.equal(await wa.flush(), 1); assert.match(sent.at(-1).text.body, /\*ada\.com\.ng is down\*/);
    assert.equal(await wa.flush(), 0, "once");
    t += 25 * 3600_000;
    await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1, 'hosting_up', 'back', 'ok', 'wa-test-2')", [cust.id]);
    assert.equal(await wa.flush(), 0, "outside the window with no template: not sent");
    const wt = createWhatsApp({ ...wcfg, whatsapp: { ...wcfg.whatsapp, template: "royalman_alert" } }, { db, fetchImpl, now: () => t });
    await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1, 'hosting_up', 'back again', 'ok', 'wa-test-3')", [cust.id]);
    assert.equal(await wt.flush(), 1); assert.equal(sent.at(-1).type, "template"); assert.equal(sent.at(-1).template.name, "royalman_alert");
    assert.equal(sent.length - before, 2);
    // STOP turns alerts off.
    await deliver("2348031112222", "STOP", "m7");
    assert.equal((await p.inject({ method: "GET", url: "/api/account/whatsapp", headers: { cookie } })).json().alerts, false);
    // Meta's set-up check.
    assert.equal((await p.inject({ method: "GET", url: "/api/hooks/whatsapp?hub.mode=subscribe&hub.verify_token=vt&hub.challenge=42" })).body, "42");
    assert.equal((await p.inject({ method: "GET", url: "/api/hooks/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=42" })).statusCode, 403);
  } finally { await p.close(); }
});

test("Telegram: link with t.me/<bot>?start=<code>; commands answer at once; alerts go out once; the secret header is checked; the webhook sets itself", async () => {
  const { createTelegramBot, toHtml } = await import("../src/lib/telegram-bot.js");
  const { whatsappActions } = await import("../src/lib/whatsapp.js");
  assert.equal(toHtml("*Hi* <b> & co"), "<b>Hi</b> &lt;b&gt; &amp; co");
  const sent = [], calls = [];
  let hook = "";
  const fetchImpl = async (url, opts) => {
    const method = url.split("/").pop(), body = JSON.parse(opts.body);
    calls.push(method);
    if (method === "sendMessage") { if (body.chat_id === 666) return Response.json({ ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" }); sent.push(body); }
    if (method === "getMe") return Response.json({ ok: true, result: { username: "RoyalmanCloudBot" } });
    if (method === "getWebhookInfo") return Response.json({ ok: true, result: { url: hook } });
    if (method === "setWebhook") hook = body.url;
    return Response.json({ ok: true, result: true });
  };
  const tcfg = { portalUrl: "https://portal.test", telegramBot: { token: "123:abc" } };
  const tg = createTelegramBot(tcfg, { db, fetchImpl });
  assert.equal(await tg.ensureWebhook(), true); assert.equal(hook, "https://portal.test/api/hooks/telegram");
  assert.equal(await tg.ensureWebhook(), false, "already set: nothing to do");
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "tg@example.com", password: "correct-horse-battery", name: "Bola Ade", acceptTerms: true } });
  const cookie = `rc_customer=${r.cookies.find((c) => c.name === "rc_customer").value}`;
  const { rows: [cust] } = await db.query("SELECT id FROM customers WHERE email = 'tg@example.com'");
  const acfg = { ...admin.ctx.cfg, service: "portal", portalUrl: "https://portal.test", ...tcfg };
  const gctx = await createContext(acfg, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true, telegramBot: tg });
  gctx.ownsDb = false;
  gctx.whatsappActions = whatsappActions({ db, cfg: acfg, hostQueue: { enabled: false }, cdn: { configured: false } });
  const p = await buildPortalApp(acfg, { ctx: gctx });
  try {
    const link = (await p.inject({ method: "POST", url: "/api/account/telegram/link", headers: { cookie } })).json();
    assert.equal(link.url, `https://t.me/RoyalmanCloudBot?start=${link.code}`);
    let id = 1;
    const deliver = (chatId, text, secret = tg.secret) => p.inject({ method: "POST", url: "/api/hooks/telegram", headers: { "x-telegram-bot-api-secret-token": secret },
      payload: { update_id: id++, message: { message_id: 1, chat: { id: chatId, type: "private" }, from: { id: chatId, username: "bola" }, text } } });
    assert.equal((await deliver(555, "/status", "wrong")).statusCode, 401);
    await deliver(555, "/status"); assert.match(sent.at(-1).text, /Link Telegram/, "not linked yet: told how");
    await deliver(555, `/start ${link.code}`); assert.match(sent.at(-1).text, /linked/);
    const v = (await p.inject({ method: "GET", url: "/api/account/telegram", headers: { cookie } })).json();
    assert.equal(v.linked, true); assert.equal(v.username, "bola"); assert.equal(v.bot, "@RoyalmanCloudBot");
    await deliver(555, "/status@RoyalmanCloudBot"); assert.match(sent.at(-1).text, /Wallet: ₦/);
    await deliver(555, "/renew"); assert.match(sent.at(-1).text, /Nothing is due|Renew in one tap/);
    await deliver(555, "hello"); assert.match(sent.at(-1).text, /\/status/);
    // Alerts once, in bold.
    await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1, 'service_update', 'Your website is ready', 'Good news.', 'tg-test-1')", [cust.id]);
    await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1, 'auth_code', 'Your code', '123456', 'tg-test-2')", [cust.id]);
    assert.equal(await tg.flush(), 1); assert.match(sent.at(-1).text, /<b>Your website is ready<\/b>/);
    assert.equal(await tg.flush(), 0, "once; sign-in codes never go to Telegram");
    // /stop and /start.
    await deliver(555, "/stop");
    assert.equal((await p.inject({ method: "GET", url: "/api/account/telegram", headers: { cookie } })).json().alerts, false);
    await deliver(555, "/start");
    assert.equal((await p.inject({ method: "GET", url: "/api/account/telegram", headers: { cookie } })).json().alerts, true);
    // Blocked the bot: the chat is dropped instead of retried forever.
    await db.query("UPDATE customer_telegram SET chat_id = 666 WHERE customer_id = $1", [cust.id]);
    await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1, 'hosting_down', 'down', 'x', 'tg-test-3')", [cust.id]);
    await tg.flush();
    assert.equal((await db.query("SELECT chat_id FROM customer_telegram WHERE customer_id = $1", [cust.id])).rows[0].chat_id, null);
  } finally { await p.close(); }
});

test("agency mode: approved agency's page; clients who sign up there pay the agency's price; once paid, the markup goes to the agency's wallet once", async () => {
  const reg = async (email, extra = {}) => {
    const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Agency Test", acceptTerms: true, ...extra } });
    assert.equal(r.statusCode, 201, r.body);
    await db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1", [email]);
    const cookie = `rc_customer=${r.cookies.find((c) => c.name === "rc_customer").value}`;
    return (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie } });
  };
  const ag = await reg("designer@example.com");
  assert.equal((await ag("POST", "/api/account/agency", { slug: "admin", name: "X", markupPct: 10 })).statusCode, 400, "reserved link");
  assert.equal((await ag("POST", "/api/account/agency", { slug: "ada-designs", name: "Ada Designs", markupPct: 20, whatsapp: "+234 803 111 2222" })).statusCode, 201);
  assert.equal((await portal.inject({ url: "/api/public/agency/ada-designs" })).statusCode, 404, "not public until approved");
  // Signing up through a pending agency's link doesn't attach the client.
  const early = await reg("early@example.com", { agency: "ada-designs" });
  assert.equal((await early("GET", "/api/account/my-agency")).json().slug, null);
  const { rows: [a] } = await db.query("SELECT id FROM agencies WHERE slug = 'ada-designs'");
  const appr = await admin.inject({ method: "POST", url: `/api/agencies/${a.id}`, payload: { status: "active" }, headers: admin.authHeaders ?? {} });
  if (appr.statusCode !== 200) await db.query("UPDATE agencies SET status = 'active' WHERE id = $1", [a.id]);
  assert.equal((await portal.inject({ url: "/api/public/agency/ada-designs" })).json().name, "Ada Designs");
  const client = await reg("client@example.com", { agency: "ada-designs" });
  assert.equal((await client("GET", "/api/account/my-agency")).json().markupPct, 20);
  // The client's order carries the agency's markup (whole naira, never on wallet top-ups).
  const { rows: [pkg] } = await db.query("UPDATE service_packages SET active = true WHERE id = 'cac-business-name' RETURNING id, price");
  const o = await client("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items: [{ kind: "service", packageId: pkg.id, details: { business: "Client Co", whatsapp: "+234 803 000 0000" } }] });
  assert.equal(o.statusCode, 201, o.body);
  const order = o.json();
  const fee = Math.round(Number(pkg.price) * 0.2 / 100) * 100;
  const { rows: [row] } = await db.query("SELECT total, agency_commission, agency_id FROM orders WHERE id = $1", [order.id]);
  assert.equal(Number(row.agency_commission), fee); assert.equal(row.agency_id, a.id);
  assert.equal(Number(row.total), Number(pkg.price) + fee);
  const { applyMarkup } = await import("../src/lib/agency.js");
  const lines = [{ kind: "wallet_topup", amount: 100_000 }, { kind: "hosting", amount: 2_500_050 }];
  assert.equal(applyMarkup(lines, 20), 500_000); assert.equal(lines[0].amount, 100_000, "no fee on wallet money");
  // Paid → the agency is credited, once.
  await client("POST", `/api/account/invoices/${order.invoice.id}/pay`, {});
  await portal.inject({ method: "POST", url: "/api/dev/simulate-payment", payload: { reference: order.invoice.reference } });
  await client("POST", "/api/account/payments/verify", { reference: order.invoice.reference });
  await client("POST", "/api/account/payments/verify", { reference: order.invoice.reference });
  const view = (await ag("GET", "/api/account/agency")).json();
  assert.equal(view.earnings.total, fee); assert.equal(view.clients.length, 1); assert.equal(view.clients[0].earned, fee);
  const { rows: tx } = await db.query("SELECT amount FROM wallet_tx w JOIN customers c ON c.id = w.customer_id WHERE c.email = 'designer@example.com' AND w.agency_order_id IS NOT NULL");
  assert.deepEqual(tx.map((x) => Number(x.amount)), [fee], "credited exactly once");
  // A client can't become an agency themselves.
  assert.equal((await client("POST", "/api/account/agency", { slug: "client-co", name: "Client Co", markupPct: 10 })).statusCode, 409);
  await db.query("UPDATE service_packages SET active = false WHERE id = 'cac-business-name'");
});

test("SSL from GoGetSSL: paid → hosted domain proved by a file we place, outside domain waits for the customer's choice; low balance waits (owner told once); issued → download for the owner only", async () => {
  const { createSslOrders } = await import("../src/lib/ssl-orders.js");
  const { createGoGetSSL, readValidation } = await import("../src/lib/gogetssl.js");
  // The client sends GoGetSSL's field names and reads its answer.
  const calls = [];
  const g = createGoGetSSL({ gogetssl: { user: "me@x.com", pass: "p" } }, { fetchImpl: async (url, opts) => {
    calls.push({ url, body: opts.body ? Object.fromEntries(opts.body) : null });
    if (url.includes("/auth/")) return Response.json({ key: "K1", success: true });
    if (url.includes("/orders/add_ssl_order/")) return Response.json({ success: true, order_id: 777, approver_method: { http: { link: "http://ada.com.ng/.well-known/pki-validation/ABC.txt", content: "hash\ncomodoca.com" } } });
    return Response.json({ success: true, balance: "12.50", currency: "USD" });
  } });
  assert.equal((await g.balance()).usd, 12.5);
  assert.match(calls[1].url, /\/account\/balance\/\?auth_key=K1$/);
  const added = await g.addOrder({ productId: 45, csr: "CSR", domain: "ada.com.ng", dcvMethod: "http", admin: { firstname: "Ada", lastname: "Obi", email: "a@x.com", phone: "+234" } });
  assert.equal(added.supplierOrderId, "777"); assert.equal(added.validation.http.path, "/.well-known/pki-validation/ABC.txt");
  const sent = calls.at(-1).body;
  assert.equal(sent.product_id, "45"); assert.equal(sent.period, "12"); assert.equal(sent.dcv_method, "http"); assert.equal(sent.approver_email, "http"); assert.equal(sent.admin_firstname, "Ada");
  assert.deepEqual(readValidation({ approver_method: { dns: { record: "_abc.ada.com.ng CNAME x.sectigo.com" } } }).dns, { record: "_abc.ada.com.ng CNAME x.sectigo.com" });

  // The worker, with a stand-in GoGetSSL.
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "ssl@example.com", password: "correct-horse-battery", name: "Ada Obi", acceptTerms: true } });
  const cookie = `rc_customer=${r.cookies.find((c) => c.name === "rc_customer").value}`;
  const { rows: [cust] } = await db.query("SELECT id FROM customers WHERE email = 'ssl@example.com'");
  const { rows: [svc] } = await db.query("INSERT INTO hosting_services (customer_id, plan_id, status, billing_cycle, account, paid_until, last_backup_at, disk_checked_at) VALUES ($1, 'starter', 'active', 'annual', 'hsslssl', now() + interval '200 days', now(), now()) RETURNING id", [cust.id]);
  await db.query("INSERT INTO hosting_sites (service_id, domain, temporary, status) VALUES ($1, 'adashop.com.ng', false, 'active')", [svc.id]);
  const req1 = (await db.query("INSERT INTO service_requests (customer_id, package_id, domain_name, details) VALUES ($1, 'ssl-dv', 'www.adashop.com.ng', '{}') RETURNING id", [cust.id])).rows[0].id;
  await db.query("INSERT INTO service_requests (customer_id, package_id, domain_name, details) VALUES ($1, 'ssl-wildcard', 'elsewhere.com', '{}')", [cust.id]);
  let balance = 5, state = "processing";
  const jobs = [], staff = [], notes = [];
  const fake = { configured: true, balance: async () => ({ usd: balance }), approverEmails: async (d) => [`admin@${d}`, `webmaster@${d}`],
    addOrder: async (o) => ({ supplierOrderId: `S-${o.productId}`, validation: o.dcvMethod === "http" ? { http: { path: "/.well-known/pki-validation/F1.txt", content: "abc" } } : { dns: { record: "_x CNAME y" } }, raw: {} }),
    status: async () => ({ status: state, crt: state === "active" ? "-----BEGIN CERTIFICATE-----\nCRT" : null, ca: "CA", validFrom: "2026-11-30", validTill: "2027-11-30", validation: {}, raw: {} }) };
  const ssl = createSslOrders({ db, cfg: { portalUrl: "http://portal.test" }, sealer: admin.ctx.sealer, gogetssl: fake, csr: async (d, o) => ({ key: "-----BEGIN PRIVATE KEY-----\nSECRETKEY", csr: "CSR", cn: o.wildcard ? `*.${d}` : d }),
    hostQueue: { enabled: true, run: async (j) => { jobs.push(j); return {}; } }, notify: async (...a) => notes.push(a), staff: async (s) => staff.push(s) });
  await ssl.tick();
  const rows = async () => (await db.query("SELECT * FROM ssl_orders WHERE customer_id = $1 ORDER BY package_id", [cust.id])).rows;
  let [dv, wild] = await rows();
  assert.equal(dv.domain, "adashop.com.ng"); assert.equal(dv.hosted_account, "hsslssl"); assert.equal(dv.dcv_method, "http");
  assert.equal(dv.status, "waiting_funds", "balance $5 < $8.03"); assert.equal(staff.length, 1);
  assert.equal(wild.status, "needs_details", "a wildcard elsewhere waits for the customer"); assert.ok(notes.some((n) => n[1] === "ssl_action"));
  await ssl.tick(); assert.equal(staff.length, 1, "the owner is told once");
  balance = 50; await ssl.tick();
  [dv] = await rows();
  assert.equal(dv.status, "validating"); assert.equal(dv.supplier_order_id, "S-45"); assert.ok(dv.key_enc && !dv.key_enc.includes("SECRETKEY"), "key sealed");
  assert.deepEqual(jobs.at(-1), { action: "place_dcv_file", user: "hsslssl", domain: "adashop.com.ng", path: "/.well-known/pki-validation/F1.txt", content: "abc" });
  // The customer chooses for the wildcard: HTTP isn't allowed, email must be at the domain.
  const call = (m, u, p) => portal.inject({ method: m, url: u, payload: p, headers: { cookie } });
  assert.equal((await call("POST", `/api/account/ssl/${wild.id}/method`, { method: "http" })).statusCode, 400);
  assert.equal((await call("POST", `/api/account/ssl/${wild.id}/method`, { method: "email", email: "me@gmail.com" })).statusCode, 400);
  assert.equal((await call("POST", `/api/account/ssl/${wild.id}/method`, { method: "dns" })).statusCode, 200);
  // Issued → stored, request done, customer emailed; downloads for the owner only.
  state = "active"; balance = 100;
  await ssl.tick();
  await db.query("UPDATE ssl_orders SET checked_at = NULL WHERE customer_id = $1", [cust.id]);
  await ssl.tick();
  [dv, wild] = await rows();
  assert.equal(dv.status, "issued"); assert.equal(wild.status, "issued");
  assert.equal((await db.query("SELECT status FROM service_requests WHERE id = $1", [req1])).rows[0].status, "done");
  assert.ok(notes.some((n) => n[1] === "ssl_issued"));
  assert.equal((await call("GET", "/api/account/ssl")).json().length, 2);
  const key = await call("GET", `/api/account/ssl/${dv.id}/download/key`);
  assert.equal(key.statusCode, 200); assert.match(key.body, /SECRETKEY/); assert.equal(key.headers["cache-control"], "no-store");
  const other = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "ssl2@example.com", password: "correct-horse-battery", name: "Other", acceptTerms: true } });
  assert.equal((await portal.inject({ method: "GET", url: `/api/account/ssl/${dv.id}/download/key`, headers: { cookie: `rc_customer=${other.cookies.find((c) => c.name === "rc_customer").value}` } })).statusCode, 404, "never another customer's key");
});

// A controlled internet for the Website Doctor: sites with deliberate faults, and switches to "repair" them.
function doctorNet(state) {
  const page = (o = {}) => `<html lang="en"><head>${o.title ? "<title>Ada Shop</title>" : ""}${o.meta ? '<meta name="description" content="Fabrics in Lagos"><meta name="viewport" content="width=device-width">' : ""}</head>
    <body><a href="/about">About</a> <a href="/gone">Old page</a> <img src="/img/logo.png"> <img src="/img/missing.png"> <script src="http://insecure.example.com/x.js"></script></body></html>`;
  const secHeaders = { "strict-transport-security": "max-age=1", "x-content-type-options": "nosniff", "x-frame-options": "SAMEORIGIN", "referrer-policy": "no-referrer" };
  return {
    dns: { resolve4: async (d) => (d === "nowhere.example.com" ? [] : d === "inside.example.com" ? ["10.0.0.5"] : ["93.184.216.34"]), resolve6: async () => [], resolveCname: async () => [], resolveTxt: async () => [] },
    tls: async (d) => (d === "broken.example.com" ? { validTo: new Date(Date.now() + 5 * 86400_000).toISOString(), issuer: "Some CA", error: null } : { validTo: new Date(Date.now() + 200 * 86400_000).toISOString(), issuer: "Google Trust Services", error: null }),
    weigh: async () => ({ grade: "A", bytes: 300000, seconds: 2, tips: [], heaviest: [] }),
    fetch: async (url) => {
      const u = new URL(url);
      state.hits?.push(url);
      if (u.hostname === "down.example.com") throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
      if (u.hostname === "loop.example.com") return new Response(null, { status: 301, headers: { location: u.pathname === "/" ? "https://loop.example.com/a" : "https://loop.example.com/" } });
      const broken = u.hostname === "broken.example.com" || u.hostname.startsWith("h-hdoc");
      const h = { "content-type": "text/html", ...(broken && !state.headers ? {} : secHeaders) };
      if (u.pathname === "/") return new Response(page({ title: !broken, meta: !broken }), { headers: h });
      if (u.pathname === "/about" || u.pathname === "/img/logo.png") return new Response("ok", { headers: { "content-type": "text/plain" } });
      if (u.pathname === "/.env" && broken && !state.blocked) return new Response("DB_PASSWORD=secret\nAPI_KEY=x", { headers: { "content-type": "text/plain" } });
      if (u.pathname === "/robots.txt" && !broken) return new Response("User-agent: *\nAllow: /\nSitemap: https://clean.example.com/sitemap.xml", { headers: { "content-type": "text/plain" } });
      if (u.pathname === "/sitemap.xml" && !broken) return new Response("<urlset></urlset>", { headers: { "content-type": "application/xml" } });
      return new Response("not found", { status: 404, headers: { "content-type": "text/html" } });
    },
  };
}

test("Website Doctor scanner: only what real checks confirm — broken site, down site, redirect loop, no DNS, clean site", async () => {
  const { scan, healthOf, normaliseDomain } = await import("../src/lib/doctor/scan.js");
  assert.equal(normaliseDomain("https://Ada.com.NG/about?x=1"), "ada.com.ng"); assert.equal(normaliseDomain("localhost"), null); assert.equal(normaliseDomain("1.2.3.4"), null);
  const net = doctorNet({});
  const b = await scan("broken.example.com", { full: true, allowPrivate: true, net });
  const codes = b.issues.map((i) => i.code).sort();
  assert.deepEqual(codes, ["broken_links", "headers_missing", "missing_assets", "mixed_content", "mobile_viewport_missing", "robots_missing", "sensitive_exposed", "seo_description_missing", "seo_title_missing", "sitemap_missing", "ssl_expiring"]);
  const exposed = b.issues.find((i) => i.code === "sensitive_exposed");
  assert.deepEqual(exposed.evidence.files, ["/.env"]); assert.equal(exposed.severity, "critical");
  assert.deepEqual(b.issues.find((i) => i.code === "broken_links").evidence.broken, [{ url: "/gone", status: 404 }]);
  assert.deepEqual(b.issues.find((i) => i.code === "missing_assets").evidence.missing.map((m) => m.url), ["/img/missing.png"]);
  assert.equal(b.health, healthOf(b.issues)); assert.ok(b.health < 60);
  // Without proof of ownership, private files aren't probed at all.
  const hits = [];
  const pub = await scan("broken.example.com", { full: true, allowPrivate: false, net: doctorNet({ hits }) });
  assert.ok(!pub.issues.some((i) => i.code === "sensitive_exposed")); assert.ok(!hits.some((h) => h.includes("/.env")));
  const d = await scan("down.example.com", { full: true, net });
  assert.equal(d.status, "offline"); assert.equal(d.issues[0].code, "site_down"); assert.equal(d.issues[0].evidence.error, "timeout");
  const l = await scan("loop.example.com", { full: true, net });
  assert.equal(l.issues[0].code, "redirect_loop");
  assert.equal((await scan("nowhere.example.com", { net })).issues[0].code, "dns_missing");
  assert.equal((await scan("inside.example.com", { net })).issues[0].code, "dns_private", "never fetches private addresses");
  const c = await scan("clean.example.com", { full: true, allowPrivate: true, net });
  assert.deepEqual(c.issues.map((i) => i.code), ["broken_links", "missing_assets", "mixed_content"], "a clean site only shows the page's own real faults");
});

test("Website Doctor engine: hosted sites watched by themselves; auto repair verified; approval repair undone when its check fails; rollback; another customer sees nothing", async () => {
  const { createDoctor } = await import("../src/lib/doctor/index.js");
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "doctor@example.com", password: "correct-horse-battery", name: "Doc", acceptTerms: true } });
  const cookie = `rc_customer=${r.cookies.find((c) => c.name === "rc_customer").value}`;
  const { rows: [cust] } = await db.query("SELECT id FROM customers WHERE email = 'doctor@example.com'");
  const { rows: [svc] } = await db.query("INSERT INTO hosting_services (customer_id, plan_id, status, billing_cycle, account, paid_until, last_backup_at, disk_checked_at) VALUES ($1, 'starter', 'active', 'annual', 'hdocdoc', now() + interval '200 days', now(), now()) RETURNING id", [cust.id]);
  await db.query("INSERT INTO hosting_sites (service_id, domain, temporary, status) VALUES ($1, 'h-hdocdoc.example.com', true, 'active')", [svc.id]);
  // Automatic repairs are a Pro feature.
  await db.query("INSERT INTO dev_subscriptions (customer_id, product_id, paid_until) VALUES ($1, 'doctor_pro', now() + interval '30 days')", [cust.id]);
  const state = {}, jobs = [], notes = [];
  const queue = { enabled: true, async run(j) { jobs.push(j);
    if (j.action === "doctor_inspect") return { errors5xx: 0, phpFatal: 0, errorSamples: [], app: null, worldWritable: 0, diskMb: 100 };
    if (j.action === "doctor_site_option") { if (j.option === "blockSensitive") state.blocked = j.on; if (j.option === "headers") state.headersOn = j.on; return {}; }
    return {}; } };
  const doctor = createDoctor({ db, cfg: { portalUrl: "http://portal.test" }, queue, cdn: { purge: async () => {} }, notify: async (...a) => notes.push(a), net: doctorNet(state), ai: { provider: null, explain: async (i) => ({ text: `About: ${i.title}`, by: "doctor" }) } });
  doctor.verifyWaitMs = 1;
  await doctor.syncHosted();
  const { rows: [site] } = await db.query("SELECT * FROM doctor_sites WHERE customer_id = $1", [cust.id]);
  assert.equal(site.domain, "h-hdocdoc.example.com"); assert.ok(site.verified_at, "hosted = owned");
  await doctor.scanSite(site.id, "full");
  const open = async () => (await db.query("SELECT code, repair, status FROM doctor_issues WHERE site_id = $1 AND status = 'open' ORDER BY code", [site.id])).rows;
  let issues = await open();
  assert.equal(issues.find((i) => i.code === "sensitive_exposed").repair, "block_sensitive_files");
  assert.equal(issues.find((i) => i.code === "headers_missing").repair, "security_headers");
  assert.ok(notes.some((n) => n[1] === "doctor_issue"), "a new critical issue is sent to the customer");
  // block_sensitive_files is "auto": queued by itself, applied, verified by a real check.
  const { rows: auto } = await db.query("SELECT * FROM doctor_repairs WHERE site_id = $1", [site.id]);
  assert.deepEqual(auto.map((x) => [x.code, x.status]), [["block_sensitive_files", "queued"]]);
  await doctor.runRepairs();
  let rep = (await db.query("SELECT * FROM doctor_repairs WHERE code = 'block_sensitive_files' AND site_id = $1", [site.id])).rows[0];
  assert.equal(rep.status, "done"); assert.equal(rep.verified, true);
  assert.ok(["diagnosing", "generating solution", "preparing backup", "deploying", "verifying", "completed"].every((st) => rep.steps.some((x) => x.stage === st)), JSON.stringify(rep.steps));
  assert.ok(jobs.some((j) => j.action === "doctor_site_option" && j.option === "blockSensitive" && j.on === true));
  assert.ok(!(await open()).some((i) => i.code === "sensitive_exposed"), "the issue is resolved by the rescan");
  // security_headers needs approval; the customer approves; the fake server never sends them → the check fails → undone.
  const { rows: [hi] } = await db.query("SELECT id FROM doctor_issues WHERE site_id = $1 AND code = 'headers_missing' AND status = 'open'", [site.id]);
  const rid = await doctor.request(hi.id, { by: "test" });
  assert.equal((await db.query("SELECT status FROM doctor_repairs WHERE id = $1", [rid])).rows[0].status, "needs_approval");
  await doctor.approve(rid, "customer");
  await doctor.runRepairs();
  rep = (await db.query("SELECT * FROM doctor_repairs WHERE id = $1", [rid])).rows[0];
  assert.equal(rep.status, "rolled_back"); assert.equal(rep.verified, false);
  assert.ok(jobs.some((j) => j.action === "doctor_site_option" && j.option === "headers" && j.on === false), "the change was undone");
  // Now the server really sends them: approve again → verified.
  state.headers = true;
  const rid2 = await doctor.request(hi.id, { by: "test", approved: true });
  await doctor.runRepairs();
  assert.equal((await db.query("SELECT status FROM doctor_repairs WHERE id = $1", [rid2])).rows[0].status, "done");
  // Roll back a finished repair from its restore point.
  await doctor.rollback(rid2, "customer");
  assert.equal((await db.query("SELECT status FROM doctor_repairs WHERE id = $1", [rid2])).rows[0].status, "rolled_back");
  assert.ok(jobs.filter((j) => j.action === "doctor_site_option" && j.option === "headers" && j.on === false).length >= 2);

  // The customer's own pages (portal), and another customer sees none of it.
  const acfg = { ...admin.ctx.cfg, service: "portal", portalUrl: "http://portal.test" };
  const gctx = await createContext(acfg, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  gctx.ownsDb = false; gctx.doctor = doctor;
  const p = await buildPortalApp(acfg, { ctx: gctx });
  try {
    const call = (m, u, pl, c = cookie) => p.inject({ method: m, url: u, payload: pl, headers: { cookie: c } });
    const ov = (await call("GET", "/api/account/doctor")).json();
    assert.equal(ov.overview.total, 1); assert.equal(ov.sites[0].hosted, true); assert.equal(ov.overview.autoRepaired >= 1, true);
    const detail = (await call("GET", `/api/account/doctor/sites/${site.id}`)).json();
    assert.ok(detail.issues.length > 0); assert.ok(detail.repairs.some((x) => x.code === "block_sensitive_files" && x.verified));
    const issueId = detail.issues.find((i) => i.status === "open").id;
    assert.match((await call("POST", `/api/account/doctor/issues/${issueId}/explain`)).json().explanation, /About:/);
    // An external site: public checks only, until verified — and only with a plan.
    await db.query("DELETE FROM dev_subscriptions WHERE customer_id = $1", [cust.id]);
    const shut = (await call("GET", `/api/account/doctor/sites/${site.id}`)).json();
    assert.equal(shut.locked, true);
    assert.deepEqual(shut.repairs, []);
    assert.ok(shut.issues.every((i) => i.locked && !i.title && !i.description && !i.advice && !i.repair), "no plan: nothing about the problems");
    assert.equal((await call("POST", `/api/account/doctor/issues/${issueId}/explain`)).statusCode, 402);
    assert.equal((await call("POST", `/api/account/doctor/issues/${issueId}/repair`)).statusCode, 402);
    assert.equal((await call("POST", `/api/account/doctor/sites/${site.id}/fix-safe`)).statusCode, 402);
    const free = await call("POST", "/api/account/doctor/sites", { domain: "https://clean.example.com/" });
    assert.equal(free.statusCode, 402, "outside websites need a plan"); assert.match(free.json().error, /Basic/);
    assert.equal((await call("PATCH", `/api/account/doctor/sites/${site.id}`, { interval: 5 })).statusCode, 402, "5-minute checks are Pro");
    // Still no plan: a new alert says something is wrong, never what.
    await db.query("DELETE FROM doctor_issues WHERE site_id = $1", [site.id]);
    state.blocked = false;
    const before = notes.length;
    await doctor.scanSite(site.id, "full");
    const told = notes.slice(before).filter((n) => n[1] === "doctor_issue");
    assert.ok(told.length > 0);
    assert.ok(told.every((n) => /a serious problem was found/.test(n[2]) && /Choose a Website Doctor plan/.test(n[3]) && !/\.env|password|secret/i.test(n[2] + n[3])), JSON.stringify(told));
    await db.query("INSERT INTO dev_subscriptions (customer_id, product_id, paid_until) VALUES ($1, 'doctor_basic', now() + interval '30 days')", [cust.id]);
    const add = await call("POST", "/api/account/doctor/sites", { domain: "https://clean.example.com/" });
    assert.equal(add.statusCode, 201);
    assert.equal((await call("GET", "/api/account/doctor")).json().plan.current, "basic");
    assert.equal((await call("POST", "/api/account/doctor/sites", { domain: "not a site" })).statusCode, 400);
    const other = await p.inject({ method: "POST", url: "/api/account/register", payload: { email: "doctor2@example.com", password: "correct-horse-battery", name: "Other", acceptTerms: true } });
    const oc = `rc_customer=${other.cookies.find((c) => c.name === "rc_customer").value}`;
    assert.equal((await call("GET", `/api/account/doctor/sites/${site.id}`, undefined, oc)).statusCode, 404);
    assert.equal((await call("POST", `/api/account/doctor/issues/${issueId}/repair`, undefined, oc)).statusCode, 404);
    assert.equal((await call("POST", `/api/account/doctor/repairs/${rid}/rollback`, undefined, oc)).statusCode, 404);
    assert.equal((await call("GET", "/api/account/doctor", undefined, oc)).json().sites.length, 0);
    assert.equal((await call("DELETE", `/api/account/doctor/sites/${site.id}`)).statusCode, 400, "hosted sites are always watched");
    // An unlimited account: past the Basic cap and the hourly limits.
    await db.query("UPDATE customers SET unlimited = true WHERE id = $1", [cust.id]);
    for (let i = 0; i < 25; i++) assert.equal((await call("POST", "/api/account/doctor/sites", { domain: `many${i}.example.com` })).statusCode, 201, `website ${i}`);
    const view = (await call("GET", "/api/account/doctor")).json();
    assert.equal(view.plan.unlimited, true);
    assert.ok(view.sites.filter((s) => /^many/.test(s.domain)).every((s) => !s.paused));
  } finally { await p.close(); }
});

test("change free address: valid, free names only; the old address keeps working in the router", async () => {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "addr@example.com", password: "correct-horse-battery", name: "Addr", acceptTerms: true } });
  const cookie = `rc_customer=${r.cookies.find((c) => c.name === "rc_customer").value}`;
  await db.query("UPDATE customers SET email_verified_at = now() WHERE email = 'addr@example.com'");
  const { rows: [svc] } = await db.query(`INSERT INTO hosting_services (customer_id, plan_id, status, billing_cycle, account, paid_until, last_backup_at, disk_checked_at)
    SELECT id, 'starter', 'active', 'annual', 'haddrad', now() + interval '200 days', now(), now() FROM customers WHERE email = 'addr@example.com' RETURNING *`);
  const { rows: [site] } = await db.query("INSERT INTO hosting_sites (service_id, domain, temporary, status) VALUES ($1, 'h-haddrad.example.com', true, 'active') RETURNING id", [svc.id]);
  await db.query("INSERT INTO hosting_sites (service_id, domain, temporary, status) VALUES ($1, 'taken.example.com', true, 'active')", [svc.id]);
  const jobs = [];
  const acfg = { ...admin.ctx.cfg, service: "portal", portalUrl: "http://portal.test", appsBaseDomain: "example.com" };
  const gctx = await createContext(acfg, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  gctx.ownsDb = false; gctx.hostQueue = { enabled: true, run: async (j) => { jobs.push(j); return {}; } };
  const p = await buildPortalApp(acfg, { ctx: gctx });
  const url = `/api/account/hosting/${svc.id}/sites/${site.id}/address`;
  const put = (name) => p.inject({ method: "PUT", url, payload: { name }, headers: { cookie } });
  try {
    for (const bad of ["ab", "-x-", "a--b", "admin", "h-habcdef", "Has Space"]) assert.equal((await put(bad)).statusCode, 400, bad);
    assert.equal((await put("taken")).statusCode, 409);
    const ok = await put("ewah");
    assert.equal(ok.statusCode, 200, ok.body);
    assert.deepEqual(jobs.at(-1), { action: "rename_site", user: "haddrad", from: "h-haddrad.example.com", to: "ewah.example.com" });
    const row = (await db.query("SELECT domain, aliases FROM hosting_sites WHERE id = $1", [site.id])).rows[0];
    assert.deepEqual([row.domain, row.aliases], ["ewah.example.com", ["h-haddrad.example.com"]]);
    assert.equal((await put("h-haddrad")).statusCode, 400, "the old h- name pattern is kept");
    // The router serves both names.
    const { rows } = await db.query("SELECT unnest(array_prepend(h.domain, h.aliases)) AS domain FROM hosting_sites h WHERE h.id = $1", [site.id]);
    assert.deepEqual(rows.map((x) => x.domain).sort(), ["ewah.example.com", "h-haddrad.example.com"]);
  } finally { await p.close(); }
});

test("bank transfers are also fetched from Korapay (the webhook may go elsewhere): credited once, pending skipped, no double with the webhook", async () => {
  const { syncTransfers, creditTransfer } = await import("../src/lib/virtual-accounts.js");
  await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "vapoll@example.com", password: "correct-horse-battery", name: "Va Poll", acceptTerms: true } });
  const { rows: [c] } = await db.query("SELECT id FROM customers WHERE email = 'vapoll@example.com'");
  await db.query("INSERT INTO virtual_accounts (customer_id, account_reference, account_number, account_name, bank_name) VALUES ($1, 'rcva-poll', '7650000001', 'VA POLL', 'Wema Bank')", [c.id]);
  await db.query("INSERT INTO settings (key, value) VALUES ('virtual_accounts', '{\"enabled\":true}') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value");
  const notes = [];
  const payments = { virtualTransactions: async (n) => (n === "7650000001" ? [{ reference: "KPY-PAY-1", status: "success", amount: 100000, currency: "NGN", from: "VA POLL" }, { reference: "KPY-PAY-2", status: "processing", amount: 50000, currency: "NGN" }] : []),
    verify: async () => ({ paid: true, amount: 100000, currency: "NGN", raw: {} }) };
  assert.equal(await syncTransfers({ db, payments, notify: async (...a) => notes.push(a) }), 1);
  assert.equal(await syncTransfers({ db, payments, notify: async (...a) => notes.push(a) }), 0, "never twice");
  const w = await creditTransfer({ db, payments, data: { reference: "KPY-PAY-1", virtual_bank_account_details: { virtual_bank_account: { account_reference: "rcva-poll" } } } });
  assert.equal(w.credited, false, "the webhook for the same transfer doesn't pay again");
  assert.equal(Number((await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [c.id])).rows[0].balance), 100000);
  assert.equal(notes.length, 1);
  await db.query("DELETE FROM settings WHERE key = 'virtual_accounts'");
});

test("Website Doctor plans: a plan that ends pauses outside websites (never deleted) and slows checks; renewing brings them back", async () => {
  const { enforceDoctorLimits, doctorPlan } = await import("../src/lib/doctor/plans.js");
  await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "docplan@example.com", password: "correct-horse-battery", name: "Doc Plan", acceptTerms: true } });
  const { rows: [c] } = await db.query("SELECT id FROM customers WHERE email = 'docplan@example.com'");
  for (const d of ["a.example.com", "b.example.com"]) await db.query("INSERT INTO doctor_sites (customer_id, domain, verify_token, interval_min) VALUES ($1, $2, 'x', 5)", [c.id, d]);
  await db.query("INSERT INTO dev_subscriptions (customer_id, product_id, paid_until) VALUES ($1, 'doctor_pro', now() + interval '1 day')", [c.id]);
  assert.equal((await doctorPlan(db, c.id)).plan, "pro");
  await enforceDoctorLimits(db, c.id);
  assert.deepEqual((await db.query("SELECT paused, interval_min FROM doctor_sites WHERE customer_id = $1 ORDER BY domain", [c.id])).rows.map((r) => [r.paused, r.interval_min]), [[false, 5], [false, 5]]);
  await db.query("UPDATE dev_subscriptions SET paid_until = now() - interval '1 minute' WHERE customer_id = $1", [c.id]);
  await enforceDoctorLimits(db, c.id);
  const after = (await db.query("SELECT paused, interval_min FROM doctor_sites WHERE customer_id = $1 ORDER BY domain", [c.id])).rows;
  assert.deepEqual(after.map((r) => [r.paused, r.interval_min]), [[true, 60], [true, 60]], "free plan: no outside websites, hourly at most");
  await db.query("UPDATE dev_subscriptions SET product_id = 'doctor_basic', paid_until = now() + interval '30 days' WHERE customer_id = $1", [c.id]);
  await enforceDoctorLimits(db, c.id);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM doctor_sites WHERE customer_id = $1 AND NOT paused", [c.id])).rows[0].n, 2, "renewed: back on");
});

test("GoGetSSL balance: Telegram alert once per level (under $10, under $1), reset after a top-up", async () => {
  const { createSslBalanceAlert } = await import("../src/lib/ssl-orders.js");
  let usd = 25;
  const sent = [];
  const ctx = { db, cfg: { env: "test" }, ssl: { gogetssl: { configured: true, balance: async () => ({ usd }) } }, automation: { notify: async (t) => sent.push(t) } };
  const check = createSslBalanceAlert(ctx);
  await check();
  assert.equal(sent.length, 0, "no alert while the balance is fine");
  usd = 6; await check(); await check();
  assert.equal(sent.length, 1, "one alert per level");
  assert.match(sent[0], /\$6\.00/);
  usd = 0; await check();
  assert.equal(sent.length, 2, "again when nearly empty");
  assert.match(sent[1], /🔴/);
  usd = 50; await check();
  assert.equal((await db.query("SELECT value FROM settings WHERE key = 'ssl_balance'")).rows[0].value.alerted, "ok", "reset after a top-up");
  usd = 4; await check();
  assert.equal(sent.length, 3);
  // Not set up: nothing is read or sent.
  await createSslBalanceAlert({ ...ctx, ssl: { gogetssl: { configured: false } } })();
  assert.equal(sent.length, 3);
});
