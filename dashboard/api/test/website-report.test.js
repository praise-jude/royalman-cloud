import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { seedCatalog } from "../src/seed.js";
import { parsePageSpeed } from "../src/lib/pagespeed.js";

let admin, portal, pctx;
before(async () => {
  let cfg;
  ({ app: admin, cfg } = await makeApp({ portalUrl: "http://portal.test" }));
  await seedCatalog(admin.ctx.db);
  pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });
const pub = (method, url, payload) => portal.inject({ method, url, payload });

test("website report: SEO, AI, NDPA, security and speed in one score; problems locked; owner key and a paid fix open them; a failed check is left out", async () => {
  const issue = (code, level, title) => ({ code, level, severity: level === "critical" ? "critical" : level === "minor" ? "low" : "medium", area: "Google", title, description: `${title}.`, advice: `Fix ${code}.` });
  pctx.websiteChecks = {
    seo: async () => ({ score: 80, issues: [issue("title_missing", "important", "No page title")], ai: { score: 90, issues: [issue("ai_faq_missing", "important", "No questions and answers")] }, ndpa: { score: 100, issues: [] } }),
    security: async () => ({ score: 50, issues: [issue("hsts_missing", "critical", "No HSTS"), issue("powered_by", "minor", "Server reveals itself")] }),
    speed: async () => { throw new Error("The website took too long to answer"); },
  };
  await admin.ctx.db.query("UPDATE service_packages SET active = true WHERE id IN ('seo-setup', 'webguard-fix', 'ai-visibility', 'ndpa-kit', 'speed-booster-fix')");
  assert.equal((await pub("POST", "/api/public/website-check", { url: "not a website" })).statusCode, 400);
  const r = await pub("POST", "/api/public/website-check", { url: "https://www.Amaka.ng/about" });
  assert.equal(r.statusCode, 202, r.body);
  const { id } = r.json();
  assert.equal((await pub("POST", "/api/public/website-check", { url: "www.amaka.ng" })).json().id, id, "the same website within 30 minutes gives the same report");
  await pctx.websiteCheckJob;

  const rep = (await pub("GET", `/api/public/website-check/${id}`)).json();
  assert.equal(rep.status, "done");
  assert.equal(rep.score, Math.round((80 + 90 + 100 + 50) / 4), "the speed check failed, so it isn't counted");
  assert.deepEqual(rep.result.counts, { critical: 1, important: 2, minor: 1 });
  const area = (rr, k) => rr.result.areas.find((a) => a.key === k);
  assert.equal(area(rep, "speed").score, null);
  assert.match(area(rep, "speed").error, /too long/);
  assert.deepEqual(rep.result.priorities, ["security", "seo", "ai"], "critical first, then the lowest score");
  const sec = area(rep, "security");
  assert.equal(sec.locked, true);
  assert.ok(sec.issues.every((i) => i.locked && !i.title && !i.advice), "titles and advice stay hidden");
  assert.equal(sec.fix.id, "webguard-fix");
  assert.equal(area(rep, "ndpa").fix, null, "no fix offered where nothing is wrong");

  // Owner's key: everything open.
  const { rows: [{ owner_key }] } = await admin.ctx.db.query("SELECT owner_key FROM website_checks WHERE id = $1", [id]);
  const full = (await pub("GET", `/api/public/website-check/${id}?key=${owner_key}`)).json();
  assert.equal(area(full, "security").issues[0].title, "No HSTS");
  assert.equal(area(full, "security").issues[0].advice, "Fix hsts_missing.");

  // The security fix ordered for this website: that area opens for everyone, the others stay locked.
  await admin.ctx.db.query("INSERT INTO service_requests (customer_id, package_id, domain_name, status) SELECT id, 'webguard-fix', 'amaka.ng', 'new' FROM customers LIMIT 1").catch(async () => {
    const c = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "amaka-report@example.com", password: "correct-horse-battery", name: "Amaka", acceptTerms: true } });
    assert.equal(c.statusCode, 201, c.body);
    await admin.ctx.db.query("INSERT INTO service_requests (customer_id, package_id, domain_name, status) SELECT id, 'webguard-fix', 'amaka.ng', 'new' FROM customers WHERE email = 'amaka-report@example.com'");
  });
  const part = (await pub("GET", `/api/public/website-check/${id}`)).json();
  assert.equal(area(part, "security").locked, false);
  assert.equal(area(part, "security").fix, null);
  assert.equal(area(part, "seo").locked, true);

  // Leaving details reaches the team once, with the full-report link.
  const sent = await pub("POST", `/api/public/website-check/${id}/lead`, { name: "Amaka", email: "amaka@example.com" });
  assert.equal(sent.statusCode, 200);
  assert.equal((await pub("POST", `/api/public/website-check/${id}/lead`, { name: "Amaka", email: "amaka@example.com" })).json().key, sent.json().key, "asked again: the same key, nothing new saved");
  // Their key opens what each problem is, without how to fix it; the fix is still offered.
  const det = (await pub("GET", `/api/public/website-check/${id}?key=${sent.json().key}`)).json();
  assert.equal(det.access, "details");
  assert.equal(area(det, "seo").locked, false);
  assert.ok(area(det, "seo").issues.every((i) => i.title && i.advice === null), "titles without advice");
  assert.ok(area(det, "seo").fix, "the fix is still offered");
  assert.equal((await pub("GET", `/api/public/website-check/${id}`)).json().access, "locked");
  const { rows: [n] } = await admin.ctx.db.query("SELECT body FROM notifications WHERE subject LIKE 'Website report lead: www.amaka.ng%' OR subject LIKE 'Website report lead: amaka.ng%'");
  assert.match(n.body, new RegExp(`website-report\\?id=${id}&key=${owner_key}`));
  assert.equal((await pub("GET", "/api/public/website-check/00000000-0000-0000-0000-000000000000")).statusCode, 404);
});

