import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { seedCatalog } from "../src/seed.js";

let admin, staff;
const sent = [];
before(async () => {
  ({ app: admin } = await makeApp());
  await seedCatalog(admin.ctx.db);
  admin.ctx.sendMail = async (m) => { sent.push(m); return { ok: true }; };
  admin.ctx.cfg.leadfinder = { mailFrom: "LeadFinder <hello@leads.example.test>", mailgunDomain: "" };
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await admin.close(); });

// n emails to the address, the last one `daysAgo` days ago
async function emailed(to, domain, n, daysAgo) {
  for (let i = 0; i < n; i++) {
    await admin.ctx.db.query("INSERT INTO outreach_emails (to_email, domain, subject, body, sent_at) VALUES ($1, $2, $3, 'Hello', now() - make_interval(days => $4))", [to, domain, `Your website ${domain}`, daysAgo + (n - 1 - i)]);
  }
}

test("follow up all: only people who are due, once, never after a reply or after three emails", async () => {
  await emailed("due@school.test", "school.test", 2, 5);        // two emails, last 5 days ago: due
  await emailed("recent@shop.test", "shop.test", 1, 1);         // written to yesterday: waiting
  await emailed("done@firm.test", "firm.test", 3, 10);          // already three emails: finished
  await emailed("no@club.test", "club.test", 1, 9);             // said no in Find clients: stopped
  await admin.ctx.db.query("INSERT INTO client_leads (place_id, name, email, domain, stage) VALUES ('p-no', 'Club', 'no@club.test', 'club.test', 'no')");
  await emailed("cust@biz.test", "biz.test", 1, 9);             // already a customer: stopped
  await admin.ctx.db.query("INSERT INTO customers (email, name) VALUES ('cust@biz.test', 'Biz')");

  const before = (await staff("GET", "/api/outreach/followups")).json();
  assert.deepEqual([before.due, before.waiting, before.finished], [1, 1, 1], JSON.stringify(before));
  assert.equal(before.stopped, 2, JSON.stringify(before));

  sent.length = 0;
  const r = await staff("POST", "/api/outreach/follow-up-all");
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().queued, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "due@school.test");
  assert.match(sent[0].subject, /^Following up: Your website school\.test$/);
  assert.match(sent[0].text, /about your website school\.test/);
  assert.match(sent[0].text, /rather not hear from us/);

  // it is kept with the others, so the list shows three emails now and the person is finished
  const list = (await staff("GET", "/api/outreach/history")).json().filter((e) => e.to === "due@school.test");
  assert.equal(list.length, 3);
  const after = (await staff("GET", "/api/outreach/followups")).json();
  assert.equal(after.due, 0);
  assert.equal(after.run.sent, 1);

  // pressing again does nothing and sends nothing
  const again = await staff("POST", "/api/outreach/follow-up-all");
  assert.equal(again.statusCode, 409);
  assert.equal(sent.length, 1);
});

test("follow up all: stops after three failures in a row and says why", async () => {
  for (let i = 0; i < 5; i++) await emailed(`late${i}@x.test`, `late${i}.test`, 1, 6);
  let calls = 0;
  admin.ctx.sendMail = async () => { calls++; return { ok: false, error: "rate limited" }; };
  const r = await staff("POST", "/api/outreach/follow-up-all");
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(calls, 3);
  const s = (await staff("GET", "/api/outreach/followups")).json();
  assert.deepEqual([s.run.sent, s.run.failed, s.run.error], [0, 3, "rate limited"]);
  assert.equal(s.due, 5, "nobody was marked as written to");
});

test("follow up selected: the people you tick get it now, but never someone who replied or is a customer", async () => {
  await emailed("pick@one.test", "one.test", 1, 0);              // emailed today: not due, but ticked
  await emailed("pick@two.test", "two.test", 1, 4);
  await emailed("stop@three.test", "three.test", 1, 9);          // ticked, but said no
  await admin.ctx.db.query("INSERT INTO client_leads (place_id, name, email, domain, stage) VALUES ('p-three', 'Three', 'stop@three.test', 'three.test', 'no')");
  await emailed("other@four.test", "four.test", 1, 9);           // due but not ticked: left alone
  await admin.ctx.db.query("UPDATE outreach_emails SET sent_at = now() - interval '2 hours' WHERE to_email = 'pick@one.test'");
  admin.ctx.sendMail = async (m) => { sent.push(m); return { ok: true }; }; // the test before this one made it fail
  sent.length = 0;
  const r = await staff("POST", "/api/outreach/follow-up-all", { people: [
    { email: "pick@one.test", domain: "one.test" }, { email: "PICK@two.test", domain: "two.test" }, { email: "stop@three.test", domain: "three.test" }] });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().queued, 2);
  assert.deepEqual(sent.map((m) => m.to).sort(), ["pick@one.test", "pick@two.test"]);
});

test("outreach goes out from the separate prospecting address, never the main one; without it nothing is sent", async () => {
  sent.length = 0;
  const r = await staff("POST", "/api/outreach/email", { to: "owner@prospect-a.example", subject: "Your website prospect-a.example", body: "Hello", domain: "prospect-a.example" });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(sent.at(-1).from, "Royalman Cloud <hello@leads.example.test>");
  assert.equal(sent.at(-1).replyTo, admin.ctx.cfg.mail?.contactAddress, "replies still come to the business inbox");

  const keep = admin.ctx.cfg.leadfinder;
  admin.ctx.cfg.leadfinder = { mailFrom: "", mailgunDomain: "" };
  const before = sent.length;
  const no = await staff("POST", "/api/outreach/email", { to: "owner@prospect-b.example", subject: "Your website prospect-b.example", body: "Hello", domain: "prospect-b.example" });
  assert.equal(no.statusCode, 409);
  assert.match(no.json().error, /separate prospecting address/);
  await admin.ctx.db.query("INSERT INTO outreach_emails (to_email, domain, subject, body, sent_at) VALUES ('due@prospect-c.example', 'prospect-c.example', 'Your website prospect-c.example', 'Hello', now() - interval '5 days')");
  const all = await staff("POST", "/api/outreach/follow-up-all", {});
  assert.equal(all.statusCode, 409);
  assert.match(all.json().error, /separate prospecting address/);
  assert.equal(sent.length, before, "nothing sent from the main address");
  assert.equal((await admin.ctx.db.query("SELECT 1 FROM outreach_emails WHERE to_email = 'owner@prospect-b.example'")).rowCount, 0);
  admin.ctx.cfg.leadfinder = keep;
  assert.ok(!admin.ctx.outreachRun?.running, "a refused press doesn't leave a run stuck as sending");
});
