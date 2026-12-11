import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";

let admin, portal, portalCtx, staff;
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test" });
  admin = app;
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portalCtx = pctx;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

const report = (extra = {}) => ({ plugin: "1.0.0", wordpress: "6.8", php: "8.2", url: "https://client.com.ng", hiddenFromGoogle: true, seo: null, scan: null, quarantine: [], referrers: {}, ...extra });
const sync = (code, body) => portal.inject({ method: "POST", url: "/api/public/wp/sync", headers: { "x-royalman-key": code }, payload: body });

test("wordpress plugin: connect with a code, take jobs, only touch files a scan reported", async () => {
  const { code } = (await staff("POST", "/api/wordpress", { website: "https://client.com.ng/" })).json();
  assert.equal((await sync("wrong-code-wrong-code-wrong", { report: report() })).statusCode, 401);
  assert.deepEqual((await sync(code, { report: report() })).json().commands.map((c) => c.kind), ["scan"], "checked as soon as it connects");
  let site = (await staff("GET", "/api/wordpress")).json().sites[0];
  // The rest of this test presses the buttons by hand.
  assert.equal((await staff("POST", `/api/wordpress/${site.id}/auto`, { on: false })).statusCode, 200);
  await admin.ctx.db.query("DELETE FROM wp_commands");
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

test("wordpress auto repair: daily check, safe fixes by itself, emails the owner, leaves put-back files alone", async () => {
  const sent = [];
  portalCtx.sendMail = async (m) => { sent.push(m); return { ok: true }; };
  const { code } = (await staff("POST", "/api/wordpress", { website: "auto.com.ng" })).json();
  assert.deepEqual((await sync(code, { report: report() })).json().commands.map((c) => c.kind), ["scan"]);
  assert.deepEqual((await sync(code, { report: report() })).json().commands, [], "one check a day");

  const found = [{ path: "wp-admin/credits.php", type: "changed", why: "changed" }, { path: "wp-content/uploads/x.php", type: "upload", why: "program file" },
    { path: "wp-content/plugins/a/a.php", type: "suspicious", why: "hidden code" }];
  const scan = { at: new Date().toISOString(), files: 10, coreChecked: true, found };
  const jobs = (await sync(code, { report: report({ scan }) })).json().commands;
  assert.deepEqual(jobs.map((c) => [c.kind, c.args.path]).sort(), [["quarantine", found[1].path], ["repair", found[0].path]]);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /Needs you to look: wp-content\/plugins\/a\/a\.php/);

  const quarantine = [{ id: "q1", path: found[1].path, at: scan.at }];
  await sync(code, { report: report({ scan: { ...scan, found: [found[2]] }, quarantine }), results: jobs.map((c) => ({ id: c.id, ok: true, detail: "" })) });
  assert.equal(sent.length, 2);
  assert.match(sent[1].text, /Done: Moved a virus-like file[\s\S]*|Done: Put back/);
  assert.ok(!sent[1].text.includes("a.php"), "told about it once");

  // The owner puts the file back: the next check finds it again and leaves it.
  const site = (await staff("GET", "/api/wordpress")).json().sites.find((s) => s.domain === "auto.com.ng");
  await staff("POST", `/api/wordpress/${site.id}/job`, { kind: "restore", file: "q1" });
  await admin.ctx.db.query("UPDATE wp_commands SET created_at = now() - interval '2 days', done_at = now() - interval '2 days' WHERE auto");
  const after2 = (await sync(code, { report: report({ scan: { ...scan, found: [found[1]] } }) })).json().commands;
  assert.deepEqual(after2.map((c) => c.kind), ["restore"]);
});
