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

test("API switches: SMS can be turned off and on without losing its other settings", async () => {
  const { db } = admin.ctx;
  const sms = async () => (await db.query("SELECT value FROM settings WHERE key = 'sms'")).rows[0].value;
  for (const on_sale of [true, false]) {
    const r = await staff("POST", "/api/customer-apis/settings/sms", { on_sale, price_kobo_per_page: 900 });
    assert.equal(r.statusCode, 200, r.body);
    assert.deepEqual(await sms(), { on_sale, price_kobo_per_page: 900, channel: "dnd" });
  }
});

test("outreach: each email to a client is kept, newest first, for following up", async () => {
  for (const subject of ["Your website www.gigm.com", "Following up: Your website gigm.com"]) {
    const r = await staff("POST", "/api/outreach/email", { to: "Contact@gigm.com", subject, body: "Hello", domain: "www.gigm.com" });
    assert.equal(r.statusCode, 200, r.body);
  }
  const list = (await staff("GET", "/api/outreach/history")).json();
  assert.deepEqual(list.map((e) => [e.to, e.domain, e.subject]), [["contact@gigm.com", "gigm.com", "Following up: Your website gigm.com"], ["contact@gigm.com", "gigm.com", "Your website www.gigm.com"]]);
  sent.length = 0;
});

test("invoices: written for any client, emailed with the PDF, then marked paid into a receipt", async () => {
  const desk = (await staff("GET", "/api/invoices-desk")).json();
  assert.ok(desk.services.some((s) => /Website Doctor Basic/.test(s.name) && s.price === 3000), JSON.stringify(desk.services));

  assert.equal((await staff("POST", "/api/invoices-desk", { clientName: "Ada", clientEmail: "not-an-email", items: [{ description: "SEO setup", amount: 30000 }] })).statusCode, 400);
  const made = await staff("POST", "/api/invoices-desk", { clientName: "Ada Obi", clientEmail: "ada@example.com", payNote: "Bank transfer: 0123456789", send: true,
    items: [{ description: "SEO setup", amount: 30000 }, { description: "Logo", amount: 5000.5 }] });
  assert.equal(made.statusCode, 201, made.body);
  assert.equal(made.json().sent, true);
  assert.equal(sent[0].to, "ada@example.com");
  assert.match(sent[0].subject, /Invoice RDC-0001 .*35,000\.5/);
  assert.match(sent[0].text, /Bank transfer: 0123456789/);
  assert.match(sent[0].attachments[0].content.toString("latin1"), /INVOICE[\s\S]*35,000\.50[\s\S]*Bank transfer/);

  const { id } = made.json();
  assert.equal((await staff("POST", `/api/invoices-desk/${id}/paid`)).statusCode, 200);
  const file = await staff("GET", `/api/invoices-desk/${id}/pdf`);
  assert.equal(file.headers["content-type"], "application/pdf");
  assert.match(file.body, /RECEIPT/);
  const after_ = (await staff("GET", "/api/invoices-desk")).json();
  assert.ok(after_.invoices[0].paidAt);
  assert.equal(after_.payNote, "Bank transfer: 0123456789");
  assert.equal((await admin.inject({ method: "GET", url: "/api/invoices-desk" })).statusCode, 401);
});
