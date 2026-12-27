import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { randomToken, sha256 } from "../src/lib/crypto.js";

// "Resend the confirm-your-email link": staff (one customer or everyone unconfirmed) and the customer's own button.
let admin, portal, adminCall;
before(async () => {
  let cfg;
  ({ app: admin, cfg } = await makeApp({ serviceToken: "svc-test-token", portalUrl: "http://portal.test", korapaySecret: "" }));
  const pctx = await createContext({ ...cfg, service: "portal", serviceToken: "svc-test-token", portalUrl: "http://portal.test" },
    { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  adminCall = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

const db = () => admin.ctx.db;
const mk = async (email, { verified = false, status = "active" } = {}) =>
  (await db().query(`INSERT INTO customers (email, name, password_hash, status, email_verified_at) VALUES ($1, 'Ngozi Test', 'x', $2, ${verified ? "now()" : "NULL"}) RETURNING id`, [email, status])).rows[0].id;
const links = async (id) => (await db().query("SELECT body, created_at FROM notifications WHERE customer_id = $1 AND kind = 'verify_email' ORDER BY created_at", [id])).rows;
const age = (id) => db().query("UPDATE notifications SET created_at = created_at - interval '2 hours' WHERE customer_id = $1 AND kind = 'verify_email'", [id]);
async function session(id) {
  const t = randomToken();
  await db().query("INSERT INTO customer_sessions (token_hash, customer_id, ip, expires_at) VALUES ($1, $2, '127.0.0.1', now() + interval '1 day')", [sha256(t), id]);
  return (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${t}` } });
}

test("staff resend a fresh link to everyone unconfirmed, at most once an hour each, and the link confirms the email", async () => {
  const a = await mk("ce-a@example.com"), b = await mk("ce-b@example.com"), done = await mk("ce-done@example.com", { verified: true }), closed = await mk("ce-closed@example.com", { status: "suspended" });
  const before = (await adminCall("GET", "/api/billing/customers/unconfirmed")).json().count;
  assert.ok(before >= 2);

  const r1 = await adminCall("POST", "/api/billing/customers/resend-confirmations", {});
  assert.equal(r1.statusCode, 200, r1.body);
  assert.ok(r1.json().sent >= 2);
  assert.equal((await links(a)).length, 1);
  assert.equal((await links(b)).length, 1);
  assert.equal((await links(done)).length, 0, "confirmed customers get nothing");
  assert.equal((await links(closed)).length, 0, "suspended accounts get nothing");
  assert.match((await links(a))[0].body, /http:\/\/portal\.test\/verify-email\?token=[\w-]{20,}/);
  assert.match((await links(a))[0].body, /48 hours/);

  const r2 = (await adminCall("POST", "/api/billing/customers/resend-confirmations", {})).json();
  assert.equal(r2.sent, 0, "pressing again within the hour sends nothing");
  assert.ok(r2.recent >= 2);
  assert.equal((await links(a)).length, 1);

  const token = /token=([\w-]+)/.exec((await links(a))[0].body)[1];
  const v = await portal.inject({ method: "POST", url: "/api/account/verify-email", payload: { token } });
  assert.equal(v.statusCode, 200, v.body);
  assert.ok((await db().query("SELECT email_verified_at FROM customers WHERE id = $1", [a])).rows[0].email_verified_at, "the new link confirms the email");
  assert.equal((await adminCall("GET", "/api/billing/customers/unconfirmed")).json().count, before - 1);
});

test("staff resend to one customer", async () => {
  const c = await mk("ce-one@example.com"), ok = await mk("ce-one-ok@example.com", { verified: true });
  const r = await adminCall("POST", `/api/billing/customers/${c}/resend-confirmation`, {});
  assert.equal(r.statusCode, 200, r.body);
  assert.equal((await links(c)).length, 1);
  assert.equal((await adminCall("POST", `/api/billing/customers/${c}/resend-confirmation`, {})).statusCode, 429, "not twice within the hour");
  await age(c);
  assert.equal((await adminCall("POST", `/api/billing/customers/${c}/resend-confirmation`, {})).statusCode, 200, "again after an hour");
  assert.equal((await links(c)).length, 2);
  assert.equal((await adminCall("POST", `/api/billing/customers/${ok}/resend-confirmation`, {})).statusCode, 400, "already confirmed");
  assert.equal((await adminCall("POST", "/api/billing/customers/00000000-0000-0000-0000-000000000000/resend-confirmation", {})).statusCode, 404);
  assert.equal((await admin.inject({ method: "POST", url: "/api/billing/customers/resend-confirmations", payload: {} })).statusCode, 401, "signed out");
});

test("a customer can ask for a new link themselves", async () => {
  const c = await mk("ce-self@example.com"), done = await mk("ce-self-ok@example.com", { verified: true });
  const call = await session(c);
  const r = await call("POST", "/api/account/resend-confirmation", {});
  assert.equal(r.statusCode, 200, r.body);
  assert.equal((await links(c)).length, 1);
  const again = await call("POST", "/api/account/resend-confirmation", {});
  assert.equal(again.statusCode, 429);
  assert.match(again.json().error, /spam/);
  assert.equal((await (await session(done))("POST", "/api/account/resend-confirmation", {})).statusCode, 400, "already confirmed");
  assert.equal((await portal.inject({ method: "POST", url: "/api/account/resend-confirmation", payload: {} })).statusCode, 401, "signed out");
});
