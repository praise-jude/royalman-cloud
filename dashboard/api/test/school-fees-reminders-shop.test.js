import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { createFeePoller } from "../src/lib/school-fees.js";
import { addMonths, createReminderCheck, stage, today } from "../src/lib/reminders.js";
import { priceOrder } from "../src/lib/shop-assistant.js";
import { withdrawable } from "../src/lib/payment-links.js";
import { seedCatalog } from "../src/seed.js";

let admin, portal, pctx, staff;
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test", korapaySecret: "" });
  admin = app;
  await seedCatalog(admin.ctx.db);
  pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Ada Obi", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  await admin.ctx.db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1", [email]);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  const { rows: [c] } = await admin.ctx.db.query("SELECT id FROM customers WHERE email = $1", [email]);
  return { id: c.id, me: (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } }) };
}
const bal = async (id) => Number((await admin.ctx.db.query("SELECT balance FROM wallets WHERE customer_id = $1", [id])).rows[0]?.balance ?? 0);
const pub = (method, url, payload) => portal.inject({ method, url, payload });
const set = (key, body) => staff("POST", `/api/customer-apis/settings/${key}`, body);
const count = async (sql, args) => Number((await admin.ctx.db.query(sql, args)).rows[0].n);

test("school fees: records work before online payment opens; parents pay once through checkout; cash is recorded; results can be held until paid", async () => {
  const { db, payments } = admin.ctx;
  const school = await customer("school@example.com");
  const other = await customer("other@example.com");
  const s = (await school.me("POST", "/api/account/results/schools", { name: "Bright Stars Academy" })).json();
  const bill = (await school.me("POST", `/api/account/fees/schools/${s.id}/bills`, { session: "2026/2027", term: 1, title: "Tuition", amountNaira: 50000, lockResults: true }));
  assert.equal(bill.statusCode, 201, bill.body);
  const billId = bill.json().id;
  assert.equal((await other.me("GET", `/api/account/fees/bills/${billId}`)).statusCode, 404, "another account can't see it");

  const bad = await school.me("POST", `/api/account/fees/bills/${billId}/students`, { csv: "admission_no,name,amount\nBS1,,200\n" });
  assert.equal(bad.statusCode, 400);
  const up = await school.me("POST", `/api/account/fees/bills/${billId}/students`, { csv: "admission_no,name,class,amount,parent_name,parent_phone,parent_email\nBS1,Chidi Eze,JSS1,,Mrs Eze,08031234567,eze@example.com\nBS2,Amina Bello,JSS1,\"40,000\",,,\n" });
  assert.equal(up.json().added, 2, up.body);
  let list = (await school.me("GET", `/api/account/fees/bills/${billId}`)).json().students;
  const chidi = list.find((x) => x.admissionNo === "BS1"), amina = list.find((x) => x.admissionNo === "BS2");
  assert.equal(chidi.amount, 5_000_000);
  assert.equal(amina.amount, 4_000_000);
  assert.match(chidi.whatsapp, /^https:\/\/wa\.me\/2348031234567\?text=/);
  const code = chidi.link.split("/").pop();

  assert.equal((await pub("GET", `/api/public/fees/${code}`)).json().open, false);
  assert.equal((await pub("POST", `/api/public/fees/${code}`, { amountNaira: 20000, name: "Mrs Eze", email: "eze@example.com" })).statusCode, 503);
  assert.equal((await set("school_fees", { on_sale: true, fee_pct: 1, fee_min_kobo: 0, fee_cap_kobo: 0 })).statusCode, 400, "never below Korapay's fee");
  assert.equal((await set("school_fees", { on_sale: true, fee_pct: 2, fee_min_kobo: 10000, fee_cap_kobo: 0 })).statusCode, 200);

  assert.equal((await pub("POST", `/api/public/fees/${code}`, { amountNaira: 60000, name: "Mrs Eze", email: "eze@example.com" })).statusCode, 400, "not more than is owed");
  const pay = await pub("POST", `/api/public/fees/${code}`, { amountNaira: 20000, name: "Mrs Eze", email: "eze@example.com" });
  assert.equal(pay.statusCode, 200, pay.body);
  const { reference } = pay.json();
  assert.equal((await pub("GET", `/api/public/fees/status/${reference}`)).json().status, "pending");
  payments.markPaid(reference, 2_000_000);
  assert.equal((await pub("GET", `/api/public/fees/status/${reference}`)).json().status, "paid");
  await createFeePoller(pctx)();
  await pub("GET", `/api/public/fees/status/${reference}`);
  assert.equal(await bal(school.id), 2_000_000 - 40_000, "credited once, less 2%");
  assert.equal(await withdrawable(db, school.id), 1_960_000);
  assert.equal((await pub("GET", `/api/public/fees/${code}`)).json().owing, 3_000_000);

  // Results held until paid; the PIN is not used up by a held check.
  const term = (await school.me("POST", `/api/account/results/schools/${s.id}/terms`, { session: "2026/2027", term: 1 })).json();
  await school.me("POST", `/api/account/results/terms/${term.id}/upload`, { csv: "admission_no,name,class,subject,ca,exam\nBS1,Chidi Eze,JSS1,Maths,30,50\n" });
  await school.me("PATCH", `/api/account/results/terms/${term.id}`, { published: true });
  await db.query("INSERT INTO result_pins (pin, serial, school_id, batch) VALUES ('123456789012', 'RS00000001', $1, 'test')", [s.id]);
  const check = () => pub("POST", `/api/results/${s.slug}/check`, { admissionNo: "BS1", pin: "123456789012" });
  assert.equal((await check()).statusCode, 402);
  assert.equal(await count("SELECT uses AS n FROM result_pins WHERE pin = '123456789012'"), 0);

  assert.equal((await school.me("POST", `/api/account/fees/items/${chidi.id}/cash`, { amountNaira: 31000 })).statusCode, 400);
  assert.equal((await school.me("POST", `/api/account/fees/items/${chidi.id}/cash`, { amountNaira: 30000 })).statusCode, 201);
  assert.equal((await check()).statusCode, 200, "paid up: result shows");
  assert.equal(await bal(school.id), 1_960_000, "cash never touches the wallet");

  list = (await school.me("GET", `/api/account/fees/bills/${billId}`)).json().students;
  const cash = list.find((x) => x.admissionNo === "BS1").payments.find((p) => p.method === "cash");
  const online = list.find((x) => x.admissionNo === "BS1").payments.find((p) => p.method === "online");
  assert.equal((await school.me("DELETE", `/api/account/fees/payments/${online.id}`)).statusCode, 404, "online payments stay");
  assert.equal((await school.me("DELETE", `/api/account/fees/payments/${cash.id}`)).statusCode, 200);
  assert.equal((await school.me("DELETE", `/api/account/fees/bills/${billId}`)).statusCode, 409);

  const mails = [];
  pctx.mailer.sendNow = async (m) => { mails.push(m); return { ok: true }; };
  const remind = await school.me("POST", `/api/account/fees/bills/${billId}/remind`);
  assert.equal(remind.json().sent, 1, remind.body);
  assert.equal((await school.me("POST", `/api/account/fees/bills/${billId}/remind`)).json().sent, 0, "not twice a day");
  assert.match(mails[0].text, /\/fees\/f[0-9a-f]{12}/);
});

