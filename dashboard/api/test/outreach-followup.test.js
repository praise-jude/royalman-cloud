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
