import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";

let admin, portal, db;
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test" });
  admin = app; db = admin.ctx.db;
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "a-long-password-1", name: "Ada", acceptTerms: true } });
  const r = await portal.inject({ method: "POST", url: "/api/account/login", payload: { email, password: "a-long-password-1" } });
  const c = [].concat(r.headers["set-cookie"])[0].split(";")[0];
  const { rows: [row] } = await db.query("SELECT id FROM customers WHERE email = $1", [email]);
  return { id: row.id, call: (method, url) => portal.inject({ method, url, headers: { cookie: c } }) };
}

test("my websites: one card per address from monitoring, the Doctor and reports; problems first; only your own", async () => {
  const ada = await customer("ada-sites@example.com");
  const bo = await customer("bo-sites@example.com");
  const { rows: [m] } = await db.query("INSERT INTO uptime_monitors (customer_id, url, status) VALUES ($1, 'https://www.shop.example.com/', 'up') RETURNING id", [ada.id]);
  await db.query("INSERT INTO uptime_checks (monitor_id, at, ok) SELECT $1, now() - (g || ' hours')::interval, g % 10 <> 0 FROM generate_series(1, 20) g", [m.id]);
  await db.query("INSERT INTO uptime_monitors (customer_id, url, status) VALUES ($1, 'https://calm.example.com/', 'up')", [ada.id]);
  const { rows: [d] } = await db.query("INSERT INTO doctor_sites (customer_id, domain, verify_token, status, health) VALUES ($1, 'shop.example.com', 'tok', 'online', 70) RETURNING id", [ada.id]);
  await db.query("INSERT INTO doctor_issues (site_id, code, severity, title, description) VALUES ($1, 'x', 'high', 'Broken', 'Broken thing')", [d.id]);
  await db.query("INSERT INTO website_checks (domain, status, score) VALUES ('calm.example.com', 'done', 88)");
  await db.query("INSERT INTO uptime_monitors (customer_id, url) VALUES ($1, 'https://bo.example.com/')", [bo.id]);

  const r = await ada.call("GET", "/api/account/my-websites");
  assert.equal(r.statusCode, 200, r.body);
  const sites = r.json().sites;
  assert.deepEqual(sites.map((s) => s.host), ["shop.example.com", "calm.example.com"], "problems first; www. joins the same site; Bo's isn't here");
  const shop = sites[0];
  assert.deepEqual(shop.sources, ["monitoring", "doctor"]);
  assert.equal(shop.uptime.pct30, 90);
  assert.equal(shop.doctor.openIssues, 1);
  assert.ok(shop.attention.some((a) => /1 problem found/.test(a)));
  assert.ok(shop.attention.some((a) => /uptime 90%/.test(a)));
  assert.equal(sites[1].report.score, 88);
  assert.deepEqual(sites[1].attention, []);
});
