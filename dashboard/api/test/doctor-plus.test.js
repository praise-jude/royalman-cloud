import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { hackChecks, phoneRedirectIssue, platformOf, siteOf, PHONE_UA } from "../src/lib/doctor/hack.js";
import { guidesFor } from "../src/lib/doctor/guides.js";
import { lastWeek, sendWeekly, weeklyText } from "../src/lib/doctor/weekly.js";
import { createDoctorAI } from "../src/lib/doctor/ai.js";
import { createDoctor } from "../src/lib/doctor/index.js";

let admin, portal, pctx, db;
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test" });
  admin = app; db = admin.ctx.db;
  pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });

const words = (n) => "Fabrics and lace in Lagos delivered to your door. ".repeat(n);
const PAGE = (body, head = "<title>Ada Fabrics — lace in Lagos</title>") => `<html><head>${head}</head><body>${body}</body></html>`;

test("Doctor hack checks: hidden spam links, spam title, mining and self-running code, defacement, sudden change, new scripts — a betting site is not spam", () => {
  const url = "https://ada.com.ng/";
  const clean = hackChecks(PAGE(`<h1>Ada Fabrics</h1><p>${words(40)}</p><a href="https://instagram.com/ada">Instagram</a><div style="display:none"><a href="/menu">Menu</a></div><script src="https://www.googletagmanager.com/gtag/js"></script>`), url);
  assert.deepEqual(clean.issues, []);
  // A real betting website uses betting words: never flagged.
  assert.deepEqual(hackChecks(PAGE(`<h1>Bet on football</h1><a href="https://partner-casino.com/">Casino bonus</a><p>${words(10)}</p>`, "<title>Best odds: sports betting and casino</title>"), url).issues, []);

  const hidden = hackChecks(PAGE(`<p>${words(40)}</p><div style="position:absolute;left:-9999px"><a href="https://pills.example/x">cheap viagra</a><a href="https://slots.example/">slot gacor</a></div>`), url);
  const h = hidden.issues.find((i) => i.code === "hack_spam_links");
  assert.equal(h.severity, "critical"); assert.equal(h.evidence.links.length, 2); assert.ok(h.evidence.links.every((l) => l.hidden));
  const visible = hackChecks(PAGE(`<a href="https://loans.example/">payday loans</a>`), url).issues;
  assert.deepEqual(visible.map((i) => [i.code, i.severity]), [["hack_spam_links", "high"]]);
  assert.ok(hackChecks(PAGE("<p>hi</p>", "<title>Situs Judi Slot Gacor terpercaya</title>"), url).issues.some((i) => i.code === "hack_spam_title" && i.severity === "critical"));
  assert.equal(hackChecks(PAGE('<script src="https://cdn.coinhive.com/lib/coinhive.min.js"></script>'), url).issues[0].code, "hack_miner");
  assert.equal(hackChecks(PAGE('<script>eval(atob("ZG9jdW1lbnQ="))</script>'), url).issues[0].code, "hack_hidden_code");
  assert.equal(hackChecks(PAGE("<h1>Hacked by Team X</h1>"), url).issues[0].code, "hack_defaced");

  // Compared with the last scan: the page emptied with a new title; scripts nobody accepted.
  const fp = clean.fingerprint;
  assert.ok(fp.words > 150); assert.deepEqual(fp.scripts, ["www.googletagmanager.com"]);
  const changed = hackChecks(PAGE("<p>Index of /</p>", "<title>Index of /</title>"), url, { prev: fp });
  assert.deepEqual(changed.issues.map((i) => i.code), ["content_changed"]);
  const s = hackChecks(PAGE(`<p>${words(40)}</p><script src="https://evil-cdn.top/a.js"></script><script src="https://www.google-analytics.com/a.js"></script><script src="https://widget.ada.com.ng/w.js"></script>`), url, { known: [] });
  assert.deepEqual(s.issues.map((i) => [i.code, i.evidence.hosts]), [["scripts_new", ["evil-cdn.top"]]], "well-known and the site's own scripts never count");
  assert.deepEqual(hackChecks(PAGE('<script src="https://evil-cdn.top/a.js"></script>'), url, { known: ["evil-cdn.top"] }).issues, [], "accepted scripts aren't asked about again");

  assert.equal(siteOf("www.shop.ada.com.ng"), "ada.com.ng"); assert.equal(siteOf("m.example.com"), "example.com");
  assert.deepEqual(platformOf('<link href="/wp-content/themes/x.css">', new Headers({ server: "cloudflare" })), { cms: "wordpress", cloudflare: true });
});

