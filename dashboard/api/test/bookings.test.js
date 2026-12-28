import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { createBookingWorker, freeTimes, lagosTime } from "../src/lib/bookings.js";
import { withdrawable } from "../src/lib/payment-links.js";
import { seedCatalog } from "../src/seed.js";

let admin, portal, staff;
const mails = [];
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test", korapaySecret: "" });
  admin = app;
  await seedCatalog(admin.ctx.db);
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  pctx.mailer = { sendNow: async (m) => { mails.push(m); return { ok: true }; }, deliver: async () => {} };
  admin.ctx.mailer = pctx.mailer;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
  assert.equal((await staff("POST", "/api/customer-apis/settings/payment_links", { on_sale: true, fee_pct: 3, fee_min_kobo: 5000, max_payment_kobo: 50_000_000, withdraw_fee_kobo: 10000, withdraw_min_kobo: 100000 })).statusCode, 200);
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Amaka Obi", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  await admin.ctx.db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1", [email]);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  const { rows: [c] } = await admin.ctx.db.query("SELECT id FROM customers WHERE email = $1", [email]);
  return { id: c.id, me: (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } }) };
}
const pub = (method, url, payload) => portal.inject({ method, url, payload });
const ALL_WEEK = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, ["09:00", "18:00"]]));

