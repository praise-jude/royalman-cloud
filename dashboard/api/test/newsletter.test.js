import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { createMailer } from "../src/lib/mailer.js";

let admin, portal, pctx, staff;
const delivered = [];
// Records what would be emailed instead of calling Resend.
const fakeMailer = (db) => ({ configured: true, async deliver(id) { delivered.push(id); await db.query("UPDATE notifications SET sent_at = now() WHERE id = $1", [id]); } });

before(async () => {
  let cfg;
  ({ app: admin, cfg } = await makeApp({ portalUrl: "http://portal.test" }));
  pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  pctx.mailer = fakeMailer(admin.ctx.db);
  admin.ctx.mailer = fakeMailer(admin.ctx.db);
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

const signUp = (email) => portal.inject({ method: "POST", url: "/api/public/newsletter", payload: { email, source: "footer" } });
const confirmMail = async (email) => (await admin.ctx.db.query(
  "SELECT n.* FROM notifications n JOIN subscribers s ON s.id = n.subscriber_id WHERE s.email = $1 AND n.kind = 'newsletter_confirm' ORDER BY n.created_at", [email])).rows;
const tokenIn = (body, path) => new RegExp(`${path}\\?t=([0-9a-f-]{36})`).exec(body)[1];
async function subscribe(email) {
  assert.equal((await signUp(email)).statusCode, 200);
  const [mail] = await confirmMail(email);
  const r = await portal.inject({ method: "POST", url: "/api/public/newsletter/confirm", payload: { token: tokenIn(mail.body, "/newsletter/confirm") } });
  assert.equal(r.statusCode, 200, r.body);
}
const news = async (subject) => {
  const r = await staff("POST", "/api/billing/broadcasts", { subject, body: "Half price .com.ng this week.", audience: "news" });
  assert.equal(r.statusCode, 200, r.body);
  return (await admin.ctx.db.query("SELECT COALESCE(c.email, s.email) AS email, n.body FROM notifications n LEFT JOIN customers c ON c.id = n.customer_id LEFT JOIN subscribers s ON s.id = n.subscriber_id WHERE n.broadcast_id = $1", [r.json().id])).rows;
};

test("sign-up: anyone, no account; a confirmation email is sent, and the answer never reveals who is subscribed", async () => {
  const r = await signUp("Reader@Example.com");
  assert.equal(r.statusCode, 200);
  assert.match(r.json().message, /Check your inbox/);
  const { rows: [s] } = await admin.ctx.db.query("SELECT * FROM subscribers WHERE email = 'reader@example.com'");
  assert.equal(s.status, "pending", "nothing is sent until they confirm");
  const mails = await confirmMail("reader@example.com");
  assert.equal(mails.length, 1);
  assert.match(mails[0].body, /http:\/\/portal\.test\/newsletter\/confirm\?t=[0-9a-f-]{36}/);
  assert.ok(delivered.includes(mails[0].id), "sent straight away");

  const again = await signUp("reader@example.com");
  assert.deepEqual(again.json(), r.json(), "same answer for a repeat");
  assert.equal((await confirmMail("reader@example.com")).length, 1, "no second email within 10 minutes");
  assert.equal((await signUp("not-an-email")).statusCode, 400);
});

test("confirming turns the address on; a bad link is refused", async () => {
  const [mail] = await confirmMail("reader@example.com");
  const ok = await portal.inject({ method: "POST", url: "/api/public/newsletter/confirm", payload: { token: tokenIn(mail.body, "/newsletter/confirm") } });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.json().email, "reader@example.com");
  assert.equal((await admin.ctx.db.query("SELECT status FROM subscribers WHERE email = 'reader@example.com'")).rows[0].status, "active");
  assert.equal((await portal.inject({ method: "POST", url: "/api/public/newsletter/confirm", payload: { token: "00000000-0000-4000-8000-000000000000" } })).statusCode, 404);
});

test("news goes to confirmed subscribers (with an unsubscribe link), not to unconfirmed ones or service notices", async () => {
  assert.equal((await signUp("waiting@example.com")).statusCode, 200); // never confirms
  const info = (await staff("GET", "/api/billing/broadcasts")).json();
  assert.ok(info.audience.subscribers >= 1);
  assert.ok(info.audience.subscribersPending >= 1);

  const got = await news("Domain sale");
  const mine = got.find((g) => g.email === "reader@example.com");
  assert.ok(mine, "the confirmed subscriber gets it");
  assert.match(mine.body, /http:\/\/portal\.test\/unsubscribe\?t=[0-9a-f-]{36}/);
  assert.ok(!got.some((g) => g.email === "waiting@example.com"), "unconfirmed addresses get nothing");

  const r = await staff("POST", "/api/billing/broadcasts", { subject: "Maintenance tonight", body: "Short downtime at 02:00.", audience: "everyone" });
  const { rows } = await admin.ctx.db.query("SELECT 1 FROM notifications WHERE broadcast_id = $1 AND subscriber_id IS NOT NULL", [r.json().id]);
  assert.equal(rows.length, 0, "service notices are for customers only");
});

test("someone who is both a customer and a subscriber gets one copy", async () => {
  const reg = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "both@example.com", password: "correct-horse-battery", name: "Both", acceptTerms: true } });
  assert.equal(reg.statusCode, 201, reg.body);
  await admin.ctx.db.query("UPDATE customers SET email_verified_at = now() WHERE email = 'both@example.com'");
  await subscribe("both@example.com");
  const got = await news("One copy each");
  assert.equal(got.filter((g) => g.email === "both@example.com").length, 1);
});

