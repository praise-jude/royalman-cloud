import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeApp, login } from "./helpers.js";

// The deploy script's folder is replaced by a temp folder holding one finished and one running deploy.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rc-deploys-"));
const ID = "20261109T230641-5f801a9";
let app, admin, ro;

before(async () => {
  fs.writeFileSync(path.join(dir, "history.json"), JSON.stringify([
    { id: "20261110T080000-e33326f", sha: "e33326f".padEnd(40, "0"), status: "running", step: "building", message: "Admin login label" },
    { id: ID, sha: "5f801a9".padEnd(40, "0"), status: "live", durationSec: 312, message: "Deploy: tests run with NODE_ENV=test" },
  ]));
  fs.writeFileSync(path.join(dir, `${ID}.log`), "▶ Cloning\nok\n▶ Building\ndone\n");
  ({ app } = await makeApp({ platformDeployDir: dir, deploy: { repo: "praise-jude/royalman-cloud", branch: "main" } }));
  admin = await login(app, "praise@royalman.ng");
  ro = await login(app, "ada@royalman.ng");
});
after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test("deploys: history newest first, with repo and branch", async () => {
  const r = (await ro("GET", "/api/platform/deploys")).json();
  assert.equal(r.enabled, true);
  assert.equal(r.branch, "main");
  assert.deepEqual(r.history.map((d) => d.status), ["running", "live"]);
});

test("deploys: the build log can be followed from an offset", async () => {
  const all = (await ro("GET", `/api/platform/deploys/${ID}/log`)).json();
  assert.match(all.text, /Cloning[\s\S]*done/);
  const more = (await ro("GET", `/api/platform/deploys/${ID}/log?from=${all.next}`)).json();
  assert.equal(more.text, "", "nothing new yet");
  fs.appendFileSync(path.join(dir, `${ID}.log`), "▶ Health check\n");
  assert.equal((await ro("GET", `/api/platform/deploys/${ID}/log?from=${all.next}`)).json().text, "▶ Health check\n");
  assert.equal((await ro("GET", "/api/platform/deploys/..%2F..%2Fetc%2Fpasswd/log")).statusCode, 400);
  assert.equal((await ro("GET", "/api/platform/deploys/20261109T000000-0000000/log")).statusCode, 404);
});

test("deploys: 'Deploy now' drops one request for the server; read-only users can't", async () => {
  assert.equal((await ro("POST", "/api/platform/deploys/run", {})).statusCode, 403);
  const r = await admin("POST", "/api/platform/deploys/run", {});
  assert.equal(r.statusCode, 200, r.body);
  assert.ok(fs.existsSync(path.join(dir, "request")));
  assert.equal((await admin("POST", "/api/platform/deploys/run", {})).statusCode, 409, "only one request at a time");
  assert.ok((await ro("GET", "/api/platform/deploys")).json().requested);
});
