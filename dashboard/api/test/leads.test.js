import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { seedCatalog } from "../src/seed.js";
import { DAILY_SEARCHES, createFollowUpReminder, emailIn, ownDomain } from "../src/lib/leads.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";

let admin, portal, staff;
const places = [
  { id: "p1", displayName: { text: "Good Hotel" }, nationalPhoneNumber: "0803 123 4567", websiteUri: "https://www.goodhotel.com.ng/?ref=maps" },
  { id: "p2", displayName: { text: "No Site Suites" }, nationalPhoneNumber: "0805 000 1111" },
  { id: "p3", displayName: { text: "Facebook Only Inn" }, websiteUri: "https://web.facebook.com/fbinn" },
  { id: "p4", displayName: { text: "Shut Lodge" }, businessStatus: "CLOSED_PERMANENTLY" },
];
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test" });
  admin = app;
  await seedCatalog(admin.ctx.db);
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  await admin.ctx.db.query(`INSERT INTO service_packages (id, name, tagline, description, price, billing, needs_domain, delivery_days, active, sort, category)
    VALUES ('website-starter', 'One-page website', 'x', 'x', 3500000, 'once', true, 5, true, 1, 'service')
    ON CONFLICT (id) DO UPDATE SET price = 3500000, active = true`);
  admin.ctx.cfg.google = { placesKey: "k", apiKey: "k" };
  admin.ctx.placesFetch = async () => ({ ok: true, json: async () => ({ places }) });
  admin.ctx.leadScan = async () => ({ score: 55, areas: { Google: 40 }, counts: { critical: 1, important: 0, minor: 0 }, issues: [{ code: "seo_h1_missing" }] });
  admin.ctx.leadFetch = async () => ({ text: async () => '<img src="logo@2x.png"><a href="mailto:Info@goodhotel.com.ng">mail</a>' });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

test("find clients: lists businesses, checks their websites, remembers who was contacted, limits searches", async () => {
  const found = await staff("POST", "/api/leads/search", { query: "hotels in Abuja" });
  assert.equal(found.statusCode, 200, found.body);
  assert.equal(found.json().found, 3, "closed businesses are left out");
  let d = (await staff("GET", "/api/leads")).json();
  const by = Object.fromEntries(d.leads.map((l) => [l.id, l]));
  assert.deepEqual([by.p1.status, by.p1.score, by.p1.email, by.p1.whatsapp], ["done", 55, "info@goodhotel.com.ng", "2348031234567"]);
  assert.match(by.p1.report, /^http:\/\/portal\.test\/seo-scan\?id=/);
  assert.deepEqual([by.p2.status, by.p2.domain, by.p3.status, by.p3.domain], ["none", null, "none", null]);
  assert.equal(d.used, 1);

  assert.equal((await staff("POST", "/api/leads/p1/contacted", { on: true })).statusCode, 200);
  // Three days with no reply: due for a follow-up, and the owner is told once.
  await admin.ctx.db.query("UPDATE client_leads SET last_contact_at = now() - interval '4 days' WHERE place_id = 'p1'");
  assert.equal((await staff("GET", "/api/leads")).json().leads.find((l) => l.id === "p1").due, true);
  const remind = createFollowUpReminder(admin.ctx);
  await remind(); await remind();
  assert.equal((await admin.ctx.db.query("SELECT count(*)::int AS n FROM notifications WHERE kind = 'follow_up'")).rows[0].n, 1);
  await staff("POST", "/api/leads/p1/contacted", { on: true });
  let p1 = (await staff("GET", "/api/leads")).json().leads.find((l) => l.id === "p1");
  assert.deepEqual([p1.due, p1.followUps, p1.stage], [false, 1, "contacted"]);
  await staff("POST", "/api/leads/p1/stage", { stage: "replied" });
  p1 = (await staff("GET", "/api/leads")).json().leads.find((l) => l.id === "p1");
  assert.equal(p1.stage, "replied");

  // A sample website: same link each time, marked as a sample, hidden from search engines, text escaped.
  await admin.ctx.db.query("UPDATE client_leads SET name = 'No Site <Suites>' WHERE place_id = 'p2'");
  // A tick for each way a message went out; ticking by hand doesn't count as another follow-up.
  const get = async (id) => (await staff("GET", "/api/leads")).json().leads.find((l) => l.id === id);
  const before = (await get("p1")).followUps;
  assert.equal((await staff("POST", "/api/leads/p1/contacted", { on: true, via: "whatsapp" })).statusCode, 200);
  assert.equal((await staff("POST", "/api/leads/p1/sent", { via: "text", on: true })).statusCode, 200);
  let ticked = await get("p1");
  assert.ok(ticked.sent.whatsapp && ticked.sent.text && !ticked.sent.email);
  assert.equal(ticked.followUps, before);
  await staff("POST", "/api/leads/p1/sent", { via: "text", on: false });
  ticked = await get("p1");
  assert.ok(ticked.sent.whatsapp && !ticked.sent.text);
  assert.equal((await staff("POST", "/api/leads/nope/sent", { via: "email", on: true })).statusCode, 404);
  const { link } = (await staff("POST", "/api/leads/p2/sample", {})).json();
  assert.equal((await staff("POST", "/api/leads/p2/sample", {})).json().link, link);
  const page = await portal.inject({ method: "GET", url: new URL(link).pathname });
  assert.equal(page.statusCode, 200);
  assert.match(page.headers["x-robots-tag"], /noindex/);
  assert.match(page.body, /This is a sample[\s\S]*No Site &lt;Suites&gt;[\s\S]*wa\.me\/2348050001111/);
  assert.match(page.body, /₦35,000/);
  assert.equal((await portal.inject({ method: "GET", url: "/api/public/sample/nope" })).statusCode, 404);

  assert.equal((await staff("POST", "/api/leads/p3/hide", {})).statusCode, 200);
  assert.equal((await staff("POST", "/api/leads/nope/hide", {})).statusCode, 404);
  d = (await staff("GET", "/api/leads")).json();
  assert.ok(d.leads.find((l) => l.id === "p1").contactedAt);
  assert.ok(!d.leads.some((l) => l.id === "p3"));

  // Searching again keeps what's known, without scanning the same website twice.
  await staff("POST", "/api/leads/search", { query: "hotels in Abuja" });
  assert.ok((await staff("GET", "/api/leads")).json().leads.find((l) => l.id === "p1").contactedAt);
  const { rows: [n] } = await admin.ctx.db.query("SELECT count(*)::int AS n FROM seo_scans WHERE ip_hash = 'finder'");
  assert.equal(n.n, 1);
  assert.equal((await staff("GET", "/api/seo")).json().scans.length, 0, "not shown as visitors' free scans");

  await admin.ctx.db.query("UPDATE settings SET value = jsonb_set(value, '{n}', to_jsonb($1::int)) WHERE key = 'lead_searches'", [DAILY_SEARCHES]);
  assert.equal((await staff("POST", "/api/leads/search", { query: "schools in Abuja" })).statusCode, 429);
});