test("Doctor phone check: only phone visitors from Google sent to another website is a hack; m. subdomains and site-wide moves are not", async () => {
  assert.equal(phoneRedirectIssue("ada.com.ng", { url: "https://m.ada.com.ng/", chain: [] }, "https://ada.com.ng/"), null);
  assert.equal(phoneRedirectIssue("ada.com.ng", { url: "https://newada.ng/", chain: [] }, "https://newada.ng/"), null, "computers go there too: a real move, not phone-only");
  assert.equal(phoneRedirectIssue("ada.com.ng", { url: "https://ada.com.ng/", text: '<meta http-equiv="refresh" content="0;url=https://scam.example/">', chain: [] }, "https://ada.com.ng/").code, "hack_phone_redirect");
  // Through the scanner: the iPhone + Google visit is sent away; the normal visit isn't.
  const { scan } = await import("../src/lib/doctor/scan.js");
  const seen = [];
  const net = {
    dns: { resolve4: async () => ["93.184.216.34"], resolve6: async () => [], resolveCname: async () => [] },
    tls: async () => ({ validTo: new Date(Date.now() + 90 * 86400_000).toISOString(), issuer: "Google Trust Services", error: null }),
    weigh: async () => ({ grade: "A", bytes: 1, seconds: 1, tips: [] }),
    fetch: async (url, o) => {
      const u = new URL(url); const ua = o.headers["user-agent"];
      if (u.hostname === "ada.com.ng" && u.pathname === "/" && ua === PHONE_UA && /google/.test(o.headers.referer || "")) { seen.push("phone"); return new Response(null, { status: 302, headers: { location: "https://bad.example/" } }); }
      if (u.hostname === "bad.example") return new Response("<html>win</html>", { headers: { "content-type": "text/html" } });
      if (u.pathname === "/") return new Response(PAGE(`<h1>Ada</h1><p>${words(30)}</p>`, '<title>Ada</title><meta name="description" content="x"><meta name="viewport" content="width=device-width">'), { headers: { "content-type": "text/html" } });
      return new Response("nf", { status: 404, headers: { "content-type": "text/html" } });
    },
  };
  const r = await scan("ada.com.ng", { full: true, net });
  assert.deepEqual(seen, ["phone"]);
  const i = r.issues.find((x) => x.code === "hack_phone_redirect");
  assert.equal(i.severity, "critical"); assert.equal(i.evidence.landed, "bad.example");
  assert.equal(r.facts.fingerprint.title, "Ada");
});

test("Doctor fix guides: the website's own platform first, Cloudflare when it is in front, hosted-with-us steps for our customers", () => {
  const wp = guidesFor("headers_missing", { cms: "wordpress", cloudflare: true });
  assert.deepEqual(wp.map((g) => g.for), ["WordPress", "Cloudflare"]);
  assert.deepEqual(guidesFor("hack_spam_links", { hosted: true }).map((g) => g.key), ["royalman"], "hosted with us: our own steps");
  assert.deepEqual(guidesFor("hack_spam_links", { cloudflare: true }).map((g) => g.key), ["any"], "no Cloudflare steps for a hack: the generic clean-up");
  assert.deepEqual(guidesFor("seo_title_missing", { cms: "shopify" }).map((g) => g.key), ["shopify"], "a builder's own steps replace the generic ones");
  assert.deepEqual(guidesFor("redirect_loop", {}).map((g) => g.key), ["any"]);
  assert.match(guidesFor("hack_phone_redirect", { cms: "wordpress" })[0].steps[0], /\.htaccess/);
  assert.deepEqual(guidesFor("no_such_code", {}), []);
});

