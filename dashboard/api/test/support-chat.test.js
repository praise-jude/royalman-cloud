import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { seedCatalog } from "../src/seed.js";
import { createSupportAI } from "../src/lib/support-ai.js";
import { createSupportChat } from "../src/lib/support-chat.js";

let admin, portal, cfg, staff, readonly;
const calls = [];
// Stand-in for Claude: records what it was shown; "person" in a message makes it hand over.
const fakeAi = {
  configured: true, model: "fake",
  async reply(customerId, history) {
    calls.push({ customerId, history });
    const last = history.at(-1).body;
    if (/person/.test(last)) return { text: "I'll pass you to our team.", handover: "customer wants a person" };
    return { text: `answer to: ${last}`, handover: null };
  },
};

before(async () => {
  ({ app: admin, cfg } = await makeApp({ serviceToken: "svc-test-token", portalUrl: "http://portal.test", korapaySecret: "", supportAi: { apiKey: "test-key", model: "fake", perHour: 30 } }));
  await seedCatalog(admin.ctx.db);
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" },
    { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, supportAi: fakeAi, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
  readonly = await login(admin, "ada@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Chat Customer", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  return (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });
}

test("chat: the assistant answers, hands over to a person, staff reply, hand back, close", async () => {
  const me = await customer("chat1@example.com");
  const other = await customer("chat2@example.com");

  const first = (await me("POST", "/api/account/chat/messages", { body: "how much is a .com?" })).json();
  assert.equal(first.assistant, true);
  assert.equal(first.conversation.status, "ai");
  assert.deepEqual(first.messages.map((m) => m.role), ["customer", "ai"]);
  assert.equal(first.messages[1].body, "answer to: how much is a .com?");
  assert.equal((await other("GET", "/api/account/chat")).json().conversation, null, "customers never see each other's chats");

  const handed = (await me("POST", "/api/account/chat/messages", { body: "I want a person please" })).json();
  assert.equal(handed.conversation.status, "waiting");
  const n = calls.length;
  await me("POST", "/api/account/chat/messages", { body: "hello?" });
  assert.equal(calls.length, n, "the assistant stays quiet once a person is asked for");

  const list = (await readonly("GET", "/api/support/chats")).json();
  assert.equal(list.waiting, 1);
  assert.equal(list.chats[0].status, "waiting");
  assert.equal(list.chats[0].customer_email, "chat1@example.com");
  const id = list.chats[0].id;
  assert.equal((await readonly("POST", `/api/support/chats/${id}/reply`, { body: "hi" })).statusCode, 403, "read-only staff can't answer");

  const r = await staff("POST", `/api/support/chats/${id}/reply`, { body: "Hi, Praise here — checking your order now." });
  assert.equal(r.statusCode, 200, r.body);
  const seen = (await me("GET", `/api/account/chat?after=${first.messages[1].id}`)).json();
  assert.equal(seen.conversation.status, "human");
  assert.ok(seen.messages.some((m) => m.role === "staff" && m.author === "Praise Jude"));

  assert.equal((await staff("POST", `/api/support/chats/${id}/hand-back`)).statusCode, 200);
  await me("POST", "/api/account/chat/messages", { body: "thanks, one more question" });
  assert.ok(calls.at(-1).history.some((m) => m.role === "staff"), "the assistant is shown the team's replies after a hand-back");

  assert.equal((await staff("POST", `/api/support/chats/${id}/close`)).statusCode, 200);
  assert.equal((await me("GET", "/api/account/chat")).json().conversation, null);
  const fresh = (await me("POST", "/api/account/chat/messages", { body: "new question" })).json();
  assert.notEqual(fresh.conversation.id, id);
  assert.equal(fresh.messages.length, 2, "a closed chat's history isn't sent again");
  assert.equal((await staff("GET", "/api/support/chats?status=closed")).json().chats[0].id, id);
});

test("chat: the customer can ask for a person; without an API key every chat goes to the team", async () => {
  const me = await customer("chat3@example.com");
  const j = (await me("POST", "/api/account/chat/human")).json();
  assert.equal(j.conversation.status, "waiting");
  assert.equal(j.messages.at(-1).role, "system");

  assert.equal(createSupportAI({}, {}).configured, false);
  const chat = createSupportChat({ db: admin.ctx.db, cfg: { ...cfg, telegram: {} }, supportAi: createSupportAI({}, {}) });
  const { rows: [c] } = await admin.ctx.db.query("INSERT INTO customers (email, name) VALUES ('nokey@example.com', 'No Key') RETURNING *");
  const conv = await chat.customerSend(c, "hello");
  assert.equal((await chat.current(c.id)).status, "waiting");
  assert.deepEqual((await chat.messages(conv.id)).map((m) => m.role), ["customer", "system"]);
});

test("support assistant: real SDK tool loop; tools only see the signed-in customer's data", async () => {
  const { rows: [c] } = await admin.ctx.db.query("INSERT INTO customers (email, name) VALUES ('tools@example.com', 'Tools') RETURNING *");
  const bodies = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; });
    req.on("end", () => {
      const body = JSON.parse(raw);
      bodies.push(body);
      const msg = (content, stop) => ({ id: `msg_${bodies.length}`, type: "message", role: "assistant", model: body.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 } });
      const out = bodies.length === 1
        ? msg([{ type: "tool_use", id: "toolu_1", name: "my_account", input: {} }, { type: "tool_use", id: "toolu_2", name: "domain_prices", input: {} }], "tool_use")
        : msg([{ type: "text", text: "You have no orders yet." }], "end_turn");
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(out));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const ai = createSupportAI({ supportAi: { apiKey: "test", model: "claude-opus-5-5", baseURL: `http://127.0.0.1:${server.address().port}` } }, { db: admin.ctx.db, registrar: null });
    const r = await ai.reply(c.id, [{ role: "ai", body: "stray greeting" }, { role: "customer", body: "where is my order?" }]);
    assert.deepEqual(r, { text: "You have no orders yet.", handover: null });
    const [req1, req2] = bodies;
    assert.equal(req1.messages.length, 1, "history starts with the customer");
    assert.deepEqual(req1.tools.map((t) => t.name), ["my_account", "domain_prices", "check_domain", "hand_over_to_human"]);
    assert.equal(req1.fallbacks, "default");
    assert.deepEqual(req1.output_config, { effort: "low" });
    const results = req2.messages.at(-1).content;
    const text = (b) => (typeof b.content === "string" ? b.content : b.content.map((x) => x.text).join(""));
    assert.deepEqual(JSON.parse(text(results.find((b) => b.tool_use_id === "toolu_1"))).orders, []);
    const prices = text(results.find((b) => b.tool_use_id === "toolu_2"));
    assert.match(prices, /₦/);
    assert.doesNotMatch(prices, /wholesale/);
  } finally { server.close(); }
});

