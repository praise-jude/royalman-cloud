import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { seedCatalog } from "../src/seed.js";
import { createMonthlyReports, safetyCheck } from "../src/lib/client-reports.js";
import { createDoctor } from "../src/lib/doctor/index.js";

let admin, portal, staff;
const sent = [];
const issue = (code, title) => ({ code, severity: "high", level: "important", area: "Google", title, description: `${title} details`, advice: "Do this" });
const scans = {
  "client.com.ng": { score: 55, areas: { Google: 40, Speed: 80 }, counts: { critical: 0, important: 1, minor: 0 }, issues: [issue("seo_h1_missing", "No main heading")] },
  "rival.com.ng": { score: 90, areas: { Google: 95, Speed: 80 }, counts: { critical: 0, important: 0, minor: 0 }, issues: [] },
};
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test" });
  admin = app;
  await seedCatalog(admin.ctx.db);
  admin.ctx.reportScan = async (d) => { if (!scans[d]) throw new Error("no such website"); return scans[d]; };
  admin.ctx.reportQueries = async () => ({ connected: true, rows: [{ query: "hotel in abuja", position: 7.2, impressions: 100, clicks: 3 }] });
  admin.ctx.sendMail = async (m) => { sent.push(m); return { ok: true }; };
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

const page = async (link) => (await portal.inject({ method: "GET", url: new URL(link).pathname })).body;

test("website reports: competitor, before and after, positions; problems stay unnamed until paid; monthly sends itself", async () => {
  const { db } = admin.ctx;
  await db.query(`INSERT INTO seo_scans (domain, ip_hash, status, score, result, created_at) VALUES ('client.com.ng', 'x', 'done', 30, $1, now() - interval '90 days')`,
    [JSON.stringify({ issues: [issue("seo_h1_missing", "No main heading"), issue("no_https", "No padlock")] })]);
  assert.equal((await staff("POST", "/api/website-reports", { website: "client.com.ng", monthly: true })).statusCode, 400, "monthly needs an email");
  const made = await staff("POST", "/api/website-reports", { website: "https://client.com.ng/", competitor: "rival.com.ng", clientName: "Ada <b>", email: "ada@example.com", monthly: true });
  assert.equal(made.statusCode, 202, made.body);
  let r = (await staff("GET", "/api/website-reports")).json().reports[0];
  assert.deepEqual([r.status, r.score, r.rivalScore, r.before, r.positions, r.speed, r.safety], ["done", 55, 90, 30, 1, null, null]);

  let html = await page(r.link);
  assert.match(html, /35 points ahead/);
  assert.match(html, /1 problem fixed since then/);
  assert.match(html, /hotel in abuja/);
  assert.match(html, /Ada &lt;b&gt;/);
  assert.ok(!/No main heading|No padlock|dangerous/i.test(html), "not paid: problems aren't named, and nothing unchecked is claimed");

  assert.equal((await staff("POST", `/api/website-reports/${r.id}/send`, { email: "ada@example.com" })).statusCode, 200);
  assert.match(sent.at(-1).text, /scores 55 out of 100[\s\S]*up from 30[\s\S]*rival\.com\.ng scores 90/);

  const worker = createMonthlyReports(admin.ctx);
  const n = sent.length;
  await worker();
  assert.equal(sent.length, n, "not due yet");
  await db.query("UPDATE client_reports SET created_at = now() - interval '31 days' WHERE id = $1", [r.id]);
  await worker();
  await worker();
  assert.equal(sent.length, n + 1, "one new report, emailed once");
  const all = (await staff("GET", "/api/website-reports")).json().reports;
  assert.deepEqual(all.map((x) => x.monthly), [true, false]);

  await staff("POST", "/api/website-reports", { website: "client.com.ng", fullDetail: true });
  r = (await staff("GET", "/api/website-reports")).json().reports[0];
  html = await page(r.link);
  assert.match(html, /No main heading/);
  assert.match(html, /No padlock/);
  assert.equal((await portal.inject({ method: "GET", url: "/api/public/website-report/nope-nope-nope-nope" })).statusCode, 404);
});

