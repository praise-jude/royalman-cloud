import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { catalog } from "../src/lib/tld-catalog.js";
import { seedCatalog } from "../src/seed.js";

let admin, call;
const costs = { com: { register: 10.88, renew: 10.88, transfer: 10.88 }, online: { register: 2.5, renew: 29.64, transfer: 26.97 }, io: { register: 28.89, renew: 53.5, transfer: 53.5 },
  "co.uk": { register: 5.98, renew: 5.98, transfer: null }, us: { register: 4.3, renew: 6.96, transfer: 6.49 }, xxx: { register: 90, renew: 90, transfer: 90 }, zone: { register: 3, renew: 30, transfer: 30 } };
const checked = [];
const fakeRegistrar = { kind: "dynadot", mode: "live", costPrices: async () => costs,
  check: async (label, tlds) => { checked.push(...tlds); return tlds.map((t) => ({ domain: `${label}.${t}`, available: true, status: t === "zone" ? "unknown" : "available" })); } };

before(async () => {
  ({ app: admin } = await makeApp());
  await seedCatalog(admin.ctx.db, "simulator");
  await admin.ctx.db.query("INSERT INTO domain_providers (id, name, kind, mode, enabled) VALUES ('dynadot', 'Dynadot', 'dynadot', 'live', true) ON CONFLICT DO NOTHING");
  admin.ctx.cfg.registrar.provider = "dynadot";
  admin.ctx.registrar = fakeRegistrar;
  call = await login(admin, "praise@royalman.ng");
  await admin.ctx.db.query("INSERT INTO settings (key, value) VALUES ('pricing_policy', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ fx: 1350, markupPct: 30, roundTo: 100 })]);
});
after(async () => { await admin?.close(); });

test("catalog: recommended first, adult names hidden, restricted ones marked, renewal jump shown", () => {
  const items = catalog(costs, ["com"], { fx: 1350, markupPct: 30, roundTo: 100 });
  assert.deepEqual(items.map((i) => i.tld), ["io", "online", "co.uk", "us", "zone"]);
  const online = items.find((i) => i.tld === "online");
  assert.equal(online.price.register, 440000); // 2.5 × 1350 × 1.3 = 4387.5 → ₦4,400
  assert.equal(online.price.renew, 5210000); // 29.64 × 1350 × 1.3 = 52018.2 → ₦52,100
  assert.ok(online.renewJump > 10);
  assert.match(items.find((i) => i.tld === "us").restricted, /US/);
});

test("adding extensions: priced with the policy, checked with the registrar, on sale only when the check worked", async () => {
  const cat = (await call("GET", "/api/billing/extensions/catalog")).json();
  assert.ok(cat.items.some((i) => i.tld === "io") && !cat.items.some((i) => i.tld === "com" || i.tld === "xxx"));
  const r = (await call("POST", "/api/billing/extensions/add", { tlds: ["online", "co.uk", "zone", "xxx", "com"] })).json().results;
  const by = Object.fromEntries(r.map((x) => [x.tld, x]));
  assert.equal(by.online.onSale, true);
  assert.equal(by["co.uk"].onSale, true);
  assert.equal(by.zone.ok, true); assert.equal(by.zone.onSale, false); // the registrar didn't answer: added but not on sale (live mode)
  assert.equal(by.xxx.ok, false);
  assert.equal(by.com.ok, false);
  const { rows } = await admin.ctx.db.query("SELECT e.tld, e.enabled, e.transfer_supported, e.verified_at IS NOT NULL AS v, p.retail_register::int AS rr, p.retail_renew::int AS rn FROM domain_extensions e JOIN domain_prices p ON p.tld = e.tld WHERE e.tld IN ('online','co.uk','zone') ORDER BY e.tld");
  assert.deepEqual(rows.map((x) => [x.tld, x.enabled, x.transfer_supported, x.v]), [["co.uk", true, false, true], ["online", true, true, true], ["zone", false, true, false]]);
  assert.equal(rows.find((x) => x.tld === "online").rr, 440000);
  // they leave the catalog once added; the portal catalogue shows the ones on sale
  const again = (await call("GET", "/api/billing/extensions/catalog")).json();
  assert.ok(!again.items.some((i) => i.tld === "online"));
  const ro = await login(admin, "ada@royalman.ng");
  assert.equal((await ro("POST", "/api/billing/extensions/add", { tlds: ["io"] })).statusCode, 403);
});
