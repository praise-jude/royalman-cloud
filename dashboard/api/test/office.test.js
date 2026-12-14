import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";

let admin, portal, cfg;
before(async () => {
  ({ app: admin, cfg } = await makeApp({ portalUrl: "http://portal.test" }));
  const pctx = await createContext({ ...cfg, service: "portal" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Test Customer", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  return (method, url, payload, headers = {}) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}`, ...headers } });
}

test("office files are saved per customer, never overwritten by a stale copy, and shared read-only", async () => {
  const ada = await customer("ada-office@example.com"), bob = await customer("bob-office@example.com");
  const file = { type: "doc", title: "Letter", data: { html: "<p>Hello</p>" }, version: 0 };
  assert.equal((await portal.inject({ method: "GET", url: "/api/account/office" })).statusCode, 401);
  assert.equal((await ada("PUT", "/api/account/office/abc123def", file)).json().version, 1);
  assert.equal((await ada("PUT", "/api/account/office/abc123def", file)).statusCode, 409);
  assert.equal((await ada("PUT", "/api/account/office/abc123def", { ...file, title: "Letter 2", version: 1 })).json().version, 2);
  assert.equal((await ada("GET", "/api/account/office")).json().files.length, 1);
  assert.equal((await bob("GET", "/api/account/office")).json().files.length, 0);
  assert.equal((await bob("GET", "/api/account/office/abc123def")).statusCode, 404);
  await bob("DELETE", "/api/account/office/abc123def");
  assert.equal((await ada("GET", "/api/account/office/abc123def")).json().title, "Letter 2");
  assert.equal((await ada("PUT", "/api/account/office/big123456", { ...file, data: { html: "x".repeat(3 * 1024 * 1024 + 10) } })).statusCode, 413);
  assert.equal((await ada("PUT", "/api/account/office/abc123def", file, { origin: "http://evil.test" })).statusCode, 403);

  const { token } = (await ada("POST", "/api/account/office/abc123def/share", { on: true })).json();
  const seen = await portal.inject({ method: "GET", url: `/api/public/office/${token}` });
  assert.equal(seen.statusCode, 200, seen.body);
  assert.deepEqual(Object.keys(seen.json()).sort(), ["data", "title", "type"]);
  await ada("POST", "/api/account/office/abc123def/share", { on: false });
  assert.equal((await portal.inject({ method: "GET", url: `/api/public/office/${token}` })).statusCode, 404);
});
