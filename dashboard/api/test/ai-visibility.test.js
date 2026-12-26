import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { analyse, createAiVisibilityWorker, createEngines, syncAiSites, trackSite, weekOf } from "../src/lib/ai-visibility.js";
import { businessSchema, renderSite, siteLlms } from "../src/lib/sites.js";
import { sha256 } from "../src/lib/crypto.js";

let admin, portal, staff, pctx;
const HOME = `<html><head><title>Amaka Salon</title><meta name="description" content="Braids and natural hair care in Ikeja, Lagos."></head>
<body><h1>Amaka Salon</h1><a href="/prices">Prices</a><a href="/book">Book now</a><p>${"We braid and treat natural hair in Ikeja. ".repeat(20)}</p></body></html>`;
const files = { "https://amaka.ng/": HOME, "https://amaka.ng/robots.txt": "User-agent: PerplexityBot\nDisallow: /\n" };
const net = { fetch: async (url) => (files[url] != null ? { status: 200, text: async () => files[url] } : { status: 404, text: async () => "" }) };
let calls = 0;
const engines = {
  perplexity: async () => { calls++; return { text: "Top salons in Ikeja: Glam Hub and Amaka Salon are popular for braids.", sources: [{ url: "https://glamhub.ng/", title: "Glam Hub" }, { url: "https://www.amaka.ng/prices", title: "Prices" }] }; },
  gemini: async () => { calls++; return { text: "Try Glam Hub on Allen Avenue.", sources: [{ url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc", title: "glamhub.ng" }] }; },
};

before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test" });
  admin = app;
  admin.ctx.aiNet = net; admin.ctx.aiEngines = engines;
  admin.ctx.seoAi = { json: async () => ({ faq: [{ q: "Where is Amaka Salon?", a: "In Ikeja, Lagos." }, { q: "Do you braid natural hair?", a: "Yes, braids and natural hair care." }] }) };
  pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false; pctx.aiNet = net; pctx.aiEngines = engines; pctx.seoAi = admin.ctx.seoAi;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Amaka Obi", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  const { rows: [c] } = await admin.ctx.db.query("SELECT id FROM customers WHERE email = $1", [email]);
  return { id: c.id, me: (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } }) };
}

test("analyse: names, own website among sources (also Gemini's redirect links titled by domain), competitors", () => {
  const site = { url: "https://amaka.ng", name: "Amaka Salon", aliases: ["Amaka Hair"] };
  const a = analyse(site, { text: "Amaka Hair is good.", sources: [{ url: "https://x.ng", title: "" }, { url: "https://vertexaisearch.cloud.google.com/r/1", title: "amaka.ng" }] });
  assert.deepEqual([a.mentioned, a.cited, a.rank, a.competitors], [true, true, 2, ["x.ng"]]);
  const b = analyse(site, { text: "Try Glamorous Amakasalons.", sources: [] });
  assert.equal(b.mentioned, false, "no partial-word matches");
  assert.deepEqual(Object.keys(createEngines({ aiVisibility: { perplexityKey: "k" } })), ["perplexity"], "an engine is on only with its key");
  assert.deepEqual(Object.keys(createEngines({})), []);
});

test("builder websites carry business details for AI and an llms.txt, from the owner's own content only", () => {
  const c = { name: "Bola Foods", tagline: "Jollof in Yaba", about: "Home-cooked food.", address: "3 Herbert Macaulay Way, Yaba", phone: "0803 000 1111", services: [{ name: "Jollof rice", price: "₦3,000" }] };
  const html = renderSite("food", c, { url: "https://bola.example/" });
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(ld["@type"], "LocalBusiness"); assert.equal(ld.telephone, "+2348030001111"); assert.equal(ld.address, c.address);
  assert.ok(!businessSchema({ ...c, name: "x</script>", services: [] }).includes("</"), "can't close the script tag");
  const l = siteLlms(c, "https://bola.example/");
  assert.match(l, /^# Bola Foods/); assert.match(l, /- Jollof rice \(₦3,000\)/); assert.match(l, /Phone: \+2348030001111/);
});

test("AI Visibility: a paid plan becomes a website; weekly check, fixes, tracker answers, approvals and the WordPress plugin", async () => {
  const { db } = admin.ctx;
  const amaka = await customer("amaka-ai@example.com");
  await db.query(`INSERT INTO service_requests (customer_id, package_id, domain_name, details, renews_at, status) VALUES ($1, 'ai-visibility', 'www.amaka.ng', $2, now() + interval '1 month', 'in_progress')`,
    [amaka.id, JSON.stringify({ business: "Amaka Salon", whatsapp: "0803 111 2222" })]);
  const list = (await amaka.me("GET", "/api/account/ai-visibility")).json();
  assert.equal(list.sites.length, 1);
  const site = list.sites[0];
  assert.equal(site.url, "https://amaka.ng", "www. doesn't make another website"); assert.equal(site.plan, "starter");

  // Questions: up to 10 on Starter, no repeats.
  const q1 = await amaka.me("POST", `/api/account/ai-visibility/${site.id}/questions`, { question: "Best braids salon in Ikeja?" });
  assert.equal(q1.statusCode, 201);
  assert.equal((await amaka.me("POST", `/api/account/ai-visibility/${site.id}/questions`, { question: "best braids salon in ikeja?" })).statusCode, 409);
  for (let i = 0; i < 9; i++) await amaka.me("POST", `/api/account/ai-visibility/${site.id}/questions`, { question: `Where can I braid hair number ${i}?` });
  assert.equal((await amaka.me("POST", `/api/account/ai-visibility/${site.id}/questions`, { question: "One question too many?" })).statusCode, 400);
  for (const q of (await amaka.me("GET", `/api/account/ai-visibility/${site.id}`)).json().questions.slice(1)) await amaka.me("DELETE", `/api/account/ai-visibility/${site.id}/questions/${q.id}`);

  // The worker: checks the website (Perplexity blocked, no llms.txt, no schema), drafts fixes, asks both engines.
  await createAiVisibilityWorker(admin.ctx)();
  let d = (await amaka.me("GET", `/api/account/ai-visibility/${site.id}`)).json();
  assert.ok(d.site.aiScore < 100);
  assert.ok(d.readiness.issues.some((i) => i.code === "ai_search_blocked"));
  assert.deepEqual(d.fixes.map((f) => [f.kind, f.status]).sort(), [["faq", "draft"], ["llms", "manual"], ["robots", "draft"], ["schema", "draft"]]);
  assert.match(d.fixes.find((f) => f.kind === "llms").content, /# Amaka Salon[\s\S]*Phone: \+2348031112222[\s\S]*\[Prices\]\(https:\/\/amaka\.ng\/prices\)/);
  assert.match(d.fixes.find((f) => f.kind === "robots").content, /User-agent: PerplexityBot\nAllow: \//);
  assert.equal(JSON.parse(d.fixes.find((f) => f.kind === "schema").content).telephone, "+2348031112222");
  assert.ok(d.fixes.some((f) => f.kind === "faq"), "FAQ drafts on every plan now");
  assert.equal(d.applyVia.id, "manual");
  const [p, g] = ["perplexity", "gemini"].map((e) => d.questions[0].answers.find((a) => a.engine === e));
  assert.deepEqual([p.mentioned, p.cited, p.rank], [true, true, 2]);
  assert.deepEqual([g.mentioned, g.cited, g.competitors], [false, false, ["glamhub.ng"]]);
  assert.equal(d.summary.weeks.at(-1).answers, 2); assert.equal(d.summary.weeks.at(-1).mentioned, 1);
  assert.equal(d.summary.competitors[0].site, "glamhub.ng");
  const note = (await db.query("SELECT subject, body, created_at FROM notifications WHERE customer_id = $1 AND kind = 'ai_visibility'", [amaka.id])).rows;
  assert.equal(note.length, 1, JSON.stringify(note)); assert.match(note[0].subject, /3 fixes ready/);

  // Same week again: nothing asked twice.
  const before = calls;
  await trackSite(admin.ctx, (await db.query("SELECT * FROM ai_sites WHERE id = $1", [site.id])).rows[0]);
  assert.equal(calls, before);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM ai_checks WHERE site_id = $1 AND week = $2", [site.id, weekOf()])).rows[0].n, 2);

  // Without a WordPress plugin or our hosting, an approved fix is "copy and paste".
  const schema = d.fixes.find((f) => f.kind === "schema");
  assert.equal((await amaka.me("POST", `/api/account/ai-visibility/${site.id}/fixes/${schema.id}/approve`)).json().status, "manual");

  // With the Royalman Care plugin connected: the fix goes to the plugin, and its answer marks it applied.
  const key = "k".repeat(32);
  const { rows: [wp] } = await db.query("INSERT INTO wp_sites (domain, key_hash) VALUES ('amaka.ng', $1) RETURNING id", [sha256(`wp:${key}`)]);
  const robots = d.fixes.find((f) => f.kind === "robots");
  const ap = (await amaka.me("POST", `/api/account/ai-visibility/${site.id}/fixes/${robots.id}/approve`)).json();
  assert.equal(ap.status, "applying"); assert.equal(ap.via, "wordpress");
  assert.equal((await amaka.me("POST", `/api/account/ai-visibility/${site.id}/fixes/${robots.id}/approve`)).statusCode, 409, "not twice");
  const report = { plugin: "1.1.0", wordpress: "6.7", php: "8.2", url: "https://amaka.ng", hiddenFromGoogle: false, referrers: {} };
  const sync = (body) => portal.inject({ method: "POST", url: "/api/public/wp/sync", headers: { "x-royalman-key": key }, payload: body });
  const got = (await sync({ report })).json().commands;
  const cmd = got.find((c) => c.kind === "ai");
  assert.deepEqual(cmd.args.allowBots, ["OAI-SearchBot", "ChatGPT-User", "PerplexityBot", "Claude-SearchBot", "Bingbot"]);
  await sync({ report: { ...report, ai: { llms: false, schema: false, faq: 0, allowBots: true, robotsFile: false } }, results: [{ id: cmd.id, ok: true, detail: "" }] });
  d = (await amaka.me("GET", `/api/account/ai-visibility/${site.id}`)).json();
  assert.equal(d.fixes.find((f) => f.kind === "robots").status, "applied");
  assert.equal(d.applyVia.id, "wordpress");
  assert.equal((await db.query("SELECT ai FROM wp_sites WHERE id = $1", [wp.id])).rows[0].ai.allowBots, true);

  // Business plan: FAQ drafted by the AI (owner approves).
  await db.query("UPDATE ai_sites SET plan = 'business' WHERE id = $1", [site.id]);
  assert.equal((await amaka.me("POST", `/api/account/ai-visibility/${site.id}/redraft`)).statusCode, 200);
  d = (await amaka.me("GET", `/api/account/ai-visibility/${site.id}`)).json();
  const faq = d.fixes.find((f) => f.kind === "faq");
  assert.equal(JSON.parse(faq.content)[0].q, "Where is Amaka Salon?");
  assert.equal(d.fixes.find((f) => f.kind === "robots").status, "applied", "applied fixes are kept");

  // Details: saved, and drafts made again from them.
  const put = await amaka.me("PUT", `/api/account/ai-visibility/${site.id}/details`, { name: "Amaka Salon & Spa", aliases: ["Amaka Hair"], address: "12 Allen Ave, Ikeja", city: "Lagos", phone: "0803 111 2222", socials: ["https://instagram.com/amaka"] });
  assert.equal(put.statusCode, 200, put.body);
  assert.equal((await amaka.me("PUT", `/api/account/ai-visibility/${site.id}/details`, { name: "Amaka", socials: ["http://insecure.example"] })).statusCode, 400);

  // Another customer sees nothing; the owner's overview lists it.
  const other = await customer("other-ai@example.com");
  assert.equal((await other.me("GET", `/api/account/ai-visibility/${site.id}`)).statusCode, 404);
  assert.equal((await other.me("POST", `/api/account/ai-visibility/${site.id}/fixes/${faq.id}/approve`)).statusCode, 404);
  const o = (await staff("GET", "/api/seo/ai-visibility")).json();
  assert.ok(o.sites.some((s) => s.id === site.id));
  assert.deepEqual(o.packages.map((x) => [x.id, x.price, x.active]).sort(), [["ai-visibility", 1_000_000, false], ["ai-visibility-business", 2_500_000, false]]);

  // The month ran out a week ago: paused, nothing more is applied.
  await db.query("UPDATE service_requests SET renews_at = now() - interval '8 days' WHERE customer_id = $1", [amaka.id]);
  await syncAiSites(admin.ctx);
  assert.equal((await db.query("SELECT status FROM ai_sites WHERE id = $1", [site.id])).rows[0].status, "paused");
  assert.equal((await amaka.me("POST", `/api/account/ai-visibility/${site.id}/fixes/${faq.id}/approve`)).statusCode, 400);
});

test("the owner pastes an engine key in the admin: stored sealed, never sent back, and the engine is on", async () => {
  const { db } = admin.ctx;
  const fake = admin.ctx.aiEngines;
  delete admin.ctx.aiEngines; admin.ctx.aiEnginesAt = 0;
  try {
    assert.deepEqual((await staff("GET", "/api/seo/ai-visibility")).json().engines, { perplexity: false, gemini: false, chatgpt: false, claude: false, serper: false });
    assert.equal((await staff("PUT", "/api/seo/ai-visibility/keys", { engine: "gemini", key: "AIza-test_key.123" })).statusCode, 200);
    assert.equal((await staff("PUT", "/api/seo/ai-visibility/keys", { engine: "gemini", key: "bad key with spaces" })).statusCode, 400);
    const res = await staff("GET", "/api/seo/ai-visibility");
    assert.deepEqual(res.json().engines, { perplexity: false, gemini: true, chatgpt: false, claude: false, serper: false });
    assert.ok(!res.body.includes("AIza-test_key"), "never sent back");
    const { rows: [st] } = await db.query("SELECT value FROM settings WHERE key = 'ai_visibility_keys'");
    assert.ok(!JSON.stringify(st.value).includes("AIza-test_key"), "stored sealed");
    await staff("PUT", "/api/seo/ai-visibility/keys", { engine: "gemini", key: "" });
    assert.deepEqual((await staff("GET", "/api/seo/ai-visibility")).json().engines, { perplexity: false, gemini: false, chatgpt: false, claude: false, serper: false });
  } finally { admin.ctx.aiEngines = fake; }
});

test("gemini: a free key without Google Search falls back to a plain answer; a busy model falls back to the lite one", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    const model = decodeURIComponent(url.split("/models/")[1].split(":")[0]);
    seen.push(`${model}${body.tools ? "+search" : ""}`);
    if (body.tools) return { ok: false, status: 429, text: async () => '{"error":{"code":429}}' };
    if (model === "gemini-flash-latest") return { ok: false, status: 503, text: async () => "busy" };
    return { ok: true, status: 200, text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: "Amaka Salon in Ikeja." }] } }] }) };
  };
  const g = createEngines({ aiVisibility: { geminiKey: "k" } }, fetchImpl).gemini;
  const r = await g("best braids salon in Ikeja?");
  assert.equal(r.text, "Amaka Salon in Ikeja.");
  assert.deepEqual(r.sources, []);
  assert.deepEqual(seen, ["gemini-flash-latest+search", "gemini-flash-latest", "gemini-flash-lite-latest"]);
  seen.length = 0;
  await g("again?"); // search stays off for a while: no wasted call
  assert.deepEqual(seen, ["gemini-flash-latest", "gemini-flash-lite-latest"]);
});

