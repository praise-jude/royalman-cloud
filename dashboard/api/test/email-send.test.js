import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { emailProvider } from "../src/lib/email-send.js";

// Mailgun and Resend are replaced by a stand-in that records the request.
const realFetch = globalThis.fetch;
let calls = [];
const respond = (status = 200, text = "{}") => { globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return { ok: status < 300, status, text: async () => text }; }; };
afterEach(() => { globalThis.fetch = realFetch; calls = []; });

const mailgun = { apiKey: "key-123", domain: "mg.royalmancloud.com", region: "us" };
const from = "Royalman Cloud <billing@royalmancloud.com>";

test("Mailgun: form post to the sending domain, Basic auth with api:KEY, one `to` per recipient", async () => {
  respond();
  const p = emailProvider({ mailgun, from });
  assert.equal(p.name, "mailgun");
  assert.equal(p.configured, true);
  assert.deepEqual(await p.send({ to: ["a@x.ng", "b@x.ng"], subject: "Hi", text: "Hello" }), { ok: true });
  const [c] = calls;
  assert.equal(c.url, "https://api.mailgun.net/v3/mg.royalmancloud.com/messages");
  assert.equal(c.init.headers.authorization, `Basic ${Buffer.from("api:key-123").toString("base64")}`);
  const form = c.init.body;
  assert.ok(form instanceof URLSearchParams);
  assert.deepEqual(form.getAll("to"), ["a@x.ng", "b@x.ng"]);
  assert.equal(form.get("from"), from);
  assert.equal(form.get("subject"), "Hi");
  assert.equal(form.get("text"), "Hello");
});

test("Mailgun EU accounts use the EU API host", async () => {
  respond();
  await emailProvider({ mailgun: { ...mailgun, region: "eu" }, from }).send({ to: "a@x.ng", subject: "s", text: "t" });
  assert.match(calls[0].url, /^https:\/\/api\.eu\.mailgun\.net\/v3\//);
});

test("which provider: Mailgun when its key and domain are set, Resend otherwise, MAIL_PROVIDER decides when both are", () => {
  assert.equal(emailProvider({ resendApiKey: "re_x", mailgun }).name, "mailgun");
  assert.equal(emailProvider({ resendApiKey: "re_x", mailgun: { apiKey: "key-123" } }).name, "resend", "a key without a domain isn't enough");
  assert.equal(emailProvider({ provider: "resend", resendApiKey: "re_x", mailgun }).name, "resend");
  const none = emailProvider({});
  assert.equal(none.configured, false);
  assert.equal(emailProvider({ provider: "mailgun", resendApiKey: "re_x" }).configured, false, "asked for Mailgun but it isn't set up");
});

test("Resend still works as before", async () => {
  respond();
  assert.deepEqual(await emailProvider({ resendApiKey: "re_x", from }).send({ to: "a@x.ng", subject: "s", text: "t" }), { ok: true });
  assert.equal(calls[0].url, "https://api.resend.com/emails");
  assert.deepEqual(JSON.parse(calls[0].init.body), { from, to: ["a@x.ng"], subject: "s", text: "t" });
});

test("failures are reported, never thrown: not set up, no recipient, refused by the provider, network down", async () => {
  assert.match((await emailProvider({}).send({ to: "a@x.ng", subject: "s", text: "t" })).error, /not configured \(RESEND_API_KEY\)/);
  assert.match((await emailProvider({ provider: "mailgun" }).send({ to: "a@x.ng", subject: "s", text: "t" })).error, /MAILGUN_API_KEY and MAILGUN_DOMAIN/);
  assert.deepEqual(await emailProvider({ mailgun, from }).send({ to: null, subject: "s", text: "t" }), { ok: false, error: "no recipient" });
  respond(401, "Forbidden");
  assert.equal((await emailProvider({ mailgun, from }).send({ to: "a@x.ng", subject: "s", text: "t" })).error, "mailgun send failed: 401 Forbidden");
  globalThis.fetch = async () => { throw new Error("getaddrinfo ENOTFOUND"); };
  assert.match((await emailProvider({ mailgun, from }).send({ to: "a@x.ng", subject: "s", text: "t" })).error, /ENOTFOUND/);
});

test("attachments (the PDF receipt): Mailgun gets a multipart upload, Resend gets base64", async () => {
  const pdf = Buffer.from("%PDF-1.4 receipt");
  const attachments = [{ filename: "Receipt-INV-1.pdf", content: pdf }];
  respond();
  assert.deepEqual(await emailProvider({ mailgun, from }).send({ to: "a@x.ng", subject: "s", text: "t", attachments }), { ok: true });
  const form = calls[0].init.body;
  assert.ok(form instanceof FormData);
  assert.equal(form.get("to"), "a@x.ng");
  const file = form.get("attachment");
  assert.equal(file.name, "Receipt-INV-1.pdf");
  assert.equal(Buffer.from(await file.arrayBuffer()).toString(), "%PDF-1.4 receipt");
  calls = [];
  await emailProvider({ resendApiKey: "re_x", from }).send({ to: "a@x.ng", subject: "s", text: "t", attachments });
  assert.deepEqual(JSON.parse(calls[0].init.body).attachments, [{ filename: "Receipt-INV-1.pdf", content: pdf.toString("base64") }]);
});
