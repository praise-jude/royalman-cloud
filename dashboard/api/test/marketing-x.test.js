import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp, login } from "./helpers.js";
import { seedCatalog } from "../src/seed.js";
import { createContext } from "../src/context.js";
import { buildPortalApp } from "../src/portal/app.js";
import { tweetText } from "../src/lib/marketing.js";

const CALLBACK = "https://royalmancloud.com/api/hooks/x/callback";
let admin, staff, portal, cfg;
const calls = [];
let creditsLeft = true, tokenSeq = 0;
// A pretend X: checks the confidential-client login, the PKCE verifier and the bearer token on every call.
let challenge = "";
const fake = async (url, init = {}) => {
  const u = String(url);
  calls.push({ url: u, method: init.method ?? "GET", init });
  const json = (body, status = 200) => ({ ok: status < 300, status, headers: { get: () => null }, json: async () => body });
  if (u.endsWith("/2/oauth2/token")) {
    const f = new URLSearchParams(init.body);
    assert.equal(init.headers.authorization, `Basic ${Buffer.from("CLIENTID123:CLIENTSECRET123").toString("base64")}`, "confidential client logs in with Basic");
    if (f.get("grant_type") === "authorization_code") {
      assert.equal(f.get("redirect_uri"), CALLBACK);
      const ok = crypto.createHash("sha256").update(f.get("code_verifier")).digest("base64url") === challenge;
      return ok && f.get("code") === "GOODCODE" ? json({ access_token: `ACCESS-${++tokenSeq}`, refresh_token: `REFRESH-${tokenSeq}`, expires_in: 7200, scope: "tweet.write" }) : json({ error: "invalid_request", error_description: "bad code or verifier" }, 400);
    }
    if (f.get("grant_type") === "refresh_token") return f.get("refresh_token") === `REFRESH-${tokenSeq}` ? json({ access_token: `ACCESS-${++tokenSeq}`, refresh_token: `REFRESH-${tokenSeq}`, expires_in: 7200 }) : json({ error: "invalid_grant" }, 400);
  }
  assert.match(init.headers?.authorization ?? "", /^Bearer ACCESS-\d+$/);
  if (u.endsWith("/2/users/me")) return json({ data: { id: "555", name: "Royalman", username: "royalmancloud" } });
  if (!creditsLeft) return json({ title: "CreditsDepleted", detail: "Your enrolled account does not have any credits to fulfill this request." }, 402);
  if (u.endsWith("/2/media/upload")) {
    assert.ok(!init.body.has("media_type"), "X refuses fields it does not know");
    return json({ data: { id: "9001" } });
  }
  if (u.endsWith("/2/tweets")) return json({ data: { id: "1234567890", text: "ok" } }, 201);
  throw new Error(`unexpected request ${u}`);
};
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(200, 7)]).toString("base64");

