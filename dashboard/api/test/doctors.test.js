import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { runEmailDoctor } from "../src/lib/email-doctor.js";
import { runApiDoctor, parseApiUrl } from "../src/lib/api-doctor.js";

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

  assert.throws(() => parseApiUrl("ftp://x.com"), /http/);
  assert.throws(() => parseApiUrl("https://user:pw@x.com"), /password/);
  assert.throws(() => parseApiUrl("localhost"), /public address/);
});

let admin, portal, pctx;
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
});

test("admin Support centre: lists checks and leads, runs checks without a limit, switches the paid fixes", async () => {
  const staff = await login(admin, "praise@royalman.ng");
  admin.ctx.checkResolver = dnsOf({ "MX:client.ng": [{ exchange: "mx.zoho.com", priority: 1 }], "A:mx.zoho.com": ["1.1.1.1"], "NS:client.ng": ["ns"] });
  const run = await staff("POST", "/api/support-centre/run", { kind: "email", target: "client.ng" });
  assert.equal(run.statusCode, 201, run.body);
  const list = (await staff("GET", "/api/support-centre")).json();
  const mine = list.checks.find((c) => c.target === "client.ng");
  assert.ok(mine && mine.mine && mine.problems.length > 0 && mine.problems[0].title, "the owner sees the problems");
  assert.match(mine.fullReport, /key=/);
  assert.doesNotMatch(mine.report, /key=/);
  assert.ok(list.checks.some((c) => c.leadAt), "the lead from the public check is listed first");
  assert.deepEqual(list.packages.map((p) => p.id).sort(), ["api-doctor-fix", "email-doctor-fix"]);

  assert.equal((await staff("POST", "/api/support-centre/packages/api-doctor-fix", { on: true })).statusCode, 200);
  assert.equal((await staff("GET", "/api/support-centre")).json().packages.find((p) => p.id === "api-doctor-fix").active, true);
  assert.equal((await staff("POST", "/api/support-centre/packages/business-email", { on: true })).statusCode, 404, "only the two fixes can be switched here");
  assert.equal((await staff("POST", "/api/support-centre/run", { kind: "email", target: "not a domain" })).statusCode, 400);
});
