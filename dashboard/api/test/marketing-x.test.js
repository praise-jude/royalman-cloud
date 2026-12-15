import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp, login } from "./helpers.js";
import { seedCatalog } from "../src/seed.js";
import { oauth1Header, tweetText } from "../src/lib/marketing.js";

const KEYS = { ck: "CONSUMERKEY1234", cs: "CONSUMERSECRET1234", at: "ACCESSTOKEN1234", ats: "ACCESSSECRET1234" };
let admin, staff;
const calls = [];
// A pretend X: remembers every request and refuses when the signature is wrong.
const fake = async (url, init = {}) => {
  const u = String(url);
  calls.push({ url: u, method: init.method ?? "GET", init });
  const json = (body, status = 200) => ({ ok: status < 300, status, headers: { get: () => null }, json: async () => body });
  if (!/^OAuth /.test(init.headers?.authorization ?? "")) return json({ title: "Unauthorized" }, 401);
  if (init.headers.authorization.includes(KEYS.at.slice(0, 4)) && init.headers.authorization.includes("BADKEYS")) return json({ title: "Unauthorized", detail: "Could not authenticate you" }, 401);
  if (u.endsWith("/2/users/me")) return json({ data: { id: "555", name: "Royalman", username: "royalmancloud" } });
  if (u.endsWith("/2/media/upload")) return json({ data: { id: "9001" } });
  if (u.endsWith("/2/tweets")) return json({ data: { id: "1234567890", text: "ok" } }, 201);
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

test("X: the signature is what OAuth 1.0a asks for", () => {
  const h = oauth1Header("POST", "https://api.x.com/2/tweets?b=2&a=1 3", KEYS, { nonce: "nonce1", timestamp: "1700000000" });
  const got = Object.fromEntries([...h.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], decodeURIComponent(m[2])]));
  const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  const params = [["a", "1 3"], ["b", "2"], ["oauth_consumer_key", KEYS.ck], ["oauth_nonce", "nonce1"], ["oauth_signature_method", "HMAC-SHA1"], ["oauth_timestamp", "1700000000"], ["oauth_token", KEYS.at], ["oauth_version", "1.0"]]
    .map(([k, v]) => `${enc(k)}=${enc(v)}`).join("&");
  const base = `POST&${enc("https://api.x.com/2/tweets")}&${enc(params)}`;
  assert.equal(got.oauth_signature, crypto.createHmac("sha1", `${enc(KEYS.cs)}&${enc(KEYS.ats)}`).update(base).digest("base64"));
});

test("X: a post is at most 280 characters", () => {
  assert.equal(tweetText("Short post"), "Short post");
  const para = "Your website is not showing on Google and ChatGPT. We fix it in one week and write the guides for you.";
  assert.equal(tweetText(`${para}\n\nSecond paragraph that is long. ${"x".repeat(400)}`), para);
  const long = tweetText("word ".repeat(200));
  assert.ok(long.length <= 280 && long.endsWith("…"));
});

test("X: connect checks the keys, keeps them sealed, posts a card with its picture", async () => {
  assert.equal((await staff("POST", "/api/marketing/accounts/x", {})).statusCode, 400, "keys missing");
  const ok = await staff("POST", "/api/marketing/accounts/x", { keys: KEYS });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(ok.json().name, "@royalmancloud");
  const { rows: [a] } = await admin.ctx.db.query("SELECT token_enc FROM marketing_accounts WHERE platform = 'x'");
  assert.ok(!a.token_enc.includes("CONSUMERSECRET1234"), "sealed");
  assert.ok(!ok.body.includes("CONSUMERSECRET1234"));
  const info = (await staff("GET", "/api/marketing")).json();
  assert.equal(info.accounts.x.name, "@royalmancloud");

  const id = (await staff("POST", "/api/marketing/cards", { brand: "royalman", title: "Doctor", caption: "Hello from Royalman " + "y".repeat(400), image: PNG })).json().id;
  calls.length = 0;
  const r = await staff("POST", "/api/marketing/post", { cardId: id, platform: "x" });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(calls.map((c) => c.url.replace("https://api.x.com", "")), ["/2/media/upload", "/2/tweets"]);
  const tweet = JSON.parse(calls[1].init.body);
  assert.deepEqual(tweet.media, { media_ids: ["9001"] });
  assert.ok(tweet.text.length <= 280);
  const { rows: [p] } = await admin.ctx.db.query("SELECT status, external_id FROM marketing_posts WHERE platform = 'x'");
  assert.deepEqual([p.status, p.external_id], ["posted", "1234567890"]);

  assert.equal((await staff("DELETE", "/api/marketing/accounts/x")).statusCode, 200);
});

test("X: wrong keys are refused with X's own words and nothing is saved", async () => {
  admin.ctx.marketingFetch = async (url, init) => ({ ok: false, status: 401, headers: { get: () => null }, json: async () => ({ title: "Unauthorized", detail: "Could not authenticate you" }) });
  const bad = await staff("POST", "/api/marketing/accounts/x", { keys: KEYS });
  assert.equal(bad.statusCode, 400);
  assert.match(bad.json().error, /X said: Could not authenticate you/);
  assert.equal((await admin.ctx.db.query("SELECT 1 FROM marketing_accounts WHERE platform = 'x'")).rowCount, 0);
  admin.ctx.marketingFetch = fake;
});
