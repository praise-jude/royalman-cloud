import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { createUptime, isPrivateIp, normalizeUrl } from "../src/lib/uptime.js";

let admin, portal, pctx, db;
const delivered = [];
const fakeMailer = { configured: true, async deliver(id) { delivered.push(id); } };
// Fake DNS: names under .private.example resolve to a private address, everything else to a public one.
const resolve = async (host) => {
  if (host.endsWith("nowhere.example")) throw new Error("ENOTFOUND");
  return [{ address: host.endsWith("private.example") ? "10.0.0.5" : "203.0.113.10", family: 4 }];
};

before(async () => {
  let cfg;
  ({ app: admin, cfg } = await makeApp({ portalUrl: "http://portal.test" }));
  db = admin.ctx.db;
  pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  pctx.resolveHost = resolve;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const reg = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "a-long-password-1", name: "Ada Shop", acceptTerms: true } });
  assert.ok(reg.statusCode < 300, reg.body);
  const cookie = reg.headers["set-cookie"] ?? (await portal.inject({ method: "POST", url: "/api/account/login", payload: { email, password: "a-long-password-1" } })).headers["set-cookie"];
  const c = [].concat(cookie)[0].split(";")[0];
  return (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: c } });
}

test("addresses: private networks and odd addresses are refused", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.84.69.101", "::1", "fd00::1", "::ffff:127.0.0.1"]) assert.ok(isPrivateIp(ip), ip);
  for (const ip of ["8.8.8.8", "102.203.116.79", "2606:4700::1111"]) assert.ok(!isPrivateIp(ip), ip);
  assert.equal(normalizeUrl("mybusiness.com.ng"), "https://mybusiness.com.ng/");
  assert.equal(normalizeUrl("http://shop.example.com/path#x"), "http://shop.example.com/path");
  for (const bad of ["http://127.0.0.1", "localhost", "http://intranet", "https://user:pw@site.com", "https://site.com:8080", "router.local"]) assert.throws(() => normalizeUrl(bad), bad);
});

test("customers add up to 5 websites, see only their own, and can remove them", async () => {
  const ada = await customer("ada-uptime@example.com");
  const bob = await customer("bob-uptime@example.com");
  const add = (who, url) => who("POST", "/api/account/monitors", { url });

  const r = await add(ada, "adashop.example.com");
  assert.equal(r.statusCode, 201, r.body);
  assert.equal(r.json().url, "https://adashop.example.com/");
  assert.equal(r.json().status, "pending");
  assert.equal((await add(ada, "https://adashop.example.com")).statusCode, 400, "no duplicates");
  assert.match((await add(ada, "intranet.private.example")).json().error, /private network/);
  assert.match((await add(ada, "gone.nowhere.example")).json().error, /doesn't exist/);
  for (const n of [2, 3, 4, 5]) assert.equal((await add(ada, `site${n}.example.com`)).statusCode, 201);
  assert.match((await add(ada, "site6.example.com")).json().error, /up to 5/);

  const mine = (await ada("GET", "/api/account/monitors")).json();
  assert.equal(mine.monitors.length, 5);
  assert.equal(mine.max, 5);
  assert.equal((await bob("GET", "/api/account/monitors")).json().monitors.length, 0, "bob sees none of ada's");
  assert.equal((await bob("DELETE", `/api/account/monitors/${r.json().id}`)).statusCode, 404, "bob can't remove ada's");
  assert.equal((await ada("DELETE", `/api/account/monitors/${r.json().id}`)).statusCode, 200);
  assert.equal((await ada("GET", "/api/account/monitors")).json().monitors.length, 4);
  assert.equal((await portal.inject({ method: "GET", url: "/api/account/monitors" })).statusCode, 401);
});

test("checks: one email when a site goes down (after 2 failures), one when it's back; uptime % is kept", async () => {
  const carl = await customer("carl-uptime@example.com");
  const { json } = await carl("POST", "/api/account/monitors", { url: "carlshop.example.com" });
  const id = json().id;
  let t = Date.parse("2026-11-14T10:00:00Z");
  let answer = 200;
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push({ url, opts }); if (answer === "timeout") throw Object.assign(new Error("t"), { name: "TimeoutError" }); return { status: answer, body: null }; };
  const up = createUptime({ db, mailer: () => fakeMailer, portalUrl: "http://portal.test", fetchImpl, resolve, now: () => t });
  const step = async () => { await up.tick(); t += 5 * 60 * 1000; };
  const mails = async () => (await db.query("SELECT n.kind, n.subject, n.body FROM notifications n JOIN customers c ON c.id = n.customer_id WHERE c.email = 'carl-uptime@example.com' AND n.kind LIKE 'uptime_%' ORDER BY n.created_at, n.kind")).rows;
  const state = async () => (await db.query("SELECT * FROM uptime_monitors WHERE id = $1", [id])).rows[0];

  await step();
  assert.equal((await state()).status, "up");
  assert.equal(calls.at(-1).opts.redirect, "manual", "redirects are never followed");
  answer = 502; await step();
  assert.equal((await state()).status, "up", "one failure is a blip — no email");
  assert.equal((await mails()).length, 0);
  answer = "timeout"; await step();
  const down = await state();
  assert.equal(down.status, "down");
  assert.ok(down.down_since);
  assert.equal(down.last_error, "no answer within 15 seconds");
  answer = 503; await step(); await step();
  let m = await mails();
  assert.equal(m.length, 1, "only one 'down' email however long it stays down");
  assert.equal(m[0].subject, "carlshop.example.com is down");
  assert.match(m[0].body, /http:\/\/portal\.test\/account\/monitoring/);

  answer = 301; await step();
  m = await mails();
  assert.equal(m.length, 2);
  assert.equal(m[1].subject, "carlshop.example.com is back up");
  assert.match(m[1].body, /down for about 15 minutes/);
  const s = await state();
  assert.equal(s.status, "up");
  assert.equal(s.down_since, null);
  assert.equal(s.checks, 6);
  assert.equal(s.checks_up, 2);
  const listed = (await carl("GET", "/api/account/monitors")).json().monitors[0];
  assert.equal(listed.uptimePct, 33.33);

  // Not checked again until 5 minutes have passed.
  const carlCalls = () => calls.filter((c) => c.url.includes("carlshop")).length;
  const before = carlCalls();
  t -= 4 * 60 * 1000; await up.tick();
  assert.equal(carlCalls(), before, "nothing due yet");
});

test("checks: a name that later points at a private address is not fetched", async () => {
  const dan = await customer("dan-uptime@example.com");
  await dan("POST", "/api/account/monitors", { url: "danshop.example.com" });
  let t = Date.parse("2026-11-14T12:00:00Z");
  const fetched = [];
  const turned = async (host) => host === "danshop.example.com" ? [{ address: "127.0.0.1", family: 4 }] : resolve(host);
  const up = createUptime({ db, mailer: () => fakeMailer, fetchImpl: async (u) => { fetched.push(u); return { status: 200 }; }, resolve: turned, now: () => t });
  await up.tick();
  assert.ok(!fetched.some((u) => u.includes("danshop")), "never called");
  const { rows: [m] } = await db.query("SELECT m.* FROM uptime_monitors m JOIN customers c ON c.id = m.customer_id WHERE c.email = 'dan-uptime@example.com'");
  assert.match(m.last_error, /private network/);
});
