import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { seedCatalog } from "../src/seed.js";

let admin;
const mails = [];
before(async () => {
  ({ app: admin } = await makeApp());
  await seedCatalog(admin.ctx.db);
  admin.ctx.sendMail = async (m) => { mails.push(m); return { ok: true }; };
});
after(async () => { await admin.close(); });

const post = (url, payload) => admin.inject({ method: "POST", url, payload });
const linkToken = (m) => /reset-password\?token=([\w-]+)/.exec(m.text)[1];

test("forgot password: the same answer for any email, a mail only for a real account", async () => {
  const unknown = await post("/api/auth/forgot", { email: "nobody@example.com" });
  assert.equal(unknown.statusCode, 200);
  assert.equal(mails.length, 0);
  const real = await post("/api/auth/forgot", { email: "Praise@royalman.ng" });
  assert.equal(real.statusCode, 200);
  assert.deepEqual(real.json(), unknown.json(), "can't tell which emails exist");
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, "praise@royalman.ng");
  assert.match(mails[0].text, /30 minutes/);
});

test("reset password: the link works once, the new password works, the old one and old sessions don't", async () => {
  mails.length = 0;
  const before = await login(admin, "praise@royalman.ng"); // a signed-in session that must stop working
  assert.equal((await before("GET", "/api/auth/me")).statusCode, 200);
  await post("/api/auth/forgot", { email: "praise@royalman.ng" });
  const token = linkToken(mails[0]);

  assert.equal((await post("/api/auth/reset", { token, password: "short" })).statusCode, 400, "too short");
  assert.equal((await post("/api/auth/reset", { token: "x".repeat(43), password: "a-brand-new-password-1" })).statusCode, 400, "unknown link");
  const ok = await post("/api/auth/reset", { token, password: "a-brand-new-password-1" });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal((await post("/api/auth/reset", { token, password: "another-password-2345" })).statusCode, 400, "second use");

  assert.equal((await post("/api/auth/login", { email: "praise@royalman.ng", password: "a-brand-new-password-1" })).statusCode, 200);
  assert.equal((await post("/api/auth/login", { email: "praise@royalman.ng", password: "the-old-password" })).statusCode, 401);
  assert.equal((await before("GET", "/api/auth/me")).statusCode, 401, "old session ended");
});

test("reset password: an expired link and an older link do not work", async () => {
  mails.length = 0;
  await post("/api/auth/forgot", { email: "praise@royalman.ng" });
  await post("/api/auth/forgot", { email: "praise@royalman.ng" });
  const [oldLink, newLink] = mails.map(linkToken);
  assert.equal((await post("/api/auth/reset", { token: oldLink, password: "yet-another-password-3" })).statusCode, 400, "replaced by the newer link");
  await admin.ctx.db.query("UPDATE password_resets SET expires_at = now() - interval '1 minute'");
  assert.equal((await post("/api/auth/reset", { token: newLink, password: "yet-another-password-3" })).statusCode, 400, "expired");
});
