import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { WA_KINDS } from "../src/lib/whatsapp.js";
import { TG_KINDS } from "../src/lib/telegram-bot.js";
import { createLeadfinderWorker, nameIn, phoneIn, scoreLead, opportunitiesFor } from "../src/lib/leadfinder.js";

let admin, portal, staff, db;
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test" });
  admin = app;
  db = admin.ctx.db;
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: email.split("@")[0], acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  await db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1", [email]);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  const { rows: [c] } = await db.query("SELECT id FROM customers WHERE email = $1", [email]);
  return { id: c.id, me: (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } }) };
}

// Stand-ins for Google Maps, the website check and the business websites.
const SITES = {
  "https://abcproperties.ng/": `<html><head><meta property="og:site_name" content="ABC Properties"><title>Home | ABC Properties</title></head><body>Call <a href="tel:+234 803 111 2222">us</a> <a href="/contact-us">Contact</a></body></html>`,
  "https://abcproperties.ng/contact-us": `<p>Email: hello@abcproperties.ng</p>`,
  "https://quietfirm.ng/": `<html><title>Quiet Firm - Lawyers</title><body>Welcome</body></html>`,
};
const worker = (extra = {}) => createLeadfinderWorker({
  db, cfg: { env: "test", portalUrl: "http://portal.test", google: { placesKey: "k" } },
  notify: async (customerId, kind, subject, body, key) => { await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (dedupe_key) DO NOTHING", [customerId, kind, subject, body, key]); },
  placesFetch: async (_url, opts) => {
    assert.equal(opts.headers["X-Goog-FieldMask"], "places.id,places.websiteUri,places.businessStatus", "only the place id and website are asked from Google");
    return new Response(JSON.stringify({ places: [
      { id: "P-ABC", websiteUri: "https://abcproperties.ng/", businessStatus: "OPERATIONAL" },
      { id: "P-NOSITE", businessStatus: "OPERATIONAL" },
      { id: "P-FB", websiteUri: "https://facebook.com/someshop", businessStatus: "OPERATIONAL" },
      { id: "P-CLOSED", websiteUri: "https://closed.ng/", businessStatus: "CLOSED_PERMANENTLY" },
    ] }), { status: 200 });
  },
  lfScan: async (domain) => ({ score: domain === "abcproperties.ng" ? 41 : 88, issues: domain === "abcproperties.ng"
    ? [{ code: "no_https", title: "The website doesn't use HTTPS", area: "Security", level: "critical" }, { code: "slow_response", title: "The home page is slow", area: "Speed", level: "important" }, { code: "img_alt", title: "Images lack descriptions", area: "Google", level: "minor" }]
    : [{ code: "no_meta_description", title: "No description for Google", area: "Google", level: "important" }] }),
  lfFetch: async (url) => (SITES[url] ? new Response(SITES[url], { status: 200 }) : new Response("not found", { status: 404 })),
  ...extra,
});

test("LeadFinder helpers: business name, Nigerian phone, score with reasons, services only from confirmed findings", () => {
  assert.equal(nameIn(`<title>Home | Ada's Kitchen</title>`), "Ada's Kitchen");
  assert.equal(nameIn(`<meta property="og:site_name" content="Lagos Law &amp; Co">`), "Lagos Law & Co");
  assert.equal(phoneIn(`<a href="tel:+2348031112222">call</a>`), "08031112222");
  assert.equal(phoneIn(`<p>Call 0803 111 2222 today</p>`), "08031112222");
  assert.equal(phoneIn(`<p>No number here 12345</p>`), null);
  const none = scoreLead({ hasWebsite: false, findings: [{ level: "critical" }] });
  assert.equal(none.score, 40 + 10 + 15 + 10);
  assert.ok(none.reasons.every((r) => r.points > 0 && r.reason));
  assert.deepEqual(opportunitiesFor([{ code: "no_https", area: "Security" }, { code: "x", area: "Speed" }]), ["SSL certificate and security setup", "Speed optimisation"]);
  assert.deepEqual(opportunitiesFor([]), []);
});

test("LeadFinder: find → check → review → release → claim (one winner) → progress → expiry, with business details hidden until claimed", async () => {
  // Closed until the owner opens it.
  const ada = await customer("ada-dev@x.ng");
  assert.equal((await ada.me("POST", "/api/account/leadfinder/apply", { skills: ["website"] })).statusCode, 503);
  assert.equal((await staff("PUT", "/api/leadfinder/settings", { on: true, open: true, claims_per_cycle: 2, min_score: 50 })).statusCode, 200);
  assert.equal((await staff("PUT", "/api/leadfinder/settings", { nonsense: 1 })).statusCode, 400, "unknown settings refused");

  // Apply → pending (owner told) → approved (developer told).
  assert.equal((await ada.me("POST", "/api/account/leadfinder/apply", { skills: ["painting"] })).statusCode, 400);
  assert.equal((await ada.me("POST", "/api/account/leadfinder/apply", { skills: ["website", "seo"], portfolio: "javascript:alert(1)" })).statusCode, 400, "portfolio must be a web link");
  assert.equal((await ada.me("POST", "/api/account/leadfinder/apply", { skills: [], portfolio: "ada.dev" })).json().error, "pick at least one skill");
  // A link typed without https:// is accepted and saved with it.
  assert.equal((await ada.me("POST", "/api/account/leadfinder/apply", { skills: ["website"], portfolio: "royalinventra.com.ng" })).statusCode, 200);
  assert.equal((await ada.me("GET", "/api/account/leadfinder")).json().developer.portfolio, "https://royalinventra.com.ng");
  const ap = await ada.me("POST", "/api/account/leadfinder/apply", { skills: ["website", "seo"], city: "Abuja", portfolio: "https://ada.dev" });
  assert.equal(ap.json().status, "pending");
  assert.equal((await ada.me("GET", "/api/account/leadfinder")).json().available, undefined, "nothing to browse until approved");
  const bayo = await customer("bayo-dev@x.ng");
  await bayo.me("POST", "/api/account/leadfinder/apply", { skills: ["website"] });
  for (const c of [ada, bayo]) assert.equal((await staff("POST", `/api/leadfinder/developers/${c.id}`, { status: "approved" })).statusCode, 200);
  assert.ok((await db.query("SELECT 1 FROM notifications WHERE customer_id = $1 AND subject LIKE 'You''re approved%'", [ada.id])).rows.length);

  // Find: a saved search; the owner also adds one website. Closed businesses and Facebook pages aren't websites.
  await staff("POST", "/api/leadfinder/searches", { industry: "real estate companies", city: "Abuja" });
  assert.equal((await staff("POST", "/api/leadfinder/leads", { domain: "https://quietfirm.ng/about", industry: "law firms", city: "Lagos" })).statusCode, 200);
  assert.equal((await staff("POST", "/api/leadfinder/leads", { domain: "quietfirm.ng" })).statusCode, 409, "no duplicates");
  assert.equal((await staff("POST", "/api/leadfinder/leads", { domain: "localhost" })).statusCode, 400, "private addresses refused");
  const run = worker();
  await run(); await run(); await run();
  const { rows: leads } = await db.query("SELECT * FROM lf_leads ORDER BY score DESC");
  assert.equal(leads.length, 4, "ABC, no-website, Facebook-only (no website of its own) and the owner's one; the closed one skipped");
  assert.ok(leads.every((l) => l.status === "review"), "waiting for the owner");
  const abc = leads.find((l) => l.domain === "abcproperties.ng");
  assert.equal(abc.name, "ABC Properties");
  assert.equal(abc.email, "hello@abcproperties.ng", "read from its own contact page");
  assert.equal(abc.phone, "08031112222");
  assert.deepEqual(abc.findings.map((f) => f.code), ["no_https", "slow_response"], "minor non-security issues left out");
  assert.ok(abc.opportunities.includes("SSL certificate and security setup"));
  const nosite = leads.find((l) => l.place_id === "P-NOSITE");
  assert.equal(nosite.name, null, "nothing kept from Google but the place id");
  assert.equal(nosite.findings[0].code, "no_website");
  const quiet = leads.find((l) => l.domain === "quietfirm.ng");
  assert.ok(quiet.findings.some((f) => f.code === "no_contact"), "no email or phone on its pages is a confirmed finding");

  // Review: approve the ones at 50+, release.
  const ov = (await staff("GET", "/api/leadfinder?status=review")).json();
  assert.equal(ov.leads.length, 4);
  assert.ok(ov.leads[0].scoreReasons.length > 0);
  const appr = (await staff("POST", "/api/leadfinder/leads/approve-all", {})).json();
  assert.ok(appr.approved >= 2);
  const rel = (await staff("POST", "/api/leadfinder/release", {})).json();
  assert.equal(rel.released, appr.approved);
  assert.ok((await db.query("SELECT 1 FROM notifications WHERE customer_id = $1 AND kind = 'leadfinder' AND subject LIKE '%new lead%'", [bayo.id])).rows.length, "developers told");

  // Marketplace: what's needed, never who.
  const view = (await ada.me("GET", "/api/account/leadfinder")).json();
  assert.equal(view.stats.available, rel.released);
  // The batch alert also goes to linked Telegram/WhatsApp; the page asks developers who linked neither.
  assert.ok(WA_KINDS.includes("leadfinder") && TG_KINDS.includes("leadfinder"));
  assert.deepEqual(view.alerts, { telegram: false, whatsapp: false });
  const card = view.available.find((l) => l.hasWebsite && l.hasEmail);
  assert.ok(card);
  for (const k of ["name", "website", "email", "phone", "maps"]) assert.equal(card[k], undefined, `${k} hidden before claiming`);
  assert.ok(!JSON.stringify(view.available).includes("abcproperties"), "no domain leaks");

  // Both press Claim at once on an exclusive lead: exactly one gets it.
  const [r1, r2] = await Promise.all([ada.me("POST", `/api/account/leadfinder/leads/${card.id}/claim`), bayo.me("POST", `/api/account/leadfinder/leads/${card.id}/claim`)]);
  assert.deepEqual([r1.statusCode, r2.statusCode].sort(), [200, 409]);
  const [winner, loser] = r1.statusCode === 200 ? [ada, bayo] : [bayo, ada];
  const w = (await winner.me("GET", "/api/account/leadfinder")).json();
  assert.equal(w.mine.length, 1);
  assert.equal(w.mine[0].lead.email, "hello@abcproperties.ng", "details shown after claiming");
  assert.match(w.mine[0].lead.website, /^https:\/\/abcproperties\.ng$/);
  assert.ok(!(await loser.me("GET", "/api/account/leadfinder")).json().available.some((l) => l.id === card.id), "gone for the others");
  assert.equal((await winner.me("POST", `/api/account/leadfinder/leads/${card.id}/claim`)).statusCode, 409, "can't claim it twice");

  // A draft built from the facts (no AI on the test server → the plain template), never sent by us.
  const d = (await winner.me("POST", `/api/account/leadfinder/claims/${w.mine[0].claimId}/draft`, { kind: "email" })).json();
  assert.match(d.text, /^Subject:/);
  assert.match(d.text, /HTTPS/);
  assert.match(d.text, /no thanks/);
  assert.equal((await winner.me("POST", `/api/account/leadfinder/claims/${w.mine[0].claimId}/draft`, { kind: "spam" })).statusCode, 400);

  // Progress: contacted → won with a value; revenue counted.
  const cid = w.mine[0].claimId;
  assert.equal((await winner.me("PATCH", `/api/account/leadfinder/claims/${cid}`, { status: "contacted", contactMethod: "whatsapp", nextFollowUp: "2020-01-01" })).statusCode, 200);
  assert.equal((await winner.me("PATCH", `/api/account/leadfinder/claims/${cid}`, { status: "claimed" })).statusCode, 400);
  assert.equal((await loser.me("PATCH", `/api/account/leadfinder/claims/${cid}`, { status: "won" })).statusCode, 404, "someone else's claim");
  await run();
  assert.ok((await db.query("SELECT 1 FROM notifications WHERE customer_id = $1 AND subject LIKE 'Follow-up due%'", [winner.id])).rows.length, "follow-up reminder");
  await winner.me("PATCH", `/api/account/leadfinder/claims/${cid}`, { status: "won", finalValueNaira: 350000, project: "New site + SSL" });
  const after = (await winner.me("GET", "/api/account/leadfinder")).json();
  assert.equal(after.stats.won, 1);
  assert.equal(after.stats.revenue, 35_000_000);
  assert.ok(after.mine[0].contactedAt);

  // First lead free, then paid from the wallet (₦500 here). No money → no claim, nothing charged.
  // The Free plan gives 20 leads a month; here 1, so the second costs ₦500.
  assert.equal((await staff("PUT", "/api/leadfinder/settings", { free_claims: 1, claim_price: 50000, plans: { free: { leads: 1 } } })).statusCode, 200);
  const page = (await winner.me("GET", "/api/account/leadfinder")).json();
  assert.equal(page.nextPrice, 50000);
  const paidLead = page.available[0];
  const broke = await winner.me("POST", `/api/account/leadfinder/leads/${paidLead.id}/claim`);
  assert.equal(broke.statusCode, 402);
  assert.match(broke.json().error, /₦500/);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM lf_claims WHERE customer_id = $1", [winner.id])).rows[0].n, 1, "no claim without payment");
  const { walletMove } = await import("../src/lib/vtu.js");
  await db.tx((t) => walletMove(t, winner.id, 100000, "adjust", "test top-up"));
  assert.equal((await winner.me("POST", `/api/account/leadfinder/leads/${paidLead.id}/claim`)).statusCode, 200);
  assert.equal(Number((await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [winner.id])).rows[0].balance), 50000, "₦500 taken once");
  assert.match((await db.query("SELECT description FROM wallet_tx WHERE customer_id = $1 AND kind = 'charge'", [winner.id])).rows[0].description, /^LeadFinder lead/);
  assert.equal((await loser.me("GET", "/api/account/leadfinder")).json().nextPrice, 0, "the other developer's first lead is still free");

  // Limits: claims per release.
  const more = (await loser.me("GET", "/api/account/leadfinder")).json().available;
  assert.ok(more.length >= 1);
  const c2 = await loser.me("POST", `/api/account/leadfinder/leads/${more[0].id}/claim`);
  assert.equal(c2.statusCode, 200);
  // A claim nobody acts on expires; the lead is free again for others, never for the same developer.
  await db.query("UPDATE lf_claims SET expires_at = now() - interval '1 minute' WHERE id = $1", [c2.json().claimId]);
  await run();
  assert.equal((await db.query("SELECT status FROM lf_claims WHERE id = $1", [c2.json().claimId])).rows[0].status, "expired");
  assert.ok((await winner.me("GET", "/api/account/leadfinder")).json().available.some((l) => l.id === more[0].id), "back in the pool");
  assert.equal((await loser.me("POST", `/api/account/leadfinder/leads/${more[0].id}/claim`)).statusCode, 409);
  await db.query("UPDATE lf_developers SET status = 'suspended' WHERE customer_id = $1", [loser.id]);
  assert.equal((await loser.me("POST", `/api/account/leadfinder/leads/${more[0].id}/claim`)).statusCode, 403, "suspended developers can't claim");

  // Wrong-lead report → the owner resolves it.
  assert.equal((await winner.me("POST", `/api/account/leadfinder/leads/${card.id}/report`, { reason: "The phone number is switched off" })).statusCode, 200);
  const rep = (await staff("GET", "/api/leadfinder")).json().reports;
  assert.equal(rep.length, 1);
  assert.equal((await staff("POST", `/api/leadfinder/reports/${rep[0].id}/resolve`, {})).statusCode, 200);

  // Exports and access.
  const csv = await staff("GET", "/api/leadfinder/export/leads.csv");
  assert.match(csv.body, /ABC Properties/);
  assert.match((await staff("GET", "/api/leadfinder/export/claims.csv")).body, /won/);
  assert.equal((await admin.inject({ method: "GET", url: "/api/leadfinder" })).statusCode, 401);
  assert.equal((await portal.inject({ method: "GET", url: "/api/account/leadfinder" })).statusCode, 401);
});
