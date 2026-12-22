import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { runEmailDoctor } from "../src/lib/email-doctor.js";
import { runApiDoctor, parseApiUrl } from "../src/lib/api-doctor.js";
import { runWebGuard, runSpeedDoctor } from "../src/lib/web-doctors.js";
import { sweepEmailFixes } from "../src/lib/email-fix.js";
import { sendWaiting } from "../src/lib/alert-sender.js";

// A fake DNS: records by name, anything else is "not found".
const dnsOf = (zone) => {
  const get = (type) => async (name) => { const v = zone[`${type}:${name}`]; if (!v) throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" }); return v; };
  return { resolveMx: get("MX"), resolveNs: get("NS"), resolve4: get("A"), resolve6: get("AAAA"), resolveTxt: get("TXT"), resolveCname: get("CNAME") };
};

test("Email Doctor: a healthy Zoho domain scores high, a bare domain gets the real problems", async () => {
  const good = await runEmailDoctor("https://www.good.ng/", { resolver: dnsOf({
    "MX:good.ng": [{ exchange: "mx.zoho.com", priority: 10 }], "NS:good.ng": ["ns1.x.com"], "A:mx.zoho.com": ["1.2.3.4"],
    "TXT:good.ng": [["v=spf1 include:zoho.com ~all"]], "TXT:_dmarc.good.ng": [["v=DMARC1; p=quarantine; rua=mailto:d@good.ng"]], "TXT:zoho._domainkey.good.ng": [["v=DKIM1; k=rsa; p=ABC"]],
    "TXT:_mta-sts.good.ng": [["v=STSv1; id=1"]],
  }) });
  assert.equal(good.target, "good.ng");
  assert.equal(good.facts.provider, "Zoho Mail");
  assert.equal(good.issues.length, 0, JSON.stringify(good.issues.map((i) => i.code)));
  assert.equal(good.score, 100);

  const bad = await runEmailDoctor("bad.ng", { resolver: dnsOf({
    "MX:bad.ng": [{ exchange: "aspmx.l.google.com", priority: 1 }], "A:aspmx.l.google.com": ["1.1.1.1"], "NS:bad.ng": ["ns"],
    "TXT:bad.ng": [["v=spf1 +all"]],
  }) });
  const codes = bad.issues.map((i) => i.code);
  for (const c of ["spf_open", "spf_provider", "dmarc_missing", "dkim_missing"]) assert.ok(codes.includes(c), `${c} in ${codes}`);
  assert.equal(bad.issues[0].level, "critical");
  assert.ok(bad.score < 50);

  const none = await runEmailDoctor("nomail.ng", { resolver: dnsOf({ "A:nomail.ng": ["9.9.9.9"], "NS:nomail.ng": ["ns"] }) });
  assert.ok(none.issues.some((i) => i.code === "mx_missing"));
  await assert.rejects(runEmailDoctor("doesnotexist.ng", { resolver: dnsOf({}) }), /doesn't seem to exist/);
  await assert.rejects(runEmailDoctor("not a domain", { resolver: dnsOf({}) }), /domain name/);
});

const resp = (status, body, headers = {}) => new Response(body, { status, headers });
test("API Doctor: finds the real problems and never calls anything but GET", async () => {
  const methods = new Set();
  const net = {
    tls: async () => ({ validTo: new Date(Date.now() + 5 * 86_400_000).toISOString(), error: null }),
    fetch: async (url, opts) => {
      methods.add(opts.method);
      const u = new URL(url);
      if (u.protocol === "http:") return resp(200, "{}", { "content-type": "application/json" });
      if (u.pathname.startsWith("/__royalman_probe")) return resp(200, "{}", { "content-type": "application/json" });
      return resp(200, "{not json", { "content-type": "application/json", "x-powered-by": "Express", "access-control-allow-origin": opts.headers?.origin ?? "" });
    },
  };
  const r = await runApiDoctor("api.shop.ng/v1/items", { net });
  const codes = r.issues.map((i) => i.code);
  for (const c of ["standards_badjson", "cert_expiring", "https_nored", "headers_hsts", "leak_version", "cors_reflect", "notfound_soft"]) assert.ok(codes.includes(c), `${c} in ${codes}`);
  assert.deepEqual([...methods], ["GET"]);
  assert.equal(r.target, "api.shop.ng/v1/items");

  const down = await runApiDoctor("https://down.example.ng/x", { net: { tls: async () => ({}), fetch: async () => { throw Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } }); } } });
  assert.equal(down.issues[0].code, "down");
  assert.equal(down.issues[0].level, "critical");

  // Someone enters a website's homepage: the doctor looks for the API at the usual places.
  const siteNet = (jsonAt) => ({
    tls: async () => ({ validTo: new Date(Date.now() + 90 * 86_400_000).toISOString(), error: null }),
    fetch: async (url) => new URL(url).pathname === jsonAt ? resp(200, '{"ok":true}', { "content-type": "application/json" }) : resp(200, "<html></html>", { "content-type": "text/html" }),
  });
  const home = await runApiDoctor("https://shop.ng", { net: siteNet("/api/public/status") });
  assert.equal(home.target, "shop.ng/api/public/status");
  assert.equal(home.facts.foundFrom, "https://shop.ng/");
  assert.ok(!home.issues.some((i) => i.code.startsWith("standards_html")), "the found API is checked, not the web page");
  const none = await runApiDoctor("https://shop.ng/", { net: siteNet("/nothing") });
  assert.equal(none.issues.find((i) => i.code.startsWith("standards_html")).title, "This is a web page, not an API");
  const deep = await runApiDoctor("https://shop.ng/v1/items", { net: siteNet("/api/public/status") });
  assert.equal(deep.issues.find((i) => i.code.startsWith("standards_html")).title, "The address returns a web page, not data");

  assert.throws(() => parseApiUrl("ftp://x.com"), /http/);
  assert.throws(() => parseApiUrl("https://user:pw@x.com"), /password/);
  assert.throws(() => parseApiUrl("localhost"), /public address/);
});