test("Ask the Doctor: answers from the scan facts it is given; without an AI, a summary of the scan", async () => {
  const sent = [];
  const fetchImpl = async (url, o) => { sent.push(JSON.parse(o.body)); return new Response(JSON.stringify({ choices: [{ message: { content: "Your **SSL** is fine; fix the spam links first." } }], usage: {} }), { headers: { "content-type": "application/json" } }); };
  const ai = createDoctorAI({ supportAi: { groqKey: "g" } }, { fetchImpl });
  const ctx = { website: "ada.com.ng", health: 55, problems: [{ problem: "Hidden spam links", severity: "critical" }] };
  const a = await ai.ask(ctx, "Is my website safe?", [{ q: "Hello", a: "Hi there" }]);
  assert.deepEqual(a, { text: "Your SSL is fine; fix the spam links first.", by: "groq" });
  const msgs = sent[0].messages;
  assert.equal(msgs[0].role, "system"); assert.match(msgs[0].content, /Answer only from those facts/);
  assert.match(msgs[1].content, /Hidden spam links/); assert.equal(msgs.at(-1).content, "Is my website safe?"); assert.ok(msgs.some((m) => m.content === "Hi there"));
  const none = await createDoctorAI({}).ask(ctx, "Is my website safe?");
  assert.equal(none.by, "doctor"); assert.match(none.text, /health 55\/100.*Hidden spam links \(critical\)/);
});

