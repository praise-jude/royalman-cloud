import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { describe as listing, googleUrlOk, intlPhone } from "../src/lib/reviews.js";
import { seedCatalog } from "../src/seed.js";

let admin, portal, staff;
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test", korapaySecret: "" });
  admin = app;
  await seedCatalog(admin.ctx.db);
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Ada Obi", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  const { rows: [c] } = await admin.ctx.db.query("SELECT id FROM customers WHERE email = $1", [email]);
  return { id: c.id, me: (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } }) };
}
const pub = (method, url, payload) => portal.inject({ method, url, payload });

test("google reviews: needs access; ask by WhatsApp; every visitor gets the Google button; private feedback reaches the owner once", async () => {
  const { db } = admin.ctx;
  const { id, me } = await customer("shop@example.com");
  assert.equal((await me("GET", "/api/account/google-reviews")).json().access, false);
  assert.equal((await me("POST", "/api/account/google-reviews/pages", { business: "Ada Foods" })).statusCode, 402);
  assert.equal((await staff("POST", "/api/google-reviews/access", { email: "nobody@example.com" })).statusCode, 404);
  assert.equal((await staff("POST", "/api/google-reviews/access", { email: "Shop@Example.com", note: "trial" })).statusCode, 200);

  assert.equal((await me("POST", "/api/account/google-reviews/pages", { business: "Ada Foods", googleUrl: "https://evil.example/google.com" })).statusCode, 400);
  const made = await me("POST", "/api/account/google-reviews/pages", { business: "Ada Foods", googleUrl: "https://g.page/r/abc/review" });
  assert.equal(made.statusCode, 201, made.body);
  const { id: pageId, link } = made.json();
  const code = link.split("/r/")[1];

  assert.equal((await me("POST", `/api/account/google-reviews/pages/${pageId}/ask`, { phone: "123", channel: "whatsapp" })).statusCode, 400);
  const ask = await me("POST", `/api/account/google-reviews/pages/${pageId}/ask`, { name: "Bola Ade", phone: "0803 123 4567", channel: "whatsapp" });
  assert.equal(ask.statusCode, 201, ask.body);
  const wa = new URL(ask.json().whatsapp);
  assert.equal(wa.pathname, "/2348031234567");
  const t = wa.searchParams.get("text").match(/\?t=([\w-]+)/)[1];

  const view = (await pub("GET", `/api/public/review/${code}?t=${t}`)).json();
  assert.deepEqual(view, { business: "Ada Foods", googleUrl: "https://g.page/r/abc/review", open: true, name: "Bola", rating: null });

  assert.equal((await pub("POST", `/api/public/review/${code}`, {})).statusCode, 400);
  assert.equal((await pub("POST", `/api/public/review/${code}`, { t, rating: 2 })).json().t, t);
  await pub("POST", `/api/public/review/${code}`, { t, feedback: "The rice was cold", contact: "08031234567" });
  await pub("POST", `/api/public/review/${code}`, { t, feedback: "again and again" });
  await pub("POST", `/api/public/review/${code}`, { t, google: true });
  const notes = (await db.query("SELECT body FROM notifications WHERE customer_id = $1 AND kind = 'review_feedback'", [id])).rows;
  assert.equal(notes.length, 1);
  assert.match(notes[0].body, /rice was cold/);

  // A QR-code visitor: no token at first, then keeps the one they're given.
  const qr = (await pub("POST", `/api/public/review/${code}`, { rating: 5 })).json();
  assert.ok(qr.t && qr.t !== t);
  await pub("POST", `/api/public/review/${code}`, { t: qr.t, google: true });

  const mine = (await me("GET", "/api/account/google-reviews")).json().pages[0];
  assert.deepEqual({ asked: mine.stats.asked30, opened: mine.stats.opened30, rated: mine.stats.rated30, avg: mine.stats.avg30, google: mine.stats.google30 },
    { asked: 1, opened: 2, rated: 2, avg: 3.5, google: 2 });
  assert.equal(mine.responses.find((r) => r.feedback).feedback, "The rice was cold");

  // Another customer can't touch it; removing access closes the public page.
  const other = await customer("other@example.com");
  assert.equal((await other.me("PATCH", `/api/account/google-reviews/pages/${pageId}`, { business: "Mine now" })).statusCode, 404);
  const seen = (await staff("GET", "/api/google-reviews")).json();
  assert.equal(seen.pages.length, 1);
  assert.equal((await staff("DELETE", `/api/google-reviews/access/${id}`)).statusCode, 200);
  assert.equal((await pub("GET", `/api/public/review/${code}`)).json().open, false);
  assert.equal((await pub("POST", `/api/public/review/${code}`, { rating: 5 })).statusCode, 404);
  assert.equal((await me("POST", `/api/account/google-reviews/pages/${pageId}/ask`, { phone: "08031234567", channel: "whatsapp" })).statusCode, 402);

  // A paid monthly plan opens it again; long lapsed, it closes.
  await db.query("INSERT INTO service_requests (customer_id, package_id, renews_at) VALUES ($1, 'reviews-monthly', now() + interval '1 month')", [id]);
  assert.equal((await pub("GET", `/api/public/review/${code}`)).json().open, true);
  await db.query("UPDATE service_requests SET renews_at = now() - interval '8 days' WHERE customer_id = $1", [id]);
  assert.equal((await pub("GET", `/api/public/review/${code}`)).json().open, false);
});

test("google reviews: Maps check is off without a key; phone numbers, links and listing advice", async () => {
  assert.equal((await staff("POST", "/api/google-reviews/check", { query: "Ada Foods Lagos" })).statusCode, 503);
  assert.equal(intlPhone("+234 803 123 4567"), "2348031234567");
  assert.equal(intlPhone("12"), null);
  assert.equal(googleUrlOk("https://search.google.com/local/writereview?placeid=x"), true);
  assert.equal(googleUrlOk("http://g.page/x"), false);
  assert.equal(googleUrlOk("https://notgoogle.com/x"), false);
  const bare = listing({ id: "p1", displayName: { text: "Ada Foods" } });
  assert.equal(bare.fixes.length, 5);
  assert.match(bare.reviewUrl, /placeid=p1/);
});