test("reminders: emailed once per step; done moves a repeating one on", async () => {
  assert.equal(addMonths("2027-01-31", 1), "2027-02-28");
  assert.equal(addMonths("2026-06-30", 12), "2027-06-30");
  assert.deepEqual([31, 30, 8, 7, 1, 0, -2].map(stage), [null, "30", "30", "7", "1", "0", "late"]);
  const u = await customer("biz@example.com");
  const due = new Date(Date.parse(today()) + 5 * 86_400_000).toISOString().slice(0, 10);
  assert.equal((await u.me("POST", "/api/account/reminders", { kind: "cac", title: "Annual return", due: "2027-02-30" })).statusCode, 400);
  const r = await u.me("POST", "/api/account/reminders", { kind: "cac", title: "Annual return", due, repeat: "yearly" });
  assert.equal(r.statusCode, 201, r.body);
  const run = createReminderCheck(pctx);
  await run(); await run();
  assert.equal(await count("SELECT count(*)::int AS n FROM notifications WHERE customer_id = $1 AND kind = 'reminder'", [u.id]), 1);
  const got = (await u.me("GET", "/api/account/reminders")).json().reminders[0];
  assert.equal(got.daysLeft, 5);
  assert.equal((await u.me("POST", `/api/account/reminders/${got.id}/done`)).json().due, addMonths(due, 12));
});

