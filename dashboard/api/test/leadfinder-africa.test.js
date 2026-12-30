import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { discover, parseLeadCsv } from "../src/lib/leadfinder.js";
import { countryOf, matchLead, parseQuery, resultsOf, skillsFrom, waNumber } from "../src/lib/leadfinder-search.js";
import { autopilotPass, sender, warmupLimit } from "../src/lib/leadfinder-autopilot.js";
import { sha256 } from "../src/lib/crypto.js";

let admin, portal, pctx, staff, db;
const SITES = {
  "https://adastudio.com.ng/": `<html><head><title>Ada Studio | Web design in Lagos</title></head><body>We build websites, online stores with WooCommerce and do SEO for businesses in Lagos. Call +234 803 000 0000</body></html>`,
};
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test" });
  admin = app;
  db = admin.ctx.db;
  pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  pctx.lfFetch = async (url) => (SITES[url] ? new Response(SITES[url], { status: 200 }) : new Response("no", { status: 404 }));
  pctx.notify = async (customerId, kind, subject, body, key) => { await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (dedupe_key) DO NOTHING", [customerId, kind, subject, body, key]); };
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
const pub = (method, url, payload) => portal.inject({ method, url, payload });

test("plain-English search, countries and WhatsApp numbers across Africa, results maths, CSV parsing", () => {
  const pool = [
    { id: 1, industry: "law firms", city: "Lekki", state: "Lagos", country: "NG", score: 80, phone: "08031112222", email: null, domain: "a.ng", findings: [{ code: "no_https", area: "Security" }] },
    { id: 2, industry: "law firms", city: "Ikeja", state: "Lagos", country: "NG", score: 60, phone: null, email: "x@b.ng", domain: "b.ng", findings: [{ code: "slow", area: "Speed" }] },
    { id: 3, industry: "restaurants", city: "Accra", state: "", country: "GH", score: 90, phone: "+233201234567", email: null, domain: null, findings: [{ code: "no_website", area: "Website" }] },
    { id: 4, industry: "bakeries", city: "Nairobi", state: "", country: "KE", score: 55, phone: null, email: null, domain: "c.co.ke", findings: [] },
  ];
  const find = (q) => { const f = parseQuery(q, pool); return { ids: pool.filter((l) => matchLead(l, f)).map((l) => l.id), f }; };
  const a = find("law firms in Lekki without SSL, with phone, 75+");
  assert.deepEqual(a.ids, [1]);
  assert.ok(a.f.understood.includes("score 75+") && a.f.understood.some((u) => /Lekki/.test(u)) && a.f.understood.some((u) => /SSL/.test(u)));
  assert.deepEqual(find("lawyers in Lagos").ids, [1, 2], "a state matches its cities' leads");
  assert.deepEqual(find("restaurants in Ghana with no website").ids, [3]);
  assert.deepEqual(find("bakeries").ids, [4], "an industry word from the pool");
  assert.deepEqual(find("").ids, [1, 2, 3, 4]);
  assert.deepEqual(find("businesses with email").ids, [2]);

  assert.equal(countryOf("shop.com.gh"), "GH");
  assert.equal(countryOf("x.co.ke"), "KE");
  assert.equal(countryOf("x.com", "Call +27 11 555 0000"), "ZA");
  assert.equal(countryOf("x.com", "Call +254 700 000000"), "KE");
  assert.equal(countryOf("x.com", "no number"), null);
  assert.equal(waNumber("08031112222", "NG"), "2348031112222");
  assert.equal(waNumber("0201234567", "GH"), "233201234567");
  assert.equal(waNumber("+254 700 000 000", "NG"), "254700000000", "an international number keeps its own code");

  const day = 86_400_000, now = Date.now();
  assert.equal(warmupLimit(null, 200), 10, "a new domain starts at 10 a day");
  assert.equal(warmupLimit(new Date(now - 5 * day), 200, now), 25);
  assert.equal(warmupLimit(new Date(now - 10 * day), 200, now), 50);
  assert.equal(warmupLimit(new Date(now - 30 * day), 200, now), 200, "then the owner's limit");
  assert.equal(warmupLimit(new Date(now - 30 * day), 40, now), 40);
  const mg = sender({ mail: { provider: "resend", from: "Royalman <info@royalmancloud.com>", resendApiKey: "re_test_fake", mailgun: { apiKey: "key-test-fake" } }, leadfinder: { mailFrom: "Leads <hello@leads.royalmancloud.com>", mailgunDomain: "leads.royalmancloud.com" } });
  assert.equal(mg.ready, true, "a subdomain is a different domain");
  assert.equal(mg.provider.name, "mailgun", "LeadFinder uses Mailgun even when the main mail is on Resend");

  assert.deepEqual(skillsFrom("We build websites and Shopify online stores, plus SEO"), ["website", "ecommerce", "seo"]);

  const r = resultsOf([{ status: "won", price: 100000, final_value: 30000000 }, { status: "contacted", price: 100000 }, { status: "responded", price: 0 }, { status: "claimed", price: 0 }], { min: 2 });
  assert.equal(r.claimed, 4);
  assert.equal(r.replies, 2);
  assert.equal(r.costPerLead, 50000);
  assert.equal(r.costPerReply, 100000);
  assert.equal(r.costPerWin, 200000);
  assert.equal(r.returnOnSpend, 150);
  assert.equal(r.replyRate, 67);
  assert.equal(resultsOf([{ status: "contacted", price: 0 }]).replyRate, null, "too few to show a rate");

  assert.deepEqual(parseLeadCsv('Website,Industry,City,Country\r\nabc.com.gh,"Hotels, guest houses",Accra,GH\r\n\r\nxyz.ng,law,Abuja,'),
    [{ domain: "abc.com.gh", industry: "Hotels, guest houses", city: "Accra", country: "GH" }, { domain: "xyz.ng", industry: "law", city: "Abuja", country: "" }]);
  assert.deepEqual(parseLeadCsv("one.ng\ntwo.ng"), [{ domain: "one.ng" }, { domain: "two.ng" }], "no header: first column is the website");
});

test("LeadFinder Africa: Ghana search, CSV import, website-first preview, search, plans, autopilot (opt-out and interested), public results", async () => {
  assert.equal((await staff("PUT", "/api/leadfinder/settings", { on: true, open: true, plans: { free: { leads: 3, emails: 10 } }, follow_up_days: [3] })).statusCode, 200);
  assert.equal((await staff("PUT", "/api/leadfinder/settings", { plans: { gold: { price: 1 } } })).statusCode, 400, "only our four plans");

  // A search in Ghana asks Google for Ghana.
  assert.equal((await staff("POST", "/api/leadfinder/searches", { industry: "hotels", city: "Accra", country: "GH" })).statusCode, 200);
  assert.equal((await staff("POST", "/api/leadfinder/searches", { industry: "hotels", city: "Accra", country: "XX" })).statusCode, 400);
  const { rows: [srch] } = await db.query("SELECT id FROM lf_searches WHERE country = 'GH'");
  let asked;
  const r = await discover({ db, cfg: { google: { placesKey: "k" } }, placesFetch: async (_u, o) => { asked = JSON.parse(o.body); return new Response(JSON.stringify({ places: [{ id: "GH-1", websiteUri: "https://accrahotel.com.gh/", businessStatus: "OPERATIONAL" }] }), { status: 200 }); } }, { searchId: srch.id });
  assert.equal(asked.regionCode, "GH");
  assert.match(asked.textQuery, /hotels in Accra, Ghana$/);
  assert.equal(r.added, 1);
  assert.equal((await db.query("SELECT country FROM lf_leads WHERE place_id = 'GH-1'")).rows[0].country, "GH");

  // CSV import: repeats and non-websites counted, countries read from the address ending.
  const imp = (await staff("POST", "/api/leadfinder/import", { csv: "website,industry,city\nlekkilaw.com.ng,law firms,Lekki\nikejalaw.ng,law firms,Ikeja\nnairobibakes.co.ke,bakeries,Nairobi\nlekkilaw.com.ng,law,Lekki\nnot a site,x,y\naccrahotel.com.gh,hotels,Accra" })).json();
  assert.deepEqual({ added: imp.added, invalid: imp.invalid, skipped: imp.skipped }, { added: 3, invalid: 1, skipped: 2 });
  assert.equal((await db.query("SELECT country FROM lf_leads WHERE domain = 'nairobibakes.co.ke'")).rows[0].country, "KE");

  // Make them checked, released leads (the checker itself is tested in leadfinder.test.js).
  await db.query(`UPDATE lf_leads SET status = 'released', released_at = now(), score = 80, name = initcap(split_part(domain, '.', 1)),
    findings = '[{"code":"no_https","title":"The website doesn''t use HTTPS","area":"Security","level":"critical"}]', opportunities = '["SSL certificate and security setup"]',
    email = CASE WHEN domain IS NULL THEN NULL ELSE 'hello@' || domain END, phone = '08031112222'`);
  await db.query("INSERT INTO lf_cycles (leads, by) VALUES (5, 'test')");

  // Website-first preview, before signing up: skills and country read from the site, anonymised leads, a sample message.
  const pv = await pub("POST", "/api/public/leadfinder/preview", { website: "https://adastudio.com.ng" });
  assert.equal(pv.statusCode, 200, pv.body);
  const p = pv.json();
  assert.equal(p.country, "NG");
  assert.equal(p.city, "lagos");
  assert.deepEqual(Object.keys(p.skills), ["website", "ecommerce", "seo"]);
  assert.equal(p.open, 2, "the two Nigerian leads");
  assert.ok(p.leads.length >= 1);
  for (const k of ["name", "website", "email", "phone"]) assert.equal(p.leads[0][k], undefined, `${k} hidden`);
  assert.ok(!JSON.stringify(p).includes("lekkilaw") && !JSON.stringify(p).includes("ikejalaw"), "no business identity leaks");
  assert.match(p.sample, /HTTPS/);
  assert.equal((await pub("POST", "/api/public/leadfinder/preview", { website: "nowhere.ng" })).statusCode, 422);
  assert.equal((await pub("POST", "/api/public/leadfinder/preview", { website: "javascript:alert(1)" })).statusCode, 400);

  // A developer from Ghana; approved.
  const kofi = await customer("kofi-dev@x.com");
  assert.equal((await kofi.me("POST", "/api/account/leadfinder/apply", { skills: ["website"], country: "GH", city: "Accra" })).statusCode, 200);
  await staff("POST", `/api/leadfinder/developers/${kofi.id}`, { status: "approved" });
  const page = (await kofi.me("GET", "/api/account/leadfinder")).json();
  assert.equal(page.developer.country, "GH");
  assert.equal(page.plan.key, "free");
  assert.equal(page.plan.leads, 3);
  assert.equal(page.nextPrice, 0);
  assert.ok(page.available.some((l) => l.countryName === "Ghana"));
  assert.equal(page.sending.ready, false);

  // Plain-English search.
  const s1 = (await kofi.me("GET", `/api/account/leadfinder/search?q=${encodeURIComponent("law firms in Lekki without SSL")}`)).json();
  assert.equal(s1.ids.length, 1);
  assert.ok(s1.understood.length >= 3);
  assert.equal((await kofi.me("GET", `/api/account/leadfinder/search?q=hotels%20in%20Ghana`)).json().ids.length, 1);

  // Plans: no money → refused; with money → Starter, more leads; the per-release limit no longer applies.
  const broke = await kofi.me("POST", "/api/account/leadfinder/plan", { plan: "starter" });
  assert.equal(broke.statusCode, 402);
  assert.match(broke.json().error, /₦9,900/);
  const { walletMove } = await import("../src/lib/vtu.js");
  await db.tx((t) => walletMove(t, kofi.id, 1_000_000, "adjust", "test top-up"));
  assert.equal((await kofi.me("POST", "/api/account/leadfinder/plan", { plan: "starter" })).statusCode, 200);
  const paid = (await kofi.me("GET", "/api/account/leadfinder")).json();
  assert.equal(paid.plan.key, "starter");
  assert.equal(paid.plan.leads, 100);
  assert.equal(paid.claimsLeft, 999);
  assert.equal(Number((await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [kofi.id])).rows[0].balance), 10_000);

  // Autopilot can't be switched on until the owner turns sending on and a separate sending address is set.
  const apBody = { on: true, agree: true, query: "law firms in Lagos without SSL", daily: 5, replyEmail: "kofi@kofi.studio", bookingUrl: "cal.com/kofi", senderName: "Kofi Mensah, Kofi Studio" };
  assert.equal((await kofi.me("PUT", "/api/account/leadfinder/autopilot", apBody)).statusCode, 409);
  assert.equal((await kofi.me("PUT", "/api/account/leadfinder/autopilot", { ...apBody, agree: false })).statusCode, 400);
  assert.equal(sender({ mail: { from: "Royalman <info@royalmancloud.com>", resendApiKey: "re_test_fake" }, leadfinder: { mailFrom: "hi@royalmancloud.com" } }).ready, false, "never the receipts domain");
  assert.equal(sender({ mail: { from: "Royalman <info@royalmancloud.com>", resendApiKey: "re_test_fake" }, leadfinder: { mailFrom: "Leads <hi@getleads.ng>" } }).ready, true);
  assert.equal((await kofi.me("PUT", "/api/account/leadfinder/autopilot", { ...apBody, on: false })).statusCode, 200, "settings can be saved while off");
  await staff("PUT", "/api/leadfinder/settings", { autopilot_on: true });
  await db.query("UPDATE lf_developers SET autopilot = true WHERE customer_id = $1", [kofi.id]);

  // One pass: claims the two matching Lagos law firms and queues their emails; then sends the first emails.
  const sent = [];
  const actx = { db, cfg: { portalUrl: "http://portal.test" }, notify: pctx.notify, lfSender: { ready: true, address: "hi@getleads.ng", provider: { send: async (m) => { sent.push(m); return { ok: true }; } } } };
  const run1 = await autopilotPass(actx, { gapMs: 0 });
  assert.equal(run1.started, 2, JSON.stringify(run1));
  assert.equal(run1.sent, 2);
  assert.equal(sent[0].from, "Kofi Mensah, Kofi Studio <hi@getleads.ng>");
  assert.equal(sent[0].replyTo, "kofi@kofi.studio", "replies go to the developer");
  assert.match(sent[0].text, /Book a quick call: https:\/\/cal\.com\/kofi/);
  assert.match(sent[0].text, /http:\/\/portal\.test\/lf\/o\/[0-9a-f-]{36}/, "one-click opt-out");
  assert.ok(sent.every((m) => /@(lekkilaw\.com\.ng|ikejalaw\.ng)$/.test(m.to)), "only the matching businesses");
  assert.equal((await autopilotPass(actx, { gapMs: 0 })).sent, 0, "follow-ups wait their days");

  // Follow-ups become due. One business opts out (address and domain blocked for everyone), the other is interested.
  await db.query("UPDATE lf_outreach SET send_after = now() - interval '1 minute' WHERE status = 'queued'");
  const toks = (await db.query("SELECT token, to_email FROM lf_outreach WHERE step = 0 ORDER BY to_email")).rows;
  const ikeja = toks.find((t) => t.to_email.includes("ikejalaw")), lekki = toks.find((t) => t.to_email.includes("lekkilaw"));
  assert.equal((await pub("POST", "/api/public/leadfinder/link", { token: ikeja.token, kind: "o" })).json().kind, "optout");
  const hot = (await pub("POST", "/api/public/leadfinder/link", { token: lekki.token, kind: "i" })).json();
  assert.equal(hot.booking, "https://cal.com/kofi");
  assert.equal((await pub("POST", "/api/public/leadfinder/link", { token: "00000000-0000-0000-0000-000000000000", kind: "o" })).statusCode, 404);
  const before = sent.length;
  await autopilotPass(actx, { gapMs: 0 });
  assert.equal(sent.length, before, "no follow-up after an opt-out or 'interested'");
  assert.ok((await db.query("SELECT 1 FROM lf_suppress WHERE target = 'ikejalaw.ng'")).rows.length, "the whole domain is blocked");
  assert.ok((await db.query("SELECT 1 FROM notifications WHERE customer_id = $1 AND subject LIKE '%is interested'", [kofi.id])).rows.length, "developer told at once");
  const after1 = (await kofi.me("GET", "/api/account/leadfinder")).json();
  assert.deepEqual(after1.mine.map((m) => m.status).sort(), ["interested", "lost"]);
  assert.equal(after1.mine.find((m) => m.status === "interested").emails.sent, 1);

  // Results: the developer's own, and the public page.
  assert.equal(after1.results.claimed, 2);
  assert.equal(after1.results.replies, 1);
  const pr = (await pub("GET", "/api/public/leadfinder/results")).json();
  assert.equal(pr.emails, 2);
  assert.ok(pr.countries.some((c) => c.name === "Ghana") && pr.countries.some((c) => c.name === "Kenya"));
  assert.equal(pr.allTime.replyRate, null, "too few to show a rate yet");
  assert.ok(!JSON.stringify(pr).includes("@"), "no addresses in public results");

  // HubSpot: the token is checked, kept sealed; a won lead becomes a contact and a closed deal.
  const hs = [];
  pctx.hubspotFetch = async (url, o = {}) => { hs.push({ url, method: o.method ?? "GET", body: o.body && JSON.parse(o.body) }); return new Response(JSON.stringify({ id: "501" }), { status: url.includes("limit=1") ? 200 : 201 }); };
  assert.equal((await kofi.me("PUT", "/api/account/leadfinder/hubspot", { token: "not-a-token" })).statusCode, 400);
  assert.equal((await kofi.me("PUT", "/api/account/leadfinder/hubspot", { token: "pat-na1-11111111-2222" })).json().connected, true);
  assert.ok(!(await db.query("SELECT hubspot_sealed FROM lf_developers WHERE customer_id = $1", [kofi.id])).rows[0].hubspot_sealed.includes("pat-na1"), "sealed, not plain");
  const hotClaim = after1.mine.find((m) => m.status === "interested").claimId;
  assert.equal((await kofi.me("PATCH", `/api/account/leadfinder/claims/${hotClaim}`, { status: "won", finalValueNaira: 250000, project: "SSL + redesign" })).statusCode, 200);
  assert.ok(hs.some((c) => c.url.endsWith("/crm/v3/objects/contacts") && c.body.properties.email === "hello@lekkilaw.com.ng"));
  const deal = hs.find((c) => c.url.endsWith("/crm/v3/objects/deals"));
  assert.equal(deal.body.properties.amount, "250000");
  assert.equal(deal.body.associations[0].to.id, "501");

  // MCP server for AI assistants, with the developer's live API key.
  const key = "rc_live_" + "Ab1".repeat(13) + "Z";
  await db.query("INSERT INTO customer_api_keys (customer_id, name, prefix, key_hash, mode) VALUES ($1, 'mcp', $2, $3, 'live')", [kofi.id, key.slice(0, 12), sha256(key)]);
  const mcp = (body) => portal.inject({ method: "POST", url: "/api/v1/leadfinder/mcp", payload: body, headers: { authorization: `Bearer ${key}` } });
  const init = (await mcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } })).json();
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.equal((await mcp({ jsonrpc: "2.0", method: "notifications/initialized" })).statusCode, 202);
  assert.ok((await mcp({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json().result.tools.some((t) => t.name === "search_leads"));
  const found = JSON.parse((await mcp({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "search_leads", arguments: { query: "bakeries in Kenya" } } })).json().result.content[0].text);
  assert.equal(found.matches, 1);
  assert.equal(found.leads[0].business, undefined, "who it is stays hidden before claiming");
  const got = JSON.parse((await mcp({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "claim_lead", arguments: { lead_id: found.leads[0].lead_id } } })).json().result.content[0].text);
  assert.equal(got.business.email, "hello@nairobibakes.co.ke");
  assert.equal((await mcp({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "update_lead", arguments: { claim_id: got.claim_id, status: "contacted", notes: "Sent WhatsApp" } } })).json().result.content[0].text, "saved");
  assert.match((await mcp({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "my_account", arguments: {} } })).json().result.content[0].text, /Starter/);
  assert.equal((await mcp({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "nope" } })).json().error.code, -32602);
  assert.equal((await portal.inject({ method: "POST", url: "/api/v1/leadfinder/mcp", payload: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).statusCode, 401, "needs the key");

  // Admin sees sending and plans.
  const ov = (await staff("GET", "/api/leadfinder")).json();
  assert.equal(ov.autopilot.sent, 2);
  assert.equal(ov.autopilot.suppressed, 2);
  assert.equal(ov.autopilot.plans.starter, 1);
  assert.ok(ov.countries.GH);
});

