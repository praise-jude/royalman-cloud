import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { aiAllowed, assertAiAllowed, createAiCapAlert, monthOf } from "../src/lib/ai-usage.js";
import { createDoctorAI } from "../src/lib/doctor/ai.js";
import { createSupportAI } from "../src/lib/support-ai.js";

let admin, staff, db;
before(async () => {
  ({ app: admin } = await makeApp({}));
  db = admin.ctx.db;
  staff = await login(admin, "praise@royalman.ng");
  await db.query("DELETE FROM ai_usage");
  await db.query("DELETE FROM settings WHERE key = 'ai_caps'");
});
after(async () => { await admin.close(); });

const spend = (feature, usd) => db.query(`INSERT INTO ai_usage (day, feature, provider, model, calls, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd)
  VALUES ($1, $2, 'anthropic', 'claude-opus-5-5', 1, 0, 0, 0, 0, $3)
  ON CONFLICT (day, feature, provider, model) DO UPDATE SET cost_usd = ai_usage.cost_usd + EXCLUDED.cost_usd`, [`${monthOf()}-02`, feature, usd]);

test("AI caps: no limit by default; set, pause at the cap, report, alerts once", async () => {
  assert.equal(await aiAllowed("content_writer"), true);
  await spend("content_writer", 5);
  assert.equal(await aiAllowed("content_writer"), true, "no cap, no pause");

  assert.equal((await staff("PUT", "/api/ai-usage/caps", { caps: { poems: 3 } })).statusCode, 400, "only known features");
  const r = await staff("PUT", "/api/ai-usage/caps", { caps: { content_writer: 4, chatbot: 10 } });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(r.json().caps, { content_writer: 4, chatbot: 10 });

  await assert.rejects(assertAiAllowed("content_writer"), (e) => e.aiPaused && e.statusCode === 503);
  assert.equal(await aiAllowed("chatbot"), true);
  // Last month's spend doesn't count.
  await db.query("UPDATE ai_usage SET day = day - interval '40 days' WHERE feature = 'content_writer'");
  assert.equal(await aiAllowed("content_writer"), true);
  await spend("content_writer", 4.5);
  await spend("chatbot", 8.5);

  const rep = (await staff("GET", "/api/ai-usage")).json();
  const lim = Object.fromEntries(rep.limits.map((l) => [l.feature, l]));
  assert.equal(lim.content_writer.paused, true);
  assert.equal(lim.content_writer.capUsd, 4);
  assert.equal(lim.chatbot.paused, false);
  assert.equal(lim.leadfinder.capUsd, null);

  const sent = [];
  const check = createAiCapAlert({ db, cfg: { env: "test" }, automation: { notify: async (t) => { sent.push(t); } } });
  await check();
  assert.equal(sent.length, 2);
  assert.match(sent.find((t) => t.includes("content writer")), /🔴 AI spending cap reached: AI content writer has spent \$4\.50 of its \$4\.00/);
  assert.match(sent.find((t) => t.includes("Chatbots")), /🟡 .* \$8\.50 of its \$10\.00 monthly cap \(85%\)/);
  await check();
  assert.equal(sent.length, 2, "once a month");

  // Raising a cap switches the feature back on, and it may alert again; unchanged caps stay quiet.
  await staff("PUT", "/api/ai-usage/caps", { caps: { content_writer: 5 } });
  assert.equal(await aiAllowed("content_writer"), true);
  await check();
  assert.equal(sent.length, 3);
  assert.match(sent[2], /🟡 AI spending: AI content writer .* \(90%\)/);
  // Removing a limit.
  await staff("PUT", "/api/ai-usage/caps", { caps: { chatbot: null } });
  assert.equal((await staff("GET", "/api/ai-usage")).json().limits.find((l) => l.feature === "chatbot").capUsd, null);
});

test("AI caps: paused features use their fallbacks and never call the AI", async () => {
  await staff("PUT", "/api/ai-usage/caps", { caps: { website_doctor: 1, content_writer: 1 } });
  await spend("website_doctor", 2);
  let called = 0;
  const doctor = createDoctorAI({ supportAi: { groqKey: "test", groqModel: "m" } }, { fetchImpl: async () => { called++; throw new Error("should not be called"); } });
  const out = await doctor.explain({ title: "Broken link", description: "A link on your home page is broken.", severity: "low" }, { domain: "shop.example" });
  assert.equal(out.by, "doctor");
  assert.match(out.text, /A link on your home page is broken/);
  assert.equal(called, 0);

  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { called++; throw new Error("should not be called"); };
  try {
    const sa = createSupportAI({ supportAi: { groqKey: "test", groqModel: "m" } }, { db, registrar: null, log: null });
    await assert.rejects(sa.chat({ system: "x", messages: [{ role: "user", content: "hi" }], feature: "content_writer" }), (e) => e.aiPaused);
  } finally { globalThis.fetch = realFetch; }
  assert.equal(called, 0);
  await db.query("DELETE FROM settings WHERE key = 'ai_caps'");
});