before(async () => {
  ({ app: admin, cfg } = await makeApp({ portalUrl: "https://royalmancloud.com", dashboardUrl: "https://admin.royalmancloud.com" }));
  await seedCatalog(admin.ctx.db);
  admin.ctx.marketingFetch = fake;
  const pctx = await createContext({ ...cfg, service: "portal" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false; pctx.marketingFetch = fake;
  portal = await buildPortalApp(cfg, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

test("X: a post is at most 280 characters", () => {
  assert.equal(tweetText("Short post"), "Short post");
  const para = "Your website is not showing on Google and ChatGPT. We fix it in one week and write the guides for you.";
  assert.equal(tweetText(`${para}\n\nSecond paragraph that is long. ${"x".repeat(400)}`), para);
  const long = tweetText("word ".repeat(200));
  assert.ok(long.length <= 280 && long.endsWith("…"));
});

test("X: only a signed-in admin can save the app, connect or post; the secret is never sent back", async () => {
  assert.equal((await admin.inject({ method: "POST", url: "/api/marketing/x/connect" })).statusCode, 401);
  assert.equal((await admin.inject({ method: "POST", url: "/api/marketing/x/app", payload: { clientId: "CLIENTID123", clientSecret: "CLIENTSECRET123" } })).statusCode, 401);
  assert.equal((await staff("POST", "/api/marketing/x/connect")).statusCode, 400, "no app saved yet");
  const saved = await staff("POST", "/api/marketing/x/app", { clientId: "CLIENTID123", clientSecret: "CLIENTSECRET123" });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal(saved.json().callbackUrl, CALLBACK);
  assert.ok(!saved.body.includes("CLIENTSECRET123"));
  const { rows: [s] } = await admin.ctx.db.query("SELECT value FROM settings WHERE key = 'x_app'");
  assert.ok(!JSON.stringify(s.value).includes("CLIENTSECRET123"), "sealed in the database");
  assert.ok(!(await staff("GET", "/api/marketing")).body.includes("CLIENTSECRET123"));
  // the old four-key way is gone
  assert.equal((await staff("POST", "/api/marketing/accounts/x", { token: "x".repeat(40) })).statusCode, 400);
});

test("X: Connect X sends the admin to X with PKCE, and the callback checks state and the code verifier", async () => {
  const start = (await staff("POST", "/api/marketing/x/connect")).json().url;
  const u = new URL(start);
  assert.equal(u.origin + u.pathname, "https://x.com/i/oauth2/authorize");
  assert.equal(u.searchParams.get("response_type"), "code");
  assert.equal(u.searchParams.get("client_id"), "CLIENTID123");
  assert.equal(u.searchParams.get("redirect_uri"), CALLBACK);
  assert.equal(u.searchParams.get("code_challenge_method"), "S256");
  assert.deepEqual(u.searchParams.get("scope").split(" ").sort(), ["media", "offline.access", "tweet.read", "tweet.write", "users.read"]);
  assert.ok(!start.includes("CLIENTSECRET123"));
  challenge = u.searchParams.get("code_challenge");
  const state = u.searchParams.get("state");

  const bad = await portal.inject({ method: "GET", url: `/api/hooks/x/callback?code=GOODCODE&state=not-a-state` });
  assert.equal(bad.statusCode, 302);
  assert.match(bad.headers.location.replace(/\+/g, " "), /x=error.*expired or was already used/);
  assert.equal((await admin.ctx.db.query("SELECT 1 FROM marketing_accounts WHERE platform = 'x'")).rowCount, 0);

  const ok = await portal.inject({ method: "GET", url: `/api/hooks/x/callback?code=GOODCODE&state=${state}` });
  assert.equal(ok.statusCode, 302);
  assert.match(ok.headers.location, /^https:\/\/admin\.royalmancloud\.com\/marketing\?x=connected&name=%40royalmancloud/);
  const { rows: [a] } = await admin.ctx.db.query("SELECT token_enc, account_name FROM marketing_accounts WHERE platform = 'x'");
  assert.equal(a.account_name, "@royalmancloud");
  assert.ok(!a.token_enc.includes("ACCESS-") && !a.token_enc.includes("REFRESH-"), "tokens are sealed");
  assert.equal((await staff("GET", "/api/marketing")).json().accounts.x.name, "@royalmancloud");

  // the same link cannot be used twice
  const again = await portal.inject({ method: "GET", url: `/api/hooks/x/callback?code=GOODCODE&state=${state}` });
  assert.match(again.headers.location, /x=error/);
  // X saying no (the admin pressed Cancel) comes back as a plain message
  assert.match((await portal.inject({ method: "GET", url: "/api/hooks/x/callback?error=access_denied" })).headers.location, /X\+said%3A\+access_denied|X\+said:\+access_denied/);
});

test("X: the admin is sent back to the address they started from, and only to our own domain", async () => {
  // staff() adds the session cookie; pass the origin as a header
  const mk = async (origin) => {
    const u = new URL((await staff("POST", "/api/marketing/x/connect", undefined, origin ? { origin } : {})).json().url);
    return u.searchParams.get("state");
  };
  await admin.ctx.db.query("DELETE FROM marketing_accounts WHERE platform = 'x'");
  const s1 = await mk("https://admin.royalmancloud.com");
  assert.match((await portal.inject({ method: "GET", url: `/api/hooks/x/callback?error=access_denied&state=${s1}` })).headers.location, /^https:\/\/admin\.royalmancloud\.com\/marketing\?x=error/);
  const s2 = await mk("https://evil.example.com");
  assert.match((await portal.inject({ method: "GET", url: `/api/hooks/x/callback?error=access_denied&state=${s2}` })).headers.location, /^https:\/\/admin\.royalmancloud\.com\/marketing/, "falls back to the dashboard address");
  const { rows } = await admin.ctx.db.query("SELECT 1 FROM marketing_oauth");
  assert.equal(rows.length, 0, "cancelled attempts are forgotten");
});

test("X: wrong verifier is refused by X and nothing is saved", async () => {
  await admin.ctx.db.query("DELETE FROM marketing_accounts WHERE platform = 'x'");
  const u = new URL((await staff("POST", "/api/marketing/x/connect")).json().url);
  challenge = "some-other-challenge";
  const r = await portal.inject({ method: "GET", url: `/api/hooks/x/callback?code=GOODCODE&state=${u.searchParams.get("state")}` });
  assert.match(r.headers.location, /x=error&msg=X\+said[:%3A]+\+bad\+code\+or\+verifier/);
  assert.equal((await admin.ctx.db.query("SELECT 1 FROM marketing_accounts WHERE platform = 'x'")).rowCount, 0);
});

async function connect() {
  const u = new URL((await staff("POST", "/api/marketing/x/connect")).json().url);
  challenge = u.searchParams.get("code_challenge");
  await portal.inject({ method: "GET", url: `/api/hooks/x/callback?code=GOODCODE&state=${u.searchParams.get("state")}` });
}

test("X: posts a card with its picture, renews the access token when it ran out and keeps the new refresh token", async () => {
  await connect();
  const id = (await staff("POST", "/api/marketing/cards", { brand: "royalman", title: "Doctor", caption: "Hello from Royalman " + "y".repeat(400), image: PNG })).json().id;
  calls.length = 0;
  const r = await staff("POST", "/api/marketing/post", { cardId: id, platform: "x" });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(calls.map((c) => c.url.replace("https://api.x.com", "")), ["/2/media/upload", "/2/tweets"]);
  const tweet = JSON.parse(calls[1].init.body);
  assert.deepEqual(tweet.media, { media_ids: ["9001"] });
  assert.ok(tweet.text.length <= 280);

  // two hours later: the access token has run out, so it is renewed first, and the new refresh token replaces the old
  const { rows: [row] } = await admin.ctx.db.query("SELECT token_enc FROM marketing_accounts WHERE platform = 'x'");
  const tok = JSON.parse(await admin.ctx.sealer.open(row.token_enc));
  tok.exp = Date.now() - 1000;
  await admin.ctx.db.query("UPDATE marketing_accounts SET token_enc = $1 WHERE platform = 'x'", [await admin.ctx.sealer.seal(JSON.stringify(tok))]);
  const refreshedFrom = tok.refresh;
  calls.length = 0;
  assert.equal((await staff("POST", "/api/marketing/post", { cardId: id, platform: "x" })).statusCode, 200);
  assert.equal(calls[0].url, "https://api.x.com/2/oauth2/token");
  const { rows: [after2] } = await admin.ctx.db.query("SELECT token_enc FROM marketing_accounts WHERE platform = 'x'");
  const tok2 = JSON.parse(await admin.ctx.sealer.open(after2.token_enc));
  assert.notEqual(tok2.refresh, refreshedFrom);
  assert.ok(tok2.exp > Date.now());
});

test("X: when X rejects a post (no API credits) the message says so, and it is kept and reported", async () => {
  creditsLeft = false;
  const id = (await staff("GET", "/api/marketing/cards")).json()[0].id;
  const r = await staff("POST", "/api/marketing/post", { cardId: id, platform: "x" });
  assert.equal(r.statusCode, 424);
  assert.match(r.json().error, /no API credits left/);
  const { rows: [p] } = await admin.ctx.db.query("SELECT status, error FROM marketing_posts WHERE platform = 'x' AND status = 'failed'");
  assert.match(p.error, /credits/);
  assert.equal((await admin.ctx.db.query("SELECT 1 FROM notifications WHERE kind = 'marketing' AND subject LIKE 'X post%'")).rowCount, 1);
  creditsLeft = true;
});

test("X: disconnecting forgets the tokens", async () => {
  assert.equal((await staff("DELETE", "/api/marketing/accounts/x")).statusCode, 200);
  assert.equal((await admin.ctx.db.query("SELECT 1 FROM marketing_accounts WHERE platform = 'x'")).rowCount, 0);
});

test("X text keeps the link: opening paragraphs that fit, the 👇 line, then the link", async () => {
  const caption = `🤖 A chatbot on your website that never sleeps.\n\n${"It answers customers and takes payment, day and night. ".repeat(5)}\n\nSet it up today 👇\nhttps://royalmancloud.com/shop-assistant\n💬 WhatsApp: +234 803 000 0000\n\n#RoyalmanCloud #NaijaBusiness`;
  const t = tweetText(caption);
  assert.ok(t.length <= 280, String(t.length));
  assert.ok(t.startsWith("🤖 A chatbot on your website that never sleeps."));
  assert.ok(t.endsWith("Set it up today 👇\nhttps://royalmancloud.com/shop-assistant"));
  assert.match(t, /It answers customers/);
  assert.ok(!t.includes("#RoyalmanCloud"), "hashtags and the WhatsApp line give way to the text");
});
