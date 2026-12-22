import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { createRouter } from "../src/runtime/router.js";
import { intl, renderSite, slugProblem } from "../src/lib/sites.js";

let admin, portal, db, router, routerPort;
const delivered = [];
const fakeMailer = { configured: true, async deliver(id) { delivered.push(id); } };
// 1×1 PNG
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

before(async () => {
  let cfg;
  ({ app: admin, cfg } = await makeApp({ portalUrl: "http://portal.test", appsBaseDomain: "example.com" }));
  db = admin.ctx.db;
  const pcfg = { ...cfg, service: "portal", portalUrl: "http://portal.test", appsBaseDomain: "example.com" };
  const pctx = await createContext(pcfg, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp(pcfg, { ctx: pctx });
  router = createRouter({ ...cfg, appsBaseDomain: "example.com", portalUrl: "http://portal.test", routerPort: 0, adminHost: null }, { db, runtime: { portOf: () => null }, mailer: () => fakeMailer });
  await router.listen();
  routerPort = router.address().port;
});
after(async () => { router.close(); await portal.close(); await admin.close(); });

async function customer(email) {
  const reg = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "a-long-password-1", name: "Ada Shop", acceptTerms: true } });
  assert.ok(reg.statusCode < 300, reg.body);
  const c = [].concat(reg.headers["set-cookie"])[0].split(";")[0];
  return (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: c } });
}
const visit = (host, { method = "GET", path = "/", body } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: "127.0.0.1", port: routerPort, method, path, headers: { host, ...(body ? { "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body) } : {}) } }, (res) => {
    let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: b }));
  });
  req.on("error", reject);
  req.end(body);
});

test("names: our hosts, brands and odd names are refused; Nigerian numbers become international", () => {
  for (const bad of ["admin", "www", "ab", "-shop", "shop-", "my--shop", "royalmanpay", "gtbank-help", "My Shop", "a".repeat(31), "login"]) assert.ok(slugProblem(bad), bad);
  assert.equal(slugProblem("adas-fabrics"), null);
  assert.ok(slugProblem("shop1", ["shop1"]), "an app's name is taken");
  assert.equal(intl("0803 123 4567"), "2348031234567");
  assert.equal(intl("+234 803 123 4567"), "2348031234567");
});

test("render: everything a customer types is escaped; no script ever reaches the page", () => {
  const html = renderSite("boutique", {
    name: `<script>alert(1)</script>Ada`, tagline: `"><img src=x onerror=alert(1)>`, about: "line1\nline2",
    services: [{ name: "<b>x</b>", price: "₦1,000", description: "</style><script>bad()</script>" }], whatsapp: "08031234567", instagram: "@ada.fabrics",
  });
  // The only <script> is our business-details data for AI/Google (JSON, never run); what the customer typed is inside it
  // with every "<" written as \u003c, so it can't end the block.
  const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g) ?? [];
  assert.equal(ld.length, 1);
  assert.ok(!ld[0].slice(35, -9).includes("<"), "nothing inside can close it");
  assert.equal(JSON.parse(ld[0].slice(35, -9)).name, "<script>alert(1)</script>Ada");
  assert.ok(!/<script/i.test(html.replace(ld[0], "")), "no other script tags");
  assert.ok(!/onerror=/i.test(html.replace(/&quot;&gt;&lt;img src=x onerror=alert\(1\)&gt;/g, "")), "attribute injection escaped");
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;Ada/);
  assert.match(html, /line1<br>line2/);
  assert.match(html, /https:\/\/wa\.me\/2348031234567/);
  assert.match(html, /https:\/\/instagram\.com\/ada\.fabrics/);
  assert.match(html, /Made with Royalman Cloud/);
  assert.throws(() => renderSite("pro", { name: "x" }), "name too short");
  assert.throws(() => renderSite("pro", { name: "Shop", color: "red;}body{display:none" }));
  assert.throws(() => renderSite("pro", { name: "Shop", instagram: "https://evil.example/x" }));
});

