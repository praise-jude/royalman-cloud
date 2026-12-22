import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { bannerJs, documents, ndpaChecks, privacyLinkOf, runNdpaCheck, tierOf } from "../src/lib/ndpa.js";
import { deadlines, toHtml } from "../src/portal/ndpa.js";

let admin, portal;
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test" });
  admin = app;
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Ngozi Eze", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  const { rows: [c] } = await admin.ctx.db.query("SELECT id FROM customers WHERE email = $1", [email]);
  return { id: c.id, me: (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } }) };
}

test("website check: trackers before consent, a notice without Reject, missing or thin privacy policy", async () => {
  const ga = `<script async src="https://www.googletagmanager.com/gtag/js?id=G-ABC123"></script><script>fbq('init','1')</script>`;
  const a = ndpaChecks({ html: `<html>${ga}<form><input type="email" name="email"></form></html>`, policy: null });
  assert.deepEqual(a.issues.map((i) => i.code), ["ndpa_trackers_no_consent", "ndpa_privacy_missing"]);
  assert.deepEqual(a.facts.trackers, ["Google Analytics", "Meta (Facebook) Pixel"]);
  assert.match(a.issues[1].title, /Forms collect personal data/);
  const b = ndpaChecks({ html: `<html>${ga}<div>We use cookies. <button>Accept</button></div><a href="/privacy">Privacy</a></html>`, policy: { url: "https://x.ng/privacy", text: "We keep your data safe. Email hello@x.ng" } });
  assert.deepEqual(b.issues.map((i) => i.code), ["ndpa_no_reject", "ndpa_policy_not_ndpa", "ndpa_policy_rights"]);
  const c = ndpaChecks({ html: `<html>${ga}<script src="https://cdn-cookieyes.com/client_data/x/script.js"></script></html>`,
    policy: { url: "https://x.ng/privacy", text: "Nigeria Data Protection Act. You may access, correct, delete, object and withdraw consent. Contact privacy@x.ng" } });
  assert.deepEqual(c.issues, [], "a consent tool and a full NDPA policy pass");
  assert.deepEqual(ndpaChecks({ html: "<p>Hello</p>", policy: { url: "u", text: "" } }).issues, [], "no trackers: no banner needed");
  assert.equal(privacyLinkOf(`<a href="/legal/privacy-policy">Privacy Policy</a>`, "https://shop.ng/"), "https://shop.ng/legal/privacy-policy");
  // the privacy page is read from the website itself
  const net = { fetch: async (url) => ({ status: 200, text: async () => (url.endsWith("/privacy") ? "<h1>Privacy</h1><p>Under the NDPA you can access, correct, delete, object to and withdraw consent: privacy@shop.ng</p>" : "") }) };
  const r = await runNdpaCheck("shop.ng", `<a href="/privacy">Privacy</a>`, net);
  assert.equal(r.score, 100); assert.equal(r.facts.privacyUrl, "https://shop.ng/privacy");
});

test("NDPC tiers and fees follow GAID Schedules 7 and 10", () => {
  assert.equal(tierOf({ sector: "school", people: 150 }).tier, "OHL");
  assert.equal(tierOf({ sector: "school" }).registration.fee, 1_000_000);
  assert.equal(tierOf({ sector: "school" }).car, null, "OHL renews instead of filing a return");
  const ehl = tierOf({ people: 3000 });
  assert.deepEqual([ehl.tier, ehl.registration.fee, ehl.car.fee, ehl.car.lateFee, ehl.car.due], ["EHL", 10_000_000, 20_000_000, 30_000_000, "31 March every year"]);
  const uhl = tierOf({ sector: "fintech", people: 60_000 });
  assert.deepEqual([uhl.tier, uhl.registration.fee, uhl.car.fee], ["UHL", 25_000_000, 100_000_000]);
  assert.equal(tierOf({ sector: "hospital", people: 9000 }).tier, "UHL", "the higher of sector and numbers");
  assert.equal(tierOf({ people: 100, staff: 5 }).majorImportance, false);
  assert.equal(tierOf({ people: 300, sensitive: true }).tier, "OHL");
  assert.equal(tierOf({ people: 1500, before2023: false }).car.due, "15 months after you started, then every year");
});

