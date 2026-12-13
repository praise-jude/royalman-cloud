import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { trustedRecordingUrl, voiceToken } from "../src/lib/voicemail.js";
import { createCallBilling } from "../src/lib/numbers.js";

let admin, portal, pcfg;
before(async () => {
  let cfg;
  ({ app: admin, cfg } = await makeApp({ serviceToken: "svc-test-token", portalUrl: "http://portal.test", korapaySecret: "" }));
  pcfg = { ...cfg, service: "portal", portalUrl: "http://portal.test" };
  const pctx = await createContext(pcfg, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  pctx.numberProvider = admin.ctx.numberProvider;
  portal = await buildPortalApp(pcfg, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Voice Customer", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  const call = (method, url, payload, headers = {}) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}`, ...headers } });
  call.id = (await admin.ctx.db.query("SELECT id FROM customers WHERE email = $1", [email])).rows[0].id;
  return call;
}
const carrier = (path, fields, token = voiceToken(pcfg)) => portal.inject({ method: "POST", url: `/api/numbers/voice/${token}${path}`,
  payload: new URLSearchParams(fields).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });

test("voicemail: rings, records, charges only answered calls, keeps messages private", async () => {
  const { db } = admin.ctx;
  const me = await customer("vm1@example.com"), other = await customer("vm2@example.com");
  const { rows: [n] } = await db.query(
    "INSERT INTO phone_numbers (customer_id, product_id, e164, provider_id, status, paid_until) VALUES ($1,'us-local','+12125550111','prov-1','active', now() + interval '30 days') RETURNING id", [me.id]);
  const base = `/api/account/numbers/${n.id}`;
  const ring = (sid, from = "+2348031112222") => carrier("", { CallSid: sid, From: from, To: "+12125550111" });

  assert.match((await ring("c0")).body, /<Hangup\/>/, "off until the customer switches it on");
  assert.equal((await other("PUT", `${base}/voicemail`, { on: true })).statusCode, 404);
  const on = await me("PUT", `${base}/voicemail`, { on: true, greeting: "Hi <Ada> & co", ringSeconds: 15 });
  assert.equal(on.statusCode, 200, on.body);
  assert.match(admin.ctx.numberProvider.voicemail["prov-1"], /\/api\/numbers\/voice\/[0-9a-f]{32}$/);

  assert.equal((await carrier("", { CallSid: "x", To: "+12125550111" }, "0".repeat(32))).statusCode, 404, "wrong secret");
  const answer = await ring("c1");
  assert.match(answer.headers["content-type"], /xml/);
  assert.match(answer.body, /<Say>Hi &lt;Ada&gt; &amp; co<\/Say><Record [^>]*maxLength="120"/);

  // A recording from anywhere but the carrier's storage is not fetched.
  assert.equal(trustedRecordingUrl("https://s3.amazonaws.com/x.mp3"), true);
  for (const u of ["http://s3.amazonaws.com/x", "https://evil.example/x", "https://amazonaws.com.evil.example/x", "nonsense"]) assert.equal(trustedRecordingUrl(u), false, u);
  const rec = { CallSid: "c1", RecordingUrl: "https://s3.amazonaws.com/telnyx/rec.mp3", RecordingDuration: "12" };
  await carrier("/recording", rec);
  await carrier("/recording", rec); // the carrier may send it twice
  let [v, ...rest] = (await me("GET", `${base}/voicemails`)).json().voicemails;
  assert.equal(rest.length, 0);
  assert.deepEqual([v.from, v.seconds, v.heard], ["+2348031112222", 12, false]);
  const [mine] = (await me("GET", "/api/account/numbers")).json().numbers;
  assert.deepEqual([mine.voicemail.on, mine.voicemail.unheard, mine.voicemail.ringSeconds], [true, 1, 15]);

  const whole = await me("GET", `${base}/voicemails/${v.id}/audio`);
  assert.equal(whole.headers["content-type"], "audio/mpeg");
  const part = await me("GET", `${base}/voicemails/${v.id}/audio`, undefined, { range: "bytes=0-2" });
  assert.deepEqual([part.statusCode, part.body], [206, "ID3"]);
  assert.equal((await other("GET", `${base}/voicemails/${v.id}/audio`)).statusCode, 404);
  assert.equal((await other("DELETE", `${base}/voicemails/${v.id}`)).statusCode, 404);

  // Forwarding on: with no money the caller goes straight to voicemail; with money the phone rings first.
  await db.query("UPDATE settings SET value = '{\"on_sale\": true, \"per_minute_kobo\": 50000}' WHERE key = 'number_calls'");
  await db.query("UPDATE phone_numbers SET forwarding = true, forward_to = '+2348039998888' WHERE id = $1", [n.id]);
  assert.match((await ring("c2")).body, /<Record /);
  await db.query("INSERT INTO wallets (customer_id, balance) VALUES ($1, 500000) ON CONFLICT (customer_id) DO UPDATE SET balance = 500000", [me.id]);
  const dial = (await ring("c3")).body;
  assert.match(dial, /<Dial timeout="15" timeLimit="600" [^>]*><Number>\+2348039998888<\/Number>/);
  const balance = async () => Number((await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [me.id])).rows[0].balance);
  assert.match((await carrier("/after", { CallSid: "c3", DialCallStatus: "no-answer" })).body, /<Record /);
  assert.equal(await balance(), 500000, "a missed call costs nothing");
  assert.match((await carrier("/after", { CallSid: "c3", DialCallStatus: "completed", DialCallDuration: "61" })).body, /<Hangup\/>/);
  assert.equal(await balance(), 400000, "two minutes");

  // The carrier's own records of the same calls must not charge again.
  admin.ctx.numberProvider.calls = [{ id: "cdr-1", to: "+12125550111", from: "+2348031112222", startedAt: new Date().toISOString(), seconds: 61 }];
  await createCallBilling(admin.ctx)();
  assert.equal(await balance(), 400000);

  // Blocked callers are turned away.
  assert.equal((await me("PUT", `${base}/blocked`, { caller: "+2348031112222", blocked: true })).statusCode, 200);
  assert.match((await ring("c4")).body, /<Reject reason="busy"\/>/);
  assert.match((await ring("c5", "+2348030000000")).body, /<Dial /);

  assert.equal((await me("PATCH", `${base}/voicemails/${v.id}`, { heard: true })).statusCode, 200);
  assert.equal((await me("DELETE", `${base}/voicemails/${v.id}`)).statusCode, 200);
  assert.deepEqual((await me("GET", `${base}/voicemails`)).json().voicemails, []);

  // Switching off hands the number back to the carrier's plain forwarding.
  await me("PUT", `${base}/voicemail`, { on: false });
  assert.equal(admin.ctx.numberProvider.voicemail["prov-1"], null);
  assert.equal(admin.ctx.numberProvider.forwarding["prov-1"], "+2348039998888");
  assert.match((await ring("c6")).body, /<Hangup\/>/);
});
