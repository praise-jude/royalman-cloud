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