test("website reports: a pay button until paid; paying opens the report; finishing the job sends the after report", async () => {
  const { db } = admin.ctx;
  await db.query("UPDATE service_packages SET active = true, price = 3000000 WHERE id = 'seo-setup'");
  scans["buyer.com.ng"] = scans["client.com.ng"];
  await staff("POST", "/api/website-reports", { website: "buyer.com.ng" });
  const link = (await staff("GET", "/api/website-reports")).json().reports[0].link;
  let html = await page(link);
  assert.match(html, /href="http:\/\/portal\.test\/services\?pay=seo-setup&amp;domain=buyer\.com\.ng"/);
  assert.match(html, /₦30,000/);
  assert.ok(!/No main heading/.test(html));

  const { rows: [c] } = await db.query("INSERT INTO customers (email, name) VALUES ('buyer@example.com', 'Chidi') RETURNING id");
  const { rows: [job] } = await db.query("INSERT INTO service_requests (customer_id, package_id, domain_name) VALUES ($1, 'seo-setup', 'buyer.com.ng') RETURNING id", [c.id]);
  html = await page(link);
  assert.match(html, /No main heading/);
  assert.ok(!/pay=seo-setup/.test(html), "paid: no pay button");

  const n = sent.length;
  const done = await staff("PATCH", `/api/client-services/${job.id}`, { status: "done" });
  assert.equal(done.statusCode, 200, done.body);
  const report = sent.slice(n).find((m) => /website report/i.test(m.subject));
  assert.equal(report?.to, "buyer@example.com");
});

test("website reports: speed and hack buttons each run just their own check", async () => {
  admin.ctx.cfg.google = { apiKey: "k" };
  const asked = [];
  admin.ctx.reportFetch = async (url) => { asked.push(new URL(url).hostname); return new Response(/pagespeed/.test(url) ? '{"lighthouseResult":{"categories":{"performance":{"score":0.42}},"audits":{}}}' : "{}"); };
  const speed = (await staff("POST", "/api/website-reports/quick", { website: "https://client.com.ng/", kind: "speed" })).json();
  assert.deepEqual([speed.domain, speed.speed.score, speed.safety], ["client.com.ng", 42, null]);
  const hack = (await staff("POST", "/api/website-reports/quick", { website: "client.com.ng", kind: "hack" })).json();
  assert.deepEqual([hack.safety, hack.speed], ["clean", null]);
  assert.deepEqual(asked, ["www.googleapis.com", "webrisk.googleapis.com"]);
});

test("doctor: a website Google calls dangerous becomes a critical problem, and stays until Google says it's clean", async () => {
  const { db } = admin.ctx;
  const { rows: [c] } = await db.query("INSERT INTO customers (email, name) VALUES ('hacked@example.com', 'Bola') RETURNING id");
  const { rows: [s] } = await db.query("INSERT INTO doctor_sites (customer_id, domain, verify_token) VALUES ($1, 'hacked.example.com', 't') RETURNING id", [c.id]);
  let verdict = "flagged";
  const told = [];
  const doctor = createDoctor({ db, cfg: { portalUrl: "http://portal.test" }, notify: async (...a) => told.push(a), safety: async () => verdict,
    runner: async () => ({ status: "online", responseMs: 100, health: 100, issues: [], facts: {} }) });
  const open = async () => (await db.query("SELECT code FROM doctor_issues WHERE site_id = $1 AND status = 'open'", [s.id])).rows.map((x) => x.code);
  await doctor.scanSite(s.id, "full");
  assert.deepEqual(await open(), ["google_dangerous"]);
  assert.equal(told.length, 1);
  verdict = null;
  await doctor.scanSite(s.id, "full");
  assert.deepEqual(await open(), ["google_dangerous"], "Google didn't answer: still open");
  verdict = "clean";
  await doctor.scanSite(s.id, "full");
  assert.deepEqual(await open(), []);
  assert.equal((await staff("POST", `/api/doctor/sites/${s.id}/fix`)).statusCode, 409, "hosted elsewhere: can't be repaired from here");
});

test("website reports: a hacked-site check that Google refuses is 'not checked', never 'clean'", async () => {
  const ctx = { cfg: { google: { apiKey: "k" } }, reportFetch: async () => new Response("{}", { status: 403 }) };
  assert.equal(await safetyCheck(ctx, "a.com"), null);
  assert.equal(await safetyCheck({ ...ctx, reportFetch: async () => new Response("{}") }, "a.com"), "clean");
  assert.equal(await safetyCheck({ ...ctx, reportFetch: async () => new Response('{"threat":{}}') }, "a.com"), "flagged");
});