test("admin: the owner opens a website's fixes, approves one (ready to paste), marks it done, removes another, checks again", async () => {
  const db = admin.ctx.db;
  const { rows: [s] } = await db.query("INSERT INTO ai_sites (url, name, plan) VALUES ('https://owner-fix-test.ng', 'Fix Test', 'business') RETURNING id");
  const { rows: [a] } = await db.query("INSERT INTO ai_fixes (site_id, kind, content, status) VALUES ($1, 'faq', $2, 'draft') RETURNING id", [s.id, JSON.stringify([{ q: "Where are you?", a: "Ikeja." }])]);
  const { rows: [b] } = await db.query("INSERT INTO ai_fixes (site_id, kind, content, status) VALUES ($1, 'llms', '# Hi', 'draft') RETURNING id", [s.id]);
  const list = (await staff("GET", `/api/seo/ai-visibility/${s.id}/fixes`)).json();
  assert.ok(list.fixes.some((f) => f.id === a.id && f.status === "draft" && f.name === "questions and answers"));
  assert.equal((await staff("POST", `/api/seo/ai-visibility/${s.id}/fixes/${a.id}/done`)).statusCode, 409, "only a fix to paste can be marked done");
  const ap = (await staff("POST", `/api/seo/ai-visibility/${s.id}/fixes/${a.id}/approve`)).json();
  assert.equal(ap.status, "manual", "a website we don't host: ready to paste");
  assert.equal((await staff("POST", `/api/seo/ai-visibility/${s.id}/fixes/${a.id}/done`)).json().status, "applied");
  assert.equal((await staff("POST", `/api/seo/ai-visibility/${s.id}/fixes/${b.id}/dismiss`)).json().status, "dismissed");
  assert.ok(!(await staff("GET", `/api/seo/ai-visibility/${s.id}/fixes`)).json().fixes.some((f) => f.id === b.id), "removed ones are hidden");
  assert.equal((await staff("POST", `/api/seo/ai-visibility/${s.id}/fixes/${a.id}/nonsense`)).statusCode, 404);
  assert.equal((await staff("GET", "/api/seo/ai-visibility/00000000-0000-0000-0000-000000000000/fixes")).statusCode, 404);
  const chk = await staff("POST", `/api/seo/ai-visibility/${s.id}/check`);
  assert.equal(chk.statusCode, 200, chk.body);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action LIKE 'seo.ai_fix_%'")).rows[0].n, 3, "approve, done, dismiss");
});