test("LeadFinder searches by itself when no saved search is due, and pauses a search that finds nothing new", async () => {
  assert.equal((await staff("PUT", "/api/leadfinder/settings", { daily_searches: 10 })).statusCode, 200);
  await db.query("UPDATE lf_searches SET last_run_at = now()"); // nothing saved is due
  const asked = [];
  const places = (list) => async (_u, o) => { asked.push(JSON.parse(o.body)); return new Response(JSON.stringify({ places: list }), { status: 200 }); };
  const ctx = (list) => ({ db, cfg: { google: { placesKey: "k" } }, placesFetch: places(list) });
  const a = await discover(ctx([{ id: "AUTO-1", websiteUri: "https://lagoslaw.com.ng/", businessStatus: "OPERATIONAL" }]));
  assert.equal(a.added, 1);
  assert.match(asked[0].textQuery, /^law firm in lagos, Nigeria$/);
  const b = await discover(ctx([]));
  assert.notEqual(asked[1].textQuery, asked[0].textQuery, "the next search is a new kind of business or city");
  assert.equal(b.added, 0);
  const { rows } = await db.query("SELECT industry, city, active, last_found FROM lf_searches WHERE city IN ('lagos', 'abuja') ORDER BY id");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].active, true, "found something: stays on");
  assert.equal(rows[1].active, false, "found nothing new: paused");
  // Turned off: nothing runs and nothing is added.
  assert.equal((await staff("PUT", "/api/leadfinder/settings", { auto_search: false })).statusCode, 200);
  assert.deepEqual(await discover(ctx([])), { ran: false, added: 0 });
  assert.equal(asked.length, 2);
  assert.equal((await db.query("SELECT count(*)::int n FROM lf_searches WHERE city IN ('lagos', 'abuja')")).rows[0].n, 2);
});
