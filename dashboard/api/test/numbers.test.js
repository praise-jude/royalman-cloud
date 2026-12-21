import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";

let admin, portal, cfg;
const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const PUB_B64 = publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("base64");

before(async () => {
  ({ app: admin, cfg } = await makeApp({ serviceToken: "svc-test-token", portalUrl: "http://portal.test", korapaySecret: "" }));
  const pcfg = { ...cfg, service: "portal", portalUrl: "http://portal.test", telnyx: { ...cfg.telnyx, publicKey: PUB_B64 } };
  const pctx = await createContext(pcfg, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  pctx.numberProvider = admin.ctx.numberProvider; // the same pretend carrier on both sides
  portal = await buildPortalApp(pcfg, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Number Customer", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  await admin.ctx.db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1", [email]);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  return (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });
}
const order = (call, items) => call("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items });
let staffCall = null;
const staffLogin = async () => (staffCall ??= await (await import("./helpers.js")).login(admin, "praise@royalman.ng"));
async function pay(call, o) {
  await call("POST", `/api/account/invoices/${o.invoice.id}/pay`, {});
  await portal.inject({ method: "POST", url: "/api/dev/simulate-payment", payload: { reference: o.invoice.reference } });
  assert.equal((await call("POST", "/api/account/payments/verify", { reference: o.invoice.reference })).json().status, "paid");
}
function webhook(body, { sign = true, ts = Math.floor(Date.now() / 1000) } = {}) {
  const raw = JSON.stringify(body);
  const sig = crypto.sign(null, Buffer.from(`${ts}|${raw}`), privateKey).toString("base64");
  return portal.inject({ method: "POST", url: "/api/numbers/telnyx/webhook", payload: raw,
    headers: { "content-type": "application/json", "telnyx-timestamp": String(ts), "telnyx-signature-ed25519": sign ? sig : Buffer.alloc(64).toString("base64") } });
}
const sms = (to, text, id) => ({ data: { id, event_type: "message.received", payload: { id, from: { phone_number: "+14155550100" }, to: [{ phone_number: to }], text } } });

test("phone numbers: sold only when on; paid → number ordered; signed texts land in the inbox and by email; renew, pause, release", async () => {
  const { db } = admin.ctx;
  await db.query("UPDATE number_products SET on_sale = false");
  const me = await customer("num1@example.com");
  assert.deepEqual((await portal.inject({ method: "GET", url: "/api/numbers/products" })).json().products, []);
  assert.match((await order(me, [{ kind: "number", productId: "us-local" }])).json().error, /aren't on sale/);
  await db.query("UPDATE number_products SET on_sale = true WHERE id = 'us-local'");
  assert.equal((await portal.inject({ method: "GET", url: "/api/numbers/products" })).json().products[0].price, 500_000);
  assert.match((await order(me, [{ kind: "number", productId: "us-local", areaCode: "12" }])).json().error, /3 digits/);

  const o = (await order(me, [{ kind: "number", productId: "us-local", areaCode: "212", months: 3 }])).json();
  assert.equal(o.total, 1_500_000);
  await pay(me, o);
  await admin.ctx.numberSales.tick();
  let [n] = (await me("GET", "/api/account/numbers")).json().numbers;
  assert.equal(n.status, "active");
  assert.match(n.number, /^\+1212555\d{4}$/);
  assert.equal((await db.query("SELECT status FROM order_items WHERE id = (SELECT order_item_id FROM phone_numbers WHERE id = $1)", [n.id])).rows[0].status, "done");

  // Texts: only correctly signed webhooks count; each message once; emailed.
  assert.equal((await webhook(sms(n.number, "hi", "m1"), { sign: false })).statusCode, 401);
  assert.equal((await webhook(sms(n.number, "old", "m0"), { ts: Math.floor(Date.now() / 1000) - 3600 })).statusCode, 401, "replayed old events refused");
  assert.equal((await webhook(sms(n.number, "Your code is 123456", "m1"))).statusCode, 200);
  await webhook(sms(n.number, "Your code is 123456", "m1"));
  const texts = (await me("GET", `/api/account/numbers/${n.id}/texts`)).json().texts;
  assert.equal(texts.length, 1);
  assert.equal(texts[0].body, "Your code is 123456");
  assert.equal((await db.query("SELECT count(*)::int AS c FROM notifications WHERE kind = 'number_sms'")).rows[0].c, 1);
  assert.equal((await me("PATCH", `/api/account/numbers/${n.id}`, { emailSms: false })).statusCode, 200);
  await webhook(sms(n.number, "second", "m2"));
  assert.equal((await db.query("SELECT count(*)::int AS c FROM notifications WHERE kind = 'number_sms'")).rows[0].c, 1, "email off");

  // Someone else sees nothing.
  const other = await customer("num2@example.com");
  assert.equal((await other("GET", `/api/account/numbers/${n.id}/texts`)).statusCode, 404);
  assert.match((await order(other, [{ kind: "number", renewOf: n.id }])).json().error, /your own/);

  // Unpaid: paused after the grace (texts dropped), back on after renewing (even off sale), released 14 days on.
  await db.query("UPDATE phone_numbers SET paid_until = now() - interval '4 days' WHERE id = $1", [n.id]);
  await admin.ctx.numberSales.tick();
  assert.equal((await me("GET", "/api/account/numbers")).json().numbers[0].status, "suspended");
  await webhook(sms(n.number, "while paused", "m3"));
  assert.equal((await me("GET", `/api/account/numbers/${n.id}/texts`)).json().texts.length, 2);
  await db.query("UPDATE number_products SET on_sale = false");
  const r = (await order(me, [{ kind: "number", renewOf: n.id }])).json();
  await pay(me, r);
  await admin.ctx.numberSales.tick();
  assert.equal((await me("GET", "/api/account/numbers")).json().numbers[0].status, "active");

  await db.query("UPDATE phone_numbers SET status = 'suspended', paid_until = now() - interval '18 days', suspended_at = now() - interval '15 days' WHERE id = $1", [n.id]);
  await admin.ctx.numberSales.tick();
  assert.deepEqual((await me("GET", "/api/account/numbers")).json().numbers, []);
  assert.equal((await db.query("SELECT status FROM phone_numbers WHERE id = $1", [n.id])).rows[0].status, "released");
});

test("more countries and call forwarding: Canada on sale, UK off; forwarding needs wallet money, minutes billed, switched off when the wallet runs out", async () => {
  const { db } = admin.ctx;
  await db.query("UPDATE number_products SET on_sale = (id IN ('us-local', 'ca-local'))");
  const prods = (await portal.inject({ method: "GET", url: "/api/numbers/products" })).json();
  assert.ok(prods.products.some((p) => p.id === "ca-local" && p.areaCodes));
  assert.ok(!prods.products.some((p) => p.id === "gb-mobile"));
  assert.equal(prods.calls, null, "calls off until priced");

  const me = await customer("caller@example.com");
  const o = (await order(me, [{ kind: "number", productId: "ca-local", areaCode: "416" }])).json();
  await pay(me, o);
  await admin.ctx.numberSales.tick();
  const [n] = (await me("GET", "/api/account/numbers")).json().numbers;
  assert.match(n.number, /^\+1416/);

  assert.equal((await me("PUT", `/api/account/numbers/${n.id}/forwarding`, { to: "08031234567" })).statusCode, 503);
  await db.query(`UPDATE settings SET value = '{"on_sale": true, "per_minute_kobo": 20000}' WHERE key = 'number_calls'`);
  assert.match((await me("PUT", `/api/account/numbers/${n.id}/forwarding`, { to: "12345" })).json().error, /Nigerian mobile/);
  assert.equal((await me("PUT", `/api/account/numbers/${n.id}/forwarding`, { to: "08031234567" })).statusCode, 402, "needs 5 minutes in the wallet");
  await db.query("INSERT INTO wallets (customer_id, balance) SELECT id, 150000 FROM customers WHERE email = 'caller@example.com'");
  const on = (await me("PUT", `/api/account/numbers/${n.id}/forwarding`, { to: "0803 123 4567" })).json();
  assert.equal(on.forwardTo, "+2348031234567");
  const pid = (await db.query("SELECT provider_id FROM phone_numbers WHERE id = $1", [n.id])).rows[0].provider_id;
  assert.equal(admin.ctx.numberProvider.forwarding[pid], "+2348031234567");

  // Two calls: 61 s → 2 min (₦400), 3 min 10 s → 4 min (₦800). Billed once each.
  admin.ctx.numberProvider.calls.push({ id: "c1", to: n.number, from: "+14165550000", startedAt: new Date().toISOString(), seconds: 61 });
  await admin.ctx.automation.tick();
  await admin.ctx.automation.tick();
  let calls = (await me("GET", `/api/account/numbers/${n.id}/calls`)).json().calls;
  assert.equal(calls.length, 1);
  assert.equal(calls[0].charged, 40_000);
  assert.equal((await me("GET", "/api/account/numbers")).json().balance, 110_000);
  // Next call leaves less than a minute's money: forwarding goes off and the customer is told.
  admin.ctx.numberProvider.calls.push({ id: "c2", to: n.number, from: "+14165550001", startedAt: new Date().toISOString(), seconds: 190 });
  await admin.ctx.automation.tick();
  calls = (await me("GET", `/api/account/numbers/${n.id}/calls`)).json().calls;
  assert.equal(calls.length, 2);
  const mine = (await me("GET", "/api/account/numbers")).json();
  assert.equal(mine.balance, 30_000);
  assert.equal(mine.numbers[0].forwarding, true, "₦300 left still covers a minute");
  admin.ctx.numberProvider.calls.push({ id: "c3", to: n.number, from: "+14165550002", startedAt: new Date().toISOString(), seconds: 100 });
  await admin.ctx.automation.tick();
  const after = (await me("GET", "/api/account/numbers")).json();
  assert.equal(after.balance, 0);
  assert.equal(after.numbers[0].forwarding, false);
  assert.equal(admin.ctx.numberProvider.forwarding[pid], null);
  assert.ok((await db.query("SELECT 1 FROM notifications WHERE kind = 'number_forwarding_off'")).rows.length);
});

test("telnyx call records: the two legs of a forwarded call become one call; filter uses started_at", async () => {
  const { telnyx } = await import("../src/lib/numbers.js");
  const leg = (country, rate) => ({ telnyx_session_id: "s1", id: `leg-${country}`, cld: "+13802475850", cli: "+2348143718546", started_at: "2026-11-25T13:40:49Z", billed_sec: 60, call_sec: 29, country_code: country, rate });
  const missed = { telnyx_session_id: "s2", id: "m1", cld: "+13802475850", cli: "+2348081003704", started_at: "2026-11-25T10:02:09Z", billed_sec: 0, call_sec: 0 };
  const real = globalThis.fetch;
  let url = "";
  globalThis.fetch = async (u) => { url = String(u); return new Response(JSON.stringify({ data: [leg(1, "0.0032"), leg(234, "0.193"), missed], meta: { total_pages: 1 } }), { status: 200, headers: { "content-type": "application/json" } }); };
  try {
    const calls = await telnyx({ apiKey: "k" }).callRecords("2026-11-25T00:00:00.000Z");
    assert.match(url, /filter\[started_at\]\[gte\]=/);
    assert.equal(calls.length, 2);
    const c = calls.find((x) => x.id === "s1");
    assert.equal(c.seconds, 60);
    assert.equal(c.to, "+13802475850");
    assert.equal(calls.find((x) => x.id === "s2").seconds, 0);
  } finally { globalThis.fetch = real; }
});

test("carrier balance alert: once below $5, again below $2, resets after top-up", async () => {
  const { createCarrierBalanceAlert, mockNumbers } = await import("../src/lib/numbers.js");
  const sent = [];
  const provider = mockNumbers();
  const fake = { db: admin.ctx.db, cfg: { env: "test" }, numberProvider: provider, automation: { notify: async (t) => sent.push(t) } };
  const tick = createCarrierBalanceAlert(fake);
  provider.credit = 8; await tick();
  assert.equal(sent.length, 0);
  provider.credit = 4.5; await tick(); await tick();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /low: \$4\.50/);
  provider.credit = 1.2; await tick(); await tick();
  assert.equal(sent.length, 2);
  assert.match(sent[1], /stop at \$0/);
  provider.credit = 25; await tick();
  provider.credit = 3; await tick();
  assert.equal(sent.length, 3, "alerts again after a top-up and a new drop");
});

test("telnyx papers: every UK requirement filled from the form (as Telnyx listed them on 21 Dec 2026), files uploaded, group sent for approval", async () => {
  const { telnyx } = await import("../src/lib/numbers.js");
  const REQS = [
    { id: "r-web", type: "textual", name: "Company Website URL (Business Use Only)" },
    { id: "r-id", type: "document", name: "Passport/ID Copy OR Business Registration Certificate (Depending on Use Case)" },
    { id: "r-contact", type: "textual", name: "Contact Information (Name, Business Name, Phone Number)" },
    { id: "r-poa", type: "document", name: "Proof of Address (Recent Bill or Invoice)" },
    { id: "r-use", type: "textual", name: "Business Use Case Description (with Sub-Allocation Disclosure)" },
    { id: "r-addr", type: "address", name: "Worldwide Physical Address" },
  ];
  const real = globalThis.fetch;
  const calls = [];
  let doc = 0;
  globalThis.fetch = async (u, o = {}) => {
    const url = String(u), method = o.method ?? "GET";
    calls.push({ url, method, body: o.body });
    const ok = (data) => new Response(JSON.stringify({ data }), { status: 200, headers: { "content-type": "application/json" } });
    if (url.includes("/requirements?")) return ok([{ requirement_types: REQS }]);
    if (url.endsWith("/documents")) return ok({ id: `doc-${++doc}` });
    if (url.endsWith("/addresses")) return ok({ id: "addr-1" });
    if (url.endsWith("/requirement_groups") && method === "POST") return ok({ id: "grp-1", status: "unapproved" });
    if (url.endsWith("/submit_for_approval")) return ok({ id: "grp-1", status: "pending-approval" });
    if (url.endsWith("/requirement_groups/grp-1")) return ok({ id: "grp-1", status: "declined" });
    if (url.includes("/comments?")) return ok([{ body: "ID is blurry." }]);
    return new Response("{}", { status: 404 });
  };
  try {
    const t = telnyx({ apiKey: "k" });
    const fields = { firstName: "Ada", lastName: "Obi", businessName: null, contactPhone: "+2348031234567", website: null, useCase: "End user: Ada Obi. Sub-allocation: yes.",
      street: "12 Allen Avenue", street2: null, city: "Ikeja", region: "Lagos", postcode: "100271", country: "NG" };
    const files = { id: { data: Buffer.from("jpg"), name: "id.jpg", mime: "image/jpeg" }, address: { data: Buffer.from("%PDF"), name: "bill.pdf", mime: "application/pdf" } };
    assert.deepEqual(await t.submitDocs({ country: "GB", type: "mobile", holder: "person", fields, files, reference: "rc-1" }), { groupId: "grp-1" });
    const group = JSON.parse(calls.find((c) => c.url.endsWith("/requirement_groups") && c.method === "POST").body);
    assert.equal(group.end_user_type, "individual");
    assert.equal(group.phone_number_type, "mobile");
    const v = Object.fromEntries(group.regulatory_requirements.map((r) => [r.requirement_id, r.field_value]));
    assert.equal(v["r-addr"], "addr-1");
    assert.deepEqual([v["r-id"], v["r-poa"]].sort(), ["doc-1", "doc-2"]);
    assert.match(v["r-contact"], /Ada Obi .*N\/A.*\+2348031234567/);
    assert.match(v["r-use"], /Sub-allocation/);
    assert.ok(!("r-web" in v), "website is for businesses only");
    const addr = JSON.parse(calls.find((c) => c.url.endsWith("/addresses")).body);
    assert.equal(addr.business_name, "Ada Obi");
    assert.equal(addr.country_code, "NG");
    assert.ok(calls.some((c) => c.url.endsWith("/requirement_groups/grp-1/submit_for_approval")));
    assert.ok(calls.filter((c) => c.url.endsWith("/documents")).every((c) => c.body instanceof FormData));
    assert.deepEqual(await t.docsStatus("grp-1"), { status: "declined", feedback: "ID is blurry." });

    // A requirement we don't know yet stops it with a clear message instead of sending half the papers.
    REQS.push({ id: "r-new", type: "textual", name: "Tax number" });
    const before = calls.length;
    await assert.rejects(t.submitDocs({ country: "GB", type: "mobile", holder: "person", fields, files, reference: "rc-2" }), /Tax number/);
    assert.equal(calls.length, before + 1, "nothing uploaded");
  } finally { globalThis.fetch = real; }
});

test("UK numbers: paid → waits for papers; checked files; sent for approval; declined → fixed; approved → ordered with the group; cancel refunds the wallet", async () => {
  const { db } = admin.ctx;
  const carrier = admin.ctx.numberProvider;
  const staff = await staffLogin();
  // The owner switches UK on from the admin page.
  assert.equal((await staff("PATCH", "/api/numbers/products/gb-mobile", { onSale: true, price: 750_000 })).statusCode, 200);
  const uk = (await portal.inject({ method: "GET", url: "/api/numbers/products" })).json().products.find((p) => p.id === "gb-mobile");
  assert.equal(uk.needsDocs, true);
  assert.equal(uk.price, 750_000);

  const me = await customer("uk1@example.com");
  const o = (await order(me, [{ kind: "number", productId: "gb-mobile" }])).json();
  await pay(me, o);
  await admin.ctx.numberSales.tick();
  let [n] = (await me("GET", "/api/account/numbers")).json().numbers;
  assert.equal(n.status, "needs_docs", "no number is ordered before the papers are approved");
  assert.equal(carrier.orders.filter((x) => x.e164.startsWith("+44")).length, 0);

  const pdf = (Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(3000, 32)])).toString("base64");
  const jpg = (Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3000, 1)])).toString("base64");
  const papers = { holder: "person", firstName: "Ada", lastName: "Obi", contactPhone: "08031234567", use: "Receiving texts and calls from my UK customers.",
    street: "12 Allen Avenue", city: "Ikeja", region: "Lagos", postcode: "100271", country: "ng", idDoc: { name: "passport.jpg", data: jpg }, addressDoc: { name: "bill.pdf", data: pdf } };
  const send = (body) => me("POST", `/api/account/numbers/${n.id}/docs`, body);
  assert.match((await send({ ...papers, idDoc: { name: "x.exe", data: Buffer.concat([Buffer.from("MZ"), Buffer.alloc(3000)]).toString("base64") } })).json().error, /PDF, JPG or PNG/);
  assert.match((await send({ ...papers, holder: "business", businessName: "Obi Ventures" })).json().error, /website/);
  const other = await customer("uk2@example.com");
  assert.equal((await other("POST", `/api/account/numbers/${n.id}/docs`, papers)).statusCode, 404, "only the owner");
  assert.equal((await send(papers)).statusCode, 200);
  assert.equal((await send(papers)).statusCode, 409, "sent once");
  const stored = (await db.query("SELECT * FROM number_docs WHERE number_id = $1", [n.id])).rows[0];
  assert.ok(!stored.id_doc.includes(jpg.slice(0, 40)), "files are sealed at rest");
  assert.equal(stored.contact_phone, "+2348031234567");
  assert.match(stored.use_case, /Sub-allocation: yes/);

  // Sent to the carrier with the real files; then declined with a reason.
  await admin.ctx.numberSales.tick();
  const sub = carrier.submitted.at(-1);
  assert.equal(sub.country, "GB"); assert.equal(sub.type, "mobile"); assert.equal(sub.holder, "person");
  assert.equal(sub.files.address.data.subarray(0, 4).toString(), "%PDF");
  assert.equal(sub.files.id.mime, "image/jpeg");
  assert.equal(sub.fields.country, "NG");
  carrier.groups[sub.groupId] = { status: "declined", feedback: "The bill is older than 3 months." };
  await admin.ctx.numberSales.tick();
  [n] = (await me("GET", "/api/account/numbers")).json().numbers;
  assert.equal(n.status, "needs_docs");
  assert.equal(n.docs.status, "declined");
  assert.match(n.docs.feedback, /3 months/);
  assert.equal((await db.query("SELECT id_doc FROM number_docs WHERE number_id = $1", [n.id])).rows[0].id_doc, null, "files wiped once decided");

  // Sent again, approved → ordered with that approval; the waiting days aren't lost.
  assert.equal((await send(papers)).statusCode, 200);
  await admin.ctx.numberSales.tick();
  const again = carrier.submitted.at(-1);
  assert.notEqual(again.groupId, sub.groupId);
  await db.query("UPDATE phone_numbers SET created_at = created_at - interval '5 days', paid_until = paid_until - interval '5 days' WHERE id = $1", [n.id]);
  carrier.groups[again.groupId] = { status: "approved" };
  await admin.ctx.numberSales.tick();
  [n] = (await me("GET", "/api/account/numbers")).json().numbers;
  assert.equal(n.status, "active");
  assert.match(n.number, /^\+44/);
  assert.equal(carrier.orders.at(-1).requirementGroupId, again.groupId);
  assert.ok(new Date(n.paidUntil).getTime() > Date.now() + 25 * 86400_000, "a full month from approval");
  assert.equal((await me("POST", `/api/account/numbers/${n.id}/cancel`, {})).statusCode, 409, "a live number can't be cancelled for a refund");

  // A second order, cancelled before papers: the money goes back to the wallet, once.
  const o2 = (await order(me, [{ kind: "number", productId: "gb-mobile" }])).json();
  await pay(me, o2);
  const n2 = (await me("GET", "/api/account/numbers")).json().numbers.find((x) => x.status === "needs_docs");
  const before = Number((await db.query("SELECT balance FROM wallets w JOIN customers c ON c.id = w.customer_id WHERE c.email = 'uk1@example.com'")).rows[0]?.balance ?? 0);
  assert.equal((await me("POST", `/api/account/numbers/${n2.id}/cancel`, {})).json().refunded, 750_000);
  assert.equal((await me("POST", `/api/account/numbers/${n2.id}/cancel`, {})).statusCode, 409);
  const after = Number((await db.query("SELECT balance FROM wallets w JOIN customers c ON c.id = w.customer_id WHERE c.email = 'uk1@example.com'")).rows[0].balance);
  assert.equal(after - before, 750_000);
  assert.ok(!(await me("GET", "/api/account/numbers")).json().numbers.some((x) => x.id === n2.id), "cancelled numbers are hidden");

  // Admin sees the papers' state.
  const list = (await staff("GET", "/api/numbers")).json();
  assert.equal(list.numbers.find((x) => x.id === n.id).docs.status, "approved");
  await db.query("UPDATE number_products SET on_sale = false WHERE id = 'gb-mobile'");
});

