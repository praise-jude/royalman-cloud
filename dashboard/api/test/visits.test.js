import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { cleanPath } from "../src/portal/visits.js";

let admin, portal, staff;
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test" });
  admin = app;
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

const CHROME = "Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile";
const beat = (ip, payload, ua = CHROME) => portal.inject({ method: "POST", url: "/api/visit", payload, headers: { "user-agent": ua, "cf-connecting-ip": ip, "cf-ipcountry": "NG" } });

test("visitors: unique per day, page views, online now, bots ignored, nothing personal stored", async () => {
  assert.equal(cleanPath("/account/vps?x=1"), "/account/*");
  assert.equal(cleanPath("/templates/0b6c0a4e-1f2d-4c8a-9a51-2f6b8f0d1e22"), "/templates/:id");
  await beat("1.1.1.1", { path: "/", ref: "https://www.google.com/search?q=royalman" });
  await beat("1.1.1.1", { path: "/vps" });
  await beat("1.1.1.1", { path: "/vps", hb: true });
  await beat("2.2.2.2", { path: "/" });
  await beat("3.3.3.3", { path: "/" }, "Googlebot/2.1");
  const a = (await staff("GET", "/api/analytics")).json();
  assert.equal(a.today.visitors, 2);
  assert.equal(a.today.views, 3);
  assert.equal(a.today.online, 2);
  assert.equal(a.pages.find((p) => p.path === "/").views, 2);
  assert.equal(a.countries[0].country, "NG");
  assert.ok(a.referrers.some((r) => r.source === "google.com"));
  assert.equal(a.days.length, 14);
  assert.ok("hosting" in a.services && "vps" in a.services);
  const { rows } = await admin.ctx.db.query("SELECT * FROM site_visitors");
  assert.ok(!JSON.stringify(rows).includes("1.1.1.1"), "no IP stored");
});

test("funnel: steps per visitor, download events, by source; app release endpoint", async () => {
  await beat("4.4.4.4", { path: "/", ref: "https://facebook.com/" });
  await beat("4.4.4.4", { path: "/hosting" });
  await beat("4.4.4.4", { path: "/hosting" });
  await beat("4.4.4.4", { path: "/cart" });
  await beat("5.5.5.5", { path: "/royal-vpn" });
  await beat("5.5.5.5", { path: "/royal-vpn", event: "vpn_download" });
  await beat("5.5.5.5", { path: "/royal-vpn", event: "nonsense" });
  const f = (await staff("GET", "/api/analytics?funnel=30")).json().funnel;
  assert.equal(f.days, 30);
  assert.equal(f.numbers.length, 3);
  const n = Object.fromEntries([...f.steps, ...f.vpn].map((s) => [s.key, s.n]));
  assert.equal(n.product, 3); // 1.1.1.1 saw /vps earlier, 4.4.4.4 /hosting, 5.5.5.5 /royal-vpn
  assert.equal(n.cart, 1);
  assert.equal(n.vpn_page, 1);
  assert.equal(n.vpn_download, 1);
  const fb = f.sources.find((s) => s.source === "facebook.com");
  assert.equal(fb.cart, 1);
  const { rows: [r] } = await admin.ctx.db.query("SELECT steps FROM site_visitors WHERE 'cart' = ANY(steps)");
  assert.deepEqual([...r.steps].sort(), ["cart", "product"]);

  assert.equal((await portal.inject({ method: "GET", url: "/api/apps/royal-vpn/latest" })).statusCode, 404);
  await admin.ctx.db.query("UPDATE settings SET value = $1 WHERE key = 'royal_vpn_release'",
    [JSON.stringify({ version: "1.2.1", versionCode: 12, url: "https://example.com/a.apk", sha256: "ab", sizeMb: 89 })]);
  const rel = (await portal.inject({ method: "GET", url: "/api/apps/royal-vpn/latest" })).json();
  assert.equal(rel.versionCode, 12);
  assert.equal(rel.url, "https://example.com/a.apk");
});
