import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { seedCatalog } from "../src/seed.js";
import { reportFollowupsRound, stopToken } from "../src/lib/report-followups.js";

let admin, portal, pctx, staff;
before(async () => {
  let cfg;
  ({ app: admin, cfg } = await makeApp({ portalUrl: "http://portal.test" }));
  await seedCatalog(admin.ctx.db);
  pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

const result = { areas: [
  { key: "speed", label: "Speed", score: 55, counts: { critical: 0, important: 2, minor: 1 }, issues: [{}, {}, {}] },
  { key: "seo", label: "Google, links & mobile (SEO)", score: 80, counts: { critical: 0, important: 1, minor: 0 }, issues: [{}] },
  { key: "security", label: "Security", score: 100, counts: { critical: 0, important: 0, minor: 0 }, issues: [] }] };
async function lead(domain, email, daysAgo) {
  const { rows: [r] } = await admin.ctx.db.query(`INSERT INTO website_checks (domain, ip_hash, status, score, result, name, email, lead_at, created_at, finished_at)
    VALUES ($1, 'x', 'done', 72, $2, 'Ada Obi', $3, now() - make_interval(days => $4), now() - make_interval(days => $4), now()) RETURNING id, owner_key`, [domain, JSON.stringify(result), email, daysAgo]);
  return r;
}

test("report follow-ups: off by default; a day later the score and what to fix first; a week later once more; never after an order or a stop", async () => {
  const sent = [];
  admin.ctx.mailer = { ...admin.ctx.mailer, sendNow: async (m) => { sent.push(m); return { ok: true }; } };
  const a = await lead("ada-shop.ng", "ada@example.com", 2);
  const fresh = await lead("new-lead.ng", "new@example.com", 0);
  const ordered = await lead("bought.ng", "bought@example.com", 2);

  assert.equal((await reportFollowupsRound(admin.ctx)).sent, 0, "switched off: nothing goes out");
  const list = await staff("GET", "/api/followups/report-leads");
  assert.equal(list.statusCode, 200, list.body);
  assert.equal(list.json().enabled, false);
  assert.equal(list.json().preview.length, 2);
  assert.ok(list.json().leads.some((l) => l.domain === "ada-shop.ng"));

  assert.equal((await staff("PUT", "/api/followups/report-leads/settings", { enabled: true })).statusCode, 200);
  const reg = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "buyer@example.com", password: "correct-horse-battery", name: "Buyer", acceptTerms: true } });
  assert.equal(reg.statusCode, 201, reg.body);
  const { rows: [cust] } = await admin.ctx.db.query("SELECT id FROM customers WHERE email = 'buyer@example.com'");
  await admin.ctx.db.query("INSERT INTO service_requests (customer_id, package_id, domain_name, status) VALUES ($1, 'speed-booster-fix', 'www.bought.ng', 'new')", [cust.id]);
  await reportFollowupsRound(admin.ctx);
  const toAda = sent.filter((m) => m.to === "ada@example.com");
  assert.equal(toAda.length, 1);
  assert.match(toAda[0].subject, /ada-shop\.ng scored 72\/100/);
  assert.match(toAda[0].text, /What to fix first:\n- Speed: 55\/100 \(2 important, 1 minor\)\n- Google, links & mobile \(SEO\): 80\/100/);
  assert.doesNotMatch(toAda[0].text, /Security/, "areas without problems aren't listed");
  assert.match(toAda[0].text, new RegExp(`/api/public/website-check/${a.id}/stop\\?t=${stopToken(a.id, a.owner_key)}`));
  assert.ok(!toAda[0].text.includes(a.owner_key), "the key that opens every problem is never in the email");
  assert.ok(!sent.some((m) => m.to === "new@example.com"), "not before a day has passed");

  await reportFollowupsRound(admin.ctx);
  assert.equal(sent.filter((m) => m.to === "ada@example.com").length, 1, "never the same email twice");

  // A week after the report: the second email.
  await admin.ctx.db.query("UPDATE website_checks SET lead_at = now() - interval '8 days', followup1_at = now() - interval '6 days' WHERE id = $1", [a.id]);
  await reportFollowupsRound(admin.ctx);
  const second = sent.filter((m) => m.to === "ada@example.com");
  assert.equal(second.length, 2);
  assert.match(second[1].subject, /shall we fix it this week/);

  // The stop link: no more emails to that address, from any report.
  const b = await lead("ada-second.ng", "ada@example.com", 2);
  assert.equal((await portal.inject({ method: "GET", url: `/api/public/website-check/${b.id}/stop?t=wrong` })).statusCode, 404);
  const stop = await portal.inject({ method: "GET", url: `/api/public/website-check/${b.id}/stop?t=${stopToken(b.id, b.owner_key)}` });
  assert.equal(stop.statusCode, 200);
  assert.match(stop.body, /no more emails/);
  await reportFollowupsRound(admin.ctx);
  assert.equal(sent.filter((m) => m.to === "ada@example.com").length, 2, "stopped");

  // Staff can stop one lead too.
  assert.equal((await staff("POST", `/api/followups/report-leads/${fresh.id}/stop`, {})).statusCode, 200);
  assert.equal((await staff("POST", "/api/followups/report-leads/not-an-id/stop", {})).statusCode, 404);
  assert.ok(!sent.some((m) => m.to === "bought@example.com"), "ordered a fix: no follow-ups");
  assert.ok((await admin.ctx.db.query("SELECT followup2_at FROM website_checks WHERE id = $1", [ordered.id])).rows[0].followup2_at, "and marked done");
});

test("website badge: latest score in the last 90 days as an SVG any website may show; no report → 'check yours'", async () => {
  await admin.ctx.db.query("INSERT INTO website_checks (domain, ip_hash, status, score, result) VALUES ('badge-shop.ng', 'x', 'done', 95, '{}')");
  const r = await portal.inject({ method: "GET", url: "/api/public/website-badge/www.badge-shop.ng.svg" });
  assert.equal(r.statusCode, 200);
  assert.match(r.headers["content-type"], /image\/svg\+xml/);
  assert.equal(r.headers["access-control-allow-origin"], "*");
  assert.match(r.body, /95\/100/);
  assert.match(r.body, /#15803d/, "green for 90+");
  const none = await portal.inject({ method: "GET", url: "/api/public/website-badge/never-checked.ng.svg" });
  assert.match(none.body, /check yours/);
  const bad = await portal.inject({ method: "GET", url: "/api/public/website-badge/%3Cscript%3E.svg" });
  assert.doesNotMatch(bad.body, /<script/);
});
