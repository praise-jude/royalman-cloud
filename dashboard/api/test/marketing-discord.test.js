import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { seedCatalog } from "../src/seed.js";
import { DISCORD_HOOK } from "../src/lib/marketing.js";

const HOOK = "https://discord.com/api/webhooks/123456789012345678/FakeWebhookTokenForTestsOnly_abcdefghij";
let admin, staff;
const calls = [];
// A pretend Discord: GET on the hook says what it is; POST with ?wait=true returns the message.
const fake = async (url, init = {}) => {
  const u = String(url);
  calls.push({ url: u, init });
  const res = (status, body) => ({ ok: status < 300, status, json: async () => body });
  if (!u.startsWith(HOOK)) return res(401, { message: "Invalid Webhook Token", code: 50027 });
  if (!init.method || init.method === "GET") return res(200, { id: "123456789012345678", name: "Royalman Cloud", channel_id: "555" });
  return res(200, { id: String(900 + calls.length), channel_id: "555" });
};
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(200, 7)]).toString("base64");

before(async () => {
  ({ app: admin } = await makeApp());
  await seedCatalog(admin.ctx.db);
  admin.ctx.marketingFetch = fake;
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await admin.close(); });

test("Discord: only a real webhook address is taken", () => {
  assert.ok(DISCORD_HOOK.test(HOOK));
  assert.ok(DISCORD_HOOK.test("https://discordapp.com/api/webhooks/1/abc-DEF_1"));
  assert.ok(DISCORD_HOOK.test("https://ptb.discord.com/api/v10/webhooks/1/abc"));
  assert.ok(!DISCORD_HOOK.test("https://evil.example/api/webhooks/1/abc"));
  assert.ok(!DISCORD_HOOK.test("https://discord.com.evil.example/api/webhooks/1/abc"));
  assert.ok(!DISCORD_HOOK.test("http://discord.com/api/webhooks/1/abc"));
  assert.ok(!DISCORD_HOOK.test(`${HOOK}/slack`));
});

