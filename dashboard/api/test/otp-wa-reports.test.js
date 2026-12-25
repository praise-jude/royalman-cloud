import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { walletMove } from "../src/lib/vtu.js";
import { createReportWorker } from "../src/lib/agency-reports.js";

let admin, portal, staff;
const waSent = [];
let waFail = false;
let scanHealth = 70;
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test", korapaySecret: "" });
  admin = app;
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test", termii: { ...cfg.termii, defaultSender: "Royalman" } },
    { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  pctx.smsProvider = admin.ctx.smsProvider;
  pctx.whatsapp = { configured: true, async sendTemplate(to, name, params, o) { if (waFail) throw new Error("WhatsApp: (#131026) undeliverable"); waSent.push({ to, name, params, o }); return `wamid.${waSent.length}`; } };
  const fakeScan = async (domain) => {
    if (domain.startsWith("down")) throw new Error("unreachable");
    return { status: "up", health: scanHealth, responseMs: 420, facts: { ssl: { daysLeft: 40, issuer: "R3" }, weight: { grade: "B", bytes: 1_800_000, seconds: 6.2 } },
      issues: scanHealth < 90 ? [{ code: "no_sitemap", severity: "low", title: "No sitemap", description: "A sitemap lists your pages.", advice: "Add sitemap.xml" }, { code: "headers", severity: "medium", title: "Missing security headers <script>", description: "x" }] : [] };
  };
  pctx.checkScan = fakeScan;
  admin.ctx.checkScan = fakeScan;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Ada Designs", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  await admin.ctx.db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1", [email]);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  const { rows: [c] } = await admin.ctx.db.query("SELECT id FROM customers WHERE email = $1", [email]);
  return { id: c.id, me: (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } }) };
}
const call = (key, method, url, payload, headers = {}) => portal.inject({ method, url, payload, headers: { authorization: `Bearer ${key}`, ...headers } });
const bal = async (id) => Number((await admin.ctx.db.query("SELECT balance FROM wallets WHERE customer_id = $1", [id])).rows[0]?.balance ?? 0);

