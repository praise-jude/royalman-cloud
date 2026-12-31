import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { walletMove } from "../src/lib/vtu.js";
import { readImageRequest, runwareImages, priceEach, AI_DEFAULTS } from "../src/lib/ai-api.js";

// Runware is never called: ctx.runwareImages fakes it, and runwareImages() gets a fake fetch.
let admin, portal, pctx, db, staff;
let fake = async (_cfg, r) => ({ images: Array.from({ length: r.count }, (_, i) => ({ url: `https://im.runware.ai/fake-${i}.webp` })), cost: 0.002 * r.count });
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test", korapaySecret: "" });
  admin = app;
  db = admin.ctx.db;
  const pcfg = { ...cfg, service: "portal", portalUrl: "http://portal.test", runware: { apiKey: "test-runware-key-not-real" } };
  pctx = await createContext(pcfg, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  pctx.runwareImages = (c, r) => fake(c, r);
  portal = await buildPortalApp(pcfg, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

test("AI API request rules", () => {
  assert.deepEqual(readImageRequest({ prompt: "a red car" }), { model: "flux-schnell", prompt: "a red car", width: 1024, height: 1024, count: 1, format: "webp", seed: undefined });
  assert.match(readImageRequest({ prompt: "x" }).error, /prompt/);
  assert.match(readImageRequest({ prompt: "a car", width: 1000 }).error, /multiple of 64/);
  assert.match(readImageRequest({ prompt: "a car", width: 4096 }).error, /width/);
  assert.match(readImageRequest({ prompt: "a car", count: 5 }).error, /count/);
  assert.match(readImageRequest({ prompt: "a car", model: "dall-e" }).error, /unknown model/);
  assert.match(readImageRequest({ prompt: "a car", format: "gif" }).error, /format/);
  assert.equal(priceEach(AI_DEFAULTS, 1024, 1024), AI_DEFAULTS.price_kobo);
  assert.equal(priceEach(AI_DEFAULTS, 1024, 1088), AI_DEFAULTS.price_large_kobo);
});

test("runwareImages: sends the Runware task with our key only to Runware, reads images, cost and refusals", async () => {
  let sent;
  const ok = await runwareImages({ runware: { apiKey: "test-runware-key-not-real" } }, { model: "flux-schnell", prompt: "a cat", width: 512, height: 512, count: 2, format: "png", seed: 7 }, {
    fetchImpl: async (url, o) => { sent = { url, headers: o.headers, body: JSON.parse(o.body) }; return new Response(JSON.stringify({ data: [
      { taskType: "imageInference", imageURL: "https://im.runware.ai/a.png", cost: 0.001 }, { taskType: "imageInference", imageURL: "https://im.runware.ai/b.png", cost: 0.001 }] }), { status: 200 }); } });
  assert.equal(sent.url, "https://api.runware.ai/v1");
  assert.equal(sent.headers.authorization, "Bearer test-runware-key-not-real");
  assert.equal(sent.body[0].model, "runware:100@1");
  assert.equal(sent.body[0].numberResults, 2);
  assert.equal(sent.body[0].outputFormat, "PNG");
  assert.equal(sent.body[0].seed, 7);
  assert.equal(ok.images.length, 2);
  assert.equal(ok.cost, 0.002);
  const no = await runwareImages({ runware: { apiKey: "k" } }, { model: "flux-schnell", prompt: "bad", width: 512, height: 512, count: 1, format: "jpg" }, {
    fetchImpl: async () => new Response(JSON.stringify({ errors: [{ code: "rejectedContent", message: "no" }] }), { status: 400 }) });
  assert.equal(no.rejected, true);
  assert.equal(no.images.length, 0);
  const down = await runwareImages({ runware: { apiKey: "k" } }, { model: "flux-schnell", prompt: "x y", width: 512, height: 512, count: 1, format: "jpg" }, { fetchImpl: async () => { throw new Error("boom"); } });
  assert.equal(down.error, "network");
  assert.equal((await runwareImages({}, { model: "flux-schnell" })).error, "not set up");
});

test("AI API: sandbox, closed until on sale, wallet charge, refunds, daily limit, repeats, own requests only", async () => {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "ai1@example.com", password: "correct-horse-battery", name: "Ada Apps", acceptTerms: true } });
  await db.query("UPDATE customers SET email_verified_at = now() WHERE email = 'ai1@example.com'");
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  const me = (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });

  // Keys open once the AI API is on sale; meanwhile the admin sets it up.
  assert.equal((await staff("POST", "/api/customer-apis/settings/ai_api", { on_sale: true, price_kobo: 1500, price_large_kobo: 3000, daily_cap_kobo: 10_000 })).statusCode, 200);
  const tk = (await me("POST", "/api/account/api-keys", { name: "Dev", mode: "test" })).json().key;
  const lk = (await me("POST", "/api/account/api-keys", { name: "Live" })).json().key;
  assert.match(lk, /^rc_live_/);
  const api = (key, method, url, payload, headers = {}) => portal.inject({ method, url, payload, headers: { authorization: `Bearer ${key}`, ...headers } });

  const pub = (await portal.inject({ method: "GET", url: "/api/public/ai-api" })).json();
  assert.deepEqual([pub.open, pub.price, pub.priceLarge, pub.models[0].id], [true, 1500, 3000, "flux-schnell"]);
  assert.ok(!JSON.stringify(pub).includes("runware"), "nothing about our supplier on the public page");
  const models = (await api(lk, "GET", "/api/v1/ai/models")).json();
  assert.equal(models.models[0].id, "flux-schnell");
  assert.equal(models.models[0].price.upTo1Megapixel, 1500);
  assert.ok(!JSON.stringify(models).includes("runware:100@1"), "Runware's model id stays ours");

  // Sandbox: sample picture, test balance charged, Runware not called.
  let calls = 0;
  fake = async (_c, q) => { calls++; return { images: Array.from({ length: q.count }, (_, i) => ({ url: `https://im.runware.ai/fake-${i}.webp` })), cost: 0.002 * q.count }; };
  const sb = await api(tk, "POST", "/api/v1/ai/images", { prompt: "a lagos skyline at night", count: 2 });
  assert.equal(sb.statusCode, 201, sb.body);
  assert.equal(sb.json().sandbox, true);
  assert.equal(sb.json().images.length, 2);
  assert.equal(sb.json().cost, 3000);
  assert.equal(calls, 0);

  // Live: no money → not charged, nothing made.
  const poor = await api(lk, "POST", "/api/v1/ai/images", { prompt: "a lagos skyline at night" });
  assert.equal(poor.statusCode, 402, poor.body);
  assert.equal(calls, 0);
  const { rows: [c] } = await db.query("SELECT id FROM customers WHERE email = 'ai1@example.com'");
  await db.tx((t) => walletMove(t, c.id, 20_000, "adjust", "test credit"));

  // Two images made: ₦30 charged, links returned, Runware's cost kept for the owner.
  const ok = await api(lk, "POST", "/api/v1/ai/images", { prompt: "a lagos skyline at night", count: 2 }, { "idempotency-key": "order-0001" });
  assert.equal(ok.statusCode, 201, ok.body);
  assert.equal(ok.json().images.length, 2);
  assert.equal(ok.json().cost, 3000);
  assert.equal(ok.json().wallet.balance, 17_000);
  assert.equal(calls, 1);
  // The same Idempotency-Key gets the first answer back and isn't charged again.
  const again = await api(lk, "POST", "/api/v1/ai/images", { prompt: "a lagos skyline at night", count: 2 }, { "idempotency-key": "order-0001" });
  assert.equal(again.json().repeated, true);
  assert.equal(calls, 1);
  assert.equal(Number((await db.query("SELECT provider_cost FROM api_ai_images WHERE id = $1", [ok.json().id])).rows[0].provider_cost), 0.004);
  assert.equal((await api(lk, "GET", `/api/v1/ai/images/${ok.json().id}`)).json().status, "done");

  // One of two made: the missing one is refunded.
  fake = async () => { calls++; return { images: [{ url: "https://im.runware.ai/only.webp" }], cost: 0.002 }; };
  const part = await api(lk, "POST", "/api/v1/ai/images", { prompt: "two dogs", count: 2 });
  assert.equal(part.json().status, "partial");
  assert.equal(part.json().cost, 1500);
  assert.equal(part.json().wallet.balance, 15_500);

  // Refused by the safety check, or Runware down: fully refunded.
  fake = async () => { calls++; return { images: [], cost: 0, rejected: true, error: "rejected" }; };
  const rej = await api(lk, "POST", "/api/v1/ai/images", { prompt: "something refused" });
  assert.equal(rej.statusCode, 422);
  assert.equal(rej.json().wallet.balance, 15_500);
  fake = async () => { calls++; return { images: [], cost: 0, error: "timeout" }; };
  const down = await api(lk, "POST", "/api/v1/ai/images", { prompt: "a quiet beach" });
  assert.equal(down.statusCode, 424);
  assert.equal(down.json().wallet.balance, 15_500);

  // Daily limit ₦100: ₦45 spent today, so a ₦60 request (2 large) is refused before anything is charged.
  const before = calls;
  const cap = await api(lk, "POST", "/api/v1/ai/images", { prompt: "big posters", width: 2048, height: 1024, count: 2 });
  assert.equal(cap.statusCode, 429, cap.body);
  assert.match(cap.json().error, /daily AI limit/);
  assert.equal(calls, before);

  // Someone else can't read these requests; switched off, live requests stop.
  const r2 = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "ai2@example.com", password: "correct-horse-battery", name: "Other", acceptTerms: true } });
  await db.query("UPDATE customers SET email_verified_at = now() WHERE email = 'ai2@example.com'");
  const k2 = (await portal.inject({ method: "POST", url: "/api/account/api-keys", payload: { name: "Other dev", mode: "test" }, headers: { cookie: `rc_customer=${r2.cookies.find((x) => x.name === "rc_customer").value}` } })).json().key;
  assert.equal((await api(k2, "GET", `/api/v1/ai/images/${ok.json().id}`)).statusCode, 404);
  assert.equal((await staff("POST", "/api/customer-apis/settings/ai_api", { on_sale: false, price_kobo: 1500, price_large_kobo: 3000, daily_cap_kobo: 10_000 })).statusCode, 200);
  assert.equal((await api(lk, "POST", "/api/v1/ai/images", { prompt: "a quiet beach" })).statusCode, 503);
  const ov = (await staff("GET", "/api/customer-apis")).json();
  assert.equal(ov.ai.images30, 3);
  assert.equal(ov.ai.revenue30, 4500);
});

