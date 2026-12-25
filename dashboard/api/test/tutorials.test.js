import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { seedCatalog } from "../src/seed.js";
import { syncTutorials } from "../src/lib/tutorials.js";
import { TUTORIALS } from "../src/content/tutorials.js";
import { priceGuard } from "../src/lib/seo-data.js";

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
const get = (url) => portal.inject({ method: "GET", url });

test("tutorials: every one is complete and links only to our own pages", () => {
  const slugs = new Set();
  for (const t of TUTORIALS) {
    assert.ok(t.service && t.slug && t.title && t.description && t.body.length > 800, t.slug);
    assert.match(t.slug, /^[a-z0-9-]+$/);
    assert.ok(!slugs.has(t.slug), `duplicate ${t.slug}`); slugs.add(t.slug);
    assert.ok(t.title.length <= 90 && t.description.length <= 170, `${t.slug}: title or description too long for Google`);
    for (const m of t.body.matchAll(/\]\(([^)]+)\)/g)) assert.match(m[1], /^\//, `${t.slug}: ${m[1]}`);
    assert.ok(!/^ {2,}(?:[-*]|\d+[.)]) /m.test(t.body), `${t.slug}: no lists inside lists (the blog's markdown would restart the numbering)`);
    for (const m of t.body.matchAll(/\]\(\/blog\/([^)#]+)\)/g)) assert.ok(TUTORIALS.some((x) => x.slug === m[1]) || m[1] === "com-vs-comng-which-domain-suits-a-nigerian-business", `${t.slug} links to a missing guide: ${m[1]}`);
  }
});

test("tutorials: published from the code, replace an AI article at the same address, grouped on the blog, never rewritten by the AI", async () => {
  const { db } = admin.ctx;
  // An older AI article already at the .ng address keeps its address and first date, but gets the team's text.
  await db.query("INSERT INTO seo_articles (slug, title, description, body, status, published_at) VALUES ('how-to-register-a-ng-domain-name-in-nigeria', 'Old', 'Old', 'old text', 'published', now() - interval '20 days')");
  // A tutorial for a service that is switched off (needs: the content writer) stays off the blog.
  const live = TUTORIALS.filter((t) => !t.needs);
  assert.ok(live.length < TUTORIALS.length);
  assert.equal(await syncTutorials(db), live.length);
  assert.equal(await syncTutorials(db), 0, "nothing changes when nothing changed");

  const list = (await get("/api/public/blog")).json().articles;
  const tut = list.filter((a) => a.category === "tutorial");
  assert.equal(tut.length, live.length);
  const writer = TUTORIALS.find((t) => t.needs === "content_writer");
  assert.equal((await get(`/api/public/blog/${writer.slug}`)).statusCode, 404);
  // Switched on: it appears; off again: hidden.
  await db.query("INSERT INTO settings (key, value) VALUES ('content_writer', '{\"on_sale\": true, \"monthly\": 10}') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value");
  const shown = [];
  assert.equal(await syncTutorials(db, undefined, shown), 1);
  assert.deepEqual(shown, [writer.slug]);
  assert.equal((await get(`/api/public/blog/${writer.slug}`)).statusCode, 200);
  await db.query("UPDATE settings SET value = '{\"on_sale\": false, \"monthly\": 10}' WHERE key = 'content_writer'");
  assert.equal(await syncTutorials(db), 1);
  assert.equal((await get(`/api/public/blog/${writer.slug}`)).statusCode, 404);
  assert.ok(tut.every((a) => a.service));
  const ng = (await get("/api/public/blog/how-to-register-a-ng-domain-name-in-nigeria")).json();
  assert.equal(ng.category, "tutorial");
  assert.match(ng.title, /step by step/);
  assert.ok(Date.now() - new Date(ng.published_at).getTime() > 19 * 86400000, "keeps its first date (and its place on Google)");
  assert.ok(ng.related.length > 0);
  const domainTuts = TUTORIALS.filter((t) => t.service === ng.service).map((t) => t.slug);
  assert.deepEqual(ng.series.map((x) => x.slug), domainTuts, "the service's tutorials in order, for 1 of N and previous / next");

  // A price that left the price list: flagged for the team, the text is left alone.
  await db.query("UPDATE seo_articles SET body = body || ' Now only ₦9,999.' WHERE slug = 'how-to-use-your-royalman-cloud-wallet'");
  admin.ctx.ai = { json: async () => { throw new Error("the AI must not be asked to rewrite a tutorial"); } };
  const out = await priceGuard(admin.ctx);
  assert.ok(out.flagged.includes("how-to-use-your-royalman-cloud-wallet"));
  assert.ok(!out.refreshed.includes("how-to-use-your-royalman-cloud-wallet"));
  const { rows: [w] } = await db.query("SELECT body, note FROM seo_articles WHERE slug = 'how-to-use-your-royalman-cloud-wallet'");
  assert.match(w.body, /₦9,999/);
  assert.match(w.note, /src\/content\/tutorials\.js/);
  // The next start-up puts the team's text back.
  const changed = [];
  assert.equal(await syncTutorials(db, undefined, changed), 1);
  assert.deepEqual(changed, ["how-to-use-your-royalman-cloud-wallet"], "only the changed tutorial is sent to IndexNow");
});
