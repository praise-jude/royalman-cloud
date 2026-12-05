import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { checkPage, cleanLinks, createSeoWorker, unknownPrices } from "../src/lib/seo-engine.js";
import { seedCatalog } from "../src/seed.js";

let admin, portal, staff;
const calls = [];
const BODY = (extra = "") => `Registering a .ng domain takes a few minutes online. You need your details and a way to pay.\n\n## Steps\n\n1. Search for the name.\n2. Pay.\n\nYou can [register your .ng domain](/domains) at Royalman Cloud, or read [this](https://evil.example.com/x) and [our prices](/domains/pricing/?x=1). ${extra}\n\n${"More helpful detail about choosing a good name for your business. ".repeat(40)}`;
let next = BODY();
let n = 0;

before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test" });
  admin = app;
  await seedCatalog(admin.ctx.db);
  admin.ctx.seoAi = { provider: "test", async json(system, user) {
    calls.push(user);
    if (system.includes("search phrases")) return { keywords: [{ keyword: "How to pick a domain name", page: "/domains" }, { keyword: "bad page phrase", page: "/nowhere" }] };
    return { title: "How to register a .ng domain name in Nigeria", description: "A simple step-by-step guide to registering a .ng domain name for your Nigerian business, and what it costs to keep it.", body: next,
      faq: [{ q: "How long does it take?", a: "Usually a few minutes. See [domains](/domains)." }] };
  } };
  admin.ctx.seoFetch = async (url) => ({ status: 200, text: async () => `<html><head><title>Page ${++n}</title><meta name="description" content="A description that is long enough for search results to show it well."></head><body><h1>x</h1></body></html>` });
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

test("SEO helpers: prices not on the list are caught; only our own links stay; page check", () => {
  const prices = new Set([20400, 16000]);
  assert.deepEqual(unknownPrices("Costs ₦20,400 a year, renew NGN 16,000. Others charge ₦5,000 or N12,500. IN 2,000 is not money.", prices), ["₦5,000", "N12,500"]);
  assert.equal(cleanLinks("[a](/domains) [b](https://other.com/x) [c](https://royalmancloud.com/ssl/) [d](/secret)", "https://royalmancloud.com"), "[a](/domains) b [c](/ssl) d");
  assert.deepEqual(checkPage(200, "<title>Hi there</title><h1>a</h1><h1>b</h1>").issues, ["no description", "2 main headings (h1); one is best"]);
  assert.deepEqual(checkPage(404, "").issues, ["answers 404"]);
});