test("support assistant on Groq's free plan: same tools through the OpenAI-style API", async () => {
  const { rows: [c] } = await admin.ctx.db.query("INSERT INTO customers (email, name) VALUES ('groq@example.com', 'Groq') RETURNING *");
  const bodies = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; });
    req.on("end", () => {
      const body = JSON.parse(raw);
      bodies.push(body);
      const message = bodies.length === 1
        ? { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "my_account", arguments: "{\"\":{}}" } }, { id: "call_2", type: "function", function: { name: "hand_over_to_human", arguments: "{\"reason\":\"wants a refund\"}" } }] }
        : { role: "assistant", content: "A team member will reply here." };
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ index: 0, message }] }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const ai = createSupportAI({ supportAi: { groqKey: "gsk_test", groqModel: "openai/gpt-oss-120b", groqBaseURL: `http://127.0.0.1:${server.address().port}` } }, { db: admin.ctx.db, registrar: null });
    assert.equal(ai.provider, "groq");
    const r = await ai.reply(c.id, [{ role: "customer", body: "I want my money back" }]);
    assert.deepEqual(r, { text: "A team member will reply here.", handover: "wants a refund" });
    assert.equal(bodies[0].messages[0].role, "system");
    assert.equal(bodies[0].tools[0].function.parameters.$schema, undefined);
    const results = bodies[1].messages.filter((m) => m.role === "tool");
    assert.deepEqual(JSON.parse(results.find((m) => m.tool_call_id === "call_1").content).orders, []);
  } finally { server.close(); }
});

test("visitor chat: the bubble works without an account; the assistant sees no account; a person can take over with the visitor's contact", async () => {
  const tok = "v".repeat(40);
  const tok2 = "w".repeat(40);
  const visitor = (method, url, payload, t = tok) => portal.inject({ method, url, payload, headers: { "x-chat-token": t } });
  assert.equal((await portal.inject({ method: "GET", url: "/api/public/chat" })).statusCode, 400, "a chat token is required");
  assert.equal((await visitor("GET", "/api/public/chat")).json().conversation, null);

  calls.length = 0;
  const r = (await visitor("POST", "/api/public/chat/messages", { body: "How much is a .com.ng?", page: "/domains" })).json();
  assert.equal(r.messages.at(-1).body, "answer to: How much is a .com.ng?");
  assert.equal(calls[0].customerId, null, "a visitor's chat never gets account access");
  assert.deepEqual((await visitor("GET", "/api/public/chat", null, tok2)).json().conversation, null, "another browser sees nothing of it");

  assert.equal((await visitor("POST", "/api/public/chat/human", { name: "Bola", contact: "not a contact" })).statusCode, 400);
  const h = (await visitor("POST", "/api/public/chat/human", { name: "Bola", contact: "+234 803 111 2222" })).json();
  assert.equal(h.conversation.status, "waiting");
  assert.match(h.messages.at(-1).body, /Thanks, Bola!.*\+234 803 111 2222/);

  const chats = (await staff("GET", "/api/support/chats")).json().chats;
  const c = chats.find((x) => x.customer_name === "Bola");
  assert.equal(c.visitor, true);
  assert.equal(c.customer_email, "+234 803 111 2222");
  const detail = (await staff("GET", `/api/support/chats/${c.id}`)).json();
  assert.equal(detail.conversation.customer_phone, "+234 803 111 2222");
  assert.equal((await staff("POST", `/api/support/chats/${c.id}/reply`, { body: "Hi Bola, a .com.ng is ₦15,900" })).statusCode, 200);
  const after = (await visitor("GET", "/api/public/chat")).json();
  assert.equal(after.messages.at(-1).role, "staff");
  assert.equal(after.conversation.status, "human");
  calls.length = 0;
  await visitor("POST", "/api/public/chat/messages", { body: "Thanks!" });
  assert.equal(calls.length, 0, "while a person is chatting the assistant stays quiet");
});