test("OTP API: sandbox gives the code back; live sends by SMS, charges once, verifies once, locks after 5 wrong tries, refunds what can't be sent", async () => {
  const { db } = admin.ctx;
  await db.query(`INSERT INTO settings (key, value) VALUES ('sms', '{"on_sale": true, "price_kobo_per_page": 900, "channel": "dnd"}') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  const { id, me } = await customer("otp@example.com");
  const tk = (await me("POST", "/api/account/api-keys", { name: "Dev", mode: "test" })).json().key;
  const lk = (await me("POST", "/api/account/api-keys", { name: "Live" })).json().key;
  assert.match(lk, /^rc_live_/);

  const s1 = (await call(tk, "POST", "/api/v1/otp", { to: "08031234567", brand: "Shoply" })).json();
  assert.equal(s1.sandbox, true); assert.match(s1.code, /^\d{6}$/); assert.equal(s1.to, "08031234567"); assert.equal(s1.cost, 1200);
  assert.deepEqual((await call(tk, "POST", "/api/v1/otp/verify", { id: s1.id, code: s1.code === "000000" ? "111111" : "000000" })).json(), { valid: false, reason: "wrong code", attemptsLeft: 4 });
  assert.equal((await call(tk, "POST", "/api/v1/otp/verify", { id: s1.id, code: s1.code })).json().valid, true);
  assert.equal((await call(tk, "POST", "/api/v1/otp/verify", { id: s1.id, code: s1.code })).json().reason, "this code was already used");
  assert.equal((await call(lk, "POST", "/api/v1/otp/verify", { id: s1.id, code: s1.code })).statusCode, 404, "a live key can't see sandbox codes");

  assert.equal((await call(lk, "POST", "/api/v1/otp", { to: "08031234567" })).statusCode, 503, "off until switched on");
  assert.equal((await staff("POST", "/api/customer-apis/settings/otp_api", { on_sale: true, price_sms_kobo: 1200, price_wa_kobo: 2500 })).statusCode, 200);
  assert.equal((await call(lk, "POST", "/api/v1/otp", { to: "08031234567" })).statusCode, 402, "empty wallet");
  await db.tx((t) => walletMove(t, id, 10_000, "adjust", "test credit"));
  const sentBefore = admin.ctx.smsProvider.sent.length;
  const r = await call(lk, "POST", "/api/v1/otp", { to: "+234 805 123 4567", brand: "Shoply", length: 4, expiresIn: 5 });
  assert.equal(r.statusCode, 201, r.body);
  const o = r.json();
  assert.equal(o.code, undefined, "live answers never contain the code");
  assert.equal(o.wallet.balance, 8_800);
  const sms = admin.ctx.smsProvider.sent.at(-1);
  assert.equal(admin.ctx.smsProvider.sent.length, sentBefore + 1);
  assert.deepEqual(sms.to, ["2348051234567"]); assert.equal(sms.from, "Royalman");
  const code = /code is (\d{4})\./.exec(sms.sms)[1];
  assert.match(sms.sms, /^Shoply: Your verification code is \d{4}\. It expires in 5 minutes\./);
  for (let i = 0; i < 5; i++) await call(lk, "POST", "/api/v1/otp/verify", { id: o.id, code: code === "0000" ? "1111" : "0000" });
  assert.match((await call(lk, "POST", "/api/v1/otp/verify", { id: o.id, code })).json().reason, /too many wrong tries/, "locked even with the right code");
  const o2 = (await call(lk, "POST", "/api/v1/otp", { to: "08051234567" })).json();
  const code2 = /code is (\d{6})\./.exec(admin.ctx.smsProvider.sent.at(-1).sms)[1];
  assert.deepEqual((await call(lk, "POST", "/api/v1/otp/verify", { id: o2.id, code: code2 })).json(), { valid: true, to: "08051234567" });

  // A refused send is refunded; five codes an hour per number at most.
  const f = await call(lk, "POST", "/api/v1/otp", { to: "08030000000" });
  assert.equal(f.statusCode, 424); assert.match(f.json().error, /weren't charged/);
  assert.equal(await bal(id), 10_000 - 2 * 1200);
  for (let i = 0; i < 3; i++) await call(lk, "POST", "/api/v1/otp", { to: "08051234567" });
  assert.equal((await call(lk, "POST", "/api/v1/otp", { to: "08051234567" })).statusCode, 429);
  // WhatsApp codes need the approved authentication template.
  assert.equal((await call(lk, "POST", "/api/v1/otp", { to: "2348061234567", channel: "whatsapp" })).statusCode, 503);
  await staff("POST", "/api/customer-apis/settings/wa_api", { on_sale: false, price_kobo: 2500, daily_cap: 1000, templates: { otp: "login_code", notice: "" } });
  const w = await call(lk, "POST", "/api/v1/otp", { to: "447700900123", channel: "whatsapp" });
  assert.equal(w.statusCode, 201, w.body);
  const last = waSent.at(-1);
  assert.equal(last.name, "login_code"); assert.equal(last.to, "447700900123"); assert.equal(last.params[0], last.o.buttonParam);
  assert.equal(w.json().cost, 2500);
});

test("WhatsApp API: sandbox for test keys; live through the approved template, once per Idempotency-Key, daily limit, refunded when Meta refuses", async () => {
  const { db } = admin.ctx;
  const { id, me } = await customer("wa@example.com");
  await staff("POST", "/api/customer-apis/settings/otp_api", { on_sale: true, price_sms_kobo: 1200, price_wa_kobo: 2500 });
  const tk = (await me("POST", "/api/account/api-keys", { name: "Dev", mode: "test" })).json().key;
  const lk = (await me("POST", "/api/account/api-keys", { name: "Live" })).json().key;
  const body = { to: "2348031234567", from: "Shoply", message: "Your order #42 has shipped" };
  const sb = await call(tk, "POST", "/api/v1/whatsapp", body, { "idempotency-key": "sbx-wa-0001" });
  assert.equal(sb.statusCode, 201, sb.body); assert.equal(sb.json().sandbox, true);
  await staff("POST", "/api/customer-apis/settings/wa_api", { on_sale: false, price_kobo: 2500, daily_cap: 2, templates: { otp: "login_code", notice: "" } });
  assert.equal((await call(lk, "POST", "/api/v1/whatsapp", body, { "idempotency-key": "wa-00001" })).statusCode, 503);
  await staff("POST", "/api/customer-apis/settings/wa_api", { on_sale: true, price_kobo: 2500, daily_cap: 2, templates: { otp: "login_code", notice: "business_update" } });
  await db.tx((t) => walletMove(t, id, 20_000, "adjust", "test credit"));
  const n = waSent.length;
  const r1 = await call(lk, "POST", "/api/v1/whatsapp", body, { "idempotency-key": "wa-00001" });
  assert.equal(r1.statusCode, 201, r1.body);
  assert.equal(r1.json().status, "sent"); assert.equal(r1.json().wallet.balance, 17_500);
  assert.deepEqual(waSent.at(-1).params, ["Shoply", "Your order #42 has shipped"]); assert.equal(waSent.at(-1).name, "business_update");
  assert.equal((await call(lk, "POST", "/api/v1/whatsapp", body, { "idempotency-key": "wa-00001" })).json().wallet.balance, 17_500, "a retry isn't sent or charged again");
  assert.equal(waSent.length, n + 1);
  assert.equal((await call(lk, "GET", `/api/v1/whatsapp/${r1.json().id}`)).json().status, "sent");
  waFail = true;
  const r2 = await call(lk, "POST", "/api/v1/whatsapp", body, { "idempotency-key": "wa-00002" });
  waFail = false;
  assert.equal(r2.statusCode, 424); assert.equal(r2.json().status, "failed"); assert.equal(r2.json().wallet.balance, 17_500);
  await call(lk, "POST", "/api/v1/whatsapp", body, { "idempotency-key": "wa-00003" });
  assert.equal((await call(lk, "POST", "/api/v1/whatsapp", body, { "idempotency-key": "wa-00004" })).statusCode, 429, "daily limit (failed sends don't count)");
});

test("agency client reports: approved agencies only; charged per report; branded, escaped, compared with last month; made monthly by themselves", async () => {
  const { db } = admin.ctx;
  const { id, me } = await customer("agency-rep@example.com");
  assert.equal((await me("GET", "/api/account/agency/reports")).statusCode, 403);
  assert.equal((await me("POST", "/api/account/agency", { slug: "ada-designs", name: "Ada Designs", color: "#123456", logoUrl: "https://ada.example/logo.png", whatsapp: "+2348030000000", email: "hi@ada.example", markupPct: 20 })).statusCode < 300, true);
  await db.query("UPDATE agencies SET status = 'active' WHERE customer_id = $1", [id]);
  const site = (await me("POST", "/api/account/agency/reports/sites", { domain: "https://Client-Shop.com/", clientName: "Client Shop Ltd" })).json();
  assert.equal(site.domain, "client-shop.com");
  assert.equal((await me("POST", "/api/account/agency/reports/sites", { domain: "client-shop.com", clientName: "Again" })).statusCode, 409);
  assert.equal((await me("POST", `/api/account/agency/reports/sites/${site.id}/report`, {})).statusCode, 503, "off until switched on");
  await staff("POST", "/api/customer-apis/settings/agency_reports", { on_sale: true, price_kobo: 50000 });
  assert.equal((await me("POST", `/api/account/agency/reports/sites/${site.id}/report`, {})).statusCode, 402);
  await db.tx((t) => walletMove(t, id, 170_000, "adjust", "test credit"));
  const r1 = (await me("POST", `/api/account/agency/reports/sites/${site.id}/report`, {})).json();
  assert.equal(r1.health, 70); assert.equal(r1.cost, 50000);
  assert.equal(await bal(id), 120_000);
  const page = await portal.inject({ method: "GET", url: new URL(r1.link).pathname });
  assert.equal(page.statusCode, 200);
  assert.match(page.headers["content-type"], /text\/html/);
  assert.match(page.body, /Ada Designs/); assert.match(page.body, /#123456/); assert.match(page.body, /Client Shop Ltd/); assert.match(page.body, /First report/);
  assert.ok(!page.body.includes("<script>"), "issue text is escaped");
  assert.ok(!/royalman/i.test(page.body), "white-label: no Royalman name on the client's report");
  scanHealth = 95;
  const r2 = (await me("POST", `/api/account/agency/reports/sites/${site.id}/report`, {})).json();
  const p2 = (await portal.inject({ method: "GET", url: new URL(r2.link).pathname })).body;
  assert.match(p2, /25 points better/); assert.match(p2, /Fixed since last month/); assert.match(p2, /No sitemap/);
  // The same report as a white-label PDF.
  assert.match(p2, /Download PDF/);
  const pdf = await portal.inject({ method: "GET", url: `${new URL(r2.link).pathname}/pdf` });
  assert.equal(pdf.statusCode, 200);
  assert.match(pdf.headers["content-type"], /application\/pdf/);
  assert.match(pdf.headers["content-disposition"], /attachment; filename=".+-report-\d{4}-\d{2}\.pdf"/);
  const text = pdf.rawPayload.toString("latin1");
  assert.match(text, /^%PDF-/);
  assert.match(text, /Ada Designs/); assert.match(text, /Client Shop Ltd/); assert.match(text, /25 points better/); assert.match(text, /Fixed since last month/);
  assert.ok(!/royalman/i.test(text), "white-label PDF: no Royalman name");
  assert.equal((await portal.inject({ method: "GET", url: "/api/public/reports/not-a-real-token-at-all-xx/pdf" })).statusCode, 404);
  scanHealth = 70;
  // A check that can't run is refunded.
  const down = (await me("POST", "/api/account/agency/reports/sites", { domain: "down.example.com", clientName: "Down Ltd", monthly: false })).json();
  const d = await me("POST", `/api/account/agency/reports/sites/${down.id}/report`, {});
  assert.equal(d.statusCode, 424); assert.equal(await bal(id), 70_000);
  assert.equal((await portal.inject({ method: "GET", url: "/api/public/reports/not-a-real-token-at-all-xx" })).statusCode, 404);

  // Monthly: on the 1st, every monthly site without this month's report gets one; short wallet → told once.
  await db.query("DELETE FROM agency_reports WHERE site_id = $1", [site.id]);
  admin.ctx.now = () => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1, 9));
  const work = createReportWorker({ ...admin.ctx, automation: admin.ctx.automation });
  await db.tx((t) => walletMove(t, id, -70_000, "adjust", "empty it"));
  await work();
  assert.equal((await db.query("SELECT count(*)::int AS n FROM agency_reports WHERE site_id = $1", [site.id])).rows[0].n, 0);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE customer_id = $1 AND kind = 'agency_reports'", [id])).rows[0].n, 1);
  await db.tx((t) => walletMove(t, id, 60_000, "adjust", "top up"));
  await work(); await work();
  assert.equal((await db.query("SELECT count(*)::int AS n FROM agency_reports WHERE site_id = $1", [site.id])).rows[0].n, 1, "one a month");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM agency_reports WHERE site_id = $1", [down.id])).rows[0].n, 0, "not monthly → not made");
  delete admin.ctx.now;
  const list = (await me("GET", "/api/account/agency/reports")).json();
  assert.equal(list.sites.length, 2); assert.equal(list.sites[0].last.health, 70);
});
