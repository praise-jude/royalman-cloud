import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";

let admin, portal, staff, db;
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test" });
  admin = app; db = admin.ctx.db;
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" }, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const reg = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "a-long-password-1", name: "Bola", acceptTerms: true } });
  assert.ok(reg.statusCode < 300, reg.body);
  const r = await portal.inject({ method: "POST", url: "/api/account/login", payload: { email, password: "a-long-password-1" } });
  const c = [].concat(r.headers["set-cookie"])[0].split(";")[0];
  const { rows: [row] } = await db.query("SELECT id FROM customers WHERE email = $1", [email]);
  return { id: row.id, call: (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: c } }) };
}
const balance = async (id) => Number((await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [id])).rows[0]?.balance ?? 0);

test("quotations: sent on a ticket, paid from the wallet once, then in progress and completed; cancelling refunds; declines and expiry", async () => {
  const bola = await customer("bola-quote@example.com");
  const t = (await bola.call("POST", "/api/account/tickets", { subject: "Please build me a booking page", body: "With deposits.", priority: "normal" })).json();
  const q = await staff("POST", `/api/billing/tickets/${t.id}/quotes`, { title: "Booking page with deposits", items: [{ label: "Design and build", amount: 4_500_000 }, { label: "Setup", amount: 500_000 }], note: "Ready in 5 working days." });
  assert.equal(q.statusCode, 200, q.body);
  assert.equal(q.json().total, 5_000_000);
  assert.equal(q.json().label, "Quotation sent · awaiting payment");
  let ticket = (await bola.call("GET", `/api/account/tickets/${t.id}`)).json();
  assert.equal(ticket.status, "awaiting_customer");
  assert.equal(ticket.quotes.length, 1);
  assert.match(ticket.messages.at(-1).body, /Quotation sent: Booking page with deposits — ₦50,000/);
  const { rows: [n] } = await db.query("SELECT subject, body FROM notifications WHERE kind = 'quote_sent' AND customer_id = $1", [bola.id]);
  assert.match(n.subject, /₦50,000/);
  assert.match(n.body, /Nothing is charged until you accept/);

  // Not enough in the wallet, then pays once.
  const id = q.json().id;
  assert.equal((await bola.call("POST", `/api/account/quotes/${id}`, { accept: true })).statusCode, 402);
  await db.query("INSERT INTO wallets (customer_id, balance) VALUES ($1, 6000000) ON CONFLICT (customer_id) DO UPDATE SET balance = 6000000", [bola.id]);
  const paid = await bola.call("POST", `/api/account/quotes/${id}`, { accept: true });
  assert.equal(paid.statusCode, 200, paid.body);
  assert.equal(paid.json().status, "paid");
  assert.equal(await balance(bola.id), 1_000_000);
  assert.equal((await bola.call("POST", `/api/account/quotes/${id}`, { accept: true })).statusCode, 409, "never twice");
  assert.equal(await balance(bola.id), 1_000_000);

  // Someone else can't touch it.
  const other = await customer("other-quote@example.com");
  assert.equal((await other.call("POST", `/api/account/quotes/${id}`, { accept: false })).statusCode, 404);

  assert.equal((await staff("POST", `/api/billing/quotes/${id}/status`, { status: "in_progress" })).json().label, "In progress");
  assert.equal((await staff("POST", `/api/billing/quotes/${id}/status`, { status: "in_progress" })).statusCode, 409);
  assert.equal((await staff("POST", `/api/billing/quotes/${id}/status`, { status: "completed" })).json().status, "completed");
  assert.equal((await staff("POST", `/api/billing/quotes/${id}/status`, { status: "cancelled" })).statusCode, 409, "a completed job isn't cancelled here");

  // A second quote: paid, then cancelled by the team → refunded.
  const q2 = (await staff("POST", `/api/billing/tickets/${t.id}/quotes`, { title: "Extra page", items: [{ label: "Page", amount: 500_000 }] })).json();
  await bola.call("POST", `/api/account/quotes/${q2.id}`, { accept: true });
  assert.equal(await balance(bola.id), 500_000);
  assert.equal((await staff("POST", `/api/billing/quotes/${q2.id}/status`, { status: "cancelled" })).json().status, "cancelled");
  assert.equal(await balance(bola.id), 1_000_000);

  // Declined; expired.
  const q3 = (await staff("POST", `/api/billing/tickets/${t.id}/quotes`, { title: "Logo", items: [{ label: "Logo", amount: 300_000 }] })).json();
  assert.equal((await bola.call("POST", `/api/account/quotes/${q3.id}`, { accept: false })).json().label, "Declined");
  const q4 = (await staff("POST", `/api/billing/tickets/${t.id}/quotes`, { title: "Hosting", items: [{ label: "Year", amount: 300_000 }], validDays: 1 })).json();
  await db.query("UPDATE ticket_quotes SET valid_until = now() - interval '1 hour' WHERE id = $1", [q4.id]);
  assert.equal((await bola.call("POST", `/api/account/quotes/${q4.id}`, { accept: true })).statusCode, 409);
  ticket = (await staff("GET", `/api/billing/tickets/${t.id}`)).json();
  assert.deepEqual(ticket.quotes.map((x) => x.status), ["completed", "cancelled", "declined", "expired"]);
  assert.equal((await staff("POST", `/api/billing/quotes/not-a-uuid/status`, { status: "completed" })).statusCode, 404);
});
