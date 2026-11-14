import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { createSiteHost } from "../src/runtime/site-host.js";
import { createSitePro } from "../src/lib/site-pro.js";
import { createCustomDomains, hostnameProblem } from "../src/lib/custom-domains.js";

let admin, portal, db;
// Stand-in for Cloudflare custom hostnames: pending until we flip it to active.
const cf = { configured: true, target: "sites.example.com", live: new Set(), added: [], removed: [],
  async add(host) { if (host === "www.refused.com") throw new Error("hostname blocked"); this.added.push(host); return { cfId: `cf-${host}`, status: "pending", error: null }; },
  async check(id) { return { cfId: id, status: this.live.has(id) ? "active" : "pending", error: this.live.has(id) ? null : "add the CNAME record" }; },
  async remove(id) { this.removed.push(id); } };

before(async () => {
  let cfg;
  ({ app: admin, cfg } = await makeApp({ portalUrl: "http://portal.test", appsBaseDomain: "example.com" }));
  db = admin.ctx.db;
  const pcfg = { ...cfg, service: "portal", portalUrl: "http://portal.test", appsBaseDomain: "example.com" };
  const pctx = await createContext(pcfg, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  pctx.customDomains = cf;
  portal = await buildPortalApp(pcfg, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Ada", acceptTerms: true } });
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  return (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });
}
async function visit(host, path = "/") {
  const out = { status: 0, headers: {}, body: "" };
  const res = { headersSent: false, writeHead(c, h = {}) { out.status = c; out.headers = h; }, end(b = "") { out.body = String(b); } };
  const handled = await createSiteHost({ appsBaseDomain: "example.com", portalUrl: "http://portal.test" }, { db })({ method: "GET", url: path, headers: {}, socket: {} }, res, host);
  return { handled, ...out };
}

test("hostnames: own domains only; ours and nonsense refused", () => {
  assert.equal(hostnameProblem("https://WWW.AdasFabrics.com.ng/shop", "example.com").host, "www.adasfabrics.com.ng");
  for (const bad of ["", "localhost", "ada", "http://1.2.3.4", "shop.example.com", "example.com", "a..b.com", "-x.com"]) assert.ok(hostnameProblem(bad, "example.com").problem, bad);
  assert.equal(createCustomDomains({ cloudflare: {} }).configured, false, "off without a token");
  assert.equal(createCustomDomains({ cloudflare: { zoneId: "z", apiToken: "t" }, appsBaseDomain: "example.com" }).target, "sites.example.com");
});

test("own domain: Pro only; pending until the DNS record is in; then live, old address forwards; ends with Pro", async () => {
  const ada = await customer("ada-dom@example.com");
  const site = (await ada("POST", "/api/account/sites", { slug: "adas-dom", template: "food", name: "Ada Dom" })).json();
  await ada("POST", `/api/account/sites/${site.id}/publish`);
  assert.equal((await ada("PUT", `/api/account/sites/${site.id}/domain`, { domain: "www.adasfabrics.com.ng" })).statusCode, 403, "free plan");

  await db.query("UPDATE sites SET pro_until = now() + interval '30 days' WHERE id = $1", [site.id]);
  assert.match((await ada("PUT", `/api/account/sites/${site.id}/domain`, { domain: "shop.example.com" })).json().error, /already have/);
  assert.match((await ada("PUT", `/api/account/sites/${site.id}/domain`, { domain: "www.refused.com" })).json().error, /Cloudflare couldn't add/);
  const r = await ada("PUT", `/api/account/sites/${site.id}/domain`, { domain: "https://www.AdasFabrics.com.ng" });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual({ host: r.json().domain.host, status: r.json().domain.status, target: r.json().domain.target }, { host: "www.adasfabrics.com.ng", status: "pending", target: "sites.example.com" });

  // Not live yet: the own domain isn't served, the normal address works as before.
  assert.equal((await visit("www.adasfabrics.com.ng")).handled, false);
  assert.equal((await visit("adas-dom.example.com")).status, 200);

  // Someone else can't take the same domain.
  const bob = await customer("bob-dom@example.com");
  const bsite = (await bob("POST", "/api/account/sites", { slug: "bobs-dom", template: "pro", name: "Bob Dom" })).json();
  await db.query("UPDATE sites SET pro_until = now() + interval '30 days' WHERE id = $1", [bsite.id]);
  assert.match((await bob("PUT", `/api/account/sites/${bsite.id}/domain`, { domain: "www.adasfabrics.com.ng" })).json().error, /already connected/);

  // The DNS record goes in; the background check finds it and emails the owner once.
  cf.live.add("cf-www.adasfabrics.com.ng");
  const sent = [];
  const pro = createSitePro({ db, mailer: () => ({ deliver: async (id) => sent.push(id) }), cfg: { appsBaseDomain: "example.com" }, domains: cf });
  await pro.checkDomains(); await pro.checkDomains();
  assert.equal(sent.length, 1);
  assert.equal((await ada("GET", `/api/account/sites/${site.id}`)).json().domain.status, "active");

  const live = await visit("www.adasfabrics.com.ng", "/");
  assert.equal(live.status, 200);
  assert.match(live.body, /Ada Dom/);
  assert.match(live.body, /rel="canonical" href="https:\/\/www\.adasfabrics\.com\.ng\/"/);
  const old = await visit("adas-dom.example.com", "/p/x?y=1");
  assert.equal(old.status, 301);
  assert.equal(old.headers.location, "https://www.adasfabrics.com.ng/p/x?y=1");

  // Pro ends: the own domain sends visitors back to the free address, which works again.
  await db.query("UPDATE sites SET pro_until = now() - interval '1 day' WHERE id = $1", [site.id]);
  const ended = await visit("www.adasfabrics.com.ng", "/");
  assert.equal(ended.status, 302);
  assert.equal(ended.headers.location, "https://adas-dom.example.com/");
  assert.equal((await visit("adas-dom.example.com")).status, 200);

  // Removing it frees the domain at Cloudflare too.
  await db.query("UPDATE sites SET pro_until = now() + interval '30 days' WHERE id = $1", [site.id]);
  const del = await ada("DELETE", `/api/account/sites/${site.id}/domain`);
  assert.equal(del.json().domain, null);
  assert.ok(cf.removed.includes("cf-www.adasfabrics.com.ng"));
  assert.equal((await visit("www.adasfabrics.com.ng")).handled, false);
});

test("stage 4: 6 designs; visitor counts (bots left out); sitemap, robots and the Google code", async () => {
  const { renderSite, TEMPLATES } = await import("../src/lib/sites.js");
  assert.deepEqual(Object.keys(TEMPLATES).sort(), ["beauty", "boutique", "community", "food", "personal", "pro"]);
  for (const t of Object.keys(TEMPLATES)) {
    const sample = await portal.inject({ method: "GET", url: `/api/public/sites/sample/${t}` });
    assert.equal(sample.statusCode, 200);
    assert.ok(sample.body.includes(TEMPLATES[t].listTitle), `${t} sample shows its list`);
  }
  assert.throws(() => renderSite("pro", { name: "Shop", googleVerification: '"><script>' }));
  assert.match(renderSite("pro", { name: "Shop", googleVerification: "abc_DEF-123" }), /<meta name="google-site-verification" content="abc_DEF-123">/);

  const eve = await customer("eve-stats@example.com");
  const site = (await eve("POST", "/api/account/sites", { slug: "eves-stats", template: "beauty", name: "Eve Glow" })).json();
  await eve("PUT", `/api/account/sites/${site.id}`, { template: "beauty", content: { name: "Eve Glow", googleVerification: "eveCode123" } });
  await eve("POST", `/api/account/sites/${site.id}/publish`);
  const host = createSiteHost({ appsBaseDomain: "example.com", portalUrl: "http://portal.test" }, { db });
  const hit = async (path, ua) => {
    const out = { status: 0, body: "", headers: {} };
    await host({ method: "GET", url: path, headers: ua ? { "user-agent": ua } : {}, socket: {} }, { writeHead(c, h = {}) { out.status = c; out.headers = h; }, end(b = "") { out.body = String(b); } }, "eves-stats.example.com");
    return out;
  };
  const chrome = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36";
  assert.match((await hit("/", chrome)).body, /google-site-verification" content="eveCode123"/);
  await hit("/", chrome); await hit("/", chrome);
  await hit("/", "Googlebot/2.1 (+http://www.google.com/bot.html)"); await hit("/", "WhatsApp/2.23"); await hit("/"); // not people
  await hit("/?sent=1", chrome); // the thank-you page after a message isn't a new visit
  await host.flush(); host.close();
  const stats = (await eve("GET", `/api/account/sites/${site.id}/stats`)).json();
  assert.equal(stats.today, 3);
  assert.equal(stats.month, 3);
  assert.equal(stats.days.length, 30);

  const robots = await hit("/robots.txt");
  assert.match(robots.body, /Sitemap: https:\/\/eves-stats\.example\.com\/sitemap\.xml/);
  const map = await hit("/sitemap.xml");
  assert.equal(map.headers["content-type"], "application/xml; charset=utf-8");
  assert.match(map.body, /<loc>https:\/\/eves-stats\.example\.com\/<\/loc>/);
  assert.ok(!map.body.includes("/p/"), "free sites list only the home page");
});