test("ChatGPT and Claude engines: answers and the pages they quote; Claude continues a paused search", async () => {
  const { createEngines } = await import("../src/lib/ai-visibility.js");
  const asked = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    asked.push([new URL(url).host, body]);
    if (url.includes("openai.com")) return new Response(JSON.stringify({ output: [{ type: "web_search_call" }, { type: "message", content: [{ type: "output_text", text: "Try Amaka Salon.", annotations: [{ type: "url_citation", url: "https://amaka.ng/", title: "Amaka" }, { type: "url_citation", url: "https://amaka.ng/", title: "Amaka" }] }] }] }), { status: 200, headers: { "content-type": "application/json" } });
    // Claude: first a paused turn (search still running), then the answer with a citation.
    const paused = body.messages.length === 1;
    const content = paused ? [{ type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "braids Ikeja" } }]
      : [{ type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: [{ type: "web_search_result", url: "https://glamhub.ng/", title: "Glam Hub", encrypted_content: "x" }] },
        { type: "text", text: "Glam Hub is popular.", citations: [{ type: "web_search_result_location", url: "https://glamhub.ng/", title: "Glam Hub", cited_text: "x", encrypted_index: "y" }] }];
    return new Response(JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content, stop_reason: paused ? "pause_turn" : "end_turn", stop_sequence: null,
      usage: { input_tokens: 100, output_tokens: 20 } }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const e = createEngines({ aiVisibility: { openaiKey: "sk-test", claudeKey: "ant-test" } }, fetchImpl);
  assert.deepEqual(Object.keys(e).sort(), ["chatgpt", "claude"]);
  const g = await e.chatgpt("Best braids in Ikeja?");
  assert.equal(g.text, "Try Amaka Salon.");
  assert.deepEqual(g.sources, [{ url: "https://amaka.ng/", title: "Amaka" }], "each page once");
  assert.deepEqual(asked[0][1].tools, [{ type: "web_search" }]);
  const c = await e.claude("Best braids in Ikeja?");
  assert.equal(c.text, "Glam Hub is popular.");
  assert.deepEqual(c.sources, [{ url: "https://glamhub.ng/", title: "Glam Hub" }]);
  const claudeCalls = asked.filter(([h]) => h === "api.anthropic.com");
  assert.equal(claudeCalls.length, 2, "the paused turn is sent again");
  assert.equal(claudeCalls[1][1].messages.at(-1).role, "assistant");
  assert.equal(claudeCalls[0][1].tools[0].type, "web_search_20260318");
});

