import { test } from "node:test";
import assert from "node:assert/strict";
import { aiChecks, robotsBlocks, runAiReadiness, schemaTypes } from "../src/lib/ai-readiness.js";

const GOOD = `<html lang="en"><head><title>Amaka Salon Ikeja</title>
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"HairSalon","name":"Amaka Salon","telephone":"+2348031112222"},{"@type":"FAQPage","mainEntity":[]}]}</script></head>
<body><a href="/about">About us</a><h1>Hair salon in Ikeja</h1><p>${"We braid, style and treat hair for women and children in Ikeja, Lagos. ".repeat(20)}</p>
<h2>How much are braids?</h2><p>From ₦15,000.</p><h2>Do you take walk-ins?</h2><p>Yes.</p><p>Call 0803 111 2222. Prices updated 2026.</p></body></html>`;

test("robots.txt: a bot follows its own group, otherwise *; Allow: / wins", () => {
  const r = "User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nDisallow: /admin\n";
  assert.equal(robotsBlocks(r, "GPTBot"), true);
  assert.equal(robotsBlocks(r, "PerplexityBot"), false);
  assert.equal(robotsBlocks("User-agent: *\nDisallow: /", "OAI-SearchBot"), true);
  assert.equal(robotsBlocks("User-agent: *\nDisallow: /\n\nUser-agent: PerplexityBot\nAllow: /", "PerplexityBot"), false);
  assert.equal(robotsBlocks("User-agent: ClaudeBot\nUser-agent: CCBot\nDisallow: /", "CCBot"), true, "several agents share a group");
  assert.equal(robotsBlocks(null, "GPTBot"), false, "no robots.txt: allowed");
  assert.equal(robotsBlocks("User-agent: *\nDisallow:", "GPTBot"), false, "empty Disallow allows everything");
});

test("schema types are found, nested ones too; broken JSON-LD is ignored", () => {
  assert.deepEqual(schemaTypes(GOOD).sort(), ["FAQPage", "HairSalon"]);
  assert.deepEqual(schemaTypes('<script type="application/ld+json">{oops</script>'), []);
});

test("a well-prepared website has no AI problems; a bare one gets the right ones", () => {
  const good = aiChecks({ html: GOOD, robots: "User-agent: *\nAllow: /", llms: "# Amaka Salon\nHair salon in Ikeja, Lagos.", now: new Date("2026-12-22") });
  assert.deepEqual(good.issues, []);
  assert.ok(good.bots.every((b) => b.allowed));

  const bare = aiChecks({ html: `<html><body><div id="root"></div><script src="/app.js"></script></body></html>`, robots: "User-agent: GPTBot\nDisallow: /\nUser-agent: PerplexityBot\nDisallow: /", llms: "<!doctype html><html>not found page</html>", now: new Date("2026-12-22") });
  const codes = bare.issues.map((i) => i.code);
  for (const c of ["ai_search_blocked", "ai_training_blocked", "ai_js_only", "ai_schema_business", "ai_faq_missing", "ai_contact_missing", "ai_about_missing", "ai_not_fresh", "ai_llms_missing"]) assert.ok(codes.includes(c), c);
  assert.match(bare.issues.find((i) => i.code === "ai_search_blocked").description, /Perplexity/);

  const all = aiChecks({ html: GOOD, robots: "User-agent: *\nDisallow: /", llms: "x".repeat(30) });
  assert.equal(all.issues[0].code, "ai_blocked_all");
  assert.equal(all.issues[0].severity, "critical");
});

test("runAiReadiness reads robots.txt and llms.txt through the given fetch and scores on its own", async () => {
  const asked = [];
  const net = { fetch: async (url) => { asked.push(url); return url.endsWith("/robots.txt") ? { status: 200, text: async () => "User-agent: *\nDisallow: /" } : { status: 404, text: async () => "" }; } };
  const r = await runAiReadiness("amaka.ng", GOOD, net);
  assert.deepEqual(asked.sort(), ["https://amaka.ng/llms.txt", "https://amaka.ng/robots.txt"]);
  assert.equal(r.score, 100 - 30 - 3 - 3);
  assert.deepEqual(r.issues.map((i) => [i.code, i.level, i.area]), [["ai_blocked_all", "critical", "AI answers"], ["ai_training_blocked", "minor", "AI answers"], ["ai_llms_missing", "minor", "AI answers"]]);
  const down = await runAiReadiness("x.ng", "", { fetch: async () => { throw new Error("no"); } });
  assert.equal(down.score, 100, "a failed fetch is not a problem by itself");
});
