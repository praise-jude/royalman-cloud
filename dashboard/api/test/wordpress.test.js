import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";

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

const report = (extra = {}) => ({ plugin: "1.0.0", wordpress: "6.8", php: "8.2", url: "https://client.com.ng", hiddenFromGoogle: true, seo: null, scan: null, quarantine: [], referrers: {}, ...extra });
const sync = (code, body) => portal.inject({ method: "POST", url: "/api/public/wp/sync", headers: { "x-royalman-key": code }, payload: body });

test("wordpress plugin: connect with a code, take jobs, only touch files a scan reported", async () => {
  const { code } = (await staff("POST", "/api/wordpress", { website: "https://client.com.ng/" })).json();
  assert.equal((await sync("wrong-code-wrong-code-wrong", { report: report() })).statusCode, 401);
  assert.deepEqual((await sync(code, { report: report() })).json(), { commands: [] });
  let site = (await staff("GET", "/api/wordpress")).json().sites[0];
  assert.equal(site.domain, "client.com.ng");
  assert.ok(site.lastSeenAt);

  const url = `/api/wordpress/${site.id}/job`;
  assert.equal((await staff("POST", url, { kind: "quarantine", path: "wp-config.php" })).statusCode, 409);
  await staff("POST", url, { kind: "scan" });
  await staff("POST", url, { kind: "scan" });
  let got = (await sync(code, { report: report() })).json().commands;
  assert.deepEqual(got.map((c) => c.kind), ["scan"], "queued once");
  assert.deepEqual((await sync(code, { report: report() })).json().commands, [], "not sent again straight away");

  const found = [{ path: "wp-content/uploads/x.php", type: "upload", why: "program file" }, { path: "wp-content/plugins/a/a.php", type: "suspicious", why: "hidden code" }];
  await sync(code, { report: report({ scan: { at: new Date().toISOString(), files: 10, coreChecked: true, found }, referrers: { "google.com": 3 } }), results: [{ id: got[0].id, ok: true, detail: "" }] });
  assert.equal((await staff("POST", url, { kind: "quarantine", path: found[1].path })).statusCode, 409, "a plugin file is for a person to check");
  assert.equal((await staff("POST", url, { kind: "repair", path: found[0].path })).statusCode, 409);
  assert.equal((await staff("POST", url, { kind: "quarantine", path: found[0].path })).statusCode, 200);
  got = (await sync(code, { report: report() })).json().commands;
  assert.deepEqual(got.map((c) => [c.kind, c.args.path]), [["quarantine", found[0].path]]);

  await admin.ctx.db.query("INSERT INTO seo_fixes (domain, data) VALUES ('client.com.ng', $1)", [JSON.stringify({ title: "New title", description: "New description" })]);
  await staff("POST", url, { kind: "seo" });
  got = (await sync(code, { report: report() })).json().commands;
  assert.deepEqual(got[0].args, { title: "New title", description: "New description", makeVisible: true });

  // A new code replaces the old one.
  await staff("POST", "/api/wordpress", { website: "client.com.ng" });
  assert.equal((await sync(code, { report: report() })).statusCode, 401);
  assert.equal((await staff("DELETE", `/api/wordpress/${site.id}`)).statusCode, 200);
});

test("wordpress plugin download is a zip holding the plugin", async () => {
  const r = await portal.inject({ method: "GET", url: "/api/public/wp/royalman-care.zip" });
  assert.equal(r.statusCode, 200);
  assert.equal(r.rawPayload.readUInt32LE(0), 0x04034b50);
  assert.match(r.rawPayload.toString(), /royalman-care\/royalman-care\.php[\s\S]*Plugin Name: Royalman Care/);
});