test("Google rankings, share of voice, and steps when a firewall turns AI tools away", async () => {
  const { db } = admin.ctx;
  const { createRankChecker, summary, firewallSteps } = await import("../src/lib/ai-visibility.js");
  // Serper: the first result on the website's own domain (www or not) is its position.
  const check = createRankChecker("key", async (_u, init) => new Response(JSON.stringify({ organic: [{ position: 1, link: "https://jumia.com.ng/x" }, { position: 2, link: "https://www.bolacakes.ng/menu" }] }), { status: 200 }));
  assert.deepEqual(await check("cake lekki", "bolacakes.ng"), { position: 2, url: "https://www.bolacakes.ng/menu", top: ["jumia.com.ng", "bolacakes.ng"] });

  const bola = await customer("bola-ranks@example.com");
  await db.query(`INSERT INTO service_requests (customer_id, package_id, domain_name, details, renews_at, status) VALUES ($1, 'seo-monthly', 'bolacakes.ng', '{}', now() + interval '1 month', 'in_progress')`, [bola.id]);
  const site = (await bola.me("GET", "/api/account/ai-visibility")).json().sites.find((s) => s.url === "https://bolacakes.ng");
  const add = (keyword) => bola.me("POST", `/api/account/ai-visibility/${site.id}/keywords`, { keyword });
  assert.equal((await add("cake delivery Lekki")).statusCode, 201);
  assert.equal((await add("cake  delivery lekki")).statusCode, 409, "no repeats");
  for (let i = 0; i < 19; i++) await add(`birthday cakes number ${i}`);
  assert.equal((await add("one keyword too many")).statusCode, 400, "20 on Monthly SEO");

  let positions = { "cake delivery Lekki": 9 };
  admin.ctx.rankChecker = async (k) => ({ position: positions[k] ?? null, url: positions[k] ? "https://bolacakes.ng/" : null, top: ["jumia.com.ng"] });
  const { trackRanks, weekOf: wk } = await import("../src/lib/ai-visibility.js");
  const row = (await db.query("SELECT * FROM ai_sites WHERE id = $1", [site.id])).rows[0];
  assert.equal(await trackRanks(admin.ctx, row), 20);
  assert.equal(await trackRanks(admin.ctx, row), 0, "once a week");
  // Last week it was 14: it moved up 5.
  const { rows: [k] } = await db.query("SELECT id FROM rank_keywords WHERE site_id = $1 AND keyword = 'cake delivery Lekki'", [site.id]);
  const lastWeek = new Date(new Date(`${wk()}T12:00:00Z`).getTime() - 7 * 86_400_000).toISOString().slice(0, 10);
  await db.query("INSERT INTO rank_positions (keyword_id, week, position) VALUES ($1, $2, 14)", [k.id, lastWeek]);
  const d = (await bola.me("GET", `/api/account/ai-visibility/${site.id}`)).json();
  const kw = d.keywords.find((x) => x.keyword === "cake delivery Lekki");
  assert.deepEqual([kw.position, kw.change, kw.history.length], [9, 5, 2]);
  assert.equal(d.keywords.find((x) => x.keyword === "birthday cakes number 0").position, null);
  assert.equal(d.keywordLimit, 20);
  delete admin.ctx.rankChecker;
  const other = await customer("bola-ranks-other@example.com");
  assert.equal((await other.me("POST", `/api/account/ai-visibility/${site.id}/keywords`, { keyword: "hijack" })).statusCode, 404);

  // Share of voice this week: own website quoted 1×, a competitor 3×.
  const { rows: [q] } = await db.query("INSERT INTO ai_questions (site_id, question) VALUES ($1, 'Best cakes in Lekki?') RETURNING id", [site.id]);
  for (const [engine, cited, comps] of [["gemini", true, ["jumia.com.ng"]], ["claude", false, ["jumia.com.ng", "cakes.ng"]], ["chatgpt", false, ["jumia.com.ng"]]]) {
    await db.query("INSERT INTO ai_checks (site_id, question_id, engine, week, mentioned, cited, competitors) VALUES ($1,$2,$3,$4,$5,$5,$6)", [site.id, q.id, engine, wk(), cited, JSON.stringify(comps)]);
  }
  const s = await summary(db, site.id);
  assert.deepEqual(s.share.map((x) => [x.site, x.n, x.pct]), [["jumia.com.ng", 3, 60], ["you", 1, 20], ["cakes.ng", 1, 20]]);
  assert.deepEqual(s.engines.map((e) => [e.engine, e.mentioned]), [["chatgpt", 0], ["claude", 0], ["gemini", 1]]);
  assert.match(firewallSteps(["OAI-SearchBot"]), /Cloudflare[\s\S]*Block AI bots[\s\S]*OAI-SearchBot/);
});