test("SEO engine: owner only; writes an article from real prices, publishes it on the blog; a wrong price keeps it as a draft", async () => {
  const dev = await login(admin, "tobi@royalman.ng");
  assert.equal((await dev("GET", "/api/seo")).statusCode, 403, "owner only");

  const g = (await staff("GET", "/api/seo")).json();
  assert.equal(g.settings.on, false);
  assert.ok(g.kpis.waiting >= 20, "starter phrases");

  const w = await staff("POST", "/api/seo/write", { keyword: "how to register a .ng domain name" });
  assert.equal(w.statusCode, 200, w.body);
  assert.equal(w.json().status, "published");
  assert.match(calls.at(-1), /\.ng ₦[\d,]+ \/ ₦[\d,]+/, "the AI is given today's domain prices");

  const list = (await portal.inject({ method: "GET", url: "/api/public/blog" })).json();
  assert.equal(list.articles.length, 1);
  const a = (await portal.inject({ method: "GET", url: `/api/public/blog/${w.json().slug}` })).json();
  assert.equal(a.title, "How to register a .ng domain name in Nigeria");
  assert.ok(a.body.includes("[register your .ng domain](/domains)"));
  assert.ok(a.body.includes("read this and") && a.body.includes("[our prices](/domains/pricing)"), "outside links become plain text");
  assert.equal(a.faq.length, 1);

  next = BODY("It costs only ₦999 a year.");
  const d = (await staff("POST", "/api/seo/write", { keyword: "cheap domains" })).json();
  assert.equal(d.status, "draft");
  assert.match(d.note, /₦999/);
  assert.equal((await portal.inject({ method: "GET", url: `/api/public/blog/${d.slug}` })).statusCode, 404, "drafts aren't public");
  assert.notEqual(d.slug, w.json().slug);
  assert.equal((await staff("PATCH", `/api/seo/articles/${d.id}`, { body: BODY("Fixed."), status: "published" })).statusCode, 200);
  assert.equal((await portal.inject({ method: "GET", url: `/api/public/blog/${d.slug}` })).statusCode, 200);

  const llms = await portal.inject({ method: "GET", url: "/api/public/llms.txt" });
  assert.match(llms.headers["content-type"], /text\/plain/);
  assert.match(llms.body, /# Royalman Cloud/);
  assert.match(llms.body, /## Guides/);
  const key = (await portal.inject({ method: "GET", url: "/api/public/indexnow-key" })).body;
  assert.match(key, /^[0-9a-f]{32}$/);
});

test("SEO engine runs by itself when switched on: checks the pages, tops up phrases, writes on schedule", async () => {
  const { db } = admin.ctx;
  const worker = createSeoWorker(admin.ctx);
  await db.query("UPDATE seo_keywords SET status = 'written'");
  await worker();
  assert.equal((await db.query("SELECT count(*)::int AS n FROM seo_articles")).rows[0].n, 2, "off: nothing happens");

  assert.equal((await staff("PUT", "/api/seo/settings", { on: true, perWeek: 7 })).statusCode, 200);
  await db.query("UPDATE seo_articles SET created_at = now() - interval '8 days'");
  next = BODY();
  await worker();
  const added = (await db.query("SELECT keyword, page FROM seo_keywords WHERE source = 'ai' ORDER BY keyword")).rows;
  assert.deepEqual(added, [{ keyword: "bad page phrase", page: null }, { keyword: "how to pick a domain name", page: "/domains" }]);
  const { rows } = await db.query("SELECT keyword, status FROM seo_articles WHERE created_at > now() - interval '1 hour'");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "published");
  const g = (await staff("GET", "/api/seo")).json();
  assert.ok(g.audit.pages.length > 20 && g.audit.pages.every((p) => p.issues.length === 0), JSON.stringify(g.audit.pages[0]));
  assert.equal(g.sites.length, 3, "the owner's other websites");
  assert.ok(g.sites.every((x) => x.check && x.check.pages.length === 1 && x.check.keyOk === false), JSON.stringify(g.sites[0]));
  await worker();
  assert.equal((await db.query("SELECT count(*)::int AS n FROM seo_articles WHERE created_at > now() - interval '1 hour'")).rows[0].n, 1, "one a day at 7 a week");
  const put = await staff("PUT", "/api/seo/sites", { sites: [{ name: "Shop", url: "https://shop.example.com/" }] });
  assert.equal(put.statusCode, 200);
  assert.equal((await staff("PUT", "/api/seo/sites", { sites: [{ name: "Bad", url: "http://plain.example.com" }] })).statusCode, 400);
  const chk = (await staff("POST", "/api/seo/sites/check", {})).json();
  assert.deepEqual(Object.keys(chk), ["https://shop.example.com"]);
});

test("free SEO scan: score out of 100 with Critical / Important / Minor; never reaches private addresses; visitor details become a lead", async () => {
  const { publicNet, googleChecks } = await import("../src/lib/seo-scan.js");
  const page = `<html><head><title>Hi</title></head><body><img src="/a.png"><img src="/b.png"><img src="/c.png"><p>Welcome to our shop.</p></body></html>`;
  const headers = (h) => new Headers({ "content-type": "text/html", ...h });
  const fakeNet = {
    dns: { resolve4: async () => ["93.184.216.34"], resolve6: async () => [], resolveCname: async () => [] },
    tls: async () => ({ validTo: new Date(Date.now() + 60 * 86400_000).toISOString(), issuer: "Let's Encrypt", error: null }),
    weigh: async () => ({ grade: "A", bytes: 300000, seconds: 2 }),
    fetch: async (url) => {
      const u = new URL(url);
      if (u.pathname === "/") return { status: 200, headers: headers({ "strict-transport-security": "x", "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "x" }), text: async () => page };
      if (u.pathname === "/robots.txt") return { status: 200, headers: headers({ "content-type": "text/plain" }), text: async () => "User-agent: *\nAllow: /" };
      return { status: u.pathname.endsWith(".png") ? 200 : 404, headers: headers({ "content-type": "image/png" }), text: async () => "" };
    },
  };
  portal.ctx.seoScanNet = fakeNet;

  assert.equal((await portal.inject({ method: "POST", url: "/api/public/seo-scan", payload: { url: "not a website" } })).statusCode, 400);
  const r = await portal.inject({ method: "POST", url: "/api/public/seo-scan", payload: { url: "https://www.Shop-Example.com.ng/about" } });
  assert.equal(r.statusCode, 202, r.body);
  await portal.ctx.seoScanJob;
  const s = (await portal.inject({ method: "GET", url: `/api/public/seo-scan/${r.json().id}` })).json();
  assert.equal(s.status, "done", s.error);
  assert.equal(s.domain, "www.shop-example.com.ng");
  const codes = s.result.issues.map((i) => i.code);
  for (const c of ["seo_description_missing", "seo_h1_missing", "seo_thin", "seo_title_short", "seo_img_alt", "sitemap_missing"]) assert.ok(codes.includes(c), `${c} in ${codes}`);
  assert.ok(s.score > 0 && s.score < 100);
  assert.equal(s.result.counts.important + s.result.counts.minor + s.result.counts.critical, s.result.issues.length);
  assert.equal((await portal.inject({ method: "POST", url: "/api/public/seo-scan", payload: { url: "shop-example.com.ng" } })).statusCode, 202);
  assert.equal((await portal.inject({ method: "POST", url: "/api/public/seo-scan", payload: { url: "www.shop-example.com.ng" } })).json().id, r.json().id, "same site within 30 minutes: the same result");

  assert.equal((await portal.inject({ method: "POST", url: `/api/public/seo-scan/${r.json().id}/lead`, payload: { name: "Funke", email: "funke@example.com", phone: "0803" } })).statusCode, 200);
  assert.equal((await portal.inject({ method: "POST", url: `/api/public/seo-scan/${r.json().id}/lead`, payload: { name: "Funke", email: "funke@example.com" } })).statusCode, 404, "once");
  const g = (await staff("GET", "/api/seo")).json();
  const lead = g.scans.find((x) => x.email === "funke@example.com");
  assert.equal(lead.domain, "www.shop-example.com.ng");
  assert.equal(g.scans[0].id, lead.id, "uncontacted leads first");

  // Redirects or links to private addresses are refused, hop by hop.
  const hits = [];
  const net = publicNet({ fetch: async (url) => { hits.push(url); return { status: 302, headers: new Headers({ location: "http://127.0.0.1:8080/api/x" }) }; } }, async (h) => [{ address: h === "evil.example" ? "93.184.216.34" : "10.0.0.5" }]);
  await assert.rejects(net.fetch("https://evil.example/"), /blocked address/);
  assert.deepEqual(hits, ["https://evil.example/"]);
  await assert.rejects(net.fetch("https://internal.example/"), /blocked address/);
  await assert.rejects(net.fetch("http://169.254.169.254/latest"), /blocked address/);
  assert.ok(!googleChecks('<img src="a" alt=""><img src="b" alt=""><img src="c" alt="">').some((i) => i.code === "seo_img_alt"), "decorative pictures are fine");
  assert.deepEqual(googleChecks('<html lang="en"><head><meta name="robots" content="noindex"></head></html>').map((i) => i.code).slice(0, 1), ["seo_noindex"]);
});
