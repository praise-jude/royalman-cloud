import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";

let admin, portal, cfg;

before(async () => {
  ({ app: admin, cfg } = await makeApp({ serviceToken: "svc-test-token", portalUrl: "http://portal.test", korapaySecret: "" }));
  // The portal's power buttons reach the admin service's bridge, as in production (here via inject).
  const vpsBridge = async (op, vpsId, customerId) => {
    const r = await admin.inject({ method: "POST", url: "/api/service/vps", headers: { "x-service-token": "svc-test-token" }, payload: { op, vpsId, customerId } });
    if (r.statusCode >= 400) throw Object.assign(new Error(r.json().error), { statusCode: r.statusCode });
    return r.json().result;
  };
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" },
    { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  pctx.vpsBridge = vpsBridge;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });

async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "VPS Customer", acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  await admin.ctx.db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1", [email]);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  return (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });
}
const order = (call, items) => call("POST", "/api/account/orders", { idempotencyKey: crypto.randomUUID(), items });
async function pay(call, o) {
  await call("POST", `/api/account/invoices/${o.invoice.id}/pay`, {});
  await portal.inject({ method: "POST", url: "/api/dev/simulate-payment", payload: { reference: o.invoice.reference } });
  assert.equal((await call("POST", "/api/account/payments/verify", { reference: o.invoice.reference })).json().status, "paid");
}
const NEW = { kind: "vps", planId: "cloud-2", os: "Ubuntu 24.04", location: "nbg1" };

