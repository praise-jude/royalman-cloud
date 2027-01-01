import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { campaignOf } from "../src/portal/visits.js";
import { tagLinks } from "../src/lib/marketing.js";
import { applyDiscount, findDiscount } from "../src/lib/discounts.js";
import { sweepNewCustomers } from "../src/lib/customer-emails.js";
import { biggestDrop, funnelReportText } from "../src/lib/funnel-report.js";

let admin, portal, staff, db;
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test" });
  admin = app; db = app.ctx.db;
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

const mk = async (email, daysAgo, extra = "") => (await db.query(
  `INSERT INTO customers (email, name, password_hash, email_verified_at, created_at) VALUES ($1, 'Ngozi Eze', 'x', now(), now() - ($2 || ' days')::interval) RETURNING id`,
  [email, String(daysAgo)])).rows[0].id + extra;

test("welcome offer: at most ₦2,000 off, first orders only; applyDiscount keeps its old behaviour without a ceiling", async () => {
  const lines = () => [{ kind: "hosting", amount: 5_000_000, wholesale: 0 }, { kind: "domain", amount: 1_000_000, wholesale: 600_000 }, { kind: "wallet_topup", amount: 900_000 }];
  const a = lines();
  assert.equal(applyDiscount(a, 10), 600_000, "10% of ₦60,000, no ceiling");
  const b = lines();
  assert.equal(applyDiscount(b, 10, 200_000), 200_000, "capped at ₦2,000");
  assert.equal(b[0].amount, 4_800_000);
  assert.equal(b[1].amount, 1_000_000, "nothing more once the ceiling is reached");
  assert.equal(b[2].amount, 900_000, "never off a wallet top-up");

  assert.equal((await portal.inject({ method: "GET", url: "/api/public/welcome-offer" })).json().enabled, true);
  await sweepNewCustomers(admin.ctx); // makes the code
  const id = await mk("first-order@example.com", 0);
  const d = await findDiscount(db, id, "welcome10");
  assert.equal(d.code, "WELCOME10");
  assert.equal(d.percent, 10);
  assert.equal(d.max_off, 200_000);
  assert.deepEqual((await portal.inject({ method: "GET", url: "/api/public/welcome-offer" })).json(), { enabled: true, code: "WELCOME10", percent: 10, maxOff: 200_000 });
});