test("documents: written from the answers, NDPA rights, NDPC, 72 hours; deadlines; safe HTML; banner", () => {
  const a = { name: "Bright Kids School", email: "privacy@brightkids.ng", address: "4 Ring Road, Ibadan", dpoName: "Mrs Ade", sector: "school", people: 400,
    data: ["contact", "children", "health"], purposes: ["education", "payments", "marketing"], thirdParties: ["payment", "analytics", "whatsapp"], abroad: true, before2023: true };
  const d = documents(a, { today: "2026-12-22" });
  const privacy = d.docs.find((x) => x.id === "privacy").body;
  for (const s of ["Bright Kids School", "privacy@brightkids.ng", "Mrs Ade", "Information about children", "sensitive personal data", "parent or guardian", "with your consent", "Nigeria Data Protection Commission", "within 72 hours", "outside Nigeria", "within 30 days", "Cookie settings"]) assert.ok(privacy.includes(s), s);
  assert.equal(d.tier.tier, "OHL"); assert.ok(d.usesCookies);
  assert.equal(d.docs.length, 6);
  assert.ok(!documents({ ...a, thirdParties: ["payment"] }).usesCookies, "no trackers: no cookie consent needed");
  const dl = deadlines(a, d.tier, "2026-12-22");
  assert.deepEqual(dl.map((x) => [x.title, x.due]), [["Register with the NDPC (OHL)", "2027-01-22"], ["Renew NDPC registration (OHL)", "2028-01-22"],
    ["Semi-annual data protection report", "2027-06-22"], ["Semi-annual data protection report", "2027-12-22"], ["Review privacy policy and train staff on data privacy", "2027-12-22"]]);
  const ehl = deadlines({ ...a, before2023: true, registeredOn: "2026-01-10" }, tierOf({ people: 2000 }), "2026-12-22");
  assert.deepEqual(ehl.filter((x) => /CAR/.test(x.title)).map((x) => x.due), ["2027-03-31"]);
  assert.equal(toHtml("# T <x>\nHi & bye\n- a\n- b\n# Next"), "<h1>T &lt;x&gt;</h1>\n<p>Hi &amp; bye</p>\n<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n<h2>Next</h2>");
  const js = bannerJs({ code: "abcdefghij", name: "A</script><b>", policyUrl: "https://x/p", categories: ["analytics"] });
  assert.ok(!js.includes("</script>"), "the name can't break out of a script tag");
  assert.match(js, /Reject/); assert.match(js, /Accept/); assert.match(js, /data-consent/);
  new Function(js); // valid JavaScript
});

test("the kit: appears when paid, answers write the documents and reminders, hosted privacy policy and banner", async () => {
  const { id, me } = await customer("ngozi@brightkids.ng");
  await admin.ctx.db.query("UPDATE service_packages SET active = true WHERE id = 'ndpa-kit'");
  const { rows: [req] } = await admin.ctx.db.query("INSERT INTO service_requests (customer_id, package_id, details) VALUES ($1, 'ndpa-kit', $2) RETURNING id", [id, JSON.stringify({ business: "Bright Kids School" })]);
  const list = (await me("GET", "/api/account/ndpa")).json();
  assert.equal(list.kits.length, 1); assert.equal(list.kits[0].name, "Bright Kids School"); assert.equal(list.package.price, 2_500_000);
  const kid = list.kits[0].id;
  assert.deepEqual((await me("GET", `/api/account/ndpa/${kid}`)).json().docs, [], "nothing written before the answers");
  assert.equal((await me("PUT", `/api/account/ndpa/${kid}`, { name: "Bright Kids School" })).statusCode, 400, "a privacy contact is needed");
  const put = await me("PUT", `/api/account/ndpa/${kid}`, { name: "Bright Kids <School>", email: "privacy@brightkids.ng", sector: "school", people: 400, data: ["contact", "children"], purposes: ["education"], thirdParties: ["analytics"], before2023: true });
  assert.equal(put.statusCode, 200, put.body);
  assert.equal(put.json().tier.tier, "OHL");
  const kit = (await me("GET", `/api/account/ndpa/${kid}`)).json();
  assert.equal(kit.docs.length, 6); assert.match(kit.links.banner, /^<script src="http:\/\/portal\.test\/api\/public\/ndpa\/[a-z0-9]{10}\/banner\.js" async><\/script>$/);
  const { rows: rem } = await admin.ctx.db.query("SELECT title FROM customer_reminders WHERE customer_id = $1 AND kind = 'ndpa' ORDER BY due_date", [id]);
  assert.equal(rem.length, 5);
  await me("PUT", `/api/account/ndpa/${kid}`, { name: "Bright Kids School", email: "privacy@brightkids.ng", sector: "other", people: 10 });
  const { rows: [n] } = await admin.ctx.db.query("SELECT count(*)::int AS n FROM customer_reminders WHERE customer_id = $1 AND kind = 'ndpa'", [id]);
  assert.equal(n.n, 1, "old deadlines replaced: only the yearly review remains");
  const { rows: [r] } = await admin.ctx.db.query("SELECT status FROM service_requests WHERE id = $1", [req.id]);
  assert.equal(r.status, "done");
  const code = kit.links.privacy.split("/").at(-2);
  await me("PUT", `/api/account/ndpa/${kid}`, { name: "Bright Kids <School>", email: "privacy@brightkids.ng", thirdParties: ["analytics"] });
  const page = await portal.inject({ method: "GET", url: `/api/public/ndpa/${code}/privacy` });
  assert.equal(page.statusCode, 200); assert.match(page.headers["content-type"], /text\/html/);
  assert.ok(page.body.includes("Bright Kids &lt;School&gt;") && !page.body.includes("<School>"), "escaped");
  assert.ok(!/<script/i.test(page.body));
  const banner = await portal.inject({ method: "GET", url: `/api/public/ndpa/${code}/banner.js` });
  assert.match(banner.headers["content-type"], /javascript/); assert.match(banner.body, /Cookie settings/);
  assert.equal((await portal.inject({ method: "GET", url: "/api/public/ndpa/zzzzzzzzzz/privacy" })).statusCode, 404);
  // another customer can't open it
  const other = await customer("other@x.ng");
  assert.equal((await other.me("GET", `/api/account/ndpa/${kid}`)).statusCode, 404);
  // the free calculator
  const t = (await portal.inject({ method: "GET", url: "/api/public/ndpa/tier?sector=other&people=1200" })).json();
  assert.equal(t.tier, "EHL");
});