test("cloud VPS: sold only when switched on; paid order → server created, password in the account, power buttons, renew, suspend and back on", async () => {
  const { db } = admin.ctx;
  const me = await customer("vps1@example.com");
  assert.deepEqual((await portal.inject({ method: "GET", url: "/api/vps/plans" })).json().plans.filter((p) => !p.manual), []);
  assert.match((await order(me, [NEW])).json().error, /isn't on sale/);

  await db.query("UPDATE vps_plans SET on_sale = true WHERE id = 'cloud-2'");
  const plans = (await portal.inject({ method: "GET", url: "/api/vps/plans" })).json();
  assert.equal(plans.plans[0].price, 1_800_000);
  assert.match((await order(me, [{ ...NEW, os: "Windows" }])).json().error, /Ubuntu/);
  assert.match((await order(me, [{ ...NEW, location: "mars" }])).json().error, /location/);
  assert.match((await order(me, [{ ...NEW, sshKey: "not a key" }])).json().error, /SSH/);
  assert.match((await order(me, [{ ...NEW, months: 2 }])).json().error, /months/);

  const o = (await order(me, [NEW])).json();
  assert.equal(o.total, 1_800_000);
  await pay(me, o);
  let [v] = (await db.query("SELECT * FROM vps WHERE customer_id = (SELECT id FROM customers WHERE email = 'vps1@example.com')")).rows;
  assert.equal(v.status, "queued");
  assert.equal(v.location, "nbg1");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM provisioning_jobs WHERE order_item_id = $1", [v.order_item_id])).rows[0].n, 0, "not a registrar job");

  await admin.ctx.vpsSales.tick();
  await admin.ctx.vpsSales.tick(); // a second pass creates nothing new
  const list = (await me("GET", "/api/account/vps")).json().servers;
  assert.equal(list.length, 1);
  assert.equal(list[0].status, "running");
  assert.ok(list[0].ip);
  assert.ok(!JSON.stringify(list).includes("mock-root-password"), "the password is only shown on request");
  assert.equal((await me("POST", `/api/account/vps/${v.id}/password`)).json().password, "mock-root-password");
  assert.equal((await db.query("SELECT status FROM order_items WHERE id = $1", [v.order_item_id])).rows[0].status, "done");
  assert.ok((await db.query("SELECT 1 FROM notifications WHERE dedupe_key = $1", [`vps_ready:${v.id}`])).rows.length);

  assert.equal((await me("POST", `/api/account/vps/${v.id}/poweroff`)).json().status, "stopped");
  assert.equal((await me("POST", `/api/account/vps/${v.id}/poweron`)).json().status, "running");
  assert.equal((await me("POST", `/api/account/vps/${v.id}/reboot`)).statusCode, 200);
  assert.equal((await me("POST", `/api/account/vps/${v.id}/format`)).statusCode, 404);

  // Someone else sees and controls nothing.
  const other = await customer("vps2@example.com");
  assert.deepEqual((await other("GET", "/api/account/vps")).json().servers, []);
  assert.equal((await other("POST", `/api/account/vps/${v.id}/poweroff`)).statusCode, 404);
  assert.equal((await other("POST", `/api/account/vps/${v.id}/password`)).statusCode, 404);
  assert.match((await order(other, [{ kind: "vps", renewOf: v.id }])).json().error, /your own/);

  // Renew 3 months: paid time moves on from the current end.
  const before = new Date(v.paid_until = (await db.query("SELECT paid_until FROM vps WHERE id = $1", [v.id])).rows[0].paid_until);
  const r = (await order(me, [{ kind: "vps", renewOf: v.id, months: 3 }])).json();
  assert.equal(r.total, 5_400_000);
  await pay(me, r);
  const after1 = new Date((await db.query("SELECT paid_until FROM vps WHERE id = $1", [v.id])).rows[0].paid_until);
  assert.ok(after1 - before > 80 * 86400e3);

  // Unpaid past the 3-day grace → switched off; renewing switches it back on, even when the plan is off sale.
  await db.query("UPDATE vps SET paid_until = now() - interval '4 days' WHERE id = $1", [v.id]);
  await admin.ctx.automation.tick();
  assert.equal((await db.query("SELECT status FROM vps WHERE id = $1", [v.id])).rows[0].status, "suspended");
  assert.match((await me("POST", `/api/account/vps/${v.id}/poweron`)).json().error, /renew/);
  await db.query("UPDATE vps_plans SET on_sale = false WHERE id = 'cloud-2'");
  const r2 = (await order(me, [{ kind: "vps", renewOf: v.id }])).json();
  await pay(me, r2);
  await admin.ctx.vpsSales.tick();
  [v] = (await db.query("SELECT * FROM vps WHERE id = $1", [v.id])).rows;
  assert.equal(v.status, "running");
  assert.ok(new Date(v.paid_until) > new Date());

  // The customer can delete our copy of the password.
  assert.equal((await me("DELETE", `/api/account/vps/${v.id}/password`)).statusCode, 200);
  assert.equal((await me("POST", `/api/account/vps/${v.id}/password`)).statusCode, 404);
});

test("Lagos VPS: sold in Lagos only, waits for the owner to set it up, then the customer gets the login; supplier renewal warnings", async () => {
  const { db } = admin.ctx;
  const sent = [];
  const realNotify = admin.ctx.automation.notify;
  admin.ctx.automation.notify = async (m) => { sent.push(m); };
  try {
    const staff = await login(admin, "praise@royalman.ng");
    const me = await customer("lagos1@example.com");
    const plans = (await portal.inject({ method: "GET", url: "/api/vps/plans" })).json();
    const lagos = plans.plans.filter((p) => p.manual);
    assert.deepEqual(lagos.map((p) => p.id), ["lagos-1", "lagos-2", "lagos-3", "lagos-4"]);
    assert.equal(lagos[1].price, 4_550_000);
    assert.ok(!plans.locations.some((l) => l.id === "lagos"), "Lagos isn't offered for the automatic plans");

    // The Europe plan can't be put in Lagos; a Lagos plan is always in Lagos.
    await db.query("UPDATE vps_plans SET on_sale = true WHERE id = 'cloud-2'");
    assert.match((await order(me, [{ kind: "vps", planId: "cloud-2", os: "Ubuntu 24.04", location: "lagos" }])).json().error, /location/);
    const o = (await order(me, [{ kind: "vps", planId: "lagos-2", os: "Ubuntu 24.04", location: "nbg1" }])).json();
    assert.equal(o.total, 4_550_000);
    await pay(me, o);
    let [v] = (await db.query("SELECT * FROM vps WHERE customer_id = (SELECT id FROM customers WHERE email = 'lagos1@example.com')")).rows;
    assert.equal(v.provider, "manual");
    assert.equal(v.location, "lagos");
    assert.equal(v.status, "setup");

    // The worker doesn't try to create it; it tells the owner (once) and the customer.
    await admin.ctx.vpsSales.tick();
    await admin.ctx.vpsSales.tick();
    assert.equal((await db.query("SELECT status FROM vps WHERE id = $1", [v.id])).rows[0].status, "setup");
    assert.equal(sent.filter((m) => m.includes("New Lagos VPS order") && m.includes(v.name)).length, 1);
    assert.ok((await db.query("SELECT 1 FROM notifications WHERE dedupe_key = $1", [`vps_setup:${v.id}`])).rows.length);
    let mine = (await me("GET", "/api/account/vps")).json().servers[0];
    assert.equal(mine.status, "setup");
    assert.equal(mine.manual, true);
    assert.equal(mine.ip, null);

    // Admin sees it waiting and sets it up.
    const list = (await staff("GET", "/api/vps")).json().list;
    assert.equal(list[0].id, v.id, "waiting servers come first");
    assert.equal(list[0].customer, "lagos1@example.com");
    assert.equal((await staff("POST", `/api/vps/${v.id}/fulfil`, { ip: "169.255.57.45" })).statusCode, 400, "password needed the first time");
    assert.equal((await staff("POST", `/api/vps/${v.id}/fulfil`, { ip: "not-an-ip", password: "x" })).statusCode, 400);
    const r = await staff("POST", `/api/vps/${v.id}/fulfil`, { ip: "169.255.57.45", user: "", password: "Supplier-Pass-1", supplierRef: "CT-1001" });
    assert.equal(r.statusCode, 200, r.body);
    const paidBefore = new Date(v.paid_until);
    [v] = (await db.query("SELECT * FROM vps WHERE id = $1", [v.id])).rows;
    assert.equal(v.status, "running");
    assert.equal(v.ipv4, "169.255.57.45");
    assert.equal(v.supplier_ref, "CT-1001");
    assert.ok(new Date(v.paid_until) >= paidBefore);
    assert.ok(Math.abs(new Date(v.supplier_renews_at) - Date.now() - 30 * 86400e3) < 3 * 86400e3, "supplier renews about a month from now");
    assert.equal((await db.query("SELECT status FROM order_items WHERE id = $1", [v.order_item_id])).rows[0].status, "done");
    const ready = (await db.query("SELECT body FROM notifications WHERE dedupe_key = $1", [`vps_ready:${v.id}`])).rows[0];
    assert.match(ready.body, /169\.255\.57\.45/);
    assert.ok(!ready.body.includes("Supplier-Pass-1"), "the password isn't emailed");
    mine = (await me("GET", "/api/account/vps")).json().servers[0];
    assert.equal(mine.ip, "169.255.57.45");
    assert.equal(mine.user, "root");
    assert.equal((await me("POST", `/api/account/vps/${v.id}/password`)).json().password, "Supplier-Pass-1");
    // No power buttons for Lagos servers (there's no supplier API).
    assert.match((await me("POST", `/api/account/vps/${v.id}/reboot`)).json().error, /sudo reboot/);
    assert.equal((await staff("POST", `/api/vps/${v.id}/actions/reboot`, {})).statusCode, 409);

    // Correcting details later keeps the password and doesn't email again.
    assert.equal((await staff("POST", `/api/vps/${v.id}/fulfil`, { ip: "169.255.57.46", user: "ubuntu" })).statusCode, 200);
    assert.equal((await me("POST", `/api/account/vps/${v.id}/password`)).json().password, "Supplier-Pass-1");
    assert.equal((await me("GET", "/api/account/vps")).json().servers[0].user, "ubuntu");

    // The supplier will charge us in 5 days but the customer has only paid for 4: warn once, then again 2 days before.
    await db.query("UPDATE vps SET supplier_renews_at = now() + interval '5 days', paid_until = now() + interval '4 days' WHERE id = $1", [v.id]);
    sent.length = 0;
    await admin.ctx.vpsSales.tick();
    await admin.ctx.vpsSales.tick();
    assert.equal(sent.filter((m) => m.includes("Heads up") && m.includes(v.name)).length, 1);
    assert.ok((await db.query("SELECT 1 FROM notifications WHERE dedupe_key = $1", [`vps_renewal:${v.id}:${new Date((await db.query("SELECT paid_until FROM vps WHERE id = $1", [v.id])).rows[0].paid_until).toISOString()}`])).rows.length, "customer reminded");
    await db.query("UPDATE vps SET supplier_renews_at = supplier_renews_at - interval '4 days' WHERE id = $1", [v.id]);
    await admin.ctx.vpsSales.tick();
    assert.equal(sent.filter((m) => m.includes("Cancel now")).length, 1);

    // Once the customer has paid past the supplier's date, no warning.
    const rn = (await order(me, [{ kind: "vps", renewOf: v.id }])).json();
    await pay(me, rn);
    await db.query("UPDATE vps SET supplier_alerted = NULL WHERE id = $1", [v.id]);
    sent.length = 0;
    await admin.ctx.vpsSales.tick();
    assert.equal(sent.length, 0);

    // The supplier's date passed: it renewed itself, so the date moves on a month.
    await db.query("UPDATE vps SET supplier_renews_at = now() - interval '1 hour' WHERE id = $1", [v.id]);
    await admin.ctx.vpsSales.tick();
    const nextRenew = new Date((await db.query("SELECT supplier_renews_at FROM vps WHERE id = $1", [v.id])).rows[0].supplier_renews_at);
    assert.ok(nextRenew - Date.now() > 25 * 86400e3);

    // Unpaid: switched off here, and the owner is told to switch it off at the supplier; renewing tells them to switch it on.
    await db.query("UPDATE vps SET paid_until = now() - interval '4 days' WHERE id = $1", [v.id]);
    await admin.ctx.automation.tick();
    assert.equal((await db.query("SELECT status FROM vps WHERE id = $1", [v.id])).rows[0].status, "suspended");
    assert.ok(sent.some((m) => m.includes("switch it off in the supplier's panel")));
    await pay(me, (await order(me, [{ kind: "vps", renewOf: v.id }])).json());
    await admin.ctx.vpsSales.tick();
    assert.equal((await db.query("SELECT status FROM vps WHERE id = $1", [v.id])).rows[0].status, "running");
    assert.ok(sent.some((m) => m.includes("switch it back on")));

    // Deleting a Lagos server only takes it off our books (reminding to cancel with the supplier).
    assert.equal((await staff("POST", `/api/vps/${v.id}/actions/delete`, { confirm: "wrong" })).statusCode, 400);
    const del = (await staff("POST", `/api/vps/${v.id}/actions/delete`, { confirm: v.name })).json();
    assert.match(del.note, /supplier/);
    assert.equal((await db.query("SELECT status FROM vps WHERE id = $1", [v.id])).rows[0].status, "deleted");
  } finally {
    admin.ctx.automation.notify = realNotify;
  }
});

test("VPS automatic renewal: from the wallet once per period, a top-up email when short, only the owner switches it", async () => {
  const { db } = admin.ctx;
  const { walletMove } = await import("../src/lib/vtu.js");
  const me = await customer("vpsauto@example.com");
  const { rows: [c] } = await db.query("SELECT id FROM customers WHERE email = 'vpsauto@example.com'");
  await db.query("UPDATE vps_plans SET on_sale = true WHERE id = 'cloud-2'");
  await pay(me, (await order(me, [NEW])).json());
  await admin.ctx.vpsSales.tick();
  let [v] = (await db.query("SELECT * FROM vps WHERE customer_id = $1", [c.id])).rows;
  assert.equal(v.status, "running");

  const other = await customer("vpsauto2@example.com");
  assert.equal((await other("PUT", `/api/account/vps/${v.id}/auto-renew`, { on: true })).statusCode, 404);
  assert.equal((await me("PUT", `/api/account/vps/${v.id}/auto-renew`, { on: true })).json().autoRenew, true);
  assert.equal((await me("GET", "/api/account/vps")).json().servers[0].autoRenew, true);

  // 2 days before the end with an empty wallet: one "top up" email, nothing charged.
  await db.query("UPDATE vps SET paid_until = now() + interval '2 days' WHERE id = $1", [v.id]);
  await admin.ctx.vpsSales.tick();
  await admin.ctx.vpsSales.tick();
  [v] = (await db.query("SELECT * FROM vps WHERE id = $1", [v.id])).rows;
  assert.ok(new Date(v.paid_until) - Date.now() < 3 * 86400e3, "not renewed");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE dedupe_key LIKE $1", [`vps_low_balance:${v.id}:%`])).rows[0].n, 1);

  // After a top-up: one month is paid from the wallet, once.
  await db.tx((t) => walletMove(t, c.id, 5_000_000, "adjust", "test credit"));
  await admin.ctx.vpsSales.tick();
  await admin.ctx.vpsSales.tick();
  [v] = (await db.query("SELECT * FROM vps WHERE id = $1", [v.id])).rows;
  assert.ok(new Date(v.paid_until) - Date.now() > 28 * 86400e3, "renewed a month");
  const { rows: [w] } = await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [c.id]);
  assert.equal(Number(w.balance), 5_000_000 - 1_800_000, "charged once");
  assert.ok((await db.query("SELECT 1 FROM notifications WHERE dedupe_key LIKE $1", [`vps_auto_renewed:${v.id}:%`])).rows.length);

  // Switched off: no charge.
  assert.equal((await me("PUT", `/api/account/vps/${v.id}/auto-renew`, { on: false })).statusCode, 200);
  await db.query("UPDATE vps SET paid_until = now() + interval '1 day' WHERE id = $1", [v.id]);
  await admin.ctx.vpsSales.tick();
  assert.equal(Number((await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [c.id])).rows[0].balance), 3_200_000);
  await db.query("UPDATE vps_plans SET on_sale = false WHERE id = 'cloud-2'");
});
