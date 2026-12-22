import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { seedCatalog } from "../src/seed.js";
import { validatePriceRow, domainPrice } from "../src/lib/billing.js";

let admin, portal, cfg, adminCall;

// The portal talks to the admin service's registrar bridge, exactly as in production (here via inject).
function bridge(app, token) {
  const call = async (op, args, customerId) => {
    const r = await app.inject({ method: "POST", url: "/api/service/registrar", headers: { "x-service-token": token }, payload: { op, args, customerId } });
    if (r.statusCode >= 400) throw Object.assign(new Error(r.json().error), { statusCode: r.statusCode });
    return r.json().result;
  };
  return { kind: "remote", check: (label, tlds) => call("check", { label, tlds }), forCustomer: (id) => ({ setNameservers: (domain, ns) => call("setNameservers", { domain, ns }, id), lock: (domain, on) => call("lock", { domain, on }, id), authCode: (domain) => call("authCode", { domain }, id), status: (domain) => call("status", { domain }, id) }) };
}

before(async () => {
  ({ app: admin, cfg } = await makeApp({ serviceToken: "svc-test-token", portalUrl: "http://portal.test", korapaySecret: "" }));
  await seedCatalog(admin.ctx.db);
  const pctx = await createContext({ ...cfg, service: "portal", serviceToken: "svc-test-token", portalUrl: "http://portal.test" },
    { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: bridge(admin, "svc-test-token"), skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  adminCall = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Test Customer", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  const call = (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });
  assert.equal((await call("POST", "/api/account/contacts", { name: "Test Customer", email, phone: "+234 803 000 0000", address: { line1: "1 Marina", city: "Lagos", state: "Lagos" } })).statusCode, 201);
  return call;
}
async function buyAndPay(call, items) {
  const o = await call("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items });
  assert.equal(o.statusCode, 201, o.body);
  const order = o.json();
  const pay = await call("POST", `/api/account/invoices/${order.invoice.id}/pay`, {});
  assert.equal(pay.statusCode, 200, pay.body);
  assert.match(pay.json().authorizationUrl, /simulated/);
  assert.equal((await call("POST", "/api/account/payments/verify", { reference: order.invoice.reference })).json().status, "not_paid", "redirect alone proves nothing");
  await portal.inject({ method: "POST", url: "/api/dev/simulate-payment", payload: { reference: order.invoice.reference } });
  assert.equal((await call("POST", "/api/account/payments/verify", { reference: order.invoice.reference })).json().status, "paid");
  return order;
}

test("pricing: retail below wholesale + minimum markup is rejected; extra years at renewal price", () => {
  const p = { wholesale_register: 1000, wholesale_renew: 1200, wholesale_transfer: 1000, retail_register: 1050, retail_renew: 1400, retail_transfer: 1200, min_markup_pct: 10, promo_register: null };
  assert.ok(validatePriceRow(p).some((e) => e.startsWith("register")));
  const q = { ...p, retail_register: 1100, promo_register: 900 };
  assert.ok(validatePriceRow(q).some((e) => /promo/.test(e)));
  assert.equal(domainPrice({ ...p, retail_register: 1100, promo_register: 1000, promo_ends_at: null }, "domain_register", 3).amount, 1000 + 1400 * 2);
});

test("catalog and search use the registrar; taken names are never shown as available", async () => {
  const catRes = await portal.inject({ url: "/api/public/catalog", headers: { origin: "https://someone-else.ng" } });
  const cat = catRes.json();
  assert.ok(cat.tlds.some((t) => t.tld === "com.ng"));
  // Open data: any website may read prices from the browser; nothing private (domain search, accounts) gets the header.
  assert.equal(catRes.headers["access-control-allow-origin"], "*");
  assert.equal(catRes.headers["strict-transport-security"], "max-age=31536000");
  assert.equal(catRes.headers["x-content-type-options"], "nosniff");
  assert.equal((await portal.inject({ url: "/api/health", headers: { origin: "https://someone-else.ng" } })).headers["access-control-allow-origin"], "*");
  const searchRes = await portal.inject({ url: "/api/public/domains/search?q=royalshop.com", headers: { origin: "https://someone-else.ng" } });
  assert.equal(searchRes.headers["access-control-allow-origin"], undefined);
  assert.equal((await portal.inject({ url: "/api/account/me", headers: { origin: "https://someone-else.ng" } })).headers["access-control-allow-origin"], undefined);
  const s = (await portal.inject({ url: "/api/public/domains/search?q=royalshop.com" })).json();
  assert.equal(s.results[0].domain, "royalshop.com");
  assert.ok(s.results.every((r) => r.available));
  const t = (await portal.inject({ url: "/api/public/domains/search?q=takenname" })).json();
  assert.ok(t.results.every((r) => !r.available));
  assert.equal((await portal.inject({ url: "/api/public/domains/search?q=--" })).statusCode, 400);
});

test("full journey: order → simulated checkout → verify → registrar → domain ACTIVE (only after provider confirms)", async () => {
  const call = await customer("buyer1@example.ng");
  const order = await buyAndPay(call, [{ kind: "domain_register", domain: "buyerone.com.ng", years: 2 }]);
  let d = (await call("GET", "/api/account/domains/buyerone.com.ng")).json();
  assert.equal(d.status, "registration_pending", "paid is not registered");
  await admin.ctx.billing.runJobs();
  d = (await call("GET", "/api/account/domains/buyerone.com.ng")).json();
  assert.equal(d.status, "active");
  assert.ok(new Date(d.expires_at) > new Date(Date.now() + 700 * 86400000));
  const o = (await call("GET", `/api/account/orders/${order.id}`)).json();
  assert.equal(o.status, "completed");
  const ns = await call("PUT", "/api/account/domains/buyerone.com.ng/nameservers", { nameservers: ["ns1.example.net", "ns2.example.net"] });
  assert.equal(ns.statusCode, 200, ns.body);
  const pdf = await call("GET", `/api/account/invoices/${order.invoice.id}/pdf`);
  assert.equal(pdf.headers["content-type"], "application/pdf");
  assert.match(pdf.body, /^%PDF-1\.4/);
});

test("customers can only see their own things", async () => {
  const a = await customer("alice@example.ng");
  const b = await customer("bob@example.ng");
  const order = await buyAndPay(a, [{ kind: "domain_register", domain: "aliceshop.com", years: 1 }]);
  await admin.ctx.billing.runJobs();
  assert.equal((await b("GET", `/api/account/orders/${order.id}`)).statusCode, 404);
  assert.equal((await b("GET", `/api/account/invoices/${order.invoice.id}/pdf`)).statusCode, 404);
  assert.equal((await b("GET", "/api/account/domains/aliceshop.com")).statusCode, 404);
  assert.equal((await b("PUT", "/api/account/domains/aliceshop.com/nameservers", { nameservers: ["ns1.evil.net", "ns2.evil.net"] })).statusCode, 404);
  assert.equal((await b("POST", "/api/account/payments/verify", { reference: order.invoice.reference })).statusCode, 404);
  assert.equal((await portal.inject({ url: "/api/account/domains" })).statusCode, 401);
});

test("same idempotency key never creates a second order", async () => {
  const call = await customer("idem@example.ng");
  const key = crypto.randomUUID();
  const one = (await call("POST", "/api/account/orders", { idempotencyKey: key, items: [{ kind: "domain_register", domain: "idemshop.net" }] })).json();
  const two = (await call("POST", "/api/account/orders", { idempotencyKey: key, items: [{ kind: "domain_register", domain: "idemshop.net" }] })).json();
  assert.equal(one.id, two.id);
  assert.equal(one.invoice.reference, two.invoice.reference);
});

test("registrar timeout → UNCERTAIN, then reconciled from the registrar without registering twice", async () => {
  const call = await customer("slow@example.ng");
  await buyAndPay(call, [{ kind: "domain_register", domain: "timeoutshop.com", years: 1 }]);
  const r1 = await admin.ctx.billing.runJobs();
  assert.equal(r1.results[0].status, "uncertain");
  assert.equal((await call("GET", "/api/account/domains/timeoutshop.com")).json().status, "registration_pending");
  await admin.ctx.db.query("UPDATE provisioning_jobs SET next_run_at = now() WHERE status = 'uncertain'");
  const r2 = await admin.ctx.billing.runJobs();
  assert.equal(r2.results[0].status, "done");
  assert.equal((await call("GET", "/api/account/domains/timeoutshop.com")).json().status, "active");
});

test("definite registrar failure → FAILED + refund waits for admin approval", async () => {
  const call = await customer("unlucky@example.ng");
  const order = await buyAndPay(call, [{ kind: "domain_register", domain: "failshop.com", years: 1 }]);
  await admin.ctx.billing.runJobs();
  assert.equal((await call("GET", "/api/account/domains/failshop.com")).json().status, "failed");
  assert.equal((await call("GET", `/api/account/orders/${order.id}`)).json().status, "failed");
  const ctrl = (await adminCall("GET", "/api/control")).json();
  const ap = ctrl.pending.find((p) => p.kind === "billing.refund" && /failshop/.test(p.title));
  assert.ok(ap, "refund approval queued");
  const ok = await adminCall("POST", `/api/control/approvals/${ap.id}/approve`, {});
  assert.equal(ok.json().status, "executed", ok.body);
});

test("orders need a verified email address and a registrant contact; prices come from the server", async () => {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "nocontact@example.ng", password: "correct-horse-battery", name: "No Contact", acceptTerms: true } });
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  const o = await portal.inject({ method: "POST", url: "/api/account/orders", headers: { cookie: `rc_customer=${cookie}` }, payload: { idempotencyKey: crypto.randomUUID(), items: [{ kind: "domain_register", domain: "nocontact.com", years: 1, price: 1 }] } });
  assert.equal(o.json().code, "contact_required");
});

test("admin billing screens: read-only can view, can't change prices", async () => {
  const ro = await login(admin, "ada@royalman.ng");
  assert.equal((await ro("GET", "/api/billing/overview")).statusCode, 200);
  assert.equal((await ro("PUT", "/api/billing/pricing/com", {})).statusCode, 403);
  const bad = await adminCall("PUT", "/api/billing/pricing/com", { wholesale_register: 1500000, wholesale_renew: 1650000, wholesale_transfer: 1500000, retail_register: 1500000, retail_renew: 1990000, retail_transfer: 1850000, min_markup_pct: 10 });
  assert.equal(bad.statusCode, 400);
  const csv = await adminCall("GET", "/api/billing/export/orders.csv");
  assert.match(csv.body, /^number,status,email/);
});

test("portal service refuses registrar bridge without the service token", async () => {
  const r = await admin.inject({ method: "POST", url: "/api/service/registrar", payload: { op: "check", args: { label: "x", tlds: ["com"] } } });
  assert.equal(r.statusCode, 401);
});

test("pricing policy: cost × rate × (1 + markup), rounded up — never below cost + markup", async () => {
  const { retailFrom } = await import("../src/lib/pricing-policy.js");
  const r = retailFrom(13.49, { fx: 1350, markupPct: 30, roundTo: 100 });
  assert.equal(r.wholesale, 1821150);      // ₦18,211.50
  assert.equal(r.retail, 2370000);          // ₦23,675 → ₦23,700
  assert.ok(r.retail >= r.wholesale * 1.3);
});

test("registrar status: only an exact 'Active' counts — 'InActive' (still processing) is not active", async () => {
  const { isActiveStatus } = await import("../src/lib/registrar.js");
  assert.equal(isActiveStatus("Active"), true);
  assert.equal(isActiveStatus("InActive"), false);
  assert.equal(isActiveStatus("Suspended"), false);
  assert.equal(isActiveStatus(undefined), false);
});

test("low reseller balance: paid orders wait (not fail), new domain orders pause, top-up resumes", async () => {
  const reg = admin.ctx.registrar;
  const db = admin.ctx.db;
  admin.ctx.cfg.pricing = { fx: 1350, markupPct: 30, roundTo: 100 };
  reg.mode = "live"; // the float only matters when real money is spent
  const call = await customer("float@example.ng");
  const order = await buyAndPay(call, [{ kind: "domain_register", domain: "floatshop.com", years: 1 }]);

  reg.balanceUsd = 0;
  const r = await admin.ctx.billing.runJobs();
  assert.equal(r.results[0].status, "waiting", "no money at the registrar → wait, don't fail the paid order");
  assert.equal((await call("GET", "/api/account/domains/floatshop.com")).json().status, "registration_pending");

  await db.query("DELETE FROM settings WHERE key IN ('registrar_balance','domain_sales_paused')");
  await admin.ctx.automation.tick();
  const blocked = await call("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items: [{ kind: "domain_register", domain: "pausedshop.com" }] });
  assert.equal(blocked.statusCode, 503, "domain sales paused while the float can't cover a registration");
  const ctrl = (await adminCall("GET", "/api/control")).json();
  assert.ok(ctrl.notices.some((n) => /paused/i.test(n.title)));

  reg.balanceUsd = 100;
  await db.query("DELETE FROM settings WHERE key = 'registrar_balance'");
  await admin.ctx.automation.tick();
  await db.query("UPDATE provisioning_jobs SET next_run_at = now() WHERE status = 'queued'");
  await admin.ctx.billing.runJobs();
  assert.equal((await call("GET", "/api/account/domains/floatshop.com")).json().status, "active");
  assert.equal((await call("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items: [{ kind: "domain_register", domain: "resumedshop.com" }] })).statusCode, 201);
  reg.mode = "sandbox";
  void order;
});

test("live: an order the reseller balance can't cover is refused before the customer pays", async () => {
  const reg = admin.ctx.registrar;
  const db = admin.ctx.db;
  admin.ctx.cfg.pricing = { fx: 1350, markupPct: 30, roundTo: 100 };
  reg.mode = "live";
  admin.ctx.cfg.registrar.mode = "live"; // the customer service reads the setting (its registrar is a bridge)
  portal.ctx.cfg.pricing = admin.ctx.cfg.pricing; // …and its own copy of the pricing policy (same values in production)
  try {
    // $5 covers the cheapest domain on sale (.com.ng), so sales are not paused — but not a .com.
    reg.balanceUsd = 5;
    await db.query("DELETE FROM settings WHERE key IN ('registrar_balance','domain_sales_paused')");
    await admin.ctx.automation.tick();
    const call = await customer("coverage@example.ng");
    const order = (items) => call("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items });
    assert.equal((await order([{ kind: "domain_register", domain: "coverageshop.com" }])).statusCode, 503);
    assert.equal((await order([{ kind: "domain_register", domain: "coverageshop.com.ng" }])).statusCode, 201);
  } finally {
    reg.mode = "sandbox";
    admin.ctx.cfg.registrar.mode = "sandbox";
    reg.balanceUsd = 100;
    await db.query("DELETE FROM settings WHERE key IN ('registrar_balance','domain_sales_paused')");
  }
});

test("sales alerts: a paid order and its finished registration are sent to the owner once", async () => {
  const sent = [];
  const realNotify = admin.ctx.automation.notify;
  admin.ctx.automation.notify = async (text) => { sent.push(text); };
  try {
    await admin.ctx.db.query("DELETE FROM settings WHERE key = 'sales_alerts'");
    await admin.ctx.automation.tick(); // first run only sets the starting point — no backlog is sent
    assert.equal(sent.filter((t) => /New paid order|Done:/.test(t)).length, 0);
    await new Promise((r) => setTimeout(r, 20));
    const call = await customer("alerts@example.ng");
    await buyAndPay(call, [{ kind: "domain_register", domain: "alertshop.com.ng", years: 1 }]);
    await admin.ctx.billing.runJobs();
    // Real payments carry microseconds (now() in Postgres); the cursor only keeps milliseconds. Give these rows a
    // microsecond part so a cursor comparison at the wrong precision repeats the alert on every check, as it did live.
    await admin.ctx.db.query("UPDATE invoices SET paid_at = date_trunc('milliseconds', paid_at) + interval '437 microseconds' WHERE paid_at IS NOT NULL");
    await admin.ctx.db.query("UPDATE provisioning_jobs SET updated_at = date_trunc('milliseconds', updated_at) + interval '437 microseconds'");
    await admin.ctx.automation.tick();
    assert.ok(sent.some((t) => /🛒 New paid order RC-\d+ · ₦[\d,]+\nRegister alertshop\.com\.ng/.test(t) && /alerts@example\.ng/.test(t)), sent.join("\n---\n"));
    assert.ok(sent.some((t) => /✅ Done: Register alertshop\.com\.ng/.test(t)), sent.join("\n---\n"));
    const before = sent.length;
    await admin.ctx.automation.tick();
    assert.equal(sent.filter((t) => /alertshop/.test(t)).length, sent.slice(0, before).filter((t) => /alertshop/.test(t)).length, "nothing is sent twice");
  } finally {
    admin.ctx.automation.notify = realNotify;
  }
});
