import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { seedCatalog } from "../src/seed.js";
import { createCustomerPg, enforcePostgres } from "../src/lib/customer-pg.js";

// A stand-in for the customer PostgreSQL instance: records statements, reports sizes we set.
const sql = [];
const sizes = {};
const fakeConnect = async () => ({
  async query(text, params) {
    sql.push(text);
    if (text.startsWith("SELECT datname, pg_database_size")) return { rows: params[0].filter((n) => n in sizes).map((n) => ({ datname: n, size: sizes[n] })) };
    return { rows: [] };
  },
  async end() {},
});
const cpg = createCustomerPg({ customerPgHost: "db.royalmancloud.com", customerPgPort: 5433 }, { connect: fakeConnect });

let admin, portal, cfg, staff;
before(async () => {
  ({ app: admin, cfg } = await makeApp({ serviceToken: "svc-test-token", portalUrl: "http://portal.test", korapaySecret: "" }));
  await seedCatalog(admin.ctx.db);
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" },
    { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true, customerPg: cpg });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "DB Customer", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  await admin.ctx.db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1", [email]);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  return (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });
}
async function pay(call, o) {
  await call("POST", `/api/account/invoices/${o.invoice.id}/pay`, {});
  await portal.inject({ method: "POST", url: "/api/dev/simulate-payment", payload: { reference: o.invoice.reference } });
  assert.equal((await call("POST", "/api/account/payments/verify", { reference: o.invoice.reference })).json().status, "paid");
}

test("managed postgres: free database with its own login; password shown once; size limit closes new connections; plans raise limits", async () => {
  const { db } = admin.ctx;
  const me = await customer("pg1@example.com");
  assert.equal((await me("POST", "/api/account/databases", { label: "bad;name" })).statusCode, 400);
  const r = (await me("POST", "/api/account/databases", { label: "Shop DB" })).json();
  assert.match(r.name, /^c_[0-9a-f]{8}_shop_db$/);
  assert.match(r.url, new RegExp(`^postgres://${r.name}:.+@db\\.royalmancloud\\.com:5433/${r.name}\\?sslmode=require$`));
  assert.ok(sql.some((s) => s.startsWith(`CREATE ROLE "${r.name}" LOGIN PASSWORD`) && s.includes("CONNECTION LIMIT 5") && s.includes("NOSUPERUSER NOCREATEDB NOCREATEROLE")));
  assert.ok(sql.includes(`GRANT "${r.name}" TO CURRENT_USER WITH SET TRUE, INHERIT FALSE`), "PostgreSQL 16: SET (not INHERIT) on the new login");
  assert.ok(sql.includes(`CREATE DATABASE "${r.name}" OWNER "${r.name}"`));
  assert.ok(sql.includes(`REVOKE CONNECT, TEMPORARY ON DATABASE "${r.name}" FROM PUBLIC`), "no other login may connect");
  const list = (await me("GET", "/api/account/databases")).json();
  assert.equal(list.databases.length, 1);
  assert.ok(!JSON.stringify(list).includes(r.password), "the password is never shown again");
  assert.match((await me("POST", "/api/account/databases", { label: "Second" })).json().error, /free plan has 1 database/);

  // Over 100 MB: no new connections, an email; back under: open again.
  sizes[r.name] = 150 * 1024 * 1024;
  sql.length = 0;
  await enforcePostgres(db, cpg, { notify: async (cid, kind) => { await db.query("INSERT INTO notifications (customer_id, kind, subject, body) VALUES ($1,$2,'x','x')", [cid, kind]); } });
  assert.equal((await me("GET", "/api/account/databases")).json().databases[0].status, "over_limit");
  assert.ok(sql.includes(`ALTER ROLE "${r.name}" CONNECTION LIMIT 0`));
  sizes[r.name] = 10 * 1024 * 1024;
  sql.length = 0;
  await enforcePostgres(db, cpg);
  assert.equal((await me("GET", "/api/account/databases")).json().databases[0].status, "active");
  assert.ok(sql.includes(`ALTER ROLE "${r.name}" CONNECTION LIMIT 5`));

  // Starter plan: 3 databases, 20 connections each.
  const p = (await staff("GET", "/api/billing/dev-products")).json().find((x) => x.id === "postgres_starter");
  await staff("PUT", "/api/billing/dev-products/postgres_starter", { price_monthly: p.price_monthly, price_annual: p.price_annual, on_sale: true });
  await pay(me, (await me("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items: [{ kind: "dev_plan", productId: "postgres_starter", cycle: "monthly" }] })).json());
  assert.equal((await me("GET", "/api/account/databases")).json().limits.databases, 3);
  sql.length = 0;
  await enforcePostgres(db, cpg);
  assert.ok(sql.includes(`ALTER ROLE "${r.name}" CONNECTION LIMIT 20`), "existing databases get the plan's connections");
  assert.equal((await me("POST", "/api/account/databases", { label: "Analytics" })).statusCode, 201);

  // Reset and delete need ownership; delete needs the name typed.
  const other = await customer("pg2@example.com");
  assert.equal((await other("POST", `/api/account/databases/${r.id}/password`)).statusCode, 404);
  assert.equal((await other("DELETE", `/api/account/databases/${r.id}`, { confirm: "Shop DB" })).statusCode, 404);
  const reset = (await me("POST", `/api/account/databases/${r.id}/password`)).json();
  assert.notEqual(reset.password, r.password);
  assert.match((await me("DELETE", `/api/account/databases/${r.id}`, { confirm: "shop" })).json().error, /type the database name/);
  assert.equal((await me("DELETE", `/api/account/databases/${r.id}`, { confirm: "Shop DB" })).statusCode, 200);
  assert.ok(sql.includes(`DROP DATABASE IF EXISTS "${r.name}" WITH (FORCE)`));
  assert.ok(sql.includes(`SET ROLE "${r.name}"`) && sql.includes("RESET ROLE"), "drops as the owner, then back");

  // Plan ends: the second database over the free count is blocked (kept, not deleted).
  assert.equal((await me("POST", "/api/account/databases", { label: "Extra" })).statusCode, 201);
  await db.query("UPDATE dev_subscriptions SET paid_until = now() - interval '1 hour'");
  await enforcePostgres(db, cpg);
  const after = (await me("GET", "/api/account/databases")).json().databases;
  assert.equal(after.length, 2);
  assert.deepEqual(after.map((d) => d.status), ["active", "blocked"]);
});
