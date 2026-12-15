import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { seedCatalog } from "../src/seed.js";

const TOKEN = "123456789:AAFakeBotTokenForTestsOnly_abcdefghij";
let admin, staff, botIsAdmin = true;
const calls = [];
// A pretend Telegram.
const fake = async (url, init = {}) => {
  const u = String(url), method = u.split("/").pop();
  calls.push({ method, url: u, init });
  const json = (result, ok = true, description) => ({ ok: true, status: ok ? 200 : 400, json: async () => (ok ? { ok: true, result } : { ok: false, description }) });
  if (!u.includes(`/bot${TOKEN}/`)) return json(null, false, "Unauthorized");
  if (method === "getMe") return json({ id: 777, username: "royalman_bot" });
  if (method === "getChat") { const b = JSON.parse(init.body); return /nope/.test(b.chat_id) ? json(null, false, "Bad Request: chat not found") : json({ id: -100123, title: "Royalman Cloud", username: "royalmancloud" }); }
  if (method === "getChatMember") return json({ status: botIsAdmin ? "administrator" : "member", can_post_messages: botIsAdmin });
  if (method === "sendPhoto") return json({ message_id: 41 });
  if (method === "sendMessage") return json({ message_id: 42 });
  throw new Error(`unexpected request ${u}`);
};
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(200, 7)]).toString("base64");

before(async () => {
  ({ app: admin } = await makeApp());
  await seedCatalog(admin.ctx.db);
  admin.ctx.marketingFetch = fake;
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await admin.close(); });

test("Telegram: the bot must be an admin of the channel; wrong channel and wrong token are refused in plain words", async () => {
  const noChat = await staff("POST", "/api/marketing/accounts/telegram", { token: TOKEN, accountId: "@nope" });
  assert.equal(noChat.statusCode, 400);
  assert.match(noChat.json().error, /Telegram said: Bad Request: chat not found/);
  const badToken = await staff("POST", "/api/marketing/accounts/telegram", { token: "000000000:WRONGTOKENWRONGTOKENWRONGTOKEN", accountId: "@royalmancloud" });
  assert.match(badToken.json().error, /Telegram said: Unauthorized/);
  botIsAdmin = false;
  const notAdmin = await staff("POST", "/api/marketing/accounts/telegram", { token: TOKEN, accountId: "@royalmancloud" });
  assert.equal(notAdmin.statusCode, 400);
  assert.match(notAdmin.json().error, /Add @royalman_bot to the channel as an administrator/);
  assert.equal((await admin.ctx.db.query("SELECT 1 FROM marketing_accounts WHERE platform = 'telegram'")).rowCount, 0);
  botIsAdmin = true;
});

test("Telegram: connect keeps the token sealed; a card goes out as a picture with its text", async () => {
  const ok = await staff("POST", "/api/marketing/accounts/telegram", { token: TOKEN, accountId: "royalmancloud" });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(ok.json().name, "Royalman Cloud");
  const { rows: [a] } = await admin.ctx.db.query("SELECT token_enc, account_id FROM marketing_accounts WHERE platform = 'telegram'");
  assert.equal(a.account_id, "-100123", "kept as the channel's number, so a rename does not break it");
  assert.ok(!a.token_enc.includes("AAFakeBot") && !ok.body.includes("AAFakeBot"));

  const id = (await staff("POST", "/api/marketing/cards", { brand: "royalman", title: "Doctor", caption: "Short text with link https://royalmancloud.com", image: PNG })).json().id;
  calls.length = 0;
  const r = await staff("POST", "/api/marketing/post", { cardId: id, platform: "telegram" });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(calls.map((c) => c.method), ["sendPhoto"]);
  assert.equal(calls[0].init.body.get("chat_id"), "-100123");
  assert.equal(calls[0].init.body.get("caption"), "Short text with link https://royalmancloud.com");
  assert.ok(calls[0].init.body.get("photo") instanceof Blob);

  // a long text does not fit under the picture: it follows as a message
  const long = (await staff("POST", "/api/marketing/cards", { brand: "royalman", title: "Long", caption: "word ".repeat(400), image: PNG })).json().id;
  calls.length = 0;
  assert.equal((await staff("POST", "/api/marketing/post", { cardId: long, platform: "telegram" })).statusCode, 200);
  assert.deepEqual(calls.map((c) => c.method), ["sendPhoto", "sendMessage"]);
  assert.equal(calls[0].init.body.get("caption"), null);
  const { rows } = await admin.ctx.db.query("SELECT status, external_id FROM marketing_posts WHERE platform = 'telegram' ORDER BY at");
  assert.deepEqual(rows.map((p) => p.status), ["posted", "posted"]);
});

test("Telegram: when Telegram refuses, the message is kept and the owner is told once", async () => {
  admin.ctx.marketingFetch = async () => ({ ok: false, status: 403, json: async () => ({ ok: false, description: "Forbidden: bot was kicked from the channel chat" }) });
  const id = (await staff("GET", "/api/marketing/cards")).json()[0].id;
  const r = await staff("POST", "/api/marketing/post", { cardId: id, platform: "telegram" });
  assert.equal(r.statusCode, 424);
  assert.match(r.json().error, /bot was kicked/);
  assert.ok(!r.body.includes("AAFakeBot"), "the token never shows in an error");
  assert.equal((await admin.ctx.db.query("SELECT 1 FROM notifications WHERE kind = 'marketing' AND subject LIKE 'Telegram post%'")).rowCount, 1);
  admin.ctx.marketingFetch = fake;
});