test("website report: nothing reachable at all → failed with the reason", async () => {
  pctx.websiteChecks = { seo: async () => { throw new Error("We couldn't find that website"); }, security: async () => { throw new Error("no"); }, speed: async () => { throw new Error("no"); } };
  const { id } = (await pub("POST", "/api/public/website-check", { url: "nowhere-at-all.ng" })).json();
  await pctx.websiteCheckJob;
  const rep = (await pub("GET", `/api/public/website-check/${id}`)).json();
  assert.equal(rep.status, "failed");
  assert.match(rep.error, /couldn't find/);
});

test("website report: one connection gets 4 checks an hour and is told when to try again; the owner's account always gets a fresh check", async () => {
  pctx.websiteChecks = { seo: async () => ({ score: 100, seo: { issues: [] }, ai: { score: 100, issues: [] }, ndpa: { score: 100, issues: [] }, access: { score: 100, issues: [] }, issues: [] }), security: async () => ({ score: 100, issues: [] }), speed: async () => ({ score: 100, issues: [] }) };
  pctx.websiteReportLimit = 2;
  try {
    await admin.ctx.db.query("DELETE FROM website_checks");
    const first = await pub("POST", "/api/public/website-check", { url: "limit-one.ng" });
    assert.equal(first.statusCode, 202, first.body);
    assert.equal((await pub("POST", "/api/public/website-check", { url: "limit-one.ng" })).json().id, first.json().id, "same website within 30 minutes: the same report");
    assert.equal((await pub("POST", "/api/public/website-check", { url: "limit-two.ng" })).statusCode, 202);
    const no = await pub("POST", "/api/public/website-check", { url: "limit-three.ng" });
    assert.equal(no.statusCode, 429);
    assert.ok(Date.parse(no.json().retryAt) > Date.now(), "says when to try again");

    const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "report-owner@example.com", password: "correct-horse-battery", name: "Owner", acceptTerms: true } });
    const cookie = `rc_customer=${r.cookies.find((c) => c.name === "rc_customer").value}`;
    const signedIn = (url) => portal.inject({ method: "POST", url: "/api/public/website-check", payload: { url }, headers: { cookie } });
    assert.equal((await signedIn("limit-three.ng")).statusCode, 429, "an ordinary account keeps the limit");
    await admin.ctx.db.query("UPDATE customers SET owner_free = true WHERE email = 'report-owner@example.com'");
    const mine = await signedIn("limit-one.ng");
    assert.equal(mine.statusCode, 202, mine.body);
    assert.notEqual(mine.json().id, first.json().id, "the owner gets a fresh check, not the 30-minute copy");
    await pctx.websiteCheckJob;
    const got = (await pub("GET", `/api/public/website-check/${mine.json().id}`)).json();
    assert.equal(got.status, "done");
    assert.ok(got.createdAt, "the report says when it was made");
  } finally { delete pctx.websiteReportLimit; }
});

