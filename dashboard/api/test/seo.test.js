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
  const shut = (await portal.inject({ method: "GET", url: `/api/public/seo-scan/${r.json().id}` })).json();
  assert.equal(shut.status, "done", shut.error);
  assert.equal(shut.locked, true);
  assert.ok(shut.result.issues.length > 0 && shut.result.issues.every((i) => i.locked && !i.title && !i.advice && !i.description));
  assert.doesNotMatch(JSON.stringify(shut), /seo_h1_missing|sitemap|main heading/i, "nothing about the problems leaks");
  const ownerLink = (await staff("GET", "/api/seo")).json().scans.find((x) => x.id === r.json().id).link;
  const s = (await portal.inject({ method: "GET", url: `/api/public/seo-scan/${r.json().id}?key=${new URL(ownerLink).searchParams.get("key")}` })).json();
  assert.equal(s.locked, false);
  assert.equal(s.domain, "www.shop-example.com.ng");
  const codes = s.result.issues.map((i) => i.code);
  for (const c of ["seo_description_missing", "seo_h1_missing", "seo_thin", "seo_title_short", "seo_img_alt", "sitemap_missing"]) assert.ok(codes.includes(c), `${c} in ${codes}`);
  assert.ok(s.score > 0 && s.score < 100);
  assert.equal(s.result.counts.important + s.result.counts.minor + s.result.counts.critical, s.result.issues.length);
  assert.equal((await portal.inject({ method: "POST", url: "/api/public/seo-scan", payload: { url: "shop-example.com.ng" } })).statusCode, 202);
  assert.equal((await portal.inject({ method: "POST", url: "/api/public/seo-scan", payload: { url: "www.shop-example.com.ng" } })).json().id, r.json().id, "same site within 30 minutes: the same result");

  const sent = await portal.inject({ method: "POST", url: `/api/public/seo-scan/${r.json().id}/lead`, payload: { name: "Funke", email: "funke@example.com", phone: "0803" } });
  assert.equal(sent.statusCode, 200);
  // Leaving details opens what each problem is, but not how to fix it.
  const det = (await portal.inject({ method: "GET", url: `/api/public/seo-scan/${r.json().id}?key=${sent.json().key}` })).json();
  assert.equal(det.access, "details");
  assert.equal(det.locked, false);
  assert.ok(det.result.issues.length > 0 && det.result.issues.every((i) => i.title && i.advice === null), "titles without advice");
  const again = await portal.inject({ method: "POST", url: `/api/public/seo-scan/${r.json().id}/lead`, payload: { name: "Bisi", email: "bisi@example.com" } });
  assert.equal(again.json().key, sent.json().key, "a second visitor gets the problems opened too");
  assert.equal((await portal.ctx.db.query("SELECT email FROM seo_scans WHERE id = $1", [r.json().id])).rows[0].email, "funke@example.com", "the first details are kept");
  assert.equal((await portal.ctx.db.query("SELECT count(*)::int AS n FROM notifications WHERE kind = 'seo_lead' AND body LIKE '%shop-example%'")).rows[0].n, 1, "the team is told once");
  assert.equal((await portal.inject({ method: "GET", url: `/api/public/seo-scan/${r.json().id}?key=wrong` })).json().access, "locked");
  const g = (await staff("GET", "/api/seo")).json();
  const lead = g.scans.find((x) => x.email === "funke@example.com");
  assert.equal(lead.domain, "www.shop-example.com.ng");
  assert.equal(g.scans[0].id, lead.id, "uncontacted leads first");

  // A website scanned again is still one line; deleting it removes every free scan of it.
  await portal.ctx.db.query("INSERT INTO seo_scans (domain, ip_hash, status, score) VALUES ('twice.example', 'v1', 'done', 50), ('twice.example', 'v2', 'done', 60), ('mine.example', 'v3', 'done', 70), ('mine.example', 'owner', 'done', 70)");
  const list = async () => (await staff("GET", "/api/seo")).json().scans;
  const twice = (await list()).filter((x) => x.domain === "twice.example");
  assert.equal(twice.length, 1);
  assert.equal((await list()).filter((x) => x.domain === "mine.example").length, 0, "the owner's own scans aren't listed again");
  assert.equal((await staff("DELETE", `/api/seo/scans/${twice[0].id}`)).statusCode, 200);
  assert.equal((await list()).filter((x) => x.domain === "twice.example").length, 0);
  assert.equal((await staff("DELETE", `/api/seo/scans/${twice[0].id}`)).statusCode, 404);
  await portal.ctx.db.query("DELETE FROM seo_scans WHERE domain = 'mine.example'");

  // The pay button appears once the package is on sale; paying for this website's SEO opens the report.
  const view = async () => (await portal.inject({ method: "GET", url: `/api/public/seo-scan/${r.json().id}?key=wrong` })).json();
  await portal.ctx.db.query("UPDATE service_packages SET active = true WHERE id = 'seo-setup'");
  assert.deepEqual({ locked: (await view()).locked, price: (await view()).fix.price }, { locked: true, price: 6000000 });
  const { rows: [buyer] } = await portal.ctx.db.query("INSERT INTO customers (email, name, password_hash) VALUES ('buyer@example.com', 'Buyer', 'x') RETURNING id");
  const { rows: [order] } = await portal.ctx.db.query("INSERT INTO service_requests (customer_id, package_id, domain_name) VALUES ($1, 'seo-setup', 'shop-example.com.ng') RETURNING id", [buyer.id]);
  assert.equal((await view()).locked, false);
  assert.ok((await view()).result.issues[0].title);
  await portal.ctx.db.query("DELETE FROM service_requests WHERE id = $1", [order.id]);
  await portal.ctx.db.query("UPDATE service_packages SET active = false WHERE id = 'seo-setup'");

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

