import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { walletMove } from "../src/lib/vtu.js";
import { readVoiceRequest, voicePrice, speak, direction, pcmToWav, wavSeconds, readTheDirections, VOICE_DEFAULTS } from "../src/lib/ai-voice.js";

// Gemini is never called: ctx.speakVoice fakes it, and speak() gets a fake fetch. Fake keys only.
let admin, portal, pctx, db, staff;
const wavOf = (sec) => pcmToWav(Buffer.alloc(Math.round(sec * 48000)));
let fake = async (_cfg, r) => ({ wav: wavOf(2), model: "fake-tts", seconds: 2 });
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test", korapaySecret: "" });
  admin = app;
  db = admin.ctx.db;
  const pcfg = { ...cfg, service: "portal", portalUrl: "http://portal.test", aiVisibility: { ...(cfg.aiVisibility ?? {}), geminiKey: "test-gemini-key-not-real" } };
  pctx = await createContext(pcfg, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  pctx.speakVoice = (c, r) => fake(c, r);
  portal = await buildPortalApp(pcfg, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

test("AI voice request rules and price", () => {
  const r = readVoiceRequest({ text: "  Welcome to Royalman Cloud.  " });
  assert.deepEqual(r, { text: "Welcome to Royalman Cloud.", voice: "deep-man", language: "en", accent: "nigerian", style: "", chars: 26 });
  assert.match(readVoiceRequest({}).error, /text is required/);
  assert.match(readVoiceRequest({ text: "x".repeat(2001) }).error, /at most 2000/);
  assert.match(readVoiceRequest({ text: "hi", voice: "rachel" }).error, /voice must be/);
  assert.match(readVoiceRequest({ text: "hi", language: "fr" }).error, /language must be/);
  assert.match(readVoiceRequest({ text: "hi", accent: "british" }).error, /accent/);
  assert.match(readVoiceRequest({ text: "hi", style: "<b>" }).error, /style/);
  assert.equal(voicePrice(VOICE_DEFAULTS, 26), 500, "short text costs the minimum");
  assert.equal(voicePrice(VOICE_DEFAULTS, 1000), 10000);
  assert.equal(voicePrice(VOICE_DEFAULTS, 1501), 15010);
  const d = direction(readVoiceRequest({ text: "Oya come.", language: "pcm", style: "excited" }));
  assert.match(d, /Nigerian accent/);
  assert.match(d, /Pidgin/);
  assert.match(d, /Sound excited/);
  assert.ok(d.endsWith("The text: Oya come."));
  assert.equal(Math.round(wavSeconds(wavOf(3)) * 10) / 10, 3);
  assert.ok(readTheDirections(wavOf(22), "Get hosting right here in our vibrant city.") && !readTheDirections(wavOf(3.5), "Get hosting right here in our vibrant city."));
});

test("speak: our key only goes to Google; a voice that read the directions aloud is thrown away; Google's limit is reported", async () => {
  const sent = [];
  const answer = (sec) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;codec=pcm;rate=24000", data: Buffer.alloc(Math.round(sec * 48000)).toString("base64") } }] } }] }));
  const r = readVoiceRequest({ text: "Get hosting right here in our vibrant city." });
  const ok = await speak({ aiVisibility: { geminiKey: "test-gemini-key-not-real" } }, r, { fetchImpl: async (url, o) => { sent.push({ url, key: o.headers["x-goog-api-key"], text: JSON.parse(o.body).contents[0].parts[0].text }); return answer(sent.length === 1 ? 22 : 3); } });
  assert.ok(sent.every((x) => x.url.startsWith("https://generativelanguage.googleapis.com/") && x.key === "test-gemini-key-not-real"));
  assert.match(sent[0].text, /^Read the text below/);
  assert.equal(sent[1].url.includes("2.5-pro"), true, "the next directed model is tried");
  assert.equal(ok.model, "gemini-2.5-pro-preview-tts");
  assert.equal(ok.seconds, 3);
  const bare = [];
  await speak({ aiVisibility: { geminiKey: "k" } }, r, { fetchImpl: async (url, o) => { bare.push({ url, text: JSON.parse(o.body).contents[0].parts[0].text }); return url.includes("3.8") ? answer(3) : new Response("{}", { status: 500 }); } });
  assert.equal(bare.at(-1).text, r.text, "the 3.8 model gets the bare text, never the direction");
  const busy = await speak({ aiVisibility: { geminiKey: "k" } }, r, { fetchImpl: async () => new Response("{}", { status: 429 }) });
  assert.equal(busy.quota, true);
  assert.equal(busy.wav, undefined);
  assert.equal((await speak({}, r)).error, "no Gemini key");
});

test("AI voice: sandbox, closed until switched on, wallet charge, refund, limits, account tool, own requests only", async () => {
  const reg = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "voice1@example.com", password: "correct-horse-battery", name: "Ada Voice", acceptTerms: true } });
  await db.query("UPDATE customers SET email_verified_at = now() WHERE email = 'voice1@example.com'");
  const cookie = reg.cookies.find((c) => c.name === "rc_customer").value;
  const me = (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });
  const { rows: [cust] } = await db.query("SELECT id FROM customers WHERE email = 'voice1@example.com'");

  assert.equal((await staff("POST", "/api/customer-apis/settings/ai_api", { on_sale: true, price_kobo: 1500, price_large_kobo: 3000, daily_cap_kobo: 20_000 })).statusCode, 200);
  const tk = (await me("POST", "/api/account/api-keys", { name: "Dev", mode: "test" })).json().key;
  const lk = (await me("POST", "/api/account/api-keys", { name: "Live" })).json().key;
  const api = (key, method, url, payload) => portal.inject({ method, url, payload, headers: { authorization: `Bearer ${key}` } });

  // Voices list; public page says voices are closed and never names the supplier.
  const info = (await api(lk, "GET", "/api/v1/ai/voices")).json();
  assert.equal(info.open, false);
  assert.equal(info.voices.length, 10);
  assert.deepEqual(info.languages.map((l) => l.id), ["en", "pcm", "yo", "ig", "ha"]);
  const pub = (await portal.inject({ method: "GET", url: "/api/public/ai-api" })).json();
  assert.equal(pub.voice.open, false);
  assert.ok(!/gemini|google/i.test(JSON.stringify(pub)) && !/gemini|google/i.test(JSON.stringify(info)), "nothing about our supplier for customers");

  // Sandbox: a sample, pretend money, Gemini not called.
  let called = 0;
  fake = async () => { called++; return { wav: wavOf(2), model: "fake-tts", seconds: 2 }; };
  const sb = await api(tk, "POST", "/api/v1/ai/speech", { text: "Hello from the sandbox." });
  assert.equal(sb.statusCode, 201);
  assert.equal(sb.headers["content-type"], "audio/wav");
  assert.equal(sb.headers["x-royalman-sandbox"], "true");
  assert.equal(sb.rawPayload.subarray(0, 4).toString(), "RIFF");
  assert.equal(called, 0);

  // Live: closed until voices are switched on.
  assert.equal((await api(lk, "POST", "/api/v1/ai/speech", { text: "Hello." })).statusCode, 503);
  assert.equal((await staff("POST", "/api/customer-apis/settings/ai_api", { on_sale: true, price_kobo: 1500, price_large_kobo: 3000, daily_cap_kobo: 20_000, voice_on: true, voice_kobo_per_1k: 10000, voice_min_kobo: 500 })).statusCode, 200);
  const settings = (await db.query("SELECT value FROM settings WHERE key = 'ai_api'")).rows[0].value;
  assert.equal(settings.price_kobo, 1500, "switching voices on keeps the image prices");
  assert.equal((await api(lk, "POST", "/api/v1/ai/speech", { text: "Hello." })).statusCode, 402, "empty wallet");
  await db.tx((t) => walletMove(t, cust.id, 50_000, "adjust", "test credit"));

  const text = "Welcome to Royalman Cloud. Host your website in Lagos and pay in naira.".repeat(20).slice(0, 1200);
  const ok = await api(lk, "POST", "/api/v1/ai/speech", { text, voice: "firm-woman", language: "pcm" });
  assert.equal(ok.statusCode, 201);
  assert.equal(ok.headers["x-royalman-cost"], "12000");
  assert.equal(ok.headers["x-royalman-balance"], "38000");
  assert.equal(called, 1);
  const id = ok.headers["x-royalman-id"];
  const rec = (await api(lk, "GET", `/api/v1/ai/speech/${id}`)).json();
  assert.deepEqual([rec.status, rec.voice, rec.language, rec.characters, rec.cost, rec.seconds], ["done", "firm-woman", "pcm", 1200, 12000, 2]);

  // Not made: refunded, and the customer is told plainly.
  fake = async () => ({ error: "gemini 429", quota: true });
  const busy = await api(lk, "POST", "/api/v1/ai/speech", { text: "Try again." });
  assert.equal(busy.statusCode, 503);
  assert.match(busy.json().error, /weren't charged/);
  assert.equal(Number((await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [cust.id])).rows[0].balance), 38000);
  const failed = (await db.query("SELECT status, cost FROM api_ai_voices WHERE customer_id = $1 AND status = 'failed'", [cust.id])).rows[0];
  assert.deepEqual([failed.status, Number(failed.cost)], ["failed", 0]);

  // Voices count towards the daily AI limit (₦200 a day here; ₦120 already spent).
  fake = async () => ({ wav: wavOf(2), model: "fake-tts", seconds: 2 });
  const over = await api(lk, "POST", "/api/v1/ai/speech", { text: "x ".repeat(450).trim() });
  assert.equal(over.statusCode, 429);
  assert.match(over.json().error, /daily AI limit/);

  // The account tool: the same price and path, the audio as base64.
  const page = (await me("GET", "/api/account/voice")).json();
  assert.equal(page.open, true);
  assert.equal(page.recent.length, 2);
  const tool = await me("POST", "/api/account/voice", { text: "Good morning, Lagos.", voice: "bright-woman" });
  assert.equal(tool.statusCode, 201);
  assert.equal(Buffer.from(tool.json().audio, "base64").subarray(0, 4).toString(), "RIFF");
  assert.equal(tool.json().cost, 500);
  assert.equal(tool.json().balance, 37500);
  assert.equal((await db.query("SELECT via FROM api_ai_voices WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 1", [cust.id])).rows[0].via, "account");

  // Someone else's request isn't visible.
  const reg2 = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "voice2@example.com", password: "correct-horse-battery", name: "Other", acceptTerms: true } });
  await db.query("UPDATE customers SET email_verified_at = now() WHERE email = 'voice2@example.com'");
  const c2 = reg2.cookies.find((c) => c.name === "rc_customer").value;
  const k2res = await portal.inject({ method: "POST", url: "/api/account/api-keys", payload: { name: "Other app" }, headers: { cookie: `rc_customer=${c2}` } });
  const k2 = k2res.json().key;
  assert.equal((await api(k2, "GET", `/api/v1/ai/speech/${id}`)).statusCode, 404);
  assert.equal((await me("POST", "/api/account/voice", { text: "" })).statusCode, 400);
});