test("discount codes: admin creates, cart checks, order discounted once per first order, limits, never on top-ups", async () => {
  const { login } = await import("./helpers.js");
  const { db } = admin.ctx;
  await db.query("UPDATE number_products SET on_sale = true WHERE id = 'us-local'");
  const staff = await staffLogin();
  assert.match((await staff("POST", "/api/discounts", { code: "x", percent: 10 })).json().error, /3–20/);
  assert.match((await staff("POST", "/api/discounts", { code: "FIRST10", percent: 80 })).json().error, /1–50/);
  assert.equal((await staff("POST", "/api/discounts", { code: "first10", percent: 10, maxUses: 2 })).json().code, "FIRST10");
  assert.match((await staff("POST", "/api/discounts", { code: "FIRST10", percent: 10 })).json().error, /already exists/);

  const me = await customer("promo1@example.com");
  assert.equal((await me("POST", "/api/account/discount", { code: "first10" })).json().percent, 10);
  assert.match((await me("POST", "/api/account/discount", { code: "NOPE99" })).json().error, /isn't valid/);

  const num = { kind: "number", productId: "us-local", months: 1 };
  const o = (await me("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), discountCode: "FIRST10", items: [num] })).json();
  assert.equal(o.order?.discount ?? o.discount, 50_000, JSON.stringify(o).slice(0, 300));
  assert.equal(Number(o.invoice.amount_kobo ?? o.invoice.amountKobo ?? o.invoice.amount), 450_000);
  await pay(me, o);
  assert.match((await me("POST", "/api/account/discount", { code: "FIRST10" })).json().error, /first orders only/);

  const top = (await me("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), discountCode: "FIRST10", items: [{ kind: "wallet_topup", amount: 200_000 }] })).json();
  assert.match(top.error, /first orders only|doesn't apply/);

  const me2 = await customer("promo2@example.com");
  assert.match((await me2("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), discountCode: "FIRST10", items: [{ kind: "wallet_topup", amount: 200_000 }] })).json().error, /doesn't apply/);
  await me2("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), discountCode: "FIRST10", items: [num] });
  const me3 = await customer("promo3@example.com");
  assert.match((await me3("POST", "/api/account/discount", { code: "FIRST10" })).json().error, /fully used/);

  const list = (await staff("GET", "/api/discounts")).json().codes;
  const f = list.find((c) => c.code === "FIRST10");
  assert.equal(f.uses, 2);
  assert.equal(f.paidOrders, 1);
  assert.equal(f.givenKobo, 50_000);
  await staff("POST", "/api/discounts/FIRST10/active", { active: false });
  assert.match((await me3("POST", "/api/account/discount", { code: "FIRST10" })).json().error, /isn't valid/);
});

test("follow-ups: unpaid orders and no-order sign-ups with WhatsApp links; contacted ones hidden", async () => {
  const { login } = await import("./helpers.js");
  const { waNumber } = await import("../src/routes/followups-admin.js");
  assert.equal(waNumber("0803 630 5562"), "2348036305562");
  assert.equal(waNumber("+234 803 630 5562"), "2348036305562");
  assert.equal(waNumber("8036305562"), "2348036305562");
  assert.equal(waNumber(""), null);
  const { db } = admin.ctx;
  await db.query("UPDATE number_products SET on_sale = true WHERE id = 'us-local'");
  const staff = await staffLogin();
  const a = await customer("unpaid1@example.com");
  await db.query("UPDATE customers SET phone = '0803 111 2222', name = 'Ada Obi' WHERE email = 'unpaid1@example.com'");
  await order(a, [{ kind: "number", productId: "us-local", months: 1 }]);
  await customer("browse1@example.com");
  const fr = await staff("GET", "/api/followups");
  assert.equal(fr.statusCode, 200, fr.body);
  const f = fr.json();
  const u = f.unpaid.find((x) => x.email === "unpaid1@example.com");
  assert.ok(u, JSON.stringify(f).slice(0, 300));
  assert.match(u.whatsapp, /^https:\/\/wa\.me\/2348031112222\?text=Hi%20Ada/);
  assert.match(u.message, /US phone number/);
  const n = f.noOrder.find((x) => x.email === "browse1@example.com");
  assert.ok(n && !n.whatsapp && n.mail.startsWith("mailto:"));
  assert.ok(!f.noOrder.some((x) => x.email === "unpaid1@example.com"), "has an order, so not in 'no order'");
  await staff("POST", `/api/followups/${u.id}/done`, { kind: "unpaid" });
  assert.ok(!(await staff("GET", "/api/followups")).json().unpaid.some((x) => x.email === "unpaid1@example.com"));
});

test("promo page: shows the newest running code, nothing when none", async () => {
  const get = async () => (await portal.inject({ method: "GET", url: "/api/promo" })).json().promo;
  await admin.ctx.db.query("UPDATE discount_codes SET active = false");
  assert.equal(await get(), null);
  const staff = await staffLogin();
  await staff("POST", "/api/discounts", { code: "PROMO15", percent: 15, days: 10 });
  const p = await get();
  assert.equal(p.code, "PROMO15");
  assert.equal(p.percent, 15);
  assert.ok(p.endsAt);
});
