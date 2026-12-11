import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { seedCatalog } from "../src/seed.js";
import { DAILY_SEARCHES, emailIn, ownDomain } from "../src/lib/leads.js";

let admin, staff;
const places = [
  { id: "p1", displayName: { text: "Good Hotel" }, nationalPhoneNumber: "0803 123 4567", websiteUri: "https://www.goodhotel.com.ng/?ref=maps" },
  { id: "p2", displayName: { text: "No Site Suites" }, nationalPhoneNumber: "0805 000 1111" },
  { id: "p3", displayName: { text: "Facebook Only Inn" }, websiteUri: "https://web.facebook.com/fbinn" },
  { id: "p4", displayName: { text: "Shut Lodge" }, businessStatus: "CLOSED_PERMANENTLY" },
];
before(async () => {
  const { app } = await makeApp({ portalUrl: "http://portal.test" });
  admin = app;
  await seedCatalog(admin.ctx.db);
  admin.ctx.cfg.google = { placesKey: "k", apiKey: "k" };
  admin.ctx.placesFetch = async () => ({ ok: true, json: async () => ({ places }) });
  admin.ctx.leadScan = async () => ({ score: 55, areas: { Google: 40 }, counts: { critical: 1, important: 0, minor: 0 }, issues: [{ code: "seo_h1_missing" }] });
  admin.ctx.leadFetch = async () => ({ text: async () => '<img src="logo@2x.png"><a href="mailto:Info@goodhotel.com.ng">mail</a>' });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await admin.close(); });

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
