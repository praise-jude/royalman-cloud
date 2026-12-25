import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { seedCatalog } from "../src/seed.js";
import { checkAccessibility } from "../src/lib/accessibility.js";
import { websiteServicesRound, pruneBackups, KEEP_BACKUPS } from "../src/lib/website-services.js";

const backups = fs.mkdtempSync(path.join(os.tmpdir(), "offsite-"));
let admin, portal, pctx, staff;
before(async () => {
  let cfg;
  ({ app: admin, cfg } = await makeApp({ portalUrl: "http://portal.test", offsiteBackupsDir: backups }));
  await seedCatalog(admin.ctx.db);
  pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
  await admin.ctx.db.query("UPDATE service_packages SET active = true WHERE id IN ('accessibility-fix', 'website-audit', 'competitor-report', 'website-care', 'offsite-backup', 'webguard-fix')");
});
after(async () => { await portal.close(); await admin.close(); fs.rmSync(backups, { recursive: true, force: true }); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Web Customer", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  await admin.ctx.db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1", [email]);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  const { rows: [c] } = await admin.ctx.db.query("SELECT id FROM customers WHERE email = $1", [email]);
  const call = (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });
  call.id = c.id;
  return call;
}
const request = async (customerId, pkg, domain, details = {}) => (await admin.ctx.db.query(
  "INSERT INTO service_requests (customer_id, package_id, domain_name, details, renews_at) VALUES ($1,$2,$3,$4, CASE WHEN $2 IN ('website-care','offsite-backup') THEN now() + interval '1 month' END) RETURNING id",
  [customerId, pkg, domain, JSON.stringify({ business: "Shop", whatsapp: "08030000000", ...details })])).rows[0].id;
// Fake Website Report: a score per website, so competitors can be told apart.
const issue = (code, level, title) => ({ code, level, severity: level === "critical" ? "critical" : level === "minor" ? "low" : "medium", area: "Google", title, description: `${title}.`, advice: `Fix ${code}.` });
function fakeChecks(scores) {
  const of = (d) => scores[d.replace(/^www\./, "")] ?? scores.default ?? 70;
  return (domain) => ({
    seo: async () => ({ score: of(domain), issues: of(domain) < 100 ? [issue("title_missing", "important", "No page title")] : [], ai: { score: of(domain), issues: [] }, ndpa: { score: 100, issues: [] }, access: { score: of(domain), issues: [] } }),
    security: async () => ({ score: of(domain), issues: of(domain) < 60 ? [issue("hsts_missing", "critical", "No HSTS")] : [] }),
    speed: async () => ({ score: 90, issues: [] }),
  });
}
test("accessibility check: finds the problems blind and keyboard users hit, and a clean page scores 100", () => {
  const bad = `<html><head><meta name="viewport" content="width=device-width, user-scalable=no"></head><body>
    <img src="a.jpg"><img src="b.jpg" alt="">
    <form><input type="text" name="q" placeholder="Search"><input type="hidden" name="t"><label for="e">Email</label><input id="e" type="email"><label>Name <input name="n"></label></form>
    <a href="https://wa.me/234"><i class="icon-whatsapp"></i></a><a href="/about">About us</a><button><svg></svg></button>
    <h1>Hi</h1><h4>Skip</h4><iframe src="map"></iframe><div tabindex="3">x</div></body></html>`;
  const r = checkAccessibility(bad);
  const codes = r.issues.map((i) => i.code);
  for (const c of ["a11y_lang", "a11y_title", "a11y_zoom", "a11y_img_alt", "a11y_form_labels", "a11y_link_names", "a11y_button_names", "a11y_heading_order", "a11y_landmarks", "a11y_iframe_title", "a11y_tabindex"]) assert.ok(codes.includes(c), c);
  assert.match(r.issues.find((i) => i.code === "a11y_img_alt").title, /^1 picture/, "alt=\"\" is right for decoration");
  assert.match(r.issues.find((i) => i.code === "a11y_form_labels").title, /^1 form field/, "labelled fields and hidden fields are fine");
  assert.ok(r.score < 60);
  const good = `<html lang="en"><head><title>Shop</title><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><main><h1>Shop</h1><h2>Prices</h2>
    <img src="a.jpg" alt="Our shop"><a href="https://wa.me/1" aria-label="WhatsApp us"><svg></svg></a><button aria-label="Open menu"></button>
    <label for="q">Search</label><input id="q"><iframe title="Map" src="m"></iframe></main></body></html>`;
  assert.deepEqual(checkAccessibility(good), { score: 100, issues: [] });
});

