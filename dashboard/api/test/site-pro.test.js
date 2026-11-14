import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { createSiteHost } from "../src/runtime/site-host.js";
import { createSitePro } from "../src/lib/site-pro.js";

let admin, portal, db, siteHost;
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

before(async () => {
  let cfg;
  ({ app: admin, cfg } = await makeApp({ portalUrl: "http://portal.test", appsBaseDomain: "example.com", korapaySecret: "" }));
  db = admin.ctx.db;
  const pcfg = { ...cfg, service: "portal", portalUrl: "http://portal.test", appsBaseDomain: "example.com" };
  const pctx = await createContext(pcfg, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp(pcfg, { ctx: pctx });
  siteHost = () => createSiteHost({ appsBaseDomain: "example.com", portalUrl: "http://portal.test" }, { db }); // fresh = no page cache
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Ada", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  await db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1", [email]);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  return (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });
}
async function pay(call, o) {
  await call("POST", `/api/account/invoices/${o.invoice.id}/pay`, {});
  await portal.inject({ method: "POST", url: "/api/dev/simulate-payment", payload: { reference: o.invoice.reference } });
  assert.equal((await call("POST", "/api/account/payments/verify", { reference: o.invoice.reference })).json().status, "paid");
}
// Calls the site host the way the router does and returns { status, body, location }.
async function visit(path) {
  const req = { method: "GET", url: path, headers: {}, socket: {} };
  const out = { status: 0, body: "", headers: {} };
  const res = { headersSent: false, writeHead(code, h = {}) { out.status = code; out.headers = h; this.headersSent = true; }, end(b = "") { out.body = String(b); } };
  await siteHost()(req, res, "adas-pro.example.com");
  return { status: out.status, body: out.body, location: out.headers.location };
}

test("Website Pro: bought through the cart and Korapay; extra pages, item photos and no badge go live; free hides them", async () => {
  const ada = await customer("ada-pro@example.com");
  const prices = (await portal.inject({ method: "GET", url: "/api/public/sites/templates" })).json().prices;
  assert.deepEqual(prices, { monthly: 250000, annual: 2500000 }, "₦2,500 a month, ₦25,000 a year");

  const site = (await ada("POST", "/api/account/sites", { slug: "adas-pro", template: "boutique", name: "Ada Pro" })).json();
  const pic = (await ada("POST", "/api/account/site-images", { data: PNG })).json().id;
  const content = {
    name: "Ada Pro", whatsapp: "08031234567",
    services: [{ name: "Lace", price: "₦45,000", description: "", image: pic }],
    gallery: Array(10).fill(pic),
    pages: [{ title: "Our work", body: "Wedding outfits we made.", image: pic }],
  };
  assert.equal((await ada("PUT", `/api/account/sites/${site.id}`, { template: "boutique", content })).statusCode, 200, "free sites can prepare Pro content");
  await ada("POST", `/api/account/sites/${site.id}/publish`);

  let home = await visit("/");
  assert.equal(home.status, 200);
  assert.match(home.body, /Made with Royalman Cloud/, "free: badge");
  assert.ok(!home.body.includes("/p/our-work"), "free: no extra pages");
  assert.ok(!home.body.includes('class="pic"'), "free: no item photos");
  assert.equal((home.body.match(/<img src="[^"]*site-images[^"]*" alt="" loading="lazy">/g) || []).length, 8, "free: 8 gallery photos");
  assert.equal((await visit("/p/our-work")).location, "/", "free: page not served");
  let preview = await ada("POST", `/api/account/sites/${site.id}/preview`, { template: "boutique", content });
  assert.match(preview.body, /Made with Royalman Cloud/, "preview matches the free plan");

  // Someone else can't buy Pro for Ada's site.
  const bob = await customer("bob-pro@example.com");
  assert.equal((await bob("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items: [{ kind: "site_pro", siteId: site.id, cycle: "monthly" }] })).statusCode, 400);

  const o = (await ada("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items: [{ kind: "site_pro", siteId: site.id, cycle: "annual" }] })).json();
  assert.equal(o.total, 2500000);
  assert.equal(o.items[0].description, "Website Pro · adas-pro.example.com · 1 year");
  await pay(ada, o);

  const mine = (await ada("GET", `/api/account/sites/${site.id}`)).json();
  assert.equal(mine.plan, "pro");
  const days = (new Date(mine.proUntil) - Date.now()) / 86400000;
  assert.ok(days > 360 && days < 367, `about a year (${days})`);
  assert.equal((await ada("GET", `/api/account/orders/${o.id}`)).json().status, "completed");
  const { rows: [mail] } = await db.query("SELECT subject FROM notifications n JOIN customers c ON c.id = n.customer_id WHERE c.email = 'ada-pro@example.com' AND kind = 'site_pro'");
  assert.equal(mail.subject, "Website Pro is on for adas-pro.example.com");

  home = await visit("/");
  assert.ok(!home.body.includes("Made with Royalman Cloud"), "pro: no badge");
  assert.match(home.body, /href="\/p\/our-work"/);
  assert.match(home.body, /class="pic"/);
  assert.equal((home.body.match(/<img src="[^"]*site-images[^"]*" alt="" loading="lazy">/g) || []).length, 10, "pro: all gallery photos");
  const page = await visit("/p/our-work");
  assert.equal(page.status, 200);
  assert.match(page.body, /<h1>Our work<\/h1>/);
  assert.match(page.body, /Wedding outfits we made\./);
  assert.equal((await visit("/p/nope")).location, "/");
  preview = await ada("POST", `/api/account/sites/${site.id}/preview`, { template: "boutique", content, page: "our-work" });
  assert.match(preview.body, /<h1>Our work<\/h1>/, "the editor can preview an extra page");

  // Renewing early adds on to the current end, not from today.
  const o2 = (await ada("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items: [{ kind: "site_pro", siteId: site.id, cycle: "monthly" }] })).json();
  assert.equal(o2.total, 250000);
  await pay(ada, o2);
  const after = (await ada("GET", `/api/account/sites/${site.id}`)).json();
  const added = (new Date(after.proUntil) - new Date(mine.proUntil)) / 86400000;
  assert.ok(added >= 28 && added <= 31, `one month added on top (${added})`);
});

test("Website Pro reminders: one email a week before the end, one when it ends; never twice", async () => {
  const { rows: [s] } = await db.query("SELECT id, customer_id FROM sites WHERE slug = 'adas-pro'");
  let t = Date.now();
  const sent = [];
  const pro = createSitePro({ db, mailer: () => ({ deliver: async (id) => sent.push(id) }), cfg: { appsBaseDomain: "example.com", portalUrl: "http://portal.test" }, now: () => t });
  await db.query("UPDATE sites SET pro_until = now() + interval '5 days' WHERE id = $1", [s.id]);
  assert.equal(await pro.tick(), 1);
  assert.equal(await pro.tick(), 0, "not again");
  t += 6 * 86400000;
  assert.equal(await pro.tick(), 1, "ended");
  assert.equal(await pro.tick(), 0);
  const subjects = (await db.query("SELECT subject FROM notifications WHERE customer_id = $1 AND kind LIKE 'site_pro_%' ORDER BY created_at", [s.customer_id])).rows.map((r) => r.subject);
  assert.match(subjects[0], /ends on/);
  assert.match(subjects[1], /has ended/);
  assert.equal(sent.length, 2);
});
