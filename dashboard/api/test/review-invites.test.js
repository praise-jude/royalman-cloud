import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";

let admin, portal, staff, db;
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test" });
  admin = app;
  db = admin.ctx.db;
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

const pub = (method, url, payload) => portal.inject({ method, url, payload });
const shown = async () => (await pub("GET", "/api/public/reviews")).json();

test("Reviews: request by WhatsApp or email → review without signing in → approve → live; add and edit reviews by hand", async () => {
  // WhatsApp request to someone without an account: we hand back the message and a wa.me link with it.
  const wa = await staff("POST", "/api/review-invites", { name: "Chidi Okafor", phone: "0803 123 4567", channel: "whatsapp" });
  assert.equal(wa.statusCode, 200, wa.body);
  const w = wa.json();
  assert.match(w.whatsapp, /^https:\/\/wa\.me\/2348031234567\?text=/);
  assert.match(w.text, /Hello Chidi/);
  assert.match(w.link, /^http:\/\/portal\.test\/review\/[A-Za-z0-9_-]+$/);
  assert.equal((await staff("POST", "/api/review-invites", { name: "x", channel: "whatsapp" })).statusCode, 400, "a number is needed");

  // Email request to a customer: lands in their account messages and email.
  const { rows: [c] } = await db.query("INSERT INTO customers (email, name) VALUES ('ngozi@x.ng', 'Ngozi Eze') RETURNING id");
  const em = await staff("POST", "/api/review-invites", { customerId: c.id, channel: "email" });
  assert.equal(em.statusCode, 200, em.body);
  assert.ok((await db.query("SELECT 1 FROM notifications WHERE customer_id = $1 AND kind = 'review_invite'", [c.id])).rows.length);

  // The link: open, write, waits for approval (not public yet).
  const token = w.link.split("/").pop();
  const open = (await pub("GET", `/api/public/review-invite/${token}`)).json();
  assert.equal(open.name, "Chidi Okafor");
  assert.equal(open.review, null);
  assert.equal((await pub("POST", `/api/public/review-invite/${token}`, { rating: 5, body: "ok", displayName: "Chidi" })).statusCode, 400, "too short");
  assert.equal((await pub("POST", `/api/public/review-invite/${token}`, { rating: 5, body: "Fast hosting and quick answers on WhatsApp.", displayName: "Chidi O.", business: "Chidi Autos, Enugu" })).statusCode, 200);
  assert.equal((await shown()).count, 0, "not public until approved");
  assert.equal((await pub("GET", "/api/public/review-invite/not-a-real-token-123")).statusCode, 404);

  // Owner approves → live. Edits keep it live.
  const list = (await staff("GET", "/api/reviews")).json();
  const r = list.find((x) => x.source === "invite");
  assert.equal(r.invite_name, "Chidi Okafor");
  await staff("POST", `/api/reviews/${r.id}/status`, { status: "approved" });
  assert.equal((await shown()).reviews[0].body, "Fast hosting and quick answers on WhatsApp.");
  assert.equal((await staff("PATCH", `/api/reviews/${r.id}`, { body: "Fast hosting and very quick answers on WhatsApp.", rating: 4 })).statusCode, 200);
  const live = await shown();
  assert.equal(live.reviews[0].body, "Fast hosting and very quick answers on WhatsApp.");
  assert.equal(live.reviews[0].rating, 4);
  assert.equal((await pub("POST", `/api/public/review-invite/${token}`, { rating: 1, body: "Changing my mind entirely here.", displayName: "Chidi" })).statusCode, 409, "an approved review can't be swapped by the link");
  assert.equal((await db.query("SELECT edited_by FROM reviews WHERE id = $1", [r.id])).rows[0].edited_by, "praise@royalman.ng");

  // Added by hand (received on WhatsApp): straight on the website, or held back.
  const add = await staff("POST", "/api/reviews", { rating: 5, body: "Royalman built our school website in a week.", displayName: "Mrs. Bello", business: "Bright Stars School, Ilorin" });
  assert.equal(add.statusCode, 200, add.body);
  await staff("POST", "/api/reviews", { rating: 5, body: "Held back for now please.", displayName: "Later Person", publish: false });
  const now = await shown();
  assert.equal(now.count, 2);
  assert.ok(now.reviews.some((x) => x.name === "Mrs. Bello"));
  assert.ok(!now.reviews.some((x) => x.name === "Later Person"));

  // Delete, and the requests list shows what happened to each link.
  assert.equal((await staff("DELETE", `/api/reviews/${add.json().id}`)).statusCode, 200);
  assert.equal((await shown()).count, 1);
  const inv = (await staff("GET", "/api/review-invites")).json();
  assert.equal(inv.length, 2);
  const chidi = inv.find((x) => x.name === "Chidi Okafor");
  assert.ok(chidi.openedAt && chidi.usedAt);
  assert.equal(chidi.reviewStatus, "approved");

  // Expired link; and only staff can do any of this.
  await db.query("UPDATE review_invites SET expires_at = now() - interval '1 day' WHERE customer_id = $1", [c.id]);
  const old = inv.find((x) => x.email === "ngozi@x.ng").link.split("/").pop();
  assert.equal((await pub("POST", `/api/public/review-invite/${old}`, { rating: 5, body: "Great service, thank you!", displayName: "Ngozi" })).statusCode, 410);
  assert.equal((await admin.inject({ method: "POST", url: "/api/reviews", payload: { rating: 5, body: "fake review here", displayName: "Me" } })).statusCode, 401);

  // "Email every customer": counts first; skips those who reviewed, were asked lately, turned off emails, or are closed.
  await db.query("INSERT INTO customers (email, name) VALUES ('a1@x.ng', 'Amaka'), ('a2@x.ng', 'Bisi')");
  await db.query("INSERT INTO customers (email, name, email_news) VALUES ('no@x.ng', 'No Mail', false)");
  await db.query("INSERT INTO customers (email, name, status) VALUES ('gone@x.ng', 'Gone', 'closed')");
  const asked = async () => (await db.query("SELECT c.email FROM notifications n JOIN customers c ON c.id = n.customer_id WHERE n.kind = 'review_invite' ORDER BY c.email")).rows.map((r) => r.email);
  const pre = (await staff("POST", "/api/review-invites/all", { preview: true })).json();
  assert.deepEqual(await asked(), ["ngozi@x.ng"], "preview sends nothing");
  assert.equal((await staff("POST", "/api/review-invites/all", {})).json().count, pre.count);
  const got = await asked();
  for (const e of ["a1@x.ng", "a2@x.ng"]) assert.ok(got.includes(e), e);
  for (const e of ["no@x.ng", "gone@x.ng"]) assert.ok(!got.includes(e), `${e} skipped`);
  assert.equal(got.filter((e) => e === "ngozi@x.ng").length, 1, "asked lately: not again");
  assert.equal((await staff("POST", "/api/review-invites/all", {})).json().count, 0, "pressing twice never sends twice");

  // Maintenance sees reviews, Money in and LeadFinder; the SEO engine lists the public pages (llms.txt, daily check, IndexNow).
  const m = (await admin.inject({ method: "GET", url: "/api/internal/maintenance-settings", headers: { "x-internal-token": "test-internal-token" } })).json();
  assert.equal(m.reviews.live, 1);
  assert.equal(m.money.ok, true, m.money.error);
  assert.equal(typeof m.leadfinder.stuck, "number");
  assert.equal((await pub("GET", "/api/public/reviews?limit=1")).json().reviews.length, 1);
  // A marketing card's picture is public (Threads downloads it from there).
  const { rows: [mc] } = await db.query("INSERT INTO marketing_cards (brand, title, image, mime) VALUES ('royalman', 'T', $1, 'image/png') RETURNING id", [Buffer.from("PNGDATA")]);
  const img = await pub("GET", `/api/public/marketing-card/${mc.id}`);
  assert.equal(img.statusCode, 200);
  assert.equal(img.headers["content-type"], "image/png");
  assert.equal((await pub("GET", "/api/public/marketing-card/not-a-card")).statusCode, 404);
  const { PAGES } = await import("../src/lib/seo-engine.js");
  for (const p of ["/reviews", "/leadfinder"]) assert.ok(PAGES.some(([x]) => x === p), p);
});