test("in-depth audit and competitor report: run by themselves once paid, delivered to the customer only", async () => {
  const me = await customer("audit-owner@example.com");
  const other = await customer("someone-else@example.com");
  // The competitor report needs at least one competitor, and checks how they are written.
  const order = (items) => me("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items });
  const details = { business: "Ada Shop", whatsapp: "08030000000" };
  assert.match((await order([{ kind: "service", packageId: "competitor-report", domain: "adashop.ng", details }])).json().error, /competitor/);
  assert.match((await order([{ kind: "service", packageId: "competitor-report", domain: "adashop.ng", details: { ...details, competitors: ["not a website"] } }])).json().error, /competitor/);
  { const ok = await order([{ kind: "service", packageId: "competitor-report", domain: "adashop.ng", details: { ...details, competitors: ["https://www.Rival.ng/shop", "other.com.ng"] } }]); assert.equal(ok.statusCode, 201, ok.body); }

  // A tiny website: robots → sitemap with 4 pages, one broken, two sharing a title, one slow-free thin page.
  const page = (title, words, extra = "") => `<html lang="en"><head><title>${title}</title><meta name="description" content="A good description of this page for Google."></head><body><main><h1>${title}</h1><p>${"word ".repeat(words)}</p>${extra}</main></body></html>`;
  const site = {
    "https://adashop.ng/robots.txt": [200, "User-agent: *\nSitemap: https://adashop.ng/sitemap.xml"],
    "https://adashop.ng/sitemap.xml": [200, `<?xml version="1.0"?><urlset><url><loc>https://adashop.ng/</loc></url><url><loc>https://adashop.ng/shoes</loc></url><url><loc>https://adashop.ng/bags</loc></url><url><loc>https://adashop.ng/old</loc></url><url><loc>https://elsewhere.com/x</loc></url><url><loc>https://adashop.ng/logo.png</loc></url></urlset>`],
    "https://adashop.ng/": [200, page("Ada Shop", 300, `<a href="/contact">Contact</a><a href="/support">Help</a><a href="/signup">Join</a>`)],
    "https://adashop.ng/support": [200, "<html><body>Log in</body></html>", "https://adashop.ng/login?next=/support"],
    "https://adashop.ng/shoes": [200, page("Products", 300, `<img src="s.jpg">`)],
    "https://adashop.ng/bags": [200, page("Products", 40)],
    "https://adashop.ng/old": [404, "gone"],
    "https://adashop.ng/contact": [200, page("Contact Ada Shop", 300, `<a href="/missing">Old offer</a><a href="https://partner.example/ok">Partner</a><a href="https://gone.example/page">Gone</a><a href="mailto:hi@adashop.ng">Mail</a><a href="/old">Old</a>`)],
    "https://partner.example/ok": [200, "fine"],
  };
  const seen = [];
  admin.ctx.auditNet = { fetch: async (url) => { seen.push(url); const [s, b, final] = site[url] ?? [404, ""]; const res = new Response(b, { status: s, headers: { "content-type": url.endsWith(".xml") ? "application/xml" : "text/html" } }); if (final) Object.defineProperty(res, "url", { value: final }); return res; } };
  const make = fakeChecks({ "adashop.ng": 60, "rival.ng": 85, "other.com.ng": 50 });

  const auditId = await request(me.id, "website-audit", "adashop.ng");
  await admin.ctx.db.query("DELETE FROM service_requests WHERE package_id = 'competitor-report' AND customer_id = $1", [me.id]); // the order above was never paid
  const compId = await request(me.id, "competitor-report", "adashop.ng", { competitors: ["rival.ng", "other.com.ng"] });
  admin.ctx.websiteChecksFor = make;
  await websiteServicesRound(admin.ctx);

  const { rows: audits } = await admin.ctx.db.query("SELECT * FROM website_audits WHERE customer_id = $1 ORDER BY kind", [me.id]);
  assert.deepEqual(audits.map((a) => [a.kind, a.status]), [["audit", "done"], ["competitor", "done"]], JSON.stringify(audits.map((a) => a.error)));
  const audit = audits.find((a) => a.kind === "audit").result;
  assert.deepEqual(audit.pages.map((p) => p.url).sort(), ["https://adashop.ng/", "https://adashop.ng/bags", "https://adashop.ng/contact", "https://adashop.ng/old", "https://adashop.ng/shoes"], "own pages only: no pictures, no sign-in screens or links that only lead to one");
  const codes = Object.fromEntries(audit.issues.map((i) => [i.code, i.pages]));
  assert.deepEqual(codes.audit_broken, ["https://adashop.ng/old"]);
  assert.deepEqual(codes.audit_title_duplicate.sort(), ["https://adashop.ng/bags", "https://adashop.ng/shoes"]);
  assert.deepEqual(codes.audit_thin, ["https://adashop.ng/bags"]);
  assert.deepEqual(codes.audit_img_alt, ["https://adashop.ng/shoes"]);
  assert.equal(audit.issues[0].code, "audit_broken", "critical first");
  assert.equal(audit.report.score, Math.round((60 + 60 + 100 + 60 + 90 + 60) / 6), "the home page Website Report, six areas");
  assert.ok(!seen.some((u) => u.includes("elsewhere.com")), "pages to audit come only from the website itself");
  // Every link on the pages is followed once: broken ones are listed with the page they are on (a page that doesn't
  // open, /old, is already under "Pages that don't open").
  const links = audit.issues.find((i) => i.code === "audit_links_broken");
  assert.deepEqual(links.links.map((l) => [l.url, l.status, l.on]).sort(), [["https://adashop.ng/missing", 404, "https://adashop.ng/contact"], ["https://gone.example/page", 404, "https://adashop.ng/contact"]]);
  assert.ok(!links.pages.includes("https://adashop.ng/old") && seen.includes("https://partner.example/ok"));

  const comp = audits.find((a) => a.kind === "competitor").result;
  assert.equal(comp.rank, 2);
  assert.equal(comp.of, 3);
  assert.deepEqual(comp.competitors.map((c) => c.domain), ["rival.ng", "other.com.ng"]);
  const sec = comp.gaps.find((g) => g.key === "security");
  assert.deepEqual([sec.you, sec.best, sec.bestDomain, sec.behind, sec.fix], [60, 85, "rival.ng", 25, "webguard-fix"]);

  // Both orders done, with the link; the customer is emailed; the reports open for them and nobody else.
  const { rows: reqs } = await admin.ctx.db.query("SELECT id, status, customer_note FROM service_requests WHERE id = ANY($1)", [[auditId, compId]]);
  assert.ok(reqs.every((r) => r.status === "done" && /account\/website-reports\//.test(r.customer_note)));
  const { rows: mail } = await admin.ctx.db.query("SELECT subject FROM notifications WHERE customer_id = $1 AND kind = 'website_report' ORDER BY subject", [me.id]);
  assert.deepEqual(mail.map((m) => m.subject), ["Your competitor report for adashop.ng is ready", "Your in-depth audit for adashop.ng is ready"]);
  const list = (await me("GET", "/api/account/website-reports")).json();
  assert.equal(list.reports.length, 2);
  const one = (await me("GET", `/api/account/website-reports/${audits[0].id}`)).json();
  assert.equal(one.result.pages.length, 5);
  assert.ok(one.packages["accessibility-fix"], "fix services offered on the report");
  assert.equal((await other("GET", `/api/account/website-reports/${audits[0].id}`)).statusCode, 404);
  assert.equal((await other("GET", "/api/account/website-reports")).json().reports.length, 0);

  // Done once: another round runs nothing again.
  await websiteServicesRound(admin.ctx);
  assert.equal((await admin.ctx.db.query("SELECT count(*)::int AS n FROM website_audits WHERE customer_id = $1", [me.id])).rows[0].n, 2);

  // After a repair: "Check again" keeps the first result as "before" and shows what changed.
  const auditRow = audits.find((a) => a.kind === "audit");
  site["https://adashop.ng/bags"] = [200, page("Bags", 300)];
  site["https://adashop.ng/old"] = [200, page("Old offers", 300)];
  pctx.auditNet = admin.ctx.auditNet;
  pctx.websiteChecksFor = make;
  assert.equal((await other("POST", `/api/account/website-reports/${auditRow.id}/recheck`, {})).statusCode, 409, "only the owner of the report");
  const again = await me("POST", `/api/account/website-reports/${auditRow.id}/recheck`, {});
  assert.equal(again.statusCode, 202, again.body);
  await pctx.recheckJob;
  const after = (await me("GET", `/api/account/website-reports/${auditRow.id}`)).json();
  assert.equal(after.compare.before.score, auditRow.score, "the first result is kept as before");
  assert.ok(after.score > auditRow.score, `better now: ${auditRow.score} → ${after.score}`);
  const state = Object.fromEntries(after.compare.rows.map((x) => [x.code, x.state]));
  assert.equal(state.audit_broken, "fixed");
  assert.equal(state.audit_thin, "fixed");
  assert.equal(state.audit_title_duplicate, "fixed");
  assert.equal(state.audit_img_alt, "still");
  assert.ok(after.nextRecheck, "a short wait before the next check");
  assert.equal((await me("POST", `/api/account/website-reports/${auditRow.id}/recheck`, {})).statusCode, 409);
  // A second check later still compares with the very first result.
  await admin.ctx.db.query("UPDATE website_audits SET rechecked_at = now() - interval '1 hour' WHERE id = $1", [auditRow.id]);
  assert.equal((await me("POST", `/api/account/website-reports/${auditRow.id}/recheck`, {})).statusCode, 202);
  await pctx.recheckJob;
  assert.equal((await me("GET", `/api/account/website-reports/${auditRow.id}`)).json().compare.before.score, auditRow.score);

  // A website that can't be reached: the team is told and the order waits for them.
  const failId = await request(me.id, "website-audit", "unreachable.ng");
  admin.ctx.websiteChecksFor = () => ({ seo: async () => { throw new Error("We couldn't find that website"); }, security: async () => { throw new Error("no"); }, speed: async () => { throw new Error("no"); } });
  await websiteServicesRound(admin.ctx);
  const { rows: [f] } = await admin.ctx.db.query("SELECT status, internal_note FROM service_requests WHERE id = $1", [failId]);
  assert.equal(f.status, "in_progress");
  assert.match(f.internal_note, /couldn't find/);
  assert.equal((await admin.ctx.db.query("SELECT count(*)::int AS n FROM notifications WHERE channel = 'staff' AND subject = 'Website report failed for unreachable.ng'")).rows[0].n, 1);
});

test("Website Care: weekly check, uptime monitor, an alert when the score drops, the monthly summary", async () => {
  const me = await customer("care-owner@example.com");
  const id = await request(me.id, "website-care", "www.caremart.ng");
  admin.ctx.websiteChecksFor = fakeChecks({ "caremart.ng": 90 });
  await websiteServicesRound(admin.ctx);
  const { rows: [r] } = await admin.ctx.db.query("SELECT status, customer_note FROM service_requests WHERE id = $1", [id]);
  assert.equal(r.status, "in_progress");
  assert.match(r.customer_note, /every week/);
  assert.equal((await admin.ctx.db.query("SELECT count(*)::int AS n FROM uptime_monitors WHERE customer_id = $1 AND url LIKE 'https://caremart.ng%'", [me.id])).rows[0].n, 1);
  let checks = (await admin.ctx.db.query("SELECT score FROM website_audits WHERE request_id = $1", [id])).rows;
  assert.deepEqual(checks.map((c) => c.score), [Math.round((90 * 4 + 100 + 90) / 6)]);
  await websiteServicesRound(admin.ctx);
  assert.equal((await admin.ctx.db.query("SELECT count(*)::int AS n FROM website_audits WHERE request_id = $1", [id])).rows[0].n, 1, "once a week");

  // A week later the website has got worse, with a new critical problem; the plan is also a month old.
  await admin.ctx.db.query("UPDATE website_audits SET created_at = now() - interval '8 days' WHERE request_id = $1", [id]);
  await admin.ctx.db.query("UPDATE service_requests SET created_at = now() - interval '30 days' WHERE id = $1", [id]);
  admin.ctx.websiteChecksFor = fakeChecks({ "caremart.ng": 50 });
  await websiteServicesRound(admin.ctx);
  const { rows: told } = await admin.ctx.db.query("SELECT kind, body FROM notifications WHERE customer_id = $1 AND kind LIKE 'website_care%' ORDER BY kind", [me.id]);
  assert.deepEqual(told.map((t) => t.kind), ["website_care_alert", "website_care_report"]);
  assert.match(told[0].body, /score fell from \d+ to \d+, and new serious problem: No HSTS/);
  assert.match(told[1].body, /it was \d+ when Website Care started/);
  assert.equal((await admin.ctx.db.query("SELECT count(*)::int AS n FROM notifications WHERE channel = 'staff' AND subject = 'Website Care alert: caremart.ng'")).rows[0].n, 1);

  // Cancelled: no more checks.
  await admin.ctx.db.query("UPDATE service_requests SET status = 'cancelled' WHERE id = $1", [id]);
  await admin.ctx.db.query("UPDATE website_audits SET created_at = now() - interval '8 days' WHERE request_id = $1", [id]);
  await websiteServicesRound(admin.ctx);
  assert.equal((await admin.ctx.db.query("SELECT count(*)::int AS n FROM website_audits WHERE request_id = $1", [id])).rows[0].n, 2);
});

test("off-site backups: queued daily for a connected WordPress website, fetched with the code, checked, downloadable by the owner only", async () => {
  const me = await customer("backup-owner@example.com");
  const other = await customer("not-the-owner@example.com");
  const id = await request(me.id, "offsite-backup", "backmeup.com.ng");
  admin.ctx.websiteChecksFor = fakeChecks({});

  // Not connected yet: the team is asked to connect it, once.
  await websiteServicesRound(admin.ctx);
  await websiteServicesRound(admin.ctx);
  assert.equal((await admin.ctx.db.query("SELECT count(*)::int AS n FROM notifications WHERE channel = 'staff' AND subject = 'Connect backmeup.com.ng for backups'")).rows[0].n, 1);
  assert.match((await admin.ctx.db.query("SELECT customer_note FROM service_requests WHERE id = $1", [id])).rows[0].customer_note, /Royalman Care plugin/);
  assert.equal((await me("GET", "/api/account/website-reports")).json().sites[0].connected, false);

  // Connected: a copy is asked for, once a day.
  const { code } = (await staff("POST", "/api/wordpress", { website: "backmeup.com.ng" })).json();
  const { rows: [site] } = await admin.ctx.db.query("SELECT id FROM wp_sites WHERE domain = 'backmeup.com.ng'");
  await admin.ctx.db.query("UPDATE wp_sites SET auto = false WHERE id = $1", [site.id]);
  await websiteServicesRound(admin.ctx);
  await websiteServicesRound(admin.ctx);
  const queued = (await admin.ctx.db.query("SELECT id FROM wp_commands WHERE site_id = $1 AND kind = 'backup'", [site.id])).rows;
  assert.equal(queued.length, 1);
  const sync = (body) => portal.inject({ method: "POST", url: "/api/public/wp/sync", headers: { "x-royalman-key": code }, payload: body });
  const base = { plugin: "1.2.0", wordpress: "6.8", php: "8.2", url: "https://backmeup.com.ng", hiddenFromGoogle: false, seo: null, scan: null, quarantine: [], referrers: {} };
  assert.deepEqual((await sync({ report: base })).json().commands.map((c) => c.kind), ["backup"]);

  // The plugin made the copy; we fetch it from the website with the code.
  const zip = crypto.randomBytes(5000);
  const sha = crypto.createHash("sha256").update(zip).digest("hex");
  const asked = [];
  pctx.auditNet = { fetch: async (url, opts) => { asked.push([url, opts.headers["x-royalman-key"]]); return new Response(zip, { status: 200, headers: { "content-type": "application/zip" } }); } };
  const backup = { id: "abcdefghijklmnopqrstuvwx", size: zip.length, sha256: sha, at: new Date().toISOString() };
  await sync({ report: { ...base, backup }, results: [{ id: queued[0].id, ok: true, detail: "" }] });
  await pctx.backupFetchJob;
  assert.deepEqual(asked, [["https://backmeup.com.ng/?rest_route=/royalman-care/v1/backup&id=abcdefghijklmnopqrstuvwx", code]]);
  const { rows: [b] } = await admin.ctx.db.query("SELECT * FROM offsite_backups WHERE site_id = $1", [site.id]);
  assert.equal(b.status, "done", b.error);
  assert.equal(b.customer_id, me.id);
  assert.deepEqual(fs.readFileSync(path.join(backups, b.file)), zip);
  // Telling the website it can delete its copy; the same copy reported again isn't fetched twice.
  assert.deepEqual((await sync({ report: { ...base, backup } })).json().commands.map((c) => [c.kind, c.args.id]), [["backup_done", backup.id]]);
  assert.equal(pctx.backupFetchJob && (await pctx.backupFetchJob), null);

  const list = (await me("GET", "/api/account/website-reports")).json();
  assert.equal(list.sites[0].connected, true);
  assert.equal(list.backups[0].size, zip.length);
  const dl = await me("GET", `/api/account/offsite-backups/${b.id}/download`);
  assert.equal(dl.statusCode, 200);
  assert.deepEqual(dl.rawPayload, zip);
  assert.match(dl.headers["content-disposition"], /backmeup\.com\.ng-\d{4}-\d\d-\d\d\.zip/);
  assert.equal((await other("GET", `/api/account/offsite-backups/${b.id}/download`)).statusCode, 404);

  // A damaged copy is thrown away; a copy from another website's address is never fetched.
  pctx.auditNet = { fetch: async () => new Response(crypto.randomBytes(5000), { status: 200 }) };
  await sync({ report: { ...base, backup: { ...backup, id: "bbbbbbbbbbbbbbbbbbbbbbbb" } } });
  await pctx.backupFetchJob;
  const { rows: [bad] } = await admin.ctx.db.query("SELECT status, error, file FROM offsite_backups WHERE plugin_id = 'bbbbbbbbbbbbbbbbbbbbbbbb'");
  assert.equal(bad.status, "failed");
  assert.match(bad.error, /damaged/);
  await sync({ report: { ...base, url: "https://evil.example", backup: { ...backup, id: "cccccccccccccccccccccccc" } } });
  await pctx.backupFetchJob;
  assert.equal((await admin.ctx.db.query("SELECT count(*)::int AS n FROM offsite_backups WHERE plugin_id = 'cccccccccccccccccccccccc'")).rows[0].n, 0);

  // Only the newest copies are kept.
  for (let i = 0; i < KEEP_BACKUPS + 2; i++) {
    const file = `${site.id}/old-${i}.zip`;
    fs.writeFileSync(path.join(backups, file), "x");
    await admin.ctx.db.query("INSERT INTO offsite_backups (site_id, customer_id, plugin_id, domain, status, size, file, created_at) VALUES ($1,$2,$3,'backmeup.com.ng','done',1,$4, now() - make_interval(days => $5))", [site.id, me.id, `old${i}`.padEnd(24, "x"), file, i + 1]);
  }
  await pruneBackups(admin.ctx);
  assert.equal((await admin.ctx.db.query("SELECT count(*)::int AS n FROM offsite_backups WHERE site_id = $1 AND status = 'done'", [site.id])).rows[0].n, KEEP_BACKUPS);
  assert.ok(fs.existsSync(path.join(backups, b.file)), "the newest is kept");
  assert.ok(!fs.existsSync(path.join(backups, `${site.id}/old-${KEEP_BACKUPS + 1}.zip`)), "the oldest file is deleted");
});
