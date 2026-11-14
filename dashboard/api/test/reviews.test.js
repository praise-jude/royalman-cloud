import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";

let admin, portal, db, staff;

before(async () => {
  let cfg;
  ({ app: admin, cfg } = await makeApp({ portalUrl: "http://portal.test" }));
  db = admin.ctx.db;
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email, { paid = false } = {}) {
  const reg = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "a-long-password-1", name: "Ada Shop", acceptTerms: true } });
  assert.ok(reg.statusCode < 300, reg.body);
  const c = [].concat(reg.headers["set-cookie"])[0].split(";")[0];
  if (paid) {
    await db.query("INSERT INTO invoices (customer_id, amount_kobo, reference, status, paid_at) SELECT id, 1000000, $2, 'paid', now() FROM customers WHERE email = $1", [email, `ref-${email}`]);
  }
  return (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: c } });
}
const publicReviews = async () => (await portal.inject({ method: "GET", url: "/api/public/reviews" })).json();
const good = { rating: 5, body: "They registered my domain and set up my email the same day. Very helpful.", displayName: "Ada O.", business: "Ada's Fabrics, Aba" };

test("only paying customers can review; nothing is public until the owner approves it", async () => {
  const free = await customer("free-review@example.com");
  assert.equal((await free("GET", "/api/account/review")).json().canReview, false);
  assert.equal((await free("PUT", "/api/account/review", good)).statusCode, 403);

  const ada = await customer("ada-review@example.com", { paid: true });
  assert.equal((await ada("GET", "/api/account/review")).json().canReview, true);
  assert.equal((await ada("PUT", "/api/account/review", { ...good, body: "ok" })).statusCode, 400, "too short");
  assert.equal((await ada("PUT", "/api/account/review", { ...good, rating: 6 })).statusCode, 400);
  const r = await ada("PUT", "/api/account/review", good);
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().status, "pending");
  assert.deepEqual(await publicReviews(), { count: 0, average: null, reviews: [] }, "not public yet");

  const nav = (await staff("GET", "/api/nav")).json();
  assert.equal(JSON.stringify(nav).includes('"reviews":1'), true, "admin sees 1 waiting");
  const list = (await staff("GET", "/api/reviews")).json();
  const mine = list.find((x) => x.customer_email === "ada-review@example.com");
  assert.equal(mine.status, "pending");
  assert.equal((await staff("POST", `/api/reviews/${mine.id}/status`, { status: "approved" })).statusCode, 200);

  const pub = await publicReviews();
  assert.equal(pub.count, 1);
  assert.equal(pub.average, 5);
  assert.deepEqual(Object.keys(pub.reviews[0]).sort(), ["body", "business", "date", "name", "rating"], "no email or ids are public");
  assert.equal(pub.reviews[0].name, "Ada O.");

  // Editing an approved review sends it back for approval; one review per customer.
  await ada("PUT", "/api/account/review", { ...good, rating: 4 });
  assert.equal((await publicReviews()).count, 0);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM reviews r JOIN customers c ON c.id = r.customer_id WHERE c.email = 'ada-review@example.com'")).rows[0].n, 1);
  await staff("POST", `/api/reviews/${mine.id}/status`, { status: "hidden" });
  assert.equal((await publicReviews()).count, 0);
  assert.equal((await staff("POST", "/api/reviews/00000000-0000-0000-0000-000000000000/status", { status: "approved" })).statusCode, 404);
});