test("new customers who haven't bought: one email at about day 1, 3 and 7, with unsubscribe; WELCOME10 in the third", async () => {
  const sent = async (id) => (await db.query("SELECT subject, body, dedupe_key FROM notifications WHERE customer_id = $1 AND kind = 'new_customer' ORDER BY created_at", [id])).rows;
  const day2 = await mk("nc-day2@example.com", 2), day4 = await mk("nc-day4@example.com", 4), day8 = await mk("nc-day8@example.com", 8);
  const fresh = await mk("nc-fresh@example.com", 0.5), old = await mk("nc-old@example.com", 20);
  const noNews = await mk("nc-nonews@example.com", 2), buyer = await mk("nc-buyer@example.com", 2), owner = await mk("nc-owner@example.com", 2);
  await db.query("UPDATE customers SET email_news = false WHERE id = $1", [noNews]);
  await db.query("UPDATE customers SET owner_free = true WHERE id = $1", [owner]);
  await db.query(`INSERT INTO orders (number, customer_id, status, subtotal, total, idempotency_key, created_at, paid_at)
    VALUES ('RC-NC1', $1, 'completed', 100000, 100000, 'RC-NC1', now() - interval '5 days', now() - interval '5 days')`, [buyer]);

  await sweepNewCustomers(admin.ctx);
  await sweepNewCustomers(admin.ctx);
  const [a] = await sent(day2), [b] = await sent(day4), [c] = await sent(day8);
  assert.match(a.subject, /What would help your business/);
  assert.match(a.body, /Hello Ngozi/);
  assert.match(b.subject, /How it works/);
  assert.match(c.subject, /10% off your first order/);
  assert.match(c.body, /WELCOME10/);
  assert.match(c.body, /up to ₦2,000/);
  assert.match(c.body, /http:\/\/portal\.test\/services\?code=WELCOME10/);
  for (const m of [a, b, c]) assert.match(m.body, /Unsubscribe: http:\/\/portal\.test\/unsubscribe\?t=[0-9a-f-]{20,}/);
  for (const id of [day2, day4, day8]) assert.equal((await sent(id)).length, 1, "one each, however often it runs");
  for (const id of [fresh, old, noNews, buyer, owner]) assert.equal((await sent(id)).length, 0, "too new, too old, said no to news, already bought, the owner");

  // Two days later the day-2 customer is at day 4: not within 36 hours of the last one → the second email.
  await db.query("UPDATE customers SET created_at = created_at - interval '2 days' WHERE id = $1", [day2]);
  await sweepNewCustomers(admin.ctx);
  assert.equal((await sent(day2)).length, 1, "not within 36 hours of the first");
  await db.query("UPDATE notifications SET created_at = created_at - interval '2 days' WHERE customer_id = $1", [day2]);
  await sweepNewCustomers(admin.ctx);
  assert.deepEqual((await sent(day2)).map((m) => m.dedupe_key.split(":")[2]), ["1", "2"]);

  // Switched off in admin: nothing more goes out, and the offer's code stops working.
  assert.equal((await staff("PUT", "/api/followups/funnel/settings", { emails: false, offer: false })).statusCode, 200);
  const late = await mk("nc-late@example.com", 2);
  await sweepNewCustomers(admin.ctx);
  assert.equal((await sent(late)).length, 0);
  await assert.rejects(findDiscount(db, late, "WELCOME10"), /isn't valid/);
  assert.equal((await portal.inject({ method: "GET", url: "/api/public/welcome-offer" })).json().enabled, false);
  const f = (await staff("GET", "/api/followups/funnel")).json();
  assert.equal(f.emails, false);
  assert.equal(f.offer.enabled, false);
  assert.equal(f.preview.length, 3);
  assert.equal((await staff("PUT", "/api/followups/funnel/settings", { emails: true, offer: true })).statusCode, 200);
  assert.equal((await findDiscount(db, late, "WELCOME10")).code, "WELCOME10", "back on");
});

test("tracked links: our post links name the post, the visit counts under that campaign, and Analytics shows it", async () => {
  assert.equal(tagLinks("Plans: https://royalmancloud.com/vps. Also https://www.royalmancloud.com/services#care!", "facebook", "Lagos VPS: offer"),
    "Plans: https://royalmancloud.com/vps?via=fb-lagos-vps-offer. Also https://www.royalmancloud.com/services?via=fb-lagos-vps-offer#care!");
  assert.equal(tagLinks("https://vidora.royalmancloud.com/x https://example.com", "x", "A"), "https://vidora.royalmancloud.com/x https://example.com", "only the storefront");
  assert.equal(tagLinks("https://royalmancloud.com/a?utm_source=ad", "x", "A"), "https://royalmancloud.com/a?utm_source=ad", "already tagged");
  assert.equal(campaignOf("FB-Lagos VPS!!"), "campaign: fb-lagos-vps");
  assert.equal(campaignOf(""), null);

  const beat = (payload) => portal.inject({ method: "POST", url: "/api/visit", payload, headers: { "user-agent": "Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile", "cf-connecting-ip": "9.9.9.9" } });
  await beat({ path: "/", ref: "https://m.facebook.com/" });
  await beat({ path: "/vps", ref: "https://m.facebook.com/", via: "fb-lagos-vps-offer" });
  await beat({ path: "/cart" });
  const { rows: [v] } = await db.query("SELECT referrer FROM site_visitors WHERE day = current_date ORDER BY last_seen DESC LIMIT 1");
  assert.equal(v.referrer, "campaign: fb-lagos-vps-offer", "the campaign wins over the plain facebook.com");
  const a = (await staff("GET", "/api/analytics?funnel=7")).json();
  const src = a.funnel.sources.find((s) => s.source === "campaign: fb-lagos-vps-offer");
  assert.equal(src.visitors, 1);
  assert.equal(src.cart, 1);
  assert.equal(src.buyers, 0);
});

test("weekly funnel report: the biggest drop and where visitors came from", async () => {
  assert.equal(biggestDrop({ visitors: 100, product: 40, cart: 4, orders: 2, paid: 1 }).key, "cart");
  assert.equal(biggestDrop({ visitors: 3, product: 0, cart: 0, orders: 0, paid: 0 }), null, "too few to say");
  await db.query("INSERT INTO site_visitors (day, visitor, pages, referrer, landing, steps) VALUES (current_date - 2, 'wk-a', 1, 'campaign: fb-test', '/', '{product}'), (current_date - 3, 'wk-b', 1, NULL, '/', '{}')");
  const text = await funnelReportText(db);
  assert.match(text, /Royalman funnel/);
  assert.match(text, /Visitors: \d+/);
  assert.match(text, /campaign: fb-test: 1 visitor, 0 reached the cart, 0 paid/);
  assert.match(text, /Admin → Analytics/);
});