test("website report: sub-scores (Google, mobile, health, AEO, GEO), earlier checks of the same website, and the PDF follows the same locks", async () => {
  const { db } = admin.ctx;
  const issue = (code, severity, area, title) => ({ code, severity, level: severity === "critical" ? "critical" : severity === "low" ? "minor" : "important", area, title, description: `${title}.`, advice: `Fix ${code}.` });
  pctx.websiteChecks = {
    seo: async () => ({ score: 85, areas: { Google: 90, Mobile: 70, Website: 100 }, issues: [issue("mobile_viewport", "medium", "Mobile", "No mobile viewport")],
      ai: { score: 75, parts: { aeo: 85, geo: 90 }, issues: [issue("ai_faq_missing", "medium", "AI answers", "No questions and answers")] }, ndpa: { score: 100, issues: [] } }),
    security: async () => ({ score: 100, issues: [] }), speed: async () => ({ score: 100, issues: [] }),
    // Google PageSpeed: a lab score of 60, LCP 5.2 s; real-visitor data for this website too.
    vitals: async () => parsePageSpeed({ lighthouseResult: { categories: { performance: { score: 0.6 } }, audits: { "largest-contentful-paint": { numericValue: 5200 }, "cumulative-layout-shift": { numericValue: 0.02 } } },
      loadingExperience: { id: "https://ada-pdf.ng/", overall_category: "SLOW", metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 4600 }, INTERACTION_TO_NEXT_PAINT: { percentile: 150 }, CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 3 } } } }),
  };
  await db.query("INSERT INTO website_checks (domain, ip_hash, status, score, result, created_at, finished_at) VALUES ('ada-pdf.ng', 'x', 'done', 61, '{}', now() - interval '3 days', now() - interval '3 days')");
  const { id } = (await pub("POST", "/api/public/website-check", { url: "ada-pdf.ng" })).json();
  await pctx.websiteCheckJob;
  const rep = (await pub("GET", `/api/public/website-check/${id}`)).json();
  const area = (k) => rep.result.areas.find((a) => a.key === k);
  assert.deepEqual(area("seo").parts, { google: 90, mobile: 70, health: 100 });
  assert.deepEqual(area("ai").parts, { aeo: 85, geo: 90 });
  assert.deepEqual(rep.history.map((h) => h.score), [61], "the earlier check, date and score only");
  const speed = area("speed");
  assert.equal(speed.score, 80, "our speed check (100) and Google's phone score (60), averaged");
  assert.deepEqual(speed.vitals.field, { lcp: 4600, inp: 150, cls: 0.03, passed: false });
  assert.ok(speed.issues.every((i) => i.locked) && speed.counts.critical === 1, "slow LCP from real visitors is a critical problem (locked like the rest)");

  const pdf = await pub("GET", `/api/public/website-check/${id}/pdf`);
  assert.equal(pdf.statusCode, 200);
  assert.equal(pdf.headers["content-type"], "application/pdf");
  const text = pdf.rawPayload.toString("latin1");
  assert.match(text, /^%PDF-1\.4/); assert.match(text, /%%EOF\s*$/);
  assert.match(text, /ada-pdf\.ng/); assert.match(text, /Website score: \d+ \/ 100/); assert.match(text, /AEO \\\(answers\\\) 85/); assert.match(text, /How the score works/);
  assert.doesNotMatch(text, /No mobile viewport/, "locked problems stay locked in the PDF");
  assert.match(text, /Real visitors, last 28 days: LCP 4.6 s, INP 150 ms, CLS 0.03 \\\(doesn't pass yet\\\)/);
  const key = (await db.query("SELECT owner_key FROM website_checks WHERE id = $1", [id])).rows[0].owner_key;
  assert.match((await pub("GET", `/api/public/website-check/${id}/pdf?key=${key}`)).rawPayload.toString("latin1"), /No mobile viewport/, "the owner's key opens them");
  assert.equal((await pub("GET", "/api/public/website-check/00000000-0000-0000-0000-000000000000/pdf")).statusCode, 404);
});

