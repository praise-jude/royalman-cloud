import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { parseDraft, brief, seoCheck, draftDocx } from "../src/lib/content-writer.js";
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
  assert.deepEqual(parseDraft("TITLE: Fresh bread daily\n---\nCome in for warm bread."), { title: "Fresh bread daily", body: "Come in for warm bread.", extras: {} });
  assert.deepEqual(parseDraft("# Fresh bread\nCome in."), { title: "Fresh bread", body: "Come in.", extras: {} });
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

test("writer: versions, SEO pack, picture idea and the SEO check are read from the answer", () => {
  const d = parseDraft(`TITLE: Cakes in Lekki
---
## Fresh cakes
Order cake delivery Lekki today. We bake every morning. Cake delivery Lekki is same day.
=== VERSION 2 ===
TITLE: Second
---
Another version of the post here.
=== SEO ===
META TITLE: Cake delivery Lekki | Same day
META DESCRIPTION: Same-day cake delivery in Lekki for birthdays and events. Order before noon and get it fresh the same day, baked by [business].
SLUG: Cake Delivery Lekki!
FAQ: Do you deliver on Sunday? || [Yes/No], we deliver [days].
=== PICTURE ===
IDEA: A close photo of a birthday cake on a table.
ALT: Birthday cake with candles ready for delivery in Lekki`);
  assert.equal(d.title, "Cakes in Lekki");
  assert.equal(d.extras.versions.length, 2);
  assert.equal(d.extras.versions[1].title, "Second");
  assert.equal(d.extras.seo.slug, "cake-delivery-lekki");
  assert.deepEqual(d.extras.seo.faqs, [{ q: "Do you deliver on Sunday?", a: "[Yes/No], we deliver [days]." }]);
  assert.match(d.extras.picture.alt, /Birthday cake/);
  const c = seoCheck(d, ["cake delivery Lekki"], 50);
  assert.ok(c.checks.find((x) => /in the title/.test(x.label)).ok);
  assert.ok(c.checks.find((x) => /near the start/.test(x.label)).ok);
  assert.ok(c.score > 50 && c.score <= 100);
  // The brief asks only for the sections that fit the kind.
  assert.match(brief({ kind: "instagram", topic: "Christmas cakes", versions: 3, length: "short" }), /Sections to include: VERSION 2 and VERSION 3, PICTURE\./);
  assert.match(brief({ kind: "blog", topic: "How to pick a cake" }, { business: "Ada Cakes", avoid: "cheap", tone: "warm and caring" }), /Business: Ada Cakes[\s\S]*Tone: warm and caring[\s\S]*Never use: cheap[\s\S]*Sections to include: SEO, PICTURE/);
  // A real zip with the Word document inside.
  const docx = draftDocx({ title: "Hello & welcome", body: "## Part\n- one\nText <b>" });
  assert.equal(docx.readUInt32LE(0), 0x04034b50);
  assert.ok(docx.includes(Buffer.from("word/document.xml")));
  assert.ok(docx.includes(Buffer.from("Hello &amp; welcome")));
  assert.ok(docx.includes(Buffer.from("Text &lt;b&gt;")));
});

