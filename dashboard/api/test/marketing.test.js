import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { seedCatalog } from "../src/seed.js";
import { createMarketingCheck, lagosNow, linkedInVersions, nextSlot } from "../src/lib/marketing.js";

let admin, staff;
const calls = [];
// A pretend Facebook and LinkedIn: remembers every request, and answers the way they do.
const fake = async (url, init = {}) => {
  const u = String(url);
  calls.push({ url: u, method: init.method ?? "GET", init });
  const json = (body, status = 200, headers = {}) => ({ ok: status < 300, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => body });
  if (u.includes("graph.facebook.com") && !u.includes("/photos")) return u.includes("BADPAGE") ? json({ error: { message: "Unsupported get request" } }, 400) : json({ id: "123", name: "Royalman Cloud" });
  if (u.includes("/photos")) return json({ id: "photo1", post_id: "123_456" });
  if (u.endsWith("/v2/userinfo")) return json({ sub: "abc123", name: "Jude Ewah" });
  const ver = init.headers?.["linkedin-version"];
  if (u.includes("initializeUpload")) return ver === linkedInVersions()[2] ? json({ value: { uploadUrl: "https://upload.linkedin.test/x", image: "urn:li:image:1" } }) : json({ status: 426, code: "NONEXISTENT_VERSION", message: `Requested version ${ver}01 is not active` }, 426);
  if (u.startsWith("https://upload.linkedin.test")) return json({}, 201);
  if (u.endsWith("/rest/posts")) return json({}, 201, { "x-restli-id": "urn:li:share:77" });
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

const card = async (brand, title, caption = "Hello #Tag (see) _this_ https://royalmancloud.com", extra = {}) => (await staff("POST", "/api/marketing/cards", { brand, title, caption, image: PNG, ...extra })).json().id;

test("marketing: cards need a real picture, and the library lists them without the picture", async () => {
  const bad = await staff("POST", "/api/marketing/cards", { brand: "royalman", title: "x", caption: "", image: Buffer.alloc(300, 1).toString("base64") });
  assert.equal(bad.statusCode, 400);
  const id = await card("royalman", "Website Doctor");
  const list = (await staff("GET", "/api/marketing/cards")).json();
  assert.deepEqual(list.map((c) => [c.id, c.brand, c.title, "image" in c]), [[id, "royalman", "Website Doctor", false]]);
  const img = await staff("GET", `/api/marketing/cards/${id}/image`);
  assert.equal(img.headers["content-type"], "image/png");
});

test("marketing: connecting checks the token; the token is never sent back", async () => {
  const bad = await staff("POST", "/api/marketing/accounts/facebook", { token: "x".repeat(40), accountId: "BADPAGE" });
  assert.equal(bad.statusCode, 400);
  assert.match(bad.json().error, /Facebook said: Unsupported get request/);
  assert.equal((await staff("POST", "/api/marketing/accounts/facebook", { token: "SECRET-FB-TOKEN-1234567890", accountId: "123" })).json().name, "Royalman Cloud");
  assert.equal((await staff("POST", "/api/marketing/accounts/linkedin", { token: "SECRET-LI-TOKEN-1234567890" })).json().name, "Jude Ewah");
  const all = (await staff("GET", "/api/marketing")).body;
  assert.ok(!all.includes("SECRET"), "no token in the page data");
  assert.ok(!(await admin.ctx.db.query("SELECT token_enc FROM marketing_accounts")).rows.some((r) => r.token_enc.includes("SECRET")), "sealed in the database");
});

test("marketing: the autopilot posts the next card once for a scheduled time, rotating brands", async () => {
  const { db } = admin.ctx;
  await db.query("DELETE FROM marketing_cards");
  const a1 = await card("royalman", "R1"), a2 = await card("royalman", "R2"), i1 = await card("inventra", "I1");
  const w1 = await card("wealthora", "W1", "betting", { auto: false });
  const now = lagosNow(), earlier = `${String(Math.max(0, Math.floor((Number(now.hm.slice(0, 2)) * 60 + Number(now.hm.slice(3)) - 5) / 60))).padStart(2, "0")}:${String(((Number(now.hm.slice(0, 2)) * 60 + Number(now.hm.slice(3)) - 5 + 1440) % 1440) % 60).padStart(2, "0")}`;
  await staff("POST", "/api/marketing/settings", { facebook: { enabled: true, times: [earlier], brands: ["royalman", "inventra", "wealthora"] }, linkedin: { enabled: false, times: ["10:00"], brands: ["royalman"] } });

  calls.length = 0;
  const check = createMarketingCheck(admin.ctx);
  await check();
  const fb = calls.filter((c) => c.url.includes("/photos"));
  assert.equal(fb.length, 1, "one post for one scheduled time");
  assert.equal(fb[0].init.body.get("caption"), "Hello #Tag (see) _this_ https://royalmancloud.com");
  assert.equal(fb[0].init.body.get("access_token"), "SECRET-FB-TOKEN-1234567890");
  await check(); await check();
  assert.equal(calls.filter((c) => c.url.includes("/photos")).length, 1, "the same time is never tried twice");

  // the card not allowed on autopilot is never picked; the next time takes a different brand
  const { nextCard } = await import("../src/lib/marketing.js");
  const n = await nextCard(db, "facebook", ["royalman", "inventra", "wealthora"]);
  assert.notEqual(n.id, w1);
  assert.equal(n.brand, "inventra", "a different brand from the one just posted");
  assert.ok([a1, a2].includes((await db.query("SELECT card_id FROM marketing_posts WHERE status = 'posted'")).rows[0].card_id));
  assert.equal(n.id, i1);
});

test("marketing: a failed post is reported once, kept, and not retried in a loop", async () => {
  const { db } = admin.ctx;
  await db.query("DELETE FROM marketing_posts");
  const real = admin.ctx.marketingFetch;
  admin.ctx.marketingFetch = async (u, i) => (String(u).includes("/photos") ? { ok: false, status: 400, headers: { get: () => null }, json: async () => ({ error: { message: "Token expired" } }) } : real(u, i));
  const id = (await db.query("SELECT id FROM marketing_cards WHERE title = 'R1'")).rows[0].id;
  const r = await staff("POST", "/api/marketing/post", { cardId: id, platform: "facebook" });
  assert.equal(r.statusCode, 424, "a partner error goes out as 424");
  assert.match(r.json().error, /Facebook said: Token expired/);
  const p = (await db.query("SELECT status, error FROM marketing_posts")).rows;
  assert.deepEqual(p.map((x) => x.status), ["failed"]);
  assert.equal((await db.query("SELECT 1 FROM notifications WHERE kind = 'marketing'")).rowCount, 1);
  admin.ctx.marketingFetch = real;
});

test("marketing: LinkedIn goes in three steps with the formatting characters escaped; WhatsApp and TikTok are recorded by hand", async () => {
  const { db } = admin.ctx;
  const id = (await db.query("SELECT id FROM marketing_cards WHERE title = 'R2'")).rows[0].id;
  calls.length = 0;
  const r = await staff("POST", "/api/marketing/post", { cardId: id, platform: "linkedin" });
  assert.equal(r.statusCode, 200, r.body);
  const steps = calls.map((c) => c.method + " " + c.url.replace(/^https:\/\/[^/]+/, ""));
  // two versions are refused ("not active") before the third works; then the same version is used for the post
  assert.deepEqual(steps, ["POST /rest/images?action=initializeUpload", "POST /rest/images?action=initializeUpload", "POST /rest/images?action=initializeUpload", "PUT /x", "POST /rest/posts"]);
  assert.equal(calls[4].init.headers["linkedin-version"], linkedInVersions()[2]);
  assert.equal(admin.ctx.liVersion, linkedInVersions()[2], "remembered for next time");
  const body = JSON.parse(calls[4].init.body);
  assert.equal(body.author, "urn:li:person:abc123");
  assert.equal(body.commentary, "Hello #Tag \\(see\\) \\_this\\_ https://royalmancloud.com");
  assert.equal(body.content.media.id, "urn:li:image:1");
  assert.equal((await staff("POST", "/api/marketing/post", { cardId: id, platform: "whatsapp" })).statusCode, 200);
  assert.equal((await staff("POST", "/api/marketing/post", { cardId: id, platform: "tiktok" })).statusCode, 200);
  const page = (await staff("GET", "/api/marketing")).json();
  assert.ok(page.recent.some((p) => p.platform === "whatsapp" && p.how === "manual" && p.status === "posted"));
  assert.notEqual(page.next.whatsapp.id, id, "the card just posted is not the next one");
  assert.equal(nextSlot(["09:00", "17:00"], { date: "2026-12-15", hm: "13:05" }), "today 17:00");
  assert.equal(nextSlot(["09:00", "17:00"], { date: "2026-12-15", hm: "18:00" }), "tomorrow 09:00");
});