test("SEO clients: a paid order becomes a client; daily check, drafts from the client's facts only, monthly report; lapsed plans pause", async () => {
  const { db } = admin.ctx;
  const { createSeoClientWorker, pricesIn, syncClients } = await import("../src/lib/seo-clients.js");
  assert.deepEqual([...pricesIn("Cakes from ₦15,000, small chops N5k")].sort(), [15000, 5000]);
  const pkgs = (await db.query("SELECT id, billing, active FROM service_packages WHERE id LIKE 'seo-%' ORDER BY id")).rows;
  assert.deepEqual(pkgs, [{ id: "seo-monthly", billing: "monthly", active: false }, { id: "seo-setup", billing: "once", active: false }], "created switched off");

  const { rows: [c] } = await db.query("INSERT INTO customers (email, name) VALUES ('bakery@example.com', 'Ada Bakes') RETURNING id");
  const { rows: [r] } = await db.query(`INSERT INTO service_requests (customer_id, package_id, domain_name, details, renews_at, status) VALUES ($1, 'seo-monthly', 'adabakes.com.ng', $2, now() + interval '1 month', 'in_progress') RETURNING id`,
    [c.id, JSON.stringify({ business: "Ada Bakes", about: "Birthday and wedding cakes in Ikeja, Lagos. Cakes from ₦15,000. Delivery across Lagos. Order on WhatsApp 0803 000 0000." })]);
  const page = `<html lang="en"><head><title>Ada Bakes — cakes in Ikeja</title><meta name="description" content="Birthday and wedding cakes in Ikeja, Lagos, delivered across Lagos. Order on WhatsApp today."></head><body><h1>Cakes</h1><p>${"Fresh cakes baked to order in Ikeja for birthdays and weddings. ".repeat(30)}</p></body></html>`;
  const sent = [];
  admin.ctx.seoClientNet = {
    dns: { resolve4: async () => ["93.184.216.34"], resolve6: async () => [], resolveCname: async () => [] },
    tls: async () => ({ validTo: new Date(Date.now() + 60 * 86400_000).toISOString(), issuer: "x", error: null }),
    weigh: async () => ({ grade: "A", bytes: 300000, seconds: 2 }),
    fetch: async (url) => {
      const u = new URL(url);
      const h = new Headers({ "content-type": "text/html", "strict-transport-security": "x", "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "x" });
      if (u.pathname === "/sitemap.xml") return { status: 200, headers: h, text: async () => "<urlset><url><loc>https://adabakes.com.ng/</loc></url></urlset>" };
      if (u.pathname === "/indexnow-key.txt") return { status: 200, headers: h, text: async () => (await db.query("SELECT value->>'key' AS k FROM settings WHERE key = 'seo_engine'")).rows[0].k };
      if (u.pathname === "/robots.txt") return { status: 200, headers: h, text: async () => "User-agent: *\nAllow: /\nSitemap: https://adabakes.com.ng/sitemap.xml" };
      return { status: u.pathname === "/" ? 200 : 404, headers: h, text: async () => (u.pathname === "/" ? page : "") };
    },
  };
  admin.ctx.seoFetch = async (url, opts) => { sent.push(JSON.parse(opts.body)); return { status: 202 }; };
  const before = admin.ctx.seoAi;
  admin.ctx.seoAi = { provider: "test", async json(system, user) {
    calls.push(user);
    return { topic: "how much is a birthday cake in lagos", title: "How much is a birthday cake in Lagos?", description: "What a birthday cake costs in Ikeja, Lagos, what changes the price, and how to order one for delivery across Lagos from Ada Bakes.",
      body: `Birthday cakes at Ada Bakes start from ₦15,000, and some bakers charge ₦9,000. [Order](https://adabakes.com.ng) today.\n\n${"Bigger cakes and more layers cost more, so plan ahead for the date. ".repeat(40)}`, faq: [{ q: "Do you deliver?", a: "Yes, across Lagos." }] };
  } };

  await createSeoClientWorker(admin.ctx)();
  const { rows: [cl] } = await db.query("SELECT * FROM seo_clients WHERE request_id = $1", [r.id]);
  assert.equal(cl.url, "https://adabakes.com.ng");
  assert.equal(cl.plan, "monthly");
  assert.ok(cl.score >= 80, `score ${cl.score}`);
  assert.equal(cl.first_score, cl.score);
  assert.equal(cl.last_check.pages, 1);
  assert.ok(cl.last_ping_at, "sent to IndexNow: the client's site serves our key");
  assert.equal(sent.at(-1).host, "adabakes.com.ng");

  const { rows: arts } = await db.query("SELECT * FROM seo_articles WHERE client_id = $1", [cl.id]);
  assert.equal(arts.length, 1);
  assert.equal(arts[0].status, "draft", "the owner approves every client article");
  assert.match(arts[0].note, /₦9,000/, "a price not in the client's facts is flagged");
  assert.ok(!arts[0].body.includes("]("), "no links");
  assert.match(calls.at(-1), /Cakes from ₦15,000/);
  assert.equal((await portal.inject({ method: "GET", url: `/api/public/blog/${arts[0].slug}` })).statusCode, 404, "never on our own blog");
  await staff("PATCH", `/api/seo/articles/${arts[0].id}`, { status: "published" });
  assert.equal((await portal.inject({ method: "GET", url: `/api/public/blog/${arts[0].slug}` })).statusCode, 404, "approved, still not on our blog");

  const g = (await staff("GET", "/api/seo")).json();
  const mine = g.clients.find((x) => x.id === cl.id);
  assert.equal(mine.articles.length, 1);
  assert.ok(!g.articles.some((a) => a.id === arts[0].id), "not in our own list");

  const rep = await staff("POST", `/api/seo/clients/${cl.id}/report`);
  assert.equal(rep.statusCode, 200, rep.body);
  assert.match(rep.json().body, /Website score: \d+\/100/);
  assert.match(rep.json().body, /New articles for your website this month: 1/);
  const { rows: [nt] } = await db.query("SELECT subject FROM notifications WHERE customer_id = $1 AND kind = 'seo_report'", [c.id]);
  assert.equal(nt.subject, "Your SEO report for adabakes.com.ng");

  // Owner adds a client by hand; bad address refused; same site twice refused.
  assert.equal((await staff("POST", "/api/seo/clients", { name: "X", url: "not a site" })).statusCode, 400);
  assert.equal((await staff("POST", "/api/seo/clients", { name: "Shop", url: "shop2.example.com", plan: "setup" })).statusCode, 200);
  assert.equal((await staff("POST", "/api/seo/clients", { name: "Shop", url: "https://SHOP2.example.com/" })).statusCode, 409);
  const w = await staff("POST", `/api/seo/clients/${(await db.query("SELECT id FROM seo_clients WHERE url = 'https://shop2.example.com'")).rows[0].id}/write`, {});
  assert.equal(w.statusCode, 400, "no facts, no article");

  // The month runs out: a reminder 5 days before, paused 7 days after, back on when renewed.
  await db.query("UPDATE service_requests SET renews_at = now() + interval '3 days' WHERE id = $1", [r.id]);
  await createSeoClientWorker(admin.ctx)();
  assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE customer_id = $1 AND kind = 'service_renewal'", [c.id])).rows[0].n, 1);
  await db.query("UPDATE service_requests SET renews_at = now() - interval '8 days' WHERE id = $1", [r.id]);
  await syncClients(admin.ctx);
  assert.equal((await db.query("SELECT status FROM seo_clients WHERE id = $1", [cl.id])).rows[0].status, "paused");
  await db.query("UPDATE service_requests SET renews_at = now() + interval '20 days' WHERE id = $1", [r.id]);
  await syncClients(admin.ctx);
  assert.equal((await db.query("SELECT status FROM seo_clients WHERE id = $1", [cl.id])).rows[0].status, "active");
  admin.ctx.seoAi = before;
});

test("SEO upgrade: crawler visits counted (only from this server); Google + Bing search data; phrases near page 1 become phrases to write; price guard rewrites old prices", async () => {
  const { db } = admin.ctx;
  const crypto = await import("node:crypto");
  const { botOf, priceGuard, syncSearchData } = await import("../src/lib/seo-data.js");
  assert.equal(botOf("Mozilla/5.0 (compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)")[1], "OAI-SearchBot");
  assert.equal(botOf("Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)")[1], "Bingbot");
  assert.equal(botOf("Mozilla/5.0 (Windows NT 10.0) Chrome/120"), null);

  const ua = "Mozilla/5.0 (Linux; Android 6.0.1) Chrome/120 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
  assert.equal((await portal.inject({ method: "POST", url: "/api/internal/crawl", payload: { ua, path: "/domains" } })).json().bot, "Googlebot");
  await portal.inject({ method: "POST", url: "/api/internal/crawl", payload: { ua, path: "/hosting" } });
  assert.equal((await portal.inject({ method: "POST", url: "/api/internal/crawl", headers: { "cf-connecting-ip": "1.2.3.4" }, payload: { ua, path: "/x" } })).statusCode, 403, "not from the internet");
  assert.equal((await portal.inject({ method: "POST", url: "/api/internal/crawl", payload: { ua: "Mozilla/5.0 Chrome", path: "/" } })).json().bot, null, "people aren't counted");

  // Google (service account) and Bing (API key), both faked.
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  admin.ctx.seoGoogleKey = { client_email: "seo@proj.iam.gserviceaccount.com", private_key: privateKey };
  admin.ctx.cfg.seoData = { bingKey: "bk" };
  const prevFetch = admin.ctx.seoFetch, seen = [];
  admin.ctx.seoFetch = async (url, opts = {}) => {
    seen.push(`${opts.method ?? "GET"} ${url.split("?")[0]}`);
    if (url === "https://oauth2.googleapis.com/token") { assert.match(String(opts.body), /assertion=/); return Response.json({ access_token: "gtok" }); }
    if (url.endsWith("/webmasters/v3/sites")) return Response.json({ siteEntry: [{ siteUrl: "sc-domain:portal.test", permissionLevel: "siteFullUser" }] });
    if (url.includes("/sitemaps/")) return new Response(null, { status: 204 });
    if (url.includes("searchAnalytics")) return Response.json({ rows: [
      { keys: ["cheap hosting in nigeria", "http://portal.test/hosting"], clicks: 3, impressions: 120, position: 11.2 },
      { keys: ["cheap hosting in nigeria", "http://portal.test/"], clicks: 0, impressions: 30, position: 15 },
      { keys: ["royalman cloud", "http://portal.test/"], clicks: 40, impressions: 60, position: 1.1 },
      { keys: ["how to register com.ng domain", "http://portal.test/domains"], clicks: 1, impressions: 5, position: 8 } ] });
    if (url.includes("GetUserSites")) return Response.json({ d: [{ Url: "http://portal.test/", IsVerified: true, AuthenticationCode: "ABC" }, { Url: "https://www.shop.example.com/", IsVerified: true }] });
    if (url.includes("VerifySite")) return Response.json({ d: false });
    if (url.includes("AddSite")) return Response.json({ d: null });
    if (url.includes("GetQueryStats")) return Response.json({ d: [{ Query: "web hosting lagos", Clicks: 2, Impressions: 40, AvgImpressionPosition: 9, Date: `/Date(${Date.now() - 86_400_000})/` }] });
    return new Response("not found", { status: 404 });
  };
  const r = await syncSearchData(admin.ctx);
  assert.equal(r.google.connected, true, JSON.stringify(r)); assert.equal(r.bing.connected, true, JSON.stringify(r));
  assert.equal(r.sites["https://shop.example.com"].bing.connected, true, "the owner's other website, matched with or without www");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM seo_search WHERE site = 'https://shop.example.com' AND engine = 'bing'")).rows[0].n, 1);
  assert.ok(seen.includes("PUT https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aportal.test/sitemaps/http%3A%2F%2Fportal.test%2Fsitemap.xml"), "sitemap sent to Google");
  const { rows: [g] } = await db.query("SELECT * FROM seo_search WHERE engine = 'google' AND query = 'cheap hosting in nigeria'");
  assert.equal(g.impressions, 150); assert.equal(g.page, "/hosting"); assert.equal(Number(g.position), 11.96);
  assert.equal(r.added, 2, "two phrases near page 1 (own name and too-rare ones left out)");
  const { rows: kws } = await db.query("SELECT keyword, page FROM seo_keywords WHERE source = 'search' ORDER BY keyword");
  assert.deepEqual(kws.map((k) => k.keyword), ["cheap hosting in nigeria", "web hosting lagos"]);
  assert.equal(kws[0].page, "/hosting");
  const view = (await staff("GET", "/api/seo")).json();
  assert.ok(view.crawls.some((c) => c.bot === "Googlebot" && c.hits === 2));
  assert.ok(view.engines.length >= 10);
  assert.equal(view.search.close[0].query, "cheap hosting in nigeria");

  // Price guard: an old price in a live guide is rewritten; a price the owner accepted by hand is left alone.
  admin.ctx.seoFetch = async () => ({ status: 202 });
  const { rows: [old] } = await db.query(`INSERT INTO seo_articles (slug, keyword, title, description, body, status, published_at) VALUES ('old-price', 'how much is hosting', 'How much is hosting in Nigeria?',
    'What hosting costs in Nigeria and what you get for the money at Royalman Cloud, with prices.', $1, 'published', now()) RETURNING id`, [`Hosting costs ₦3,333 a month. ${"More text about hosting. ".repeat(80)}`]);
  await db.query(`INSERT INTO seo_articles (slug, keyword, title, description, body, status, published_at, accepted_prices) VALUES ('owner-ok', 'x', 'Owner checked this one', 'A guide the owner edited and published by hand, prices and all, so leave it.', 'It costs ₦4,444.', 'published', now(), '{"₦4,444"}')`);
  const pg = await priceGuard(admin.ctx);
  assert.deepEqual(pg.refreshed, ["old-price"]); assert.deepEqual(pg.flagged, []);
  const { rows: [now] } = await db.query("SELECT body FROM seo_articles WHERE id = $1", [old.id]);
  assert.ok(!now.body.includes("₦3,333"));
  admin.ctx.seoFetch = prevFetch; delete admin.ctx.seoGoogleKey;
});

test("SEO upgrade 2: titles shown on page 1 but rarely clicked are rewritten; weekly report", async () => {
  const { db } = admin.ctx;
  const { tuneTitles, weeklyReport } = await import("../src/lib/seo-data.js");
  await db.query(`INSERT INTO seo_articles (slug, keyword, title, description, body, status, published_at) VALUES ('dull-title', 'domain', 'Domains', 'A guide about domains for Nigerian businesses that explains the basics well enough.', 'x', 'published', now())`);
  await db.query("INSERT INTO seo_search (engine, query, clicks, impressions, position, page) VALUES ('google', 'how to buy a domain in nigeria', 0, 300, 6.5, '/blog/dull-title'), ('google', 'rarely seen', 0, 20, 3, '/blog/old-price')");
  const prev = admin.ctx.seoAi, prevFetch = admin.ctx.seoFetch;
  admin.ctx.seoFetch = async () => ({ status: 202 });
  admin.ctx.seoAi = { provider: "test", async json(system, user) { assert.match(user, /how to buy a domain in nigeria/); return { title: "How to Buy a Domain in Nigeria (Step by Step)", description: "Buy a .ng or .com domain for your Nigerian business in minutes: what to choose, what to check and how to pay in naira." }; } };
  const done = await tuneTitles(admin.ctx);
  assert.deepEqual(done.map((d) => d.slug), ["dull-title"]);
  const { rows: [a] } = await db.query("SELECT title, old_title, title_tuned_at FROM seo_articles WHERE slug = 'dull-title'");
  assert.equal(a.title, "How to Buy a Domain in Nigeria (Step by Step)"); assert.equal(a.old_title, "Domains"); assert.ok(a.title_tuned_at);
  assert.deepEqual(await tuneTitles(admin.ctx), [], "once a month");
  admin.ctx.seoAi = prev; admin.ctx.seoFetch = prevFetch;
  const sentTexts = [];
  const prevAuto = admin.ctx.automation;
  admin.ctx.automation = { ...prevAuto, notify: async (t) => { sentTexts.push(t); } };
  const text = await weeklyReport(admin.ctx);
  admin.ctx.automation = prevAuto;
  assert.equal(sentTexts.length, 1);
  assert.match(text, /SEO weekly report/); assert.match(text, /Googlebot/); assert.match(text, /Google \(28 days\)/); assert.match(text, /Closest to page 1/);
  const r = await staff("POST", "/api/seo/report");
  assert.equal(r.statusCode, 200);
});

test("SEO autopilot: only pages that are new or changed are sent, once", async () => {
  const { createSeoFreshPinger, saveSeoSettings } = await import("../src/lib/seo-engine.js");
  const ctx = admin.ctx, sent = [], before = ctx.seoFetch;
  ctx.seoFetch = async (_url, o) => { sent.push(JSON.parse(o.body).urlList); return { status: 200 }; };
  const cfg = { ...ctx.cfg, portalUrl: "https://royalmancloud.com" };
  const run = createSeoFreshPinger({ ...ctx, cfg, db: ctx.db, seoFetch: ctx.seoFetch });
  await saveSeoSettings(ctx.db, { on: true });
  await ctx.db.query("DELETE FROM settings WHERE key = 'seo_fresh'");
  await run(); await run();
  assert.equal(sent.length, 0, "nothing new");
  const { rows: [a] } = await ctx.db.query("UPDATE seo_articles SET status = 'published', published_at = now(), updated_at = now() WHERE id = (SELECT id FROM seo_articles WHERE client_id IS NULL LIMIT 1) RETURNING slug");
  await run(); await run();
  assert.equal(sent.length, 1, "sent once");
  assert.ok(sent[0].includes(`https://royalmancloud.com/blog/${a.slug}`));
  ctx.seoFetch = before;
});

test("new service pages go to IndexNow once, at start-up", async () => {
  const { sendNewPages, PAGES } = await import("../src/lib/seo-engine.js");
  const db = admin.ctx.db;
  await db.query("DELETE FROM settings WHERE key = 'seo_pages_sent'");
  const sent = [];
  let status = 500;
  const ctx = { ...admin.ctx, cfg: { ...admin.ctx.cfg, portalUrl: "https://royalmancloud.com" }, seoFetch: async (url, opts) => { sent.push(JSON.parse(opts.body).urlList); return { status }; } };
  assert.ok(PAGES.some(([p]) => p === "/shop-assistant") && PAGES.some(([p]) => p === "/content-writer") && PAGES.some(([p]) => p === "/website-report"));
  assert.equal((await sendNewPages(ctx)).sent, 0, "IndexNow failed: try again next start");
  status = 202;
  assert.equal((await sendNewPages(ctx)).sent, PAGES.length);
  assert.ok(sent[1].includes("https://royalmancloud.com/content-writer"));
  assert.equal((await sendNewPages(ctx)).sent, 0, "only once");
  await db.query("UPDATE settings SET value = jsonb_set(value, '{paths}', (value->'paths') - '/shop-assistant') WHERE key = 'seo_pages_sent'");
  assert.equal((await sendNewPages(ctx)).sent, 1);
  assert.deepEqual(sent.at(-1), ["https://royalmancloud.com/shop-assistant"]);
});

test("Google index watch: every sitemap page is asked of Google; pages not in Google are listed with what helps; rechecked on a schedule", async () => {
  const crypto = await import("node:crypto");
  const { indexWatch } = await import("../src/lib/seo-data.js");
  const ctx = admin.ctx, prevFetch = ctx.seoFetch, prevUrl = ctx.cfg.portalUrl;
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  ctx.seoGoogleKey = { client_email: "seo@proj.iam.gserviceaccount.com", private_key: privateKey };
  ctx.cfg.portalUrl = "https://portal.test";
  await ctx.db.query("DELETE FROM settings WHERE key = 'seo_index'");
  const asked = [];
  const state = { "https://portal.test/": "Submitted and indexed", "https://portal.test/hosting": "Submitted and indexed", "https://portal.test/marketplace": "Discovered - currently not indexed" };
  ctx.seoFetch = async (url, opts = {}) => {
    if (url === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "gtok" });
    if (url.endsWith("/webmasters/v3/sites")) return Response.json({ siteEntry: [{ siteUrl: "sc-domain:portal.test", permissionLevel: "siteFullUser" }] });
    if (url === "https://portal.test/sitemap.xml") return new Response(`<urlset>${Object.keys(state).map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>`);
    if (url.includes("urlInspection")) {
      const b = JSON.parse(opts.body); asked.push(b.inspectionUrl); assert.equal(b.siteUrl, "sc-domain:portal.test");
      const s = state[b.inspectionUrl];
      return Response.json({ inspectionResult: { indexStatusResult: { verdict: s.startsWith("Submitted and indexed") ? "PASS" : "NEUTRAL", coverageState: s } } });
    }
    return new Response("not found", { status: 404 });
  };
  const r = (await staff("POST", "/api/seo/index/check")).json();
  assert.equal(r.total, 3); assert.equal(r.indexed, 2); assert.equal(r.asked, 3);
  const view = (await staff("GET", "/api/seo")).json().index;
  assert.equal(view.indexed, 2); assert.equal(view.missing.length, 1);
  assert.equal(view.missing[0].url, "https://portal.test/marketplace"); assert.match(view.missing[0].why, /\w/, "says what helps");

  // Next day: nothing due (not-indexed pages every 2 days, indexed every 14).
  asked.length = 0;
  const day = 86_400_000;
  assert.equal((await indexWatch(ctx, { now: Date.now() + day })).asked, 0);
  // Three days on: only the missing page is asked again, and now it's in.
  state["https://portal.test/marketplace"] = "Submitted and indexed";
  const r3 = await indexWatch(ctx, { now: Date.now() + 3 * day });
  assert.deepEqual(asked, ["https://portal.test/marketplace"]); assert.equal(r3.indexed, 3);
  // A page that leaves the sitemap leaves the list.
  delete state["https://portal.test/hosting"];
  assert.equal((await indexWatch(ctx, { now: Date.now() + 3 * day })).total, 2);
  ctx.seoFetch = prevFetch; ctx.cfg.portalUrl = prevUrl; delete ctx.seoGoogleKey;
});