test("Runware balance: read from Runware, shown to the owner, Telegram alert once when low", async () => {
  const { runwareBalance, createRunwareBalanceAlert } = await import("../src/lib/ai-api.js");
  let sent;
  const b = await runwareBalance({ runware: { apiKey: "test-runware-key-not-real" } }, { fetchImpl: async (_u, o) => { sent = JSON.parse(o.body)[0];
    return new Response(JSON.stringify({ data: [{ taskType: "accountManagement", operation: "getDetails", balance: 22, usage: { today: { credits: 0.5 } } }] }), { status: 200 }); } });
  assert.equal(sent.operation, "getDetails");
  assert.deepEqual(b, { usd: 22, todayUsd: 0.5 });
  await assert.rejects(runwareBalance({ runware: {} }), /no Runware key/);

  const said = [];
  let usd = 22;
  const actx = { db, cfg: { env: "test", runware: { apiKey: "k" } }, runwareBalance: async () => ({ usd, todayUsd: 0 }), automation: { notify: async (m) => said.push(m) } };
  const check = createRunwareBalanceAlert(actx);
  await check();
  assert.equal(said.length, 0);
  usd = 4; await check(); await check();
  assert.equal(said.length, 1, "told once when it gets low");
  assert.match(said[0], /Runware credit is low: \$4\.00/);
  usd = 0.5; await check();
  assert.equal(said.length, 2);
  assert.match(said[1], /stops making images/);
  usd = 30; await check(); usd = 3; await check();
  assert.equal(said.length, 3, "after a top-up, a new low warns again");
  assert.equal((await db.query("SELECT value FROM settings WHERE key = 'runware_balance'")).rows[0].value.usd, 3);
});

