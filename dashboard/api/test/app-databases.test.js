import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { provisionDatabase, dbNameFor } from "../src/lib/app-databases.js";
import { makeApp, login } from "./helpers.js";

// A stand-in for the provisioner's Postgres connection that records every statement.
const fakeClient = ({ exists = false, failOn = null } = {}) => {
  const sql = [];
  return {
    sql,
    async query(text, params) {
      sql.push(text);
      if (/FROM pg_database/.test(text)) return { rows: exists ? [{ "?column?": 1 }] : [] };
      if (failOn && failOn.test(text)) throw new Error("boom");
      return { rows: [] };
    },
  };
};

test("database names are safe identifiers derived from the app id", () => {
  assert.equal(dbNameFor("forex-ai"), "app_forex_ai");
  assert.equal(dbNameFor("My.App--2"), "app_my_app_2");
});

test("provisioning: own login, own database, nobody else may connect, URL points at it", async () => {
  const c = fakeClient();
  const r = await provisionDatabase(c, "shop-api", { host: "127.0.0.1", port: 5432 });
  assert.equal(r.name, "app_shop_api");
  assert.match(r.url, /^postgres:\/\/app_shop_api:[A-Za-z0-9_-]{32}@127\.0\.0\.1:5432\/app_shop_api$/);
  assert.match(c.sql[1], /^CREATE ROLE "app_shop_api" LOGIN PASSWORD '[A-Za-z0-9_-]{32}' CONNECTION LIMIT 20$/);
  assert.equal(c.sql[2], 'CREATE DATABASE "app_shop_api" OWNER "app_shop_api"');
  assert.equal(c.sql[3], 'REVOKE CONNECT ON DATABASE "app_shop_api" FROM PUBLIC');
});

test("provisioning: an existing database is refused, and a failed create removes the new login", async () => {
  await assert.rejects(provisionDatabase(fakeClient({ exists: true }), "shop-api"), (e) => e.statusCode === 409);
  const c = fakeClient({ failOn: /^CREATE DATABASE/ });
  await assert.rejects(provisionDatabase(c, "shop-api"), /boom/);
  assert.equal(c.sql.at(-1), 'DROP ROLE IF EXISTS "app_shop_api"');
});

let app, admin;
before(async () => { ({ app } = await makeApp({ provisionerUrl: "" })); admin = await login(app, "praise@royalman.ng"); });
after(async () => app.close());

test("without a provisioner the API says databases aren't available instead of failing oddly", async () => {
  const appId = (await admin("GET", "/api/apps")).json().list?.[0]?.id ?? (await admin("GET", "/api/apps")).json()[0]?.id;
  assert.ok(appId, "a demo app exists");
  assert.equal((await admin("GET", `/api/apps/${appId}/database`)).json().available, false);
  const r = await admin("POST", `/api/apps/${appId}/database`, {});
  assert.ok([409, 503].includes(r.statusCode), r.body); // 409 when the demo app already has a DATABASE_URL
});