test("bookings: set up a page and services; clients book free times; deposits go through the page's own link to the wallet; holds expire; reminders", async () => {
  const { db, payments } = admin.ctx;
  const { id, me } = await customer("amaka@example.com");
  assert.equal((await me("GET", "/api/account/bookings")).json().page, null);
  assert.equal((await me("PUT", "/api/account/bookings/page", { businessName: "Amaka Salon", slug: "amaka-salon", hours: { 1: ["18:00", "09:00"] } })).statusCode, 400, "closing before opening");
  const put = await me("PUT", "/api/account/bookings/page", { businessName: "Amaka Salon", slug: "amaka-salon", address: "12 Allen Avenue, Ikeja", phone: "0803 000 0000", hours: ALL_WEEK });
  assert.equal(put.statusCode, 200, put.body);
  assert.equal(put.json().link, "http://portal.test/book/amaka-salon");
  const other = await customer("other@example.com");
  assert.equal((await other.me("PUT", "/api/account/bookings/page", { businessName: "Other", slug: "amaka-salon", hours: ALL_WEEK })).statusCode, 409, "page names are unique");

  assert.equal((await me("POST", "/api/account/bookings/services", { name: "Braids", durationMin: 60, depositNaira: 50 })).statusCode, 400, "a deposit is ₦0 or at least ₦100");
  const hair = (await me("POST", "/api/account/bookings/services", { name: "Braids", durationMin: 60, priceNaira: 15000, depositNaira: 2000 })).json();
  const talk = (await me("POST", "/api/account/bookings/services", { name: "Consultation", durationMin: 30 })).json();
  assert.equal(hair.deposit, 200_000);

  const page = (await pub("GET", "/api/public/book/amaka-salon")).json();
  assert.equal(page.businessName, "Amaka Salon");
  assert.deepEqual(page.services.map((s) => s.name), ["Braids", "Consultation"]);
  const date = page.days[1].date; // tomorrow, Lagos
  const times = async (svc) => (await pub("GET", `/api/public/book/amaka-salon/times?service=${svc}&date=${date}`)).json().times;
  assert.ok((await times(talk.id)).includes("10:00"));
  assert.equal((await times(hair.id)).at(-1), "17:00", "a 60-minute service ends by closing time");

  // No deposit: booked at once, the client gets an email, the business a message.
  const free = await pub("POST", "/api/public/book/amaka-salon", { serviceId: talk.id, date, time: "10:00", name: "Bola Ade", phone: "0802 111 2222", email: "Bola@Example.com" });
  assert.equal(free.statusCode, 200, free.body);
  assert.equal(free.json().confirmed, true);
  assert.ok(!(await times(talk.id)).includes("10:00"), "taken");
  assert.ok(!(await times(hair.id)).includes("09:30") && (await times(hair.id)).includes("09:00"), "a longer service can't overlap it");
  assert.equal((await pub("POST", "/api/public/book/amaka-salon", { serviceId: talk.id, date, time: "10:00", name: "Chidi", phone: "0803 111 2222" })).statusCode, 409);
  assert.match(mails.at(-1).subject, /Booked: Consultation at Amaka Salon/);
  assert.equal(mails.at(-1).to, "bola@example.com");
  assert.match(mails.at(-1).text, /calendar\.google\.com/);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE customer_id = $1 AND kind = 'booking'", [id])).rows[0].n, 1);

  // Deposit: held while paying, confirmed once paid, money in the wallet less the link fee (3%, at least ₦50).
  assert.equal((await pub("POST", "/api/public/book/amaka-salon", { serviceId: hair.id, date, time: "14:00", name: "Ngozi", phone: "0805 000 1111" })).statusCode, 400, "an email is needed for a deposit");
  const dep = await pub("POST", "/api/public/book/amaka-salon", { serviceId: hair.id, date, time: "14:00", name: "Ngozi Eze", phone: "0805 000 1111", email: "ngozi@example.com" });
  assert.equal(dep.statusCode, 200, dep.body);
  assert.match(dep.json().checkoutUrl, /checkout\/simulated/);
  assert.match(decodeURIComponent(dep.json().checkoutUrl), /book\/amaka-salon\/done\?code=[0-9a-f]{12}/);
  assert.ok(!(await times(hair.id)).includes("14:00"), "held while the client pays");
  const code = dep.json().code;
  assert.equal((await pub("GET", `/api/public/book/status/${code}`)).json().status, "pending");
  const { rows: [b] } = await db.query("SELECT payment_reference FROM bookings WHERE code = $1", [code]);
  payments.markPaid(b.payment_reference, 200_000);
  const st = (await pub("GET", `/api/public/book/status/${code}`)).json();
  assert.equal(st.status, "confirmed"); assert.equal(st.businessName, "Amaka Salon");
  await pub("GET", `/api/public/book/status/${code}`);
  const bal = Number((await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [id])).rows[0].balance);
  assert.equal(bal, 200_000 - 6_000, "credited once, less 3%");
  assert.equal(await withdrawable(db, id), bal, "deposits can be withdrawn like link money");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE customer_id = $1 AND kind = 'booking'", [id])).rows[0].n, 2);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE customer_id = $1 AND kind = 'payment_link'", [id])).rows[0].n, 0, "told once, as a booking");

  // The deposit link stays out of Payment links and can't be opened as a pay page.
  const links = (await me("GET", "/api/account/payment-links")).json();
  assert.equal(links.links.length, 0);
  assert.equal(links.payments.length, 1, "but the payment is listed");
  const { rows: [l] } = await db.query("SELECT slug FROM payment_links WHERE customer_id = $1 AND kind = 'booking'", [id]);
  assert.equal((await pub("GET", `/api/public/pay/${l.slug}`)).statusCode, 404);

  // An unpaid hold lets go after 30 minutes.
  const hold = (await pub("POST", "/api/public/book/amaka-salon", { serviceId: hair.id, date, time: "16:00", name: "Late Payer", phone: "0805 000 2222", email: "late@example.com" })).json();
  assert.ok(!(await times(hair.id)).includes("16:00"));
  await db.query("UPDATE bookings SET created_at = now() - interval '25 hours' WHERE code = $1", [hold.code]);
  await createBookingWorker(admin.ctx)();
  assert.equal((await db.query("SELECT status FROM bookings WHERE code = $1", [hold.code])).rows[0].status, "expired");
  assert.ok((await times(hair.id)).includes("16:00"), "free again");

  // The business: list, a phone booking, mark what happened.
  const mine = (await me("GET", "/api/account/bookings")).json();
  assert.deepEqual(mine.bookings.map((x) => x.status), ["confirmed", "confirmed"]);
  const walkIn = await me("POST", "/api/account/bookings", { serviceId: talk.id, date, time: "12:00", name: "Walk-in Client", phone: "0806 000 0000" });
  assert.equal(walkIn.statusCode, 201, walkIn.body);
  assert.equal(walkIn.json().source, "manual");
  assert.equal((await me("PATCH", `/api/account/bookings/${walkIn.json().id}`, { status: "completed" })).json().status, "completed");
  assert.equal((await other.me("PATCH", `/api/account/bookings/${walkIn.json().id}`, { status: "cancelled" })).statusCode, 404, "only the business's own");

  // Reminder the day before (once), by email.
  const { rows: [pg] } = await db.query("SELECT * FROM booking_pages WHERE slug = 'amaka-salon'");
  await db.query("INSERT INTO bookings (page_id, customer_id, service_name, starts_at, ends_at, client_name, client_email, code, status) VALUES ($1,$2,'Braids', now() + interval '22 hours', now() + interval '23 hours', 'Tomorrow Client', 'tc@example.com', 'aaaaaaaaaaaa', 'confirmed')", [pg.id, id]);
  mails.length = 0;
  await createBookingWorker(admin.ctx)(); await createBookingWorker(admin.ctx)();
  assert.equal(mails.filter((m) => m.to === "tc@example.com").length, 1);
  assert.match(mails.find((m) => m.to === "tc@example.com").subject, /^Reminder: Braids at Amaka Salon/);
  // That booking sits 22 hours from now, which can be tomorrow's 10:00 when the tests run in the morning: it goes, so
  // the capacity check below doesn't depend on the time of day.
  await db.query("DELETE FROM bookings WHERE code = 'aaaaaaaaaaaa'");

  // Capacity 2: two clients can take the same time.
  await me("PUT", "/api/account/bookings/page", { businessName: "Amaka Salon", slug: "amaka-salon", hours: ALL_WEEK, capacity: 2 });
  assert.ok((await times(talk.id)).includes("10:00"));
  // Closed page: no times, no bookings.
  await me("PUT", "/api/account/bookings/page", { businessName: "Amaka Salon", slug: "amaka-salon", hours: ALL_WEEK, active: false });
  assert.deepEqual(await times(talk.id), []);
  assert.equal((await pub("POST", "/api/public/book/amaka-salon", { serviceId: talk.id, date, time: "11:00", name: "Too Late", phone: "0803 000 9999" })).statusCode, 410);
  void lagosTime; void freeTimes;
});