// A fake website: path → [status, body, headers]; googlebot can be shown something else.
const siteOf = (pages, { googlebot } = {}) => {
  const seen = [];
  return { seen, tls: async () => ({ validTo: new Date(Date.now() + 90 * 86_400_000).toISOString(), error: null }),
    fetch: async (url, opts = {}) => {
      const u = new URL(url); seen.push(opts.method ?? "GET");
      if (u.protocol === "http:") return resp(301, "", { location: `https://${u.host}${u.pathname}` });
      if (googlebot && /Googlebot/.test(opts.headers?.["user-agent"] ?? "")) return resp(200, googlebot);
      const [status, body, headers] = pages[u.pathname] ?? [404, "no"];
      return resp(status, body, headers);
    } };
};
const safe = { "strict-transport-security": "max-age=1", "content-security-policy": "frame-ancestors 'self'", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };

test("WebGuard: a tidy site is clean, a broken-into WordPress site is caught, and only GET is used", async () => {
  const clean = await runWebGuard("good.ng", { net: siteOf({ "/": [200, "<html><head><title>Shop</title></head><body>Hello<noscript><iframe src=\"https://www.googletagmanager.com/ns.html\" height=\"0\" width=\"0\"></iframe></noscript></body></html>", safe] }) });
  assert.deepEqual(clean.issues.map((i) => i.code), []);
  assert.equal(clean.score, 100);

  const net = siteOf({
    "/": [200, `<meta name="generator" content="WordPress 5.1"><link rel="stylesheet" href="/wp-content/a.css"><div style="display:none"><a href="https://x.example">online casino</a></div><iframe src="https://evil.example/x" width="0"></iframe><script>eval(atob("YQ=="))</script>`, { "x-powered-by": "PHP/7.2" }],
    "/wp-json/wp/v2/users": [200, '[{"slug":"admin"}]'], "/xmlrpc.php": [405, "XML-RPC server accepts POST requests only."], "/wp-content/uploads/": [200, "<title>Index of /wp-content/uploads</title>"],
  }, { googlebot: "cheap viagra here" });
  const bad = await runWebGuard("https://www.bad.ng/page", { net });
  const codes = bad.issues.map((i) => i.code);
  for (const c of ["hack_spam_hidden", "hack_hidden_frame", "hack_hidden_code", "wp_version", "wp_users", "wp_xmlrpc", "wp_listing", "leak_version", "headers_hsts"]) assert.ok(codes.includes(c), `${c} in ${codes}`);
  assert.equal(bad.target, "www.bad.ng");
  assert.ok(bad.score < 30);
  assert.deepEqual([...new Set(net.seen)], ["GET"]);
  await assert.rejects(runWebGuard("localhost", { net }), /website address/);
  const missing = { fetch: async () => { throw Object.assign(new Error("x"), { code: "ENOTFOUND" }); } };
  await assert.rejects(runWebGuard("nope.ng", { net: missing }), /doesn't seem to exist/);
});

test("Speed Booster: weighs the page and lists what slows it down", async () => {
  const html = `<html><head><script src="/a.js"></script></head><body><img src="/big.jpg"><img src="/b.jpg"><img src="/c.png"><img src="/d.jpg"><img src="/e.jpg"><img src="/f.jpg"></body></html>`;
  const heavy = "x".repeat(3_000_000);
  const r = await runSpeedDoctor("slow.ng", { net: siteOf({ "/": [200, html], "/a.js": [200, "1"], "/big.jpg": [200, heavy, { "content-type": "image/jpeg" }] }) });
  const codes = r.issues.map((i) => i.code);
  for (const c of ["delivery_heavy", "image_big", "image_format", "image_lazy", "code_blocking"]) assert.ok(codes.includes(c), `${c} in ${codes}`);
  assert.match(r.summary, /3\.0 MB/);
  assert.ok(r.areas.Pictures < 100);
  const fine = await runSpeedDoctor("fast.ng", { net: siteOf({ "/": [200, "<html><head></head><body>Hi</body></html>"] }) });
  assert.equal(fine.score, 100);
});

let admin, portal, pctx, staffSession;
before(async () => {
  let cfg;
  ({ app: admin, cfg } = await makeApp({ serviceToken: "svc-test-token", portalUrl: "http://portal.test" }));
  pctx = await createContext({ ...cfg, service: "portal", serviceToken: "svc-test-token", portalUrl: "http://portal.test" },
    { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });

test("public check: details are locked until the fix is paid, leads reach the team", async () => {
  await admin.ctx.db.query("UPDATE service_packages SET active = true WHERE id = 'email-doctor-fix'");
  pctx.checkResolver = dnsOf({ "MX:bad.ng": [{ exchange: "mx.zoho.com", priority: 1 }], "A:mx.zoho.com": ["1.1.1.1"], "NS:bad.ng": ["ns"] });
  const start = await portal.inject({ method: "POST", url: "/api/public/doctor-check", payload: { kind: "email", target: "bad.ng" } });
  assert.equal(start.statusCode, 201, start.body);
  const { id } = start.json();
  const view = (await portal.inject({ method: "GET", url: `/api/public/doctor-check/${id}` })).json();
  assert.equal(view.locked, true);
  assert.ok(view.result.counts.critical + view.result.counts.important > 0);
  assert.ok(view.result.issues.every((i) => i.locked && !i.title), "problems are hidden");
  assert.equal(view.fix.id, "email-doctor-fix");

  const { rows: [{ owner_key }] } = await admin.ctx.db.query("SELECT owner_key FROM doctor_checks WHERE id = $1", [id]);
  const open = (await portal.inject({ method: "GET", url: `/api/public/doctor-check/${id}?key=${owner_key}` })).json();
  assert.equal(open.locked, false);
  assert.ok(open.result.issues[0].title);

  const lead = await portal.inject({ method: "POST", url: `/api/public/doctor-check/${id}/lead`, payload: { name: "Ada Obi", email: "ada@example.com" } });
  assert.equal(lead.statusCode, 200, lead.body);
  const { rows } = await admin.ctx.db.query("SELECT subject FROM notifications WHERE kind = 'doctor_lead'");
  assert.equal(rows.length, 1);
  assert.equal((await portal.inject({ method: "POST", url: `/api/public/doctor-check/${id}/lead`, payload: { name: "Ada Obi", email: "ada@example.com" } })).statusCode, 404, "details are taken once");

  const bad = await portal.inject({ method: "POST", url: "/api/public/doctor-check", payload: { kind: "email", target: "not a domain" } });
  assert.equal(bad.statusCode, 400);

  // The two website doctors are stored and locked like the others.
  pctx.checkNet = siteOf({ "/": [200, "<p>hi</p>"] });
  for (const kind of ["security", "speed"]) {
    const s = await portal.inject({ method: "POST", url: "/api/public/doctor-check", payload: { kind, target: "site.ng" } });
    assert.equal(s.statusCode, 201, s.body);
    const v = (await portal.inject({ method: "GET", url: `/api/public/doctor-check/${s.json().id}` })).json();
    assert.equal(v.kind, kind);
    assert.equal(v.locked, true);
  }
});

test("admin Support centre: lists checks and leads, runs checks without a limit, switches the paid fixes", async () => {
  const staff = staffSession = await login(admin, "praise@royalman.ng");
  admin.ctx.checkResolver = dnsOf({ "MX:client.ng": [{ exchange: "mx.zoho.com", priority: 1 }], "A:mx.zoho.com": ["1.1.1.1"], "NS:client.ng": ["ns"] });
  const run = await staff("POST", "/api/support-centre/run", { kind: "email", target: "client.ng" });
  assert.equal(run.statusCode, 201, run.body);
  const list = (await staff("GET", "/api/support-centre")).json();
  const mine = list.checks.find((c) => c.target === "client.ng");
  assert.ok(mine && mine.mine && mine.problems.length > 0 && mine.problems[0].title, "the owner sees the problems");
  assert.match(mine.fullReport, /key=/);
  assert.doesNotMatch(mine.report, /key=/);
  assert.ok(list.checks.some((c) => c.leadAt), "the lead from the public check is listed first");
  assert.deepEqual(list.packages.map((p) => p.id).sort(), ["api-doctor-fix", "email-doctor-fix", "speed-booster-fix", "webguard-fix"]);

  assert.equal((await staff("POST", "/api/support-centre/packages/api-doctor-fix", { on: true })).statusCode, 200);
  assert.equal((await staff("GET", "/api/support-centre")).json().packages.find((p) => p.id === "api-doctor-fix").active, true);
  assert.equal((await staff("POST", "/api/support-centre/packages/business-email", { on: true })).statusCode, 404, "only the two fixes can be switched here");
  assert.equal((await staff("POST", "/api/support-centre/run", { kind: "email", target: "not a domain" })).statusCode, 400);
});

test("paid email fix: instructions go out by themselves, and the job closes once the domain passes", async () => {
  const { db } = admin.ctx;
  const { rows: [c] } = await db.query("INSERT INTO customers (name, email) VALUES ('Ngozi Ade', 'ngozi@shop.ng') RETURNING id");
  const { rows: [req] } = await db.query("INSERT INTO service_requests (customer_id, package_id, domain_name, details) VALUES ($1, 'email-doctor-fix', 'shop.ng', '{}') RETURNING id", [c.id]);
  const base = { "MX:shop.ng": [{ exchange: "mx.zoho.com", priority: 1 }], "A:mx.zoho.com": ["1.1.1.1"], "NS:shop.ng": ["ns"] };
  const t = Date.now();
  admin.ctx.checkResolver = dnsOf(base);
  assert.equal(await sweepEmailFixes(admin.ctx, { now: t }), 1);
  const mail = async (kind) => (await db.query("SELECT body FROM notifications WHERE kind = $1 AND customer_id = $2", [kind, c.id])).rows;
  const [start] = await mail("email_fix_start");
  assert.match(start.body, /v=spf1 include:zoho\.com ~all/);
  assert.match(start.body, /v=DMARC1; p=none; rua=mailto:ngozi@shop\.ng/);
  assert.match(start.body, /DKIM/);
  assert.equal(await sweepEmailFixes(admin.ctx, { now: t + 60_000 }), 0, "not checked again straight away");

  admin.ctx.checkResolver = dnsOf({ ...base, "TXT:shop.ng": [["v=spf1 include:zoho.com ~all"]], "TXT:_dmarc.shop.ng": [["v=DMARC1; p=none; rua=mailto:ngozi@shop.ng"]], "TXT:zoho._domainkey.shop.ng": [["v=DKIM1; p=A"]] });
  await sweepEmailFixes(admin.ctx, { now: t + 3_600_000 });
  const { rows: [done] } = await db.query("SELECT status, customer_note FROM service_requests WHERE id = $1", [req.id]);
  assert.equal(done.status, "done", done.customer_note);
  assert.equal((await mail("email_fix_done")).length, 1);
  assert.equal((await mail("email_fix_start")).length, 1);
});

test("Repair now: only websites we host are repaired, through the Website Doctor", async () => {
  const { db } = admin.ctx;
  const staff = staffSession;
  const check = async (domain) => (await db.query("INSERT INTO doctor_checks (kind, target, score, result) VALUES ('security', $1, 80, '{}') RETURNING id", [domain])).rows[0].id;
  const away = await staff("POST", `/api/support-centre/repair/${await check("elsewhere.ng")}`);
  assert.equal(away.statusCode, 409, away.body);

  const { rows: [c] } = await db.query("INSERT INTO customers (name, email) VALUES ('Host Me', 'host@me.ng') RETURNING id");
  await db.query(`INSERT INTO hosting_plans (id, name, description, sites, storage_gb, ram_mb, cpu, bandwidth_gb, backups, price_monthly, price_annual)
    VALUES ('starter', 'Starter', 'd', 1, 10, 512, 1, 100, 'daily', 100, 1000) ON CONFLICT DO NOTHING`);
  const { rows: [svc] } = await db.query("INSERT INTO hosting_services (customer_id, plan_id, domain_name, status, billing_cycle) VALUES ($1, 'starter', 'hosted.ng', 'active', 'monthly') RETURNING id", [c.id]);
  await db.query("INSERT INTO hosting_sites (service_id, domain, status) VALUES ($1, 'hosted.ng', 'active')", [svc.id]);
  const real = admin.ctx.doctor;
  admin.ctx.doctor = { request: real.request, runRepairs: async () => 0, scanSite: async (siteId) => {
    for (const [code, repair] of [["headers_missing", "security_headers"], ["deploy_broken", "rollback_deploy"]])
      await db.query("INSERT INTO doctor_issues (site_id, code, severity, title, description, repair) VALUES ($1,$2,'medium','t','d',$3)", [siteId, code, repair]);
  } };
  try {
    const ok = await staff("POST", `/api/support-centre/repair/${await check("www.hosted.ng")}`);
    assert.equal(ok.statusCode, 200, ok.body);
    assert.deepEqual(ok.json().started, ["Add security headers"], "risky repairs are never started from here");
    const { rows } = await db.query("SELECT code, status FROM doctor_repairs");
    assert.deepEqual(rows.map((r) => [r.code, r.status]), [["security_headers", "queued"]]);
  } finally { admin.ctx.doctor = real; }
});

test("team alerts and failed emails are actually sent, once", async () => {
  const { db } = admin.ctx;
  await db.query("DELETE FROM notifications");
  await db.query("INSERT INTO notifications (kind, subject, body, channel) VALUES ('email_fix', 'Needs you', 'Please help', 'staff')");
  const told = [], delivered = [];
  const ctx = { db, automation: { notify: async (t) => told.push(t) }, mailer: { deliver: async (id) => { delivered.push(id); } } };
  await sendWaiting(ctx);
  await sendWaiting(ctx);
  assert.equal(told.length, 1, "Telegram once");
  assert.match(told[0], /Needs you/);
  assert.ok(delivered.length >= 1, "and by email");
});