test("one-click unsubscribe works for subscribers; signing up again needs a fresh confirmation", async () => {
  const got = await news("Before unsubscribing");
  const token = tokenIn(got.find((g) => g.email === "reader@example.com").body, "/unsubscribe");
  const r = await portal.inject({ method: "POST", url: "/api/public/unsubscribe", payload: { token } });
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().kind, "subscriber");
  assert.ok(!(await news("After unsubscribing")).some((g) => g.email === "reader@example.com"));

  const [oldMail] = await confirmMail("reader@example.com");
  assert.equal((await signUp("reader@example.com")).statusCode, 200);
  assert.equal((await admin.ctx.db.query("SELECT status FROM subscribers WHERE email = 'reader@example.com'")).rows[0].status, "pending");
  const mails = await confirmMail("reader@example.com");
  assert.equal(mails.length, 2, "a new confirmation email");
  assert.notEqual(tokenIn(mails[1].body, "/newsletter/confirm"), tokenIn(oldMail.body, "/newsletter/confirm"));
  assert.equal((await portal.inject({ method: "POST", url: "/api/public/newsletter/confirm", payload: { token: tokenIn(oldMail.body, "/newsletter/confirm") } })).statusCode, 404, "the old link no longer works");
});

test("the mailer sends a subscriber's email to the subscriber, never to staff", async () => {
  const realFetch = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return { ok: true }; };
  try {
    const mailer = createMailer({ mail: { resendApiKey: "re_x", from: "Royalman Cloud <news@royalmancloud.com>", staffAddress: "owner@royalman.ng" } }, admin.ctx.db);
    const [mail] = await confirmMail("waiting@example.com");
    await admin.ctx.db.query("UPDATE notifications SET sent_at = NULL WHERE id = $1", [mail.id]);
    await mailer.deliver(mail.id);
    assert.deepEqual(sent[0].to, ["waiting@example.com"]);
  } finally { globalThis.fetch = realFetch; }
});

test("confirmation emails stop at the daily cap, so sign-ups can't use up the email allowance", async () => {
  await admin.ctx.db.query("INSERT INTO notifications (kind, subject, body, channel) SELECT 'newsletter_confirm', 'x', 'x', 'email' FROM generate_series(1, 30)");
  assert.equal((await signUp("late@example.com")).statusCode, 200, "the visitor sees the usual answer");
  assert.equal((await confirmMail("late@example.com")).length, 0, "but no email went out");
});