test("build, preview, publish: the site is live at <name>.example.com; drafts and changes stay private until published", async () => {
  const ada = await customer("ada-site@example.com");
  assert.equal((await portal.inject({ method: "GET", url: "/api/public/sites/check?slug=adas-fabrics" })).json().available, true);
  assert.equal((await portal.inject({ method: "GET", url: "/api/public/sites/check?slug=admin" })).json().available, false);

  const created = await ada("POST", "/api/account/sites", { slug: "adas-fabrics", template: "boutique", name: "Ada's Fabrics" });
  assert.equal(created.statusCode, 201, created.body);
  const site = created.json();
  assert.equal(site.url, "https://adas-fabrics.example.com");
  assert.equal((await ada("POST", "/api/account/sites", { slug: "another-one", template: "pro", name: "Second" })).statusCode, 400, "one free site");
  assert.equal((await visit("adas-fabrics.example.com")).status, 404, "draft isn't public");

  const up = await ada("POST", "/api/account/site-images", { data: `data:image/png;base64,${PNG}` });
  assert.equal(up.statusCode, 201, up.body);
  assert.equal((await ada("POST", "/api/account/site-images", { data: Buffer.from("<svg onload=alert(1)>").toString("base64") })).statusCode, 400, "not an image");
  const pic = await portal.inject({ method: "GET", url: `/api/public/site-images/${up.json().id}` });
  assert.equal(pic.headers["content-type"], "image/png");

  const content = { name: "Ada's Fabrics", tagline: "Ankara and lace", about: "Since 2009.", hero: up.json().id, services: [{ name: "Ankara", price: "₦9,500", description: "" }], whatsapp: "08031234567", address: "12 Market Road, Aba" };
  const saved = await ada("PUT", `/api/account/sites/${site.id}`, { template: "boutique", content });
  assert.equal(saved.statusCode, 200, saved.body);
  const preview = await ada("POST", `/api/account/sites/${site.id}/preview`, { template: "boutique", content });
  assert.match(preview.body, /Ankara and lace/);
  assert.match(preview.body, /Map of 12 Market Road, Aba shows here/, "no Google frame inside the builder");

  const pub = await ada("POST", `/api/account/sites/${site.id}/publish`);
  assert.equal(pub.statusCode, 200, pub.body);
  assert.equal(pub.json().status, "published");
  // The router keeps "not found" for 10 seconds; a fresh router sees the newly published site at once.
  router.close(); router = createRouter({ appsBaseDomain: "example.com", portalUrl: "http://portal.test", routerPort: 0 }, { db, runtime: { portOf: () => null }, mailer: () => fakeMailer });
  await router.listen(); routerPort = router.address().port;

  const live = await visit("adas-fabrics.example.com");
  assert.equal(live.status, 200);
  assert.match(live.body, /Ankara and lace/);
  assert.match(live.body, /http:\/\/portal\.test\/api\/public\/site-images\//, "images come from the main site");
  assert.match(live.body, /google\.com\/maps\?q=12%20Market%20Road%2C%20Aba/);
  assert.match(live.headers["content-security-policy"], /default-src 'none'/);
  assert.ok(!/script-src/.test(live.headers["content-security-policy"]), "no scripts allowed at all");
  assert.equal((await visit("adas-fabrics.example.com", { path: "/wp-admin" })).status, 302);

  // Edits stay in the draft until published again.
  await ada("PUT", `/api/account/sites/${site.id}`, { template: "boutique", content: { ...content, tagline: "NEW TAGLINE" } });
  const list = (await ada("GET", "/api/account/sites")).json();
  assert.equal(list.sites[0].unpublishedChanges, true);
  assert.ok(!(await visit("adas-fabrics.example.com")).body.includes("NEW TAGLINE"));
});

test("contact form: messages reach the owner (account + email); bots and floods are stopped", async () => {
  const send = (body) => visit("adas-fabrics.example.com", { method: "POST", path: "/_contact", body });
  const r = await send("name=Chioma&reply=08030000000&message=Do+you+have+blue+lace%3F&website=");
  assert.equal(r.status, 303);
  assert.equal(r.headers.location, "/?sent=1#contact");
  const thanks = await visit("adas-fabrics.example.com", { path: "/?sent=1" });
  assert.match(thanks.body, /your message was sent/);

  assert.equal((await send("name=Bot&reply=x&message=spam&website=http://spam")).status, 303, "honeypot: looks fine to the bot");
  const { rows } = await db.query("SELECT m.* FROM site_messages m JOIN sites s ON s.id = m.site_id WHERE s.slug = 'adas-fabrics'");
  assert.equal(rows.length, 1, "the bot's message was dropped");
  assert.equal(rows[0].message, "Do you have blue lace?");
  const { rows: [n] } = await db.query("SELECT * FROM notifications WHERE kind = 'site_message' ORDER BY created_at DESC LIMIT 1");
  assert.match(n.subject, /Chioma/);
  assert.ok(delivered.includes(n.id), "emailed to the owner");
  for (let i = 0; i < 4; i++) await send("name=A&reply=B&message=C");
  assert.equal((await send("name=A&reply=B&message=C")).status, 429, "5 per 10 minutes per visitor");
});

test("one customer can't see, change or publish another's site, or use their photos", async () => {
  const bob = await customer("bob-site@example.com");
  const { rows: [s] } = await db.query("SELECT id FROM sites WHERE slug = 'adas-fabrics'");
  for (const [m, u, p] of [["GET", `/api/account/sites/${s.id}`], ["PUT", `/api/account/sites/${s.id}`, { template: "pro", content: { name: "Hacked" } }], ["POST", `/api/account/sites/${s.id}/publish`], ["DELETE", `/api/account/sites/${s.id}`], ["GET", `/api/account/sites/${s.id}/messages`]]) {
    assert.equal((await bob(m, u, p)).statusCode, 404, `${m} ${u}`);
  }
  const { rows: [img] } = await db.query("SELECT i.id FROM site_images i JOIN customers c ON c.id = i.customer_id WHERE c.email = 'ada-site@example.com'");
  const mine = (await bob("POST", "/api/account/sites", { slug: "bobs-shop", template: "pro", name: "Bob's Shop" })).json();
  const r = await bob("PUT", `/api/account/sites/${mine.id}`, { template: "pro", content: { name: "Bob's Shop", logo: img.id } });
  assert.equal(r.statusCode, 400);
  assert.match(r.json().error, /isn't yours/);
  assert.equal((await bob("GET", "/api/account/sites")).json().sites.length, 1);
});

test("admin: sees every site and can suspend one — it goes offline and the owner can't republish", async () => {
  const { login } = await import("./helpers.js");
  const staff = await login(admin, "praise@royalman.ng");
  const list = (await staff("GET", "/api/sites")).json();
  const ada = list.find((s) => s.slug === "adas-fabrics");
  assert.equal(ada.status, "published");
  assert.equal(ada.url, "https://adas-fabrics.example.com");
  assert.equal((await staff("POST", `/api/sites/${ada.id}/suspend`, { suspend: true, reason: "Fake shop" })).statusCode, 200);
  router.close(); router = createRouter({ appsBaseDomain: "example.com", portalUrl: "http://portal.test", routerPort: 0 }, { db, runtime: { portOf: () => null }, mailer: () => fakeMailer });
  await router.listen(); routerPort = router.address().port;
  assert.equal((await visit("adas-fabrics.example.com")).status, 404);
  const owner = await portal.inject({ method: "POST", url: "/api/account/login", payload: { email: "ada-site@example.com", password: "a-long-password-1" } });
  const cookie = [].concat(owner.headers["set-cookie"])[0].split(";")[0];
  const r = await portal.inject({ method: "POST", url: `/api/account/sites/${ada.id}/publish`, headers: { cookie } });
  assert.equal(r.statusCode, 403);
  const mine = (await portal.inject({ method: "GET", url: "/api/account/sites", headers: { cookie } })).json().sites[0];
  assert.equal(mine.suspendedReason, "Fake shop");
});
