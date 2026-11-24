import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { parseCsv, readScores } from "../src/lib/results.js";

let admin, portal;
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test", korapaySecret: "" });
  admin = app;
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "School Admin", acceptTerms: true } });
  await admin.ctx.db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1", [email]);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  return (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });
}

const CSV = `Admission No,Student Name,Class,Subject,CA,Exam,Teacher Comment
FT/001,Ada Obi,JSS1A,Mathematics,30,55,Brilliant
FT/001,Ada Obi,JSS1A,English,25,50,
FT/002,"Bello, Musa",JSS1A,Mathematics,20,40,Can do better
FT/002,"Bello, Musa",JSS1A,English,28,52,
FT/003,Chika Eze,JSS2B,Mathematics,10,20,
`;

test("csv: quotes, aliases and errors", () => {
  const rows = parseCsv(CSV);
  assert.equal(rows[2].student_name, "Bello, Musa");
  const { students, errors } = readScores(rows);
  assert.deepEqual(errors, []);
  assert.equal(students.get("FT/001").scores[0].grade, "A");
  assert.match(readScores(parseCsv("admission_no,name,class,subject,ca,exam\nX,Y,Z,Maths,40,70\n")).errors[0], /at most 100/);
});

test("result portal: school uploads, buys PINs, parents check with a PIN bound to one child", async () => {
  const me = await customer("school@example.com");
  const s = (await me("POST", "/api/account/results/schools", { name: "F and Triple D Academy", address: "Abuja", principal: "Mrs Ade" })).json();
  assert.equal(s.slug, "f-and-triple-d-academy");
  const t = (await me("POST", `/api/account/results/schools/${s.id}/terms`, { session: "2026/2027", term: 1, nextTermBegins: "5 January 2027" })).json();
  const bad = (await me("POST", `/api/account/results/terms/${t.id}/upload`, { csv: "admission_no,name,class,subject,ca,exam\nA1,,JSS1,Maths,10,10\n" })).json();
  assert.match(bad.error, /nothing was saved/);
  assert.equal((await me("POST", `/api/account/results/terms/${t.id}/upload`, { csv: CSV })).json().imported, 3);

  // PINs: off until the owner sells them; then bought in the cart.
  const order = (items) => me("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items });
  assert.match((await order([{ kind: "result_pins", schoolId: s.id, quantity: 50 }])).json().error, /aren't on sale/);
  await admin.ctx.db.query(`UPDATE settings SET value = '{"kobo": 10000, "min": 50, "on_sale": true}' WHERE key = 'result_pin_price'`);
  assert.match((await order([{ kind: "result_pins", schoolId: s.id, quantity: 10 }])).json().error, /between 50/);
  const o = (await order([{ kind: "result_pins", schoolId: s.id, quantity: 50 }])).json();
  assert.equal(o.total, 500_000);
  await me("POST", `/api/account/invoices/${o.invoice.id}/pay`, {});
  await portal.inject({ method: "POST", url: "/api/dev/simulate-payment", payload: { reference: o.invoice.reference } });
  assert.equal((await me("POST", "/api/account/payments/verify", { reference: o.invoice.reference })).json().status, "paid");
  const acct = (await me("GET", "/api/account/results")).json();
  const batch = acct.schools[0].batches[0];
  assert.equal(batch.total, 50);
  const pins = (await me("GET", `/api/account/results/schools/${s.id}/pins/${batch.batch}`)).json().pins;
  assert.match(pins[0].pin, /^\d{12}$/);

  // Parents.
  const check = (adm, pin) => portal.inject({ method: "POST", url: `/api/results/${s.slug}/check`, payload: { admissionNo: adm, pin } });
  assert.match((await check("FT/001", pins[0].pin)).json().error, /not published/);
  await me("PATCH", `/api/account/results/terms/${t.id}`, { published: true });
  assert.match((await check("FT/001", "000000000000")).json().error, /not valid/);
  const r = (await check("ft/001", pins[0].pin.replace(/(\d{4})/g, "$1 "))).json();
  assert.equal(r.student.name, "Ada Obi");
  assert.equal(r.total, 160);
  assert.equal(r.position, "1st of 2");
  assert.equal(r.overallGrade, "A");
  assert.equal(r.teacherComment, "Brilliant");
  assert.equal(r.term.nextTermBegins, "5 January 2027");
  assert.equal(r.pinUsesLeft, 4);
  assert.match((await check("FT/002", pins[0].pin)).json().error, /another student/);
  assert.equal((await check("FT/002", pins[1].pin)).json().position, "2nd of 2");
  for (let i = 0; i < 4; i++) await check("FT/001", pins[0].pin);
  assert.match((await check("FT/001", pins[0].pin)).json().error, /used 5 times/);

  // Another customer can't touch this school.
  const other = await customer("other-school@example.com");
  assert.equal((await other("POST", `/api/account/results/terms/${t.id}/upload`, { csv: CSV })).statusCode, 404);
  assert.match((await other("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items: [{ kind: "result_pins", schoolId: s.id, quantity: 50 }] })).json().error, /your schools/);
});