test("shop assistant: off until switched on; the price comes from the seller's list, not the model or the buyer", async () => {
  const products = [{ name: "Bag of rice", price: 7_500_000 }];
  assert.equal(priceOrder(products, [{ name: "bag of rice", quantity: 2 }]).total, 15_000_000);
  assert.throws(() => priceOrder(products, [{ name: "iPhone", quantity: 1 }]), /not on the price list/);
  assert.throws(() => priceOrder(products, [{ name: "Bag of rice", quantity: -1 }]));

  const seller = await customer("shop@example.com");
  const body = { name: "Mama Ngozi Foods", about: "We deliver in Abuja.", whatsapp: "08030000000", products: [{ name: "Bag of rice", priceNaira: 75000 }] };
  assert.equal((await seller.me("PUT", "/api/account/shop", body)).statusCode, 503);
  await set("payment_links", { on_sale: true, fee_pct: 3, fee_min_kobo: 5000, max_payment_kobo: 50_000_000, withdraw_fee_kobo: 10000, withdraw_min_kobo: 100000 });
  await set("shop_assistant", { on_sale: true, daily_cap: 10 });
  const saved = await seller.me("PUT", "/api/account/shop", body);
  assert.equal(saved.statusCode, 200, saved.body);
  const slug = saved.json().url.split("/").pop();
  assert.equal((await seller.me("PUT", "/api/account/shop", { ...body, about: "Open daily" })).statusCode, 200, "saving again keeps the same page");

  let asked = 0, prompts = [];
  pctx.shopAI = { configured: true, async chat({ system, tools }) {
    asked++; prompts.push(system);
    assert.match(system, /Bag of rice: ₦75,000/);
    await tools[0].run(tools[0].parse({ items: [{ name: "Bag of rice", quantity: 2 }] }));
    return "That is two bags.";
  } };
  const chat = () => pub("POST", `/api/public/shop/${slug}/chat`, { messages: [{ role: "user", text: "I want 2 bags of rice" }] });
  const first = (await chat()).json();
  assert.equal(first.order.total, 15_000_000);
  assert.match(prompts[0], /shop's web page/);
  // The same assistant in the chat bubble on the seller's own website (/chat.js): told where it is.
  const web = await pub("POST", `/api/public/shop/${slug}/chat`, { place: "website", messages: [{ role: "user", text: "Do you deliver?" }] });
  assert.equal(web.statusCode, 200, web.body);
  assert.match(prompts[1], /chat bubble on the business's own website/);
  assert.equal((await pub("POST", `/api/public/shop/${slug}/chat`, { place: "elsewhere", messages: [{ role: "user", text: "hi" }] })).statusCode, 400);
  for (let i = 0; i < 10; i++) await chat();
  assert.equal(asked, 10, "the day's limit holds");

  const out = await pub("POST", `/api/public/shop/${slug}/checkout`, { items: [{ name: "Bag of rice", quantity: 2, price: 1 }], name: "Bola", email: "bola@example.com", phone: "08031112222", address: "Wuse 2" });
  assert.equal(out.statusCode, 200, out.body);
  assert.equal(out.json().total, 15_000_000);
  admin.ctx.payments.markPaid(out.json().reference, 15_000_000);
  await pub("GET", `/api/public/pay/status/${out.json().reference}`);
  const mine = (await seller.me("GET", "/api/account/shop")).json();
  assert.equal(mine.orders[0].order, "2 × Bag of rice · Wuse 2");
});

test("website chatbot: free up to 300 website messages a month with the Royalman line, told once; Chatbot Pro lifts both", async () => {
  const seller = await customer("chatbot-plan@example.com");
  assert.equal((await set("shop_assistant", { on_sale: true, daily_cap: 1000 })).statusCode, 200);
  const saved = await seller.me("PUT", "/api/account/shop", { name: "Chioma Hair", about: "Lagos.", whatsapp: "08030000001", products: [{ name: "Wig", priceNaira: 50000 }] });
  assert.equal(saved.statusCode, 200, saved.body);
  const slug = saved.json().url.split("/").pop();
  const { rows: [a] } = await admin.ctx.db.query("SELECT id, customer_id FROM shop_assistants WHERE slug = $1", [slug]);
  let asked = 0;
  pctx.shopAI = { configured: true, async chat() { asked++; return "Yes."; } };
  const site = () => pub("POST", `/api/public/shop/${slug}/chat`, { place: "website", messages: [{ role: "user", text: "Hi" }] });
  assert.equal((await pub("GET", `/api/public/shop/${slug}`)).json().badge, true);

  // 300 already used this month (yesterday counts too, today is added to).
  const day = new Date(Date.now() + 3_600_000).toISOString().slice(0, 10);
  await admin.ctx.db.query("INSERT INTO shop_assistant_usage (assistant_id, day, messages, website) VALUES ($1, $2, 299, 299)", [a.id, day]);
  assert.equal((await site()).json().text, "Yes.", "the 300th is answered");
  const over = (await site()).json();
  assert.match(over.text, /WhatsApp: 08030000001/);
  await site();
  assert.equal(asked, 1);
  const { rows: told } = await admin.ctx.db.query("SELECT subject FROM notifications WHERE customer_id = $1 AND kind = 'chatbot_limit'", [a.customer_id]);
  assert.equal(told.length, 1, "told once a month");
  assert.equal((await pub("POST", `/api/public/shop/${slug}/chat`, { messages: [{ role: "user", text: "Hi" }] })).json().text, "Yes.", "the shop page itself isn't limited by the website plan");
  let mine = (await seller.me("GET", "/api/account/shop")).json();
  assert.deepEqual([mine.chatbot.pro, mine.chatbot.websiteUsed, mine.chatbot.websiteMonthly], [false, 302, 300]);

  // Chatbot Pro: answering again, no Royalman line.
  await admin.ctx.db.query("INSERT INTO dev_subscriptions (customer_id, product_id, paid_until) VALUES ($1, 'chatbot_pro', now() + interval '1 month')", [a.customer_id]);
  assert.equal((await site()).json().text, "Yes.");
  assert.equal((await pub("GET", `/api/public/shop/${slug}`)).json().badge, false);
  mine = (await seller.me("GET", "/api/account/shop")).json();
  assert.equal(mine.chatbot.pro, true);
});

test("chatbot builder: FAQs and documents reach the AI, leads are saved and emailed, conversations are kept, more chatbots on Pro", async () => {
  const seller = await customer("chatbot-builder@example.com");
  assert.equal((await set("shop_assistant", { on_sale: true, daily_cap: 1000 })).statusCode, 200);
  const body = { name: "Ada Prints", about: "Printing in Ikeja.", whatsapp: "08030000002", products: [{ name: "Banner", priceNaira: 15000 }],
    faqs: [{ q: "Do you print on Sundays?", a: "No, Monday to Saturday only." }], docs: [{ title: "Price guide", text: "Rush jobs: same day if ordered before 10am." }] };
  const saved = await seller.me("PUT", "/api/account/shop", body);
  assert.equal(saved.statusCode, 200, saved.body);
  const slug = saved.json().url.split("/").pop();
  assert.equal((await seller.me("PUT", "/api/account/shop", { ...body, docs: [{ title: "Too long", text: "x".repeat(20_001) }] })).statusCode, 400);
  assert.equal((await seller.me("PUT", "/api/account/shop", { ...body, faqs: [{ q: "Question with no answer", a: "" }] })).statusCode, 400);

  let prompt = "", names = [];
  pctx.shopAI = { configured: true, async chat({ system, tools }) {
    prompt = system; names = tools.map((t) => t.name);
    const lead = tools.find((t) => t.name === "save_contact");
    assert.match(await lead.run(lead.parse({ name: "Tunde", need: "500 flyers" })), /phone number or an email/);
    assert.match(await lead.run(lead.parse({ name: "Tunde", phone: "0803 111 2222", need: "500 flyers by Friday" })), /Saved/);
    return "Thanks Tunde, Ada Prints will call you.";
  } };
  const said = await pub("POST", `/api/public/shop/${slug}/chat`, { place: "website", chatId: "visitor-chat-1", messages: [{ role: "user", text: "Can someone call me about 500 flyers?" }] });
  assert.equal(said.statusCode, 200, said.body);
  assert.equal(said.json().lead, true);
  assert.match(prompt, /Q: Do you print on Sundays\?\nA: No, Monday to Saturday only\./);
  assert.match(prompt, /--- Price guide ---\nRush jobs/);
  assert.match(prompt, /call save_contact/);
  assert.ok(names.includes("save_contact"));
  pctx.shopAI = { configured: true, async chat({ system, tools }) { prompt = system; names = tools.map((t) => t.name); return "Thanks Tunde, Ada Prints will call you."; } };
  await pub("POST", `/api/public/shop/${slug}/chat`, { place: "website", chatId: "visitor-chat-1", messages: [{ role: "user", text: "Can someone call me about 500 flyers?" }, { role: "assistant", text: "Thanks" }, { role: "user", text: "Thank you" }] });

  const mine = (await seller.me("GET", "/api/account/shop")).json();
  assert.equal(mine.leads.length, 1);
  assert.deepEqual([mine.leads[0].name, mine.leads[0].phone, mine.leads[0].email, mine.leads[0].need], ["Tunde", "0803 111 2222", null, "500 flyers by Friday"]);
  assert.equal(mine.chats.length, 1);
  assert.equal(mine.chats[0].turns, 2);
  assert.equal(mine.stats.chats, 1);
  assert.equal(mine.stats.leads, 1);
  assert.equal(mine.stats.messages, 2);
  assert.deepEqual(mine.assistant.faqs, body.faqs);
  const convo = (await seller.me("GET", `/api/account/shop/chats/${mine.chats[0].id}`)).json();
  assert.deepEqual(convo.messages.map((m) => m.text), ["Can someone call me about 500 flyers?", "Thanks Tunde, Ada Prints will call you.", "Thank you", "Thanks Tunde, Ada Prints will call you."]);
  const { rows: [n] } = await admin.ctx.db.query("SELECT subject, body FROM notifications WHERE kind = 'chatbot_lead' AND customer_id = $1", [seller.id]);
  assert.match(n.subject, /New enquiry from your chatbot: Tunde/);
  assert.match(n.body, /Phone: 0803 111 2222/);
  // Someone else can't read it.
  const other = await customer("chatbot-builder-other@example.com");
  assert.equal((await other.me("GET", `/api/account/shop/chats/${mine.chats[0].id}`)).statusCode, 404);
  assert.equal((await other.me("GET", `/api/account/shop?id=${mine.assistant.id}`)).statusCode, 404);

  // Lead capture off: no tool.
  await seller.me("PUT", "/api/account/shop", { ...body, collectLeads: false });
  await pub("POST", `/api/public/shop/${slug}/chat`, { messages: [{ role: "user", text: "hi" }] });
  assert.ok(!names.includes("save_contact"));
  assert.doesNotMatch(prompt, /save_contact/);

  // A second chatbot is part of Pro; then up to 5.
  const second = { name: "Ada Prints Abuja", about: "Abuja branch.", products: [], create: true };
  assert.equal((await seller.me("PUT", "/api/account/shop", second)).statusCode, 402);
  await admin.ctx.db.query("INSERT INTO dev_subscriptions (customer_id, product_id, paid_until) VALUES ($1, 'chatbot_pro', now() + interval '1 month')", [seller.id]);
  const made = await seller.me("PUT", "/api/account/shop", second);
  assert.equal(made.statusCode, 200, made.body);
  const both = (await seller.me("GET", "/api/account/shop")).json();
  assert.deepEqual(both.bots.map((b) => b.name), ["Ada Prints", "Ada Prints Abuja"]);
  assert.equal(both.maxBots, 5);
  const abuja = (await seller.me("GET", `/api/account/shop?id=${made.json().id}`)).json();
  assert.equal(abuja.assistant.name, "Ada Prints Abuja");
  assert.equal(abuja.leads.length, 0, "each chatbot has its own leads");
  assert.equal((await seller.me("PUT", "/api/account/shop", { ...second, id: made.json().id, create: false, about: "Abuja, Wuse 2." })).statusCode, 200);
  assert.equal((await other.me("DELETE", `/api/account/shop/${made.json().id}`)).statusCode, 404);
  assert.equal((await seller.me("DELETE", `/api/account/shop/${made.json().id}`)).statusCode, 200);
  assert.equal((await seller.me("GET", "/api/account/shop")).json().bots.length, 1);
});