test("AI API spending limits: the developer's own daily and monthly limits, 80% emails, usage endpoint, and the limit for all accounts", async () => {
  fake = async (_cfg, r) => ({ images: Array.from({ length: r.count }, (_, i) => ({ url: `https://im.runware.ai/fake-${i}.webp` })), cost: 0.002 * r.count });
  const sent = [];
  const realAuto = pctx.automation;
  pctx.automation = { ...(realAuto ?? {}), notify: async (m) => { sent.push(m); } };
  try {
    assert.equal((await staff("POST", "/api/customer-apis/settings/ai_api", { on_sale: true, price_kobo: 1500, price_large_kobo: 3000, daily_cap_kobo: 1_000_000, platform_daily_kobo: 0 })).statusCode, 200);
    const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "ailim@example.com", password: "correct-horse-battery", name: "Limit Dev", acceptTerms: true } });
    await db.query("UPDATE customers SET email_verified_at = now() WHERE email = 'ailim@example.com'");
    const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
    const me = (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });
    const { rows: [c] } = await db.query("SELECT id FROM customers WHERE email = 'ailim@example.com'");
    await db.tx((t) => walletMove(t, c.id, 100_000, "adjust", "test credit"));
    const lk = (await me("POST", "/api/account/api-keys", { name: "Live" })).json().key;
    const tk = (await me("POST", "/api/account/api-keys", { name: "Test", mode: "test" })).json().key;
    const make = (count, key = lk) => portal.inject({ method: "POST", url: "/api/v1/ai/images", payload: { prompt: "a market at dawn", width: 512, height: 512, count }, headers: { authorization: `Bearer ${key}` } });
    const mails = async (prefix) => (await db.query("SELECT count(*)::int AS n FROM notifications WHERE customer_id = $1 AND dedupe_key LIKE $2", [c.id, `${prefix}%`])).rows[0].n;

    let u = (await me("GET", "/api/account/developer/ai-limits")).json();
    assert.deepEqual([u.today, u.limits.daily, u.limits.yourDaily, u.limits.monthly], [0, 1_000_000, null, null]);
    assert.match((await me("PUT", "/api/account/developer/ai-limits", { daily: 99, monthly: null })).json().error, /₦100/);
    assert.match((await me("PUT", "/api/account/developer/ai-limits", { daily: 20_000, monthly: null })).json().error, /most an account/);
    assert.match((await me("PUT", "/api/account/developer/ai-limits", { daily: 200, monthly: 100 })).json().error, /monthly/);
    u = (await me("PUT", "/api/account/developer/ai-limits", { daily: 100, monthly: null })).json();
    assert.equal(u.limits.daily, 10_000);

    // ₦100 a day: 4 + 2 images (₦90) pass and the 80% email goes once; one more would pass the limit.
    assert.equal((await make(4)).statusCode, 201);
    assert.equal(await mails(`ai_limit:${c.id}`), 0);
    assert.equal((await make(2)).statusCode, 201);
    assert.equal(await mails(`ai_limit:${c.id}`), 1);
    const over = await make(1);
    assert.equal(over.statusCode, 429);
    assert.match(over.json().error, /limit you set/);
    assert.equal(await mails(`ai_limit:${c.id}`), 1, "one email a day");
    assert.equal((await db.query("SELECT count(*)::int AS n FROM api_ai_images WHERE customer_id = $1 AND mode = 'live'", [c.id])).rows[0].n, 2, "a refused request isn't charged or saved");
    const usage = (await portal.inject({ method: "GET", url: "/api/v1/ai/usage", headers: { authorization: `Bearer ${lk}` } })).json();
    assert.deepEqual([usage.today, usage.thisMonth, usage.limits.daily, usage.unit], [9000, 9000, 10_000, "kobo"]);
    assert.equal((await portal.inject({ method: "GET", url: "/api/v1/ai/usage", headers: { authorization: `Bearer ${tk}` } })).json().today, 0);
    assert.equal((await make(4, tk)).statusCode, 201, "test keys aren't held by the live limits");

    // Monthly only (₦200): the daily limit goes back to ours.
    u = (await me("PUT", "/api/account/developer/ai-limits", { daily: null, monthly: 200 })).json();
    assert.deepEqual([u.limits.daily, u.limits.monthly], [1_000_000, 20_000]);
    assert.equal((await make(4)).statusCode, 201); // ₦150 this month
    assert.equal(await mails(`ai_limit_m:${c.id}`), 0);
    assert.equal((await make(2)).statusCode, 201); // ₦180: past 80%
    assert.equal(await mails(`ai_limit_m:${c.id}`), 1);
    assert.match((await make(2)).json().error, /monthly AI limit you set/);

    // All accounts together: 80% alert to the owner, then stopped for everyone with one alert.
    await me("PUT", "/api/account/developer/ai-limits", { daily: null, monthly: null });
    assert.equal((await db.query("SELECT 1 FROM api_ai_limits WHERE customer_id = $1", [c.id])).rows.length, 0);
    await db.query("DELETE FROM settings WHERE key = 'ai_api_platform_alert'");
    const { platformSpentToday } = await import("../src/lib/ai-api.js");
    const all = await platformSpentToday(db);
    assert.equal((await staff("POST", "/api/customer-apis/settings/ai_api", { on_sale: true, price_kobo: 1500, price_large_kobo: 3000, daily_cap_kobo: 1_000_000, platform_daily_kobo: all + 1600 })).statusCode, 200);
    assert.equal((await make(1)).statusCode, 201);
    assert.equal(sent.filter((m) => m.includes("80%")).length, 1);
    const stop = await make(1);
    assert.equal(stop.statusCode, 503);
    assert.match(stop.json().error, /limit for today/);
    await make(1);
    assert.equal(sent.filter((m) => m.includes("stopped for today")).length, 1, "the owner is told once");
    const adm = (await staff("GET", "/api/customer-apis")).json();
    assert.equal(adm.ai.platformCap, all + 1600);
  } finally {
    pctx.automation = realAuto;
    await staff("POST", "/api/customer-apis/settings/ai_api", { on_sale: false, price_kobo: 1500, price_large_kobo: 3000, daily_cap_kobo: 2_000_000, platform_daily_kobo: 10_000_000 });
  }
});