test("writer: profile, 3 versions, rewrites with undo, month plan, downloads; limits count uses, not drafts kept", async () => {
  const me = await customer("writer-plus@example.com");
  assert.equal((await staff("POST", "/api/customer-apis/settings/content_writer", { on_sale: true, monthly: 3, rewrites: 2 })).statusCode, 200);
  // The profile fills what a brief leaves empty.
  assert.equal((await me("PUT", "/api/account/writer/profile", { business: "Ada Cakes", tone: "warm and caring", language: "Nigerian Pidgin", avoid: "cheap", facts: "Open 8am to 6pm" })).statusCode, 200);
  let sent = "";
  pctx.writerAI = { configured: true, async chat(o) { sent = o.messages[0].content; return "TITLE: One\n---\nFirst version body text.\n=== VERSION 2 ===\nTITLE: Two\n---\nSecond version body text.\n=== VERSION 3 ===\nTITLE: Three\n---\nThird version body text.\n=== PICTURE ===\nIDEA: A cake.\nALT: A cake"; } };
  const r = await me("POST", "/api/account/writer", { kind: "instagram", topic: "Christmas cake orders", versions: 3 });
  assert.equal(r.statusCode, 200, r.body);
  assert.match(sent, /Business: Ada Cakes/);
  assert.match(sent, /Tone: warm and caring/);
  assert.match(sent, /Language: Nigerian Pidgin/);
  assert.match(sent, /Never use: cheap/);
  assert.match(sent, /Open 8am to 6pm/);
  const d = r.json();
  assert.equal(d.extras.versions.length, 3);
  assert.equal(d.extras.picture.idea, "A cake.");
  assert.equal(d.brief.language, "Nigerian Pidgin");

  // Rewrite uses the text on screen, keeps the old one for Undo; 2 rewrites a month.
  let task = "";
  pctx.writerAI = { configured: true, async chat(o) { task = o.messages[0].content; return "TITLE: Shorter\n---\nShort body now."; } };
  const rw = await me("POST", `/api/account/writer/${d.id}/rewrite`, { action: "shorter", body: "My edited text on screen." });
  assert.equal(rw.statusCode, 200, rw.body);
  assert.match(task, /half as long/);
  assert.match(task, /My edited text on screen\./);
  assert.equal(rw.json().body, "Short body now.");
  assert.equal(rw.json().extras.versions, undefined);
  assert.equal((await me("POST", `/api/account/writer/${d.id}/rewrite`, { action: "tone" })).statusCode, 400, "tone needs a tone");
  assert.equal((await me("POST", `/api/account/writer/${d.id}/rewrite`, { action: "translate", language: "Yoruba" })).statusCode, 200);
  assert.equal((await me("POST", `/api/account/writer/${d.id}/rewrite`, { action: "improve" })).statusCode, 402, "2 rewrites a month");
  const undo = await me("POST", `/api/account/writer/${d.id}/undo`);
  assert.equal(undo.json().body, "Short body now.");
  assert.equal((await me("POST", `/api/account/writer/${d.id}/undo`)).statusCode, 404, "one step of undo");

  // A month plan counts as one draft; an idea becomes a draft linked to the plan.
  pctx.writerAI = { configured: true, async chat() { return "3 | social | New year cake promo for offices | Start the year sweet\n1 | blog | How to store a cake | Keep it fresh\n40 | poem | Valentine pre-orders open | Book early"; } };
  const p = await me("POST", "/api/account/writer/plan", { goal: "More cake orders in January", month: "2027-01", count: 3, kinds: ["social", "blog"] });
  assert.equal(p.statusCode, 200, p.body);
  assert.deepEqual(p.json().items.map((i) => [i.day, i.kind]), [[1, "blog"], [3, "social"], [31, "social"]]);
  pctx.writerAI = { configured: true, async chat() { return "TITLE: From plan\n---\nA draft from the plan idea."; } };
  const fromPlan = await me("POST", "/api/account/writer", { kind: "blog", topic: "How to store a cake", plan: { id: p.json().id, index: 0 } });
  assert.equal(fromPlan.statusCode, 200, fromPlan.body);
  const all = (await me("GET", "/api/account/writer")).json();
  assert.equal(all.plans[0].items[0].draftId, fromPlan.json().id);
  assert.equal(all.used, 3);
  assert.equal(all.rewritesUsed, 2);
  assert.equal(all.profile.business, "Ada Cakes");
  // Deleting a draft doesn't give it back.
  assert.equal((await me("DELETE", `/api/account/writer/${fromPlan.json().id}`)).statusCode, 200);
  assert.equal((await me("POST", "/api/account/writer", { kind: "sms", topic: "Christmas cake orders" })).statusCode, 402);

  // Downloads, only for the owner of the draft.
  const pdf = await me("GET", `/api/account/writer/${d.id}/download?format=pdf`);
  assert.equal(pdf.headers["content-type"], "application/pdf");
  assert.match(pdf.rawPayload.toString("latin1", 0, 8), /%PDF/);
  const doc = await me("GET", `/api/account/writer/${d.id}/download?format=docx`);
  assert.match(doc.headers["content-disposition"], /\.docx"/);
  const other = await customer("writer-plus-other@example.com");
  assert.equal((await other("GET", `/api/account/writer/${d.id}/download?format=pdf`)).statusCode, 404);
  assert.equal((await other("POST", `/api/account/writer/${d.id}/rewrite`, { action: "improve" })).statusCode, 404);
});