test("Weekly health email: last week's health, uptime, problems found/fixed and still open; once a week; switched off per website; counts only without a plan", async () => {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "weekly@example.com", password: "correct-horse-battery", name: "Ada Obi", acceptTerms: true } });
  const cookie = `rc_customer=${r.cookies.find((c) => c.name === "rc_customer").value}`;
  const me = (m, u, p) => portal.inject({ method: m, url: u, payload: p, headers: { cookie } });
  const { rows: [cust] } = await db.query("SELECT id FROM customers WHERE email = 'weekly@example.com'");
  await db.query("INSERT INTO dev_subscriptions (customer_id, product_id, paid_until) VALUES ($1, 'doctor_basic', now() + interval '30 days')", [cust.id]);
  // Monday 28 Dec 2026, 9 am Lagos → last week is 21–27 Dec.
  const now = Date.parse("2026-12-28T08:00:00Z");
  const week = lastWeek(now);
  assert.equal(week.key, "2026-12-28"); assert.equal(week.name, "21 Dec – 27 Dec");
  assert.equal(lastWeek(Date.parse("2026-12-30T12:00:00Z")).key, "2026-12-28");
  const at = (d) => new Date(week.from + d * 86400_000).toISOString();
  const { rows: [site] } = await db.query("INSERT INTO doctor_sites (customer_id, domain, verify_token, health, created_at) VALUES ($1, 'ada.com.ng', 't', 78, $2) RETURNING *", [cust.id, at(-20)]);
  const scanRow = (d, kind, health, status, ms) => db.query("INSERT INTO doctor_scans (site_id, kind, status, health, summary, started_at) VALUES ($1,$2,'done',$3,$4,$5)", [site.id, kind, health, JSON.stringify({ status, responseMs: ms }), at(d)]);
  await scanRow(-2, "full", 90, "online", 400);
  for (let d = 0; d < 6; d++) await scanRow(d + 0.5, "quick", null, d === 2 ? "offline" : "online", 600);
  await scanRow(6, "full", 78, "online", 500);
  await db.query("INSERT INTO doctor_issues (site_id, code, severity, title, description, first_seen) VALUES ($1,'hack_spam_links','critical','Hidden spam links on your home page','x',$2), ($1,'robots_missing','low','No robots.txt','x',$3)", [site.id, at(3), at(-10)]);
  await db.query("INSERT INTO doctor_issues (site_id, code, severity, title, description, status, first_seen, resolved_at) VALUES ($1,'broken_links','medium','Broken link','x','resolved',$2,$3)", [site.id, at(1), at(4)]);

  const notes = [];
  const notify = async (...a) => { notes.push(a); await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING", a); };
  assert.equal(await sendWeekly({ db, cfg: { portalUrl: "http://portal.test" }, notify }, Date.parse("2026-12-27T08:00:00Z")), 0, "Sundays: nothing");
  assert.equal(await sendWeekly({ db, cfg: { portalUrl: "http://portal.test" }, notify }, Date.parse("2026-12-28T05:00:00Z")), 0, "Monday before 7 am: nothing");
  assert.equal(await sendWeekly({ db, cfg: { portalUrl: "http://portal.test" }, notify }, now), 1);
  const [id, kind, subject, body, key] = notes[0];
  assert.equal(id, cust.id); assert.equal(kind, "doctor_weekly"); assert.equal(key, `doctor_weekly:${cust.id}:2026-12-28`);
  assert.match(subject, /1 website needs attention/);
  assert.match(body, /Health: 78\/100 \(down 12 from 90 a week before\)/);
  assert.match(body, /Uptime: 85\.71% from 7 checks/);
  assert.match(body, /Problems: 2 found, 1 fixed/);
  assert.match(body, /Hidden spam links on your home page \[critical\]/);
  assert.equal(await sendWeekly({ db, cfg: {}, notify }, now + 3600_000), 0, "once a week");
  // Locked (no plan): counts only.
  assert.doesNotMatch(weeklyText([{ domain: "a.ng", health: 50, before: null, uptime: 100, checks: 9, ms: null, found: 1, fixed: 0, open: [{ title: "Hidden spam links", severity: "critical" }], repaired: 0 }], week, "", true), /Hidden spam links/);

  // The customer's switches: weekly email off; Ask the Doctor (paid); "These are mine" accepts new scripts.
  pctx.doctor = createDoctor({ db, cfg: { portalUrl: "http://portal.test" }, ai: { provider: "test", explain: async () => ({ text: "x", by: "test" }), ask: async (c, q) => ({ text: `${c.website}: ${c.problems.map((p) => p.problem).join(", ")} — ${q}`, by: "test" }) } });
  assert.equal((await me("PATCH", `/api/account/doctor/sites/${site.id}`, { weekly: false })).statusCode, 200);
  assert.equal((await db.query("SELECT weekly FROM doctor_sites WHERE id = $1", [site.id])).rows[0].weekly, false);
  const ask = await me("POST", `/api/account/doctor/sites/${site.id}/ask`, { question: "Is my website safe?" });
  assert.equal(ask.statusCode, 200, ask.body);
  assert.equal(ask.json().answer, "ada.com.ng: Hidden spam links on your home page, No robots.txt — Is my website safe?");
  const detail = (await me("GET", `/api/account/doctor/sites/${site.id}`)).json();
  assert.equal(detail.site.weekly, false);
  assert.ok(detail.issues.find((i) => i.code === "hack_spam_links").guides.length > 0, "each problem carries its fix steps");
  await db.query("UPDATE doctor_sites SET known_scripts = '[\"a.example\"]' WHERE id = $1", [site.id]);
  const { rows: [ns] } = await db.query("INSERT INTO doctor_issues (site_id, code, severity, title, description, evidence) VALUES ($1,'scripts_new','medium','New outside script','x','{\"hosts\":[\"chat.example\"]}') RETURNING id", [site.id]);
  await me("POST", `/api/account/doctor/issues/${ns.id}/ignore`);
  assert.deepEqual((await db.query("SELECT known_scripts FROM doctor_sites WHERE id = $1", [site.id])).rows[0].known_scripts.sort(), ["a.example", "chat.example"]);
  await db.query("DELETE FROM dev_subscriptions WHERE customer_id = $1", [cust.id]);
  assert.equal((await me("POST", `/api/account/doctor/sites/${site.id}/ask`, { question: "Is my website safe?" })).statusCode, 402, "Ask the Doctor needs a plan");
});