test("PageSpeed: tests the address the site redirects to, and the better of two runs counts", async () => {
  const { pageSpeed, finalAddress } = await import("../src/lib/pagespeed.js");
  // www/non-www redirect is followed; a redirect to another website is not.
  assert.equal(await finalAddress("shop.ng", async () => ({ url: "https://www.shop.ng/" })), "https://www.shop.ng/");
  assert.equal(await finalAddress("shop.ng", async () => ({ url: "https://evil.example/" })), "https://shop.ng/");
  assert.equal(await finalAddress("shop.ng", async () => { throw new Error("down"); }), "https://shop.ng/");
  const asked = [];
  const scores = [0.78, 0.95];
  const fetchImpl = async (u) => {
    asked.push(new URL(u).searchParams.get("url"));
    const score = scores.shift();
    return { ok: true, json: async () => ({ lighthouseResult: { categories: { performance: { score } }, audits: { "largest-contentful-paint": { numericValue: score > 0.9 ? 2000 : 3200 } } } }) };
  };
  const v = await pageSpeed("shop.ng", { fetchImpl, url: "https://www.shop.ng/" });
  assert.deepEqual(asked, ["https://www.shop.ng/", "https://www.shop.ng/"]);
  assert.equal(v.lab.score, 95);
  assert.equal(v.lab.lcp, 2000);
  assert.equal(v.url, "https://www.shop.ng/");
  // One run failing still gives the other; both failing is an error.
  let n = 0;
  const half = async () => (n++ ? { ok: true, json: async () => ({ lighthouseResult: { categories: { performance: { score: 0.9 } }, audits: {} } }) } : { ok: false, status: 500, json: async () => ({}) });
  assert.equal((await pageSpeed("shop.ng", { fetchImpl: half })).lab.score, 90);
  await assert.rejects(pageSpeed("shop.ng", { fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({}) }) }), /429/);
});

test("website report: Google's phone test starts only after our own checks finish (they load the same website)", async () => {
  const { runWebsiteReport } = await import("../src/portal/website-report.js");
  const order = [];
  const slow = (name, value) => async () => { order.push(`${name} start`); await new Promise((r) => setTimeout(r, 20)); order.push(`${name} end`); return value; };
  const ctx = { cfg: {}, websiteChecks: {
    seo: slow("seo", { score: 100, issues: [] }), security: slow("security", { score: 100, issues: [] }), speed: slow("speed", { score: 100, issues: [] }),
    vitals: async ({ timeoutMs }) => { order.push("google start"); assert.ok(timeoutMs >= 20_000 && timeoutMs <= 90_000); return { lab: { score: 96 }, field: null }; },
  } };
  const r = await runWebsiteReport(ctx, "shop.ng");
  assert.equal(order.at(-1), "google start");
  assert.ok(order.indexOf("google start") > Math.max(order.indexOf("seo end"), order.indexOf("security end"), order.indexOf("speed end")));
  assert.equal(r.areas.find((a) => a.key === "speed").score, 98);
});