test("Discord: a wrong address or a deleted webhook is refused in plain words, nothing saved", async () => {
  const wrong = await staff("POST", "/api/marketing/accounts/discord", { token: "https://example.com/not-a-discord-webhook-at-all" });
  assert.equal(wrong.statusCode, 400);
  assert.match(wrong.json().error, /isn't a Discord webhook address/);
  const gone = await staff("POST", "/api/marketing/accounts/discord", { token: "https://discord.com/api/webhooks/123456789012345678/DeletedWebhookTokenxxxxxxxxxxxxxxx" });
  assert.equal(gone.statusCode, 400);
  assert.match(gone.json().error, /Discord said: Invalid Webhook Token/);
  assert.ok(!gone.body.includes("DeletedWebhookToken"), "the webhook never shows in an error");
  assert.equal((await admin.ctx.db.query("SELECT 1 FROM marketing_accounts WHERE platform = 'discord'")).rowCount, 0);
});

test("Discord: connect keeps the webhook sealed; a card goes out as its picture with the write-up, no pings, no preview", async () => {
  const ok = await staff("POST", "/api/marketing/accounts/discord", { token: HOOK });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(ok.json().name, 'webhook "Royalman Cloud"');
  const { rows: [a] } = await admin.ctx.db.query("SELECT token_enc, account_id FROM marketing_accounts WHERE platform = 'discord'");
  assert.equal(a.account_id, "555");
  assert.ok(!a.token_enc.includes("FakeWebhook") && !ok.body.includes("FakeWebhook"));
  assert.ok(!(await staff("GET", "/api/marketing")).body.includes("FakeWebhook"));

  const id = (await staff("POST", "/api/marketing/cards", { brand: "royalman", title: "Doctor", caption: "Fix your site @everyone https://royalmancloud.com", image: PNG })).json().id;
  calls.length = 0;
  const r = await staff("POST", "/api/marketing/post", { cardId: id, platform: "discord" });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${HOOK}?wait=true`);
  assert.equal(calls[0].init.method, "POST");
  const p = JSON.parse(calls[0].init.body.get("payload_json"));
  assert.equal(p.content, "Fix your site @everyone https://royalmancloud.com?via=dc-doctor");
  assert.deepEqual(p.allowed_mentions, { parse: [] });
  assert.equal(p.flags, 4);
  assert.ok(calls[0].init.body.get("files[0]") instanceof Blob);

  // a long write-up: the picture with the first 2,000 characters, the rest follows
  const long = (await staff("POST", "/api/marketing/cards", { brand: "royalman", title: "Long", caption: "word ".repeat(560), image: PNG })).json().id;
  calls.length = 0;
  assert.equal((await staff("POST", "/api/marketing/post", { cardId: long, platform: "discord" })).statusCode, 200);
  assert.equal(calls.length, 2);
  assert.ok(JSON.parse(calls[0].init.body.get("payload_json")).content.length <= 2000);
  const more = JSON.parse(calls[1].init.body);
  assert.ok(more.content.length > 0 && more.content.length <= 2000);
  assert.deepEqual(more.allowed_mentions, { parse: [] });
  const { rows } = await admin.ctx.db.query("SELECT status, external_id FROM marketing_posts WHERE platform = 'discord' ORDER BY at");
  assert.deepEqual(rows.map((x) => x.status), ["posted", "posted"]);
  assert.ok(rows[0].external_id);
});

test("Discord: when Discord refuses, the reason is kept without the webhook", async () => {
  admin.ctx.marketingFetch = async () => ({ ok: false, status: 404, json: async () => ({ message: "Unknown Webhook", code: 10015 }) });
  const id = (await staff("GET", "/api/marketing/cards")).json()[0].id;
  const r = await staff("POST", "/api/marketing/post", { cardId: id, platform: "discord" });
  assert.equal(r.statusCode, 424);
  assert.match(r.json().error, /Unknown Webhook/);
  assert.ok(!r.body.includes("FakeWebhook"));
  const { rows: [p] } = await admin.ctx.db.query("SELECT status, error FROM marketing_posts WHERE platform = 'discord' ORDER BY at DESC LIMIT 1");
  assert.equal(p.status, "failed");
  assert.ok(!p.error.includes("FakeWebhook"));
  admin.ctx.marketingFetch = fake;
});

test("Discord: settings take times and brands like the others", async () => {
  const r = await staff("POST", "/api/marketing/settings", { discord: { enabled: true, times: ["11:00"], brands: ["royalman"] } });
  assert.equal(r.statusCode, 200, r.body);
  const m = (await staff("GET", "/api/marketing")).json();
  assert.deepEqual(m.settings.discord, { enabled: true, times: ["11:00"], brands: ["royalman"] });
  assert.ok(m.nextAt.discord);
  assert.equal(m.accounts.discord.id, "555");
});

test("TikTok never gets a betting card: not offered, not reminded, not recorded; WhatsApp still can", async () => {
  await admin.ctx.db.query("UPDATE marketing_cards SET active = false");
  const bet = (await staff("POST", "/api/marketing/cards", { brand: "wealthora", title: "Match tips", caption: "Today's tips", image: PNG, auto: false })).json().id;
  const m = (await staff("GET", "/api/marketing")).json();
  assert.equal(m.next.tiktok, null, "the only card is a betting card, so TikTok has nothing to offer");
  assert.equal(m.next.whatsapp?.id, bet);
  const r = await staff("POST", "/api/marketing/post", { cardId: bet, platform: "tiktok" });
  assert.equal(r.statusCode, 400);
  assert.match(r.json().error, /Betting cards can't go to TikTok/);
  assert.equal((await admin.ctx.db.query("SELECT 1 FROM marketing_posts WHERE card_id = $1 AND platform = 'tiktok'", [bet])).rowCount, 0);
  assert.equal((await staff("POST", "/api/marketing/post", { cardId: bet, platform: "whatsapp" })).statusCode, 200);
  const ok = (await staff("POST", "/api/marketing/cards", { brand: "royalman", title: "Hosting", caption: "Host with us", image: PNG })).json().id;
  assert.equal((await staff("GET", "/api/marketing")).json().next.tiktok?.id, ok);
});
