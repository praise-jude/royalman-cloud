import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";

// The admin Vidora page reads Vidora's summary server to server with a shared token; Vidora itself is faked here.
let admin, staff;
before(async () => { ({ app: admin } = await makeApp()); staff = await login(admin, "praise@royalman.ng"); });
after(async () => { await admin.close(); });

test("admin Vidora page: not connected without a token, sends the token, shows Vidora's summary, survives Vidora being down", async () => {
  admin.ctx.cfg.vidora = { url: "http://127.0.0.1:3600", token: "" };
  let r = (await staff("GET", "/api/vidora")).json();
  assert.equal(r.connected, false);
  assert.match(r.why, /VIDORA_SERVICE_TOKEN/);

  admin.ctx.cfg.vidora.token = "t".repeat(48);
  let asked;
  admin.ctx.vidoraFetch = async (url, o) => { asked = { url, token: o.headers["x-royalman-token"] };
    return new Response(JSON.stringify({ users: { total: 9, saved: 4 }, sales: { all: { naira: 3000, count: 1 } }, fal: { ok: true, balance: 12.5 } }), { status: 200 }); };
  r = (await staff("GET", "/api/vidora")).json();
  assert.equal(asked.url, "http://127.0.0.1:3600/api/service/summary");
  assert.equal(asked.token, "t".repeat(48));
  assert.equal(r.connected, true);
  assert.equal(r.users.saved, 4);
  assert.equal(r.fal.balance, 12.5);

  admin.ctx.vidoraFetch = async () => new Response("{}", { status: 404 });
  assert.match((await staff("GET", "/api/vidora")).json().why, /404/);
  admin.ctx.vidoraFetch = async () => { throw new TypeError("fetch failed"); };
  assert.equal((await staff("GET", "/api/vidora")).json().why, "Vidora isn't running");
});
