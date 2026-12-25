import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { seedCatalog } from "../src/seed.js";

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
  assert.equal((await pub("POST", `/api/public/website-check/${id}/lead`, { name: "Amaka", email: "amaka@example.com" })).statusCode, 200);
  assert.equal((await pub("POST", `/api/public/website-check/${id}/lead`, { name: "Amaka", email: "amaka@example.com" })).statusCode, 404);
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
