import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { seedCatalog } from "../src/seed.js";

let admin, call;
const calls = [];
before(async () => {
  ({ app: admin } = await makeApp());
  await seedCatalog(admin.ctx.db);
  call = await login(admin, "praise@royalman.ng");
  admin.ctx.whatsappFetch = async (url, opts) => {
    calls.push({ url, auth: opts.headers.authorization });
    return opts.headers.authorization === "Bearer GOOD-TOKEN"
      ? { ok: true, status: 200, json: async () => ({ display_phone_number: "+234 803 630 5562", verified_name: "Royalman" }) }
      : { ok: false, status: 400, json: async () => ({ error: { message: "Invalid OAuth access token" } }) };
  };
});
after(async () => { await admin.close(); });

test("WhatsApp setup: starts off, a wrong token is refused and nothing is saved", async () => {
  assert.equal((await call("GET", "/api/whatsapp-setup")).json().configured, false);
  const bad = await call("POST", "/api/whatsapp-setup", { token: "BAD", phoneNumberId: "123456", appSecret: "shh" });
  assert.equal(bad.statusCode, 424);
  assert.match(bad.json().error, /Invalid OAuth/);
  assert.equal((await call("GET", "/api/whatsapp-setup")).json().saved, false);
  assert.equal((await call("POST", "/api/whatsapp-setup", { token: "GOOD-TOKEN", appSecret: "shh" })).statusCode, 400, "number ID missing");
});

test("WhatsApp setup: good values connect, secrets are sealed and never returned, disconnect turns it off", async () => {
  const ok = await call("POST", "/api/whatsapp-setup", { token: "GOOD-TOKEN", phoneNumberId: "123456", appSecret: "shh-secret" });
  assert.equal(ok.statusCode, 200, ok.body);
  const v = ok.json();
  assert.equal(v.configured, true);
  assert.equal(v.displayNumber, "2348036305562");
  assert.ok(v.verifyToken.length >= 16, "a verify token is made when none is given");
  assert.equal(admin.ctx.whatsapp.businessNumber, "2348036305562");
  assert.ok(!ok.body.includes("GOOD-TOKEN") && !ok.body.includes("shh-secret"), "secrets never go back to the browser");
  const { rows: [row] } = await admin.ctx.db.query("SELECT value FROM settings WHERE key = 'whatsapp'");
  assert.ok(!JSON.stringify(row.value).includes("GOOD-TOKEN") && !JSON.stringify(row.value).includes("shh-secret"), "sealed in the database");
  // Keeping the saved secrets when only the template changes
  const again = await call("POST", "/api/whatsapp-setup", { template: "alerts_v1" });
  assert.equal(again.statusCode, 200, again.body);
  assert.equal(again.json().template, "alerts_v1");
  assert.equal(again.json().verifyToken, v.verifyToken);
  const off = await call("DELETE", "/api/whatsapp-setup");
  assert.equal(off.json().configured, false);
  assert.equal(admin.ctx.whatsapp.configured, false);
});