test("find clients: social pages aren't websites; emails are read from the page", () => {
  assert.equal(ownDomain("https://instagram.com/shop"), null);
  assert.equal(ownDomain("not a url"), null);
  assert.equal(ownDomain("https://myshop.com.ng/about"), "myshop.com.ng");
  assert.equal(emailIn("hi@wixpress.com me.shop@gmail.com", "myshop.com.ng"), "me.shop@gmail.com");
  assert.equal(emailIn("no address here", "myshop.com.ng"), null);
});

test("AI fix writer: writes from the client's own page, and says so when it can't", async () => {
  let asked = "";
  admin.ctx.fixFetch = async () => ({ ok: true, text: async () => `<html><head><title>Home</title></head><body><h1>Ada Bakery</h1><p>${"We bake fresh bread and cakes in Wuse, Abuja. ".repeat(4)}</p><script>secret()</script></body></html>` });
  admin.ctx.seoAi = { provider: "claude", json: async (system, user) => { asked = user; return { title: "Ada Bakery: fresh bread and cakes in Wuse, Abuja", description: "Fresh bread and cakes baked in Wuse, Abuja. Visit Ada Bakery or message us to order today.", heading: "Fresh bread and cakes in Wuse", about: "Ada Bakery bakes fresh bread and cakes in Wuse, Abuja. ".repeat(3) }; } };
  const r = await staff("POST", "/api/seo-fixes", { website: "https://adabakery.com.ng/" });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().was.title, "Home");
  assert.match(asked, /fresh bread and cakes in Wuse/);
  assert.ok(!asked.includes("secret()"));
  assert.equal((await admin.ctx.db.query("SELECT count(*)::int AS n FROM seo_fixes WHERE domain = 'adabakery.com.ng'")).rows[0].n, 1);
  admin.ctx.fixFetch = async () => ({ ok: true, text: async () => "<html><body>Hi</body></html>" });
  assert.equal((await staff("POST", "/api/seo-fixes", { website: "empty.com.ng" })).statusCode, 422);
});

test("owner scans: many at once, no limit, follow-ups, kept apart from visitors' scans", async () => {
  admin.ctx.leadScan = async () => ({ score: 55, areas: { Google: 40 }, counts: { critical: 1, important: 0, minor: 0 }, issues: [{ code: "seo_h1_missing", level: "important", title: "No main heading" }] });
  const many = Array.from({ length: 12 }, (_, i) => `shop${i}.com.ng`).join("\n");
  const r = await staff("POST", "/api/owner-scans", { websites: many + ", https://shop1.com.ng/page" });
  assert.equal(r.statusCode, 202, r.body);
  assert.equal(r.json().added, 12);
  let scans = (await staff("GET", "/api/owner-scans")).json().scans;
  assert.equal(scans.length, 12);
  assert.ok(scans.every((s) => s.status === "done" && s.score === 55));
  assert.equal((await staff("GET", "/api/seo")).json().scans.length, 0);

  const s = scans[0];
  await staff("POST", `/api/owner-scans/${s.id}/contacted`, { phone: "08031234567" });
  await admin.ctx.db.query("UPDATE seo_scans SET last_contact_at = now() - interval '4 days' WHERE id = $1", [s.id]);
  scans = (await staff("GET", "/api/owner-scans")).json().scans;
  assert.deepEqual([scans[0].id, scans[0].due, scans[0].phone], [s.id, true, "08031234567"], "due follow-ups come first");

  // Scanning again keeps the history.
  await staff("POST", "/api/owner-scans", { websites: s.domain });
  const again = (await staff("GET", "/api/owner-scans")).json().scans.find((x) => x.id === s.id);
  assert.equal(again.phone, "08031234567");
  await staff("POST", `/api/owner-scans/${s.id}/outcome`, { outcome: "paid" });
  assert.equal((await staff("GET", "/api/owner-scans")).json().scans.find((x) => x.id === s.id).due, false);
  assert.equal((await staff("DELETE", `/api/owner-scans/${s.id}`)).statusCode, 200);
  assert.equal((await staff("POST", "/api/owner-scans", { websites: "not a website!!" })).statusCode, 400);
});
