import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { parseDraft, brief } from "../src/lib/content-writer.js";
import { aiUsageReport, costUsd, tokensOf, trackAi } from "../src/lib/ai-usage.js";

let admin, portal, pctx, staff;
before(async () => {
  let cfg;
  ({ app: admin, cfg } = await makeApp({ portalUrl: "http://portal.test" }));
  pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const reg = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "a-long-password-1", name: "Ada", acceptTerms: true } });
  assert.ok(reg.statusCode < 300, reg.body);
  await admin.ctx.db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1", [email]);
  const r = await portal.inject({ method: "POST", url: "/api/account/login", payload: { email, password: "a-long-password-1" } });
  const c = [].concat(r.headers["set-cookie"])[0].split(";")[0];
  return (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: c } });
}

test("drafts: parsing and the brief", () => {
  assert.deepEqual(parseDraft("TITLE: Fresh bread daily\n---\nCome in for warm bread."), { title: "Fresh bread daily", body: "Come in for warm bread." });
  assert.deepEqual(parseDraft("# Fresh bread\nCome in."), { title: "Fresh bread", body: "Come in." });
  const b = brief({ kind: "social", topic: "Christmas promo", tone: "fun", length: "short", language: "Nigerian Pidgin", keywords: ["bread", "Abuja"], facts: "Open 7am" });
  assert.match(b, /Write: Social media post\nAbout: Christmas promo/);
  assert.match(b, /Language: Nigerian Pidgin/);
  assert.match(b, /Length: about 40 words/);
  assert.match(b, /Keywords: bread, Abuja/);
});

test("content writer: off until switched on; drafts only; monthly limit; edit and approve; private", async () => {
  const me = await customer("writer@example.com");
  const ask = { kind: "blog", topic: "Why a small shop needs a website", tone: "friendly", length: "medium", language: "English", keywords: ["website"] };
  assert.equal((await me("POST", "/api/account/writer", ask)).statusCode, 503);
  assert.deepEqual((await portal.inject({ method: "GET", url: "/api/public/content-writer" })).json(), { onSale: false });
  assert.equal((await staff("POST", "/api/customer-apis/settings/content_writer", { on_sale: true, monthly: 2 })).statusCode, 200);
  assert.deepEqual((await portal.inject({ method: "GET", url: "/api/public/content-writer" })).json(), { onSale: true });
  let system = "", sent = "", feature = "";
  pctx.writerAI = { configured: true, async chat(o) { system = o.system; sent = o.messages[0].content; feature = o.feature; return "TITLE: Your shop online\n---\nA website lets customers find you at night. [number of customers]"; } };
  const r = await me("POST", "/api/account/writer", ask);
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().title, "Your shop online");
  assert.equal(r.json().status, "draft");
  assert.match(system, /Never invent prices, numbers/);
  assert.match(sent, /About: Why a small shop needs a website/);
  assert.equal(feature, "content_writer");
  assert.equal((await me("POST", "/api/account/writer", { ...ask, kind: "poem" })).statusCode, 400);

  // A failed draft doesn't count.
  pctx.writerAI = { configured: true, async chat() { throw new Error("boom"); } };
  assert.equal((await me("POST", "/api/account/writer", ask)).statusCode, 424); // 502 goes out as 424 (Cloudflare would hide our message)
  pctx.writerAI = { configured: true, async chat() { return "TITLE: Two\n---\nSecond draft body text here."; } };
  assert.equal((await me("POST", "/api/account/writer", ask)).statusCode, 200);
  assert.equal((await me("POST", "/api/account/writer", ask)).statusCode, 402, "2 a month");
  const list = (await me("GET", "/api/account/writer")).json();
  assert.equal(list.used, 2);
  assert.equal(list.drafts.length, 2);

  const id = r.json().id;
  const ok = await me("PUT", `/api/account/writer/${id}`, { title: "Your shop online", body: "Edited by me.", approved: true });
  assert.equal(ok.json().status, "approved");
  assert.ok(ok.json().approvedAt);
  const other = await customer("writer-other@example.com");
  assert.equal((await other("PUT", `/api/account/writer/${id}`, { title: "x", body: "hijack" })).statusCode, 404);
  assert.equal((await other("DELETE", `/api/account/writer/${id}`)).statusCode, 404);
  assert.equal((await me("DELETE", `/api/account/writer/${id}`)).statusCode, 200);
});

test("AI usage: tokens and cost by feature and model", async () => {
  assert.deepEqual(tokensOf({ prompt_tokens: 10, completion_tokens: 5 }), { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 });
  assert.equal(costUsd("anthropic", "claude-opus-5-5", { input: 1_000_000, output: 100_000, cacheRead: 1_000_000, cacheWrite: 0 }), 4 + 2 + 0.4);
  assert.equal(costUsd("groq", "openai/gpt-oss-120b", { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 }), 0);
  assert.equal(costUsd("anthropic", "claude-mystery", { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 }), null);
  await trackAi("support_chat", "anthropic", "claude-sonnet-5-6", { input_tokens: 500_000, output_tokens: 100_000 });
  await trackAi("support_chat", "anthropic", "claude-sonnet-5-6", { input_tokens: 500_000, output_tokens: 0 }, { calls: 2 });
  await trackAi("website_doctor", "groq", "openai/gpt-oss-120b", { prompt_tokens: 1000, completion_tokens: 200 });
  const rep = await aiUsageReport(admin.ctx.db, 30, 1500);
  const s = rep.rows.find((x) => x.feature === "support_chat");
  assert.deepEqual([s.calls, s.input, s.output, s.costUsd], [3, 1_000_000, 100_000, 3]);
  assert.ok(rep.total.costUsd >= 3);
  assert.equal(rep.total.costNgn, Math.round(rep.total.costUsd * 1500));
  const r = await staff("GET", "/api/ai-usage?days=7");
  assert.equal(r.statusCode, 200, r.body);
  assert.ok(r.json().rows.some((x) => x.feature === "website_doctor" && x.costUsd === 0));
});
