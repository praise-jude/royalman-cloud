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
  await worker();
  assert.equal((await db.query("SELECT count(*)::int AS n FROM seo_articles WHERE created_at > now() - interval '1 hour'")).rows[0].n, 1, "one a day at 7 a week");
});
