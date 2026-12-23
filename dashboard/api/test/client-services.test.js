import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { seedCatalog } from "../src/seed.js";

let admin, portal, cfg, staff, readonly;

before(async () => {
  ({ app: admin, cfg } = await makeApp({ serviceToken: "svc-test-token", portalUrl: "http://portal.test", korapaySecret: "" }));
  await seedCatalog(admin.ctx.db);
  const pctx = await createContext({ ...cfg, service: "portal", portalUrl: "http://portal.test" },
    { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
  staff = await login(admin, "praise@royalman.ng");
  readonly = await login(admin, "ada@royalman.ng");
});
after(async () => { await portal.close(); await admin.close(); });

// No registrant contact on purpose: services don't need one, only domains do.
async function customer(email) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name: "Service Customer", acceptTerms: true } });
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
const details = { business: "Ada's Kitchen", whatsapp: "+234 803 000 0000", notes: "Menu and prices, open 8am–9pm" };

test("services: hidden until switched on; ordered, paid, worked on by staff, seen by the customer", async () => {
  assert.deepEqual((await portal.inject({ method: "GET", url: "/api/public/services" })).json().packages, [], "suggested packages stay off the site until the owner switches them on");
  const me = await customer("svc1@example.com");
  assert.equal((await order(me, [{ kind: "service", packageId: "business-email", domain: "adaskitchen.com", details }])).statusCode, 400);

  const list = (await staff("GET", "/api/client-services")).json();
  const email = list.packages.find((p) => p.id === "business-email");
  assert.equal((await readonly("PUT", "/api/client-services/packages/business-email", { ...email, active: true })).statusCode, 403);
  assert.equal((await staff("PUT", "/api/client-services/packages/business-email", { ...email, active: true, price: 1200000 })).statusCode, 200);
  const pub = (await portal.inject({ method: "GET", url: "/api/public/services" })).json();
  assert.deepEqual(pub.packages.map((p) => [p.id, p.price]), [["business-email", 1200000]]);

  assert.match((await order(me, [{ kind: "service", packageId: "business-email", details }])).json().error, /needs a domain/);
  assert.match((await order(me, [{ kind: "service", packageId: "business-email", domain: "adaskitchen.com", details: { business: "Ada" } }])).json().error, /WhatsApp/);
  const r = await order(me, [{ kind: "service", packageId: "business-email", domain: "adaskitchen.com", details }]);
  assert.equal(r.statusCode, 201, r.body);
  const o = r.json();
  assert.equal(o.total, 1200000, "the server prices the service, not the browser");
  await pay(me, o);

  const open = (await staff("GET", "/api/client-services")).json().requests;
  assert.equal(open.length, 1);
  assert.equal(open[0].status, "new");
  assert.equal(open[0].details.business, "Ada's Kitchen");
  assert.equal(open[0].order_number, o.number);
  assert.equal((await staff("GET", "/api/nav")).json().client_services, 1);
  assert.equal((await admin.ctx.db.query("SELECT count(*)::int AS n FROM provisioning_jobs")).rows[0].n, 0, "services never go to the registrar worker");

  const id = open[0].id;
  assert.equal((await readonly("PATCH", `/api/client-services/${id}`, { status: "done" })).statusCode, 403);
  assert.equal((await staff("PATCH", `/api/client-services/${id}`, { status: "waiting_customer", customerNote: "Please send your logo on WhatsApp.", internalNote: "Zoho free plan" })).statusCode, 200);
  let mine = (await me("GET", "/api/account/service-requests")).json();
  assert.equal(mine[0].status, "waiting_customer");
  assert.equal(mine[0].customer_note, "Please send your logo on WhatsApp.");
  assert.equal(mine[0].internal_note, undefined, "staff notes never reach the customer");
  const { rows: mail } = await admin.ctx.db.query("SELECT subject, body FROM notifications WHERE kind = 'service_update'");
  assert.match(mail[0].body, /logo/);

  await staff("PATCH", `/api/client-services/${id}`, { status: "done", customerNote: "Your mailboxes are ready — log in at mail.zoho.com." });
  mine = (await me("GET", "/api/account/service-requests")).json();
  assert.equal(mine[0].status, "done");
  assert.equal((await me("GET", `/api/account/orders/${o.id}`)).json().status, "completed");
  assert.equal((await staff("GET", "/api/client-services")).json().requests.length, 0);
  assert.equal((await staff("GET", "/api/client-services?status=closed")).json().requests[0].id, id);
});

test("services: yearly care plan renews the same request; domains and services in one order", async () => {
  const list = (await staff("GET", "/api/client-services")).json();
  const care = list.packages.find((p) => p.id === "care-plan");
  await staff("PUT", "/api/client-services/packages/care-plan", { ...care, active: true });
  const me = await customer("svc2@example.com");
  const other = await customer("svc3@example.com");

  const o = (await order(me, [{ kind: "service", packageId: "care-plan", domain: "shop.com.ng", details }])).json();
  await pay(me, o);
  const [req1] = (await me("GET", "/api/account/service-requests")).json();
  assert.ok(new Date(req1.renews_at) > new Date(Date.now() + 360 * 86400e3));
  assert.equal((await order(other, [{ kind: "service", packageId: "care-plan", renewOf: req1.id }])).statusCode, 400, "can't renew someone else's plan");

  const renew = (await order(me, [{ kind: "service", packageId: "care-plan", renewOf: req1.id }])).json();
  assert.match(renew.items[0].description, /^Renew Yearly care plan/);
  await pay(me, renew);
  const after = (await me("GET", "/api/account/service-requests")).json();
  assert.equal(after.length, 1, "a renewal doesn't open a new job");
  assert.ok(new Date(after[0].renews_at) > new Date(Date.now() + 725 * 86400e3));
  assert.equal((await me("GET", `/api/account/orders/${renew.id}`)).json().status, "completed");

  // A domain in the same order still needs registrant details first.
  const mixed = await order(me, [{ kind: "domain_register", domain: "adasnewshop.com" }, { kind: "service", packageId: "care-plan", domain: "adasnewshop.com", details }]);
  assert.equal(mixed.json().code, "contact_required");
});

test("services: partner links must be https and show on the public page", async () => {
  assert.equal((await staff("PUT", "/api/client-services/partners", [{ name: "Bad", url: "http://example.com" }])).statusCode, 400);
  assert.equal((await staff("PUT", "/api/client-services/partners", [{ name: "Zoho Mail", url: "https://www.zoho.com/mail/", note: "Free business email" }])).statusCode, 200);
  assert.equal((await portal.inject({ method: "GET", url: "/api/public/services" })).json().partners[0].name, "Zoho Mail");
});

test("inbox: the team messages a customer; it shows under their bell and can be marked read", async () => {
  const me = await customer("inbox1@example.com");
  const other = await customer("inbox2@example.com");
  const { rows: [c] } = await admin.ctx.db.query("SELECT id FROM customers WHERE email = 'inbox1@example.com'");
  const before = (await me("GET", "/api/account/notifications")).json().unread; // e.g. the welcome email
  assert.equal((await readonly("POST", `/api/billing/customers/${c.id}/message`, { subject: "Hi", body: "x" })).statusCode, 403);
  assert.equal((await staff("POST", `/api/billing/customers/${c.id}/message`, { subject: "Your logo", body: "Please send your logo on WhatsApp.", email: false })).statusCode, 200);
  await admin.ctx.db.query("INSERT INTO notifications (customer_id, kind, subject, body) VALUES ($1, 'auth_code', 'code', 'EPP-SECRET')", [c.id]);

  const inbox = (await me("GET", "/api/account/notifications")).json();
  assert.equal(inbox.unread, before + 1, "codes stay in email only");
  assert.equal(inbox.items[0].subject, "Your logo");
  assert.equal(inbox.items[0].sender, "Praise Jude");
  assert.ok(!JSON.stringify(inbox).includes("EPP-SECRET"));
  assert.ok(!(await other("GET", "/api/account/notifications")).json().items.some((n) => n.kind === "staff_message"), "customers never see each other's messages");
  await me("POST", "/api/account/notifications/read");
  assert.equal((await me("GET", "/api/account/notifications")).json().unread, 0);
  assert.equal((await staff("GET", `/api/billing/customers/${c.id}/messages`)).json()[0].subject, "Your logo");
});

test("email customers: everyone or news-only, inbox at once, emails paced, one-click unsubscribe", async () => {
  const a = await customer("bc1@example.com");
  await customer("bc2@example.com");
  await admin.ctx.db.query("UPDATE customers SET email_news = false WHERE email = 'bc2@example.com'");
  const realMailer = admin.ctx.mailer;
  const delivered = [];
  admin.ctx.mailer = { configured: true, async deliver(id) { delivered.push(id); await admin.ctx.db.query("UPDATE notifications SET sent_at = now() WHERE id = $1", [id]); } };
  try {
    assert.equal((await readonly("POST", "/api/billing/broadcasts", { subject: "Hello", body: "A message for everyone", audience: "everyone" })).statusCode, 403);
    const info = (await staff("GET", "/api/billing/broadcasts")).json();
    assert.ok(info.audience.everyone > info.audience.news, "opted-out customers are left out of news");

    const r = await staff("POST", "/api/billing/broadcasts", { subject: "New: business email", body: "We now set up business email for you.", audience: "news" });
    assert.equal(r.statusCode, 200, r.body);
    const { rows: got } = await admin.ctx.db.query("SELECT c.email, n.body FROM notifications n JOIN customers c ON c.id = n.customer_id WHERE n.broadcast_id = $1", [r.json().id]);
    assert.ok(got.some((x) => x.email === "bc1@example.com"));
    assert.ok(!got.some((x) => x.email === "bc2@example.com"), "unsubscribed customers don't get news");
    const mine = got.find((x) => x.email === "bc1@example.com");
    assert.match(mine.body, /unsubscribe\?t=[0-9a-f-]{36}/);

    const inbox = (await a("GET", "/api/account/notifications")).json();
    assert.ok(inbox.items.some((n) => n.subject === "New: business email"), "shows under the bell straight away");

    await admin.ctx.broadcasts.tick();
    assert.ok(delivered.length > 0 && delivered.length <= 10, "sent in small batches");

    const token = /unsubscribe\?t=([0-9a-f-]{36})/.exec(mine.body)[1];
    assert.equal((await portal.inject({ method: "POST", url: "/api/public/unsubscribe", payload: { token } })).statusCode, 200);
    assert.equal((await a("GET", "/api/account/me")).json().customer.emailNews, false);
    assert.equal((await a("POST", "/api/account/email-preferences", { news: true })).statusCode, 200);
    assert.equal((await a("GET", "/api/account/me")).json().customer.emailNews, true);
    assert.equal((await portal.inject({ method: "POST", url: "/api/public/unsubscribe", payload: { token: "00000000-0000-4000-8000-000000000000" } })).statusCode, 404);
  } finally { admin.ctx.mailer = realMailer; }
});

test("receipts: paying emails an itemised receipt with the PDF attached; the receipt page and PDF say PAID", async () => {
  const me = await customer("receipt1@example.com");
  const other = await customer("receipt2@example.com");
  const care = (await staff("GET", "/api/client-services")).json().packages.find((p) => p.id === "care-plan");
  await staff("PUT", "/api/client-services/packages/care-plan", { ...care, active: true });
  const realMailers = [admin.ctx.mailer, portal.ctx.mailer];
  const sent = [];
  // The customer site confirms the payment, so its mailer sends the receipt.
  admin.ctx.mailer = portal.ctx.mailer = { configured: true, async deliver(id, opts) { sent.push({ id, opts }); } };
  try {
    const o = (await order(me, [{ kind: "service", packageId: "care-plan", domain: "receipt.com", details }])).json();
    await pay(me, o);
    const { rows: [n] } = await admin.ctx.db.query("SELECT id, subject, body FROM notifications WHERE kind = 'payment_receipt' AND dedupe_key = $1", [`receipt:${o.invoice.id}`]);
    assert.match(n.subject, /^Receipt INV-/);
    assert.match(n.body, /Yearly care plan/);
    assert.match(n.body, /Total paid: ₦/);
    assert.match(n.body, new RegExp(`/account/invoices/${o.invoice.id}`));
    const att = sent.find((s) => s.id === n.id).opts.attachments[0];
    assert.match(att.filename, /^Receipt-INV-\d+\.pdf$/);
    const pdf = Buffer.from(att.content).toString("latin1");
    assert.ok(pdf.startsWith("%PDF") && pdf.includes("(RECEIPT)") && pdf.includes("BN 8040965"));

    const page = (await me("GET", `/api/account/invoices/${o.invoice.id}`)).json();
    assert.equal(page.invoice.status, "paid");
    assert.equal(page.items[0].description.startsWith("Yearly care plan"), true);
    assert.equal((await other("GET", `/api/account/invoices/${o.invoice.id}`)).statusCode, 404, "customers can't open each other's receipts");
    const r = await me("GET", `/api/account/invoices/${o.invoice.id}/pdf?inline=1`);
    assert.equal(r.headers["content-type"], "application/pdf");
    assert.match(r.headers["content-disposition"], /^inline; filename="Receipt-/);
  } finally { [admin.ctx.mailer, portal.ctx.mailer] = realMailers; }
});

test("services: a website package with hosting also opens a monthly hosting account, once", async () => {
  const pkgs = (await staff("GET", "/api/client-services")).json().packages;
  const site = pkgs.find((p) => p.id === "website-starter");
  assert.equal((await staff("PUT", "/api/client-services/packages/website-starter", { ...site, active: true, hosting_plan: "no-such-plan" })).statusCode, 400);
  assert.equal((await staff("PUT", "/api/client-services/packages/website-starter", { ...site, active: true, hosting_plan: "starter" })).statusCode, 200);
  const { hosting_plan, ...withoutPlan } = { ...site, active: true };
  assert.equal((await staff("PUT", "/api/client-services/packages/website-starter", withoutPlan)).statusCode, 200, "saving without the field keeps the plan");
  assert.equal((await admin.ctx.db.query("SELECT hosting_plan FROM service_packages WHERE id = 'website-starter'")).rows[0].hosting_plan, "starter");

  const me = await customer("svc-hosting@example.com");
  const { rows: [c] } = await admin.ctx.db.query("SELECT id FROM customers WHERE email = 'svc-hosting@example.com'");
  const o = (await order(me, [{ kind: "service", packageId: "website-starter", domain: "adaskitchen.ng", details }])).json();
  assert.equal(o.total, Number(site.price), "hosting's first month is included, not added to the bill");
  await pay(me, o);
  await me("POST", "/api/account/payments/verify", { reference: o.invoice.reference }); // a second confirmation changes nothing

  const { rows: svcs } = await admin.ctx.db.query("SELECT plan_id, status, billing_cycle, domain_name FROM hosting_services WHERE customer_id = $1", [c.id]);
  assert.deepEqual(svcs, [{ plan_id: "starter", status: "pending_provisioning", billing_cycle: "monthly", domain_name: "adaskitchen.ng" }]);
  const { rows: [item] } = await admin.ctx.db.query("SELECT i.ref FROM order_items i WHERE i.order_id = $1", [o.id]);
  assert.ok(item.ref.hostingServiceId, "the order line points at the hosting it opened");
  assert.equal((await admin.ctx.db.query("SELECT count(*)::int AS n FROM service_requests WHERE customer_id = $1", [c.id])).rows[0].n, 1, "the team still gets the website job");

  // A package without hosting opens none.
  const other = await customer("svc-nohosting@example.com");
  const email = pkgs.find((p) => p.id === "business-email");
  await staff("PUT", "/api/client-services/packages/business-email", { ...email, active: true });
  await pay(other, (await order(other, [{ kind: "service", packageId: "business-email", domain: "nohost.com", details }])).json());
  assert.equal((await admin.ctx.db.query("SELECT count(*)::int AS n FROM hosting_services s JOIN customers c ON c.id = s.customer_id WHERE c.email = 'svc-nohosting@example.com'")).rows[0].n, 0);
});

test("SSL certificates: off sale until switched on; OV needs CAC number and address; a pasted CSR is checked; details reach the team", async () => {
  assert.ok(!(await portal.inject({ method: "GET", url: "/api/public/services" })).json().packages.some((p) => p.category === "ssl"), "certificates stay hidden until switched on");
  const pkgs = (await staff("GET", "/api/client-services")).json().packages;
  const ov = pkgs.find((p) => p.id === "ssl-ov");
  assert.equal(ov.category, "ssl");
  assert.equal((await staff("PUT", "/api/client-services/packages/ssl-ov", { ...ov, active: true })).statusCode, 200);
  const pub = (await portal.inject({ method: "GET", url: "/api/public/services" })).json().packages.find((p) => p.id === "ssl-ov");
  assert.equal(pub.category, "ssl");

  const me = await customer("ssl1@example.com");
  const base = { business: "Acme Nigeria Ltd", whatsapp: "+234 803 000 0000" };
  assert.match((await order(me, [{ kind: "service", packageId: "ssl-ov", domain: "acme.ng", details: base }])).json().error, /CAC/);
  assert.match((await order(me, [{ kind: "service", packageId: "ssl-ov", domain: "acme.ng", details: { ...base, cac: "RC 123456", address: "1 Marina, Lagos", csr: "hello" } }])).json().error, /CSR/);
  const csr = "-----BEGIN CERTIFICATE REQUEST-----\nMIIBszCCARwCAQAwczELMAkGA1UEBhMCTkcx\n-----END CERTIFICATE REQUEST-----";
  const o = (await order(me, [{ kind: "service", packageId: "ssl-ov", domain: "acme.ng", details: { ...base, cac: "RC 123456", address: "1 Marina, Lagos", csr } }])).json();
  assert.equal(o.total, Number(ov.price));
  await pay(me, o);
  const req = (await staff("GET", "/api/client-services")).json().requests.find((r) => r.package_id === "ssl-ov");
  assert.equal(req.details.cac, "RC 123456");
  assert.equal(req.details.csr, csr);
  assert.ok(req.renews_at, "yearly: a renewal date is set");
});

test("services can be paid from the wallet: CAC registration paid, too little refused, the order still payable by card", async () => {
  const { creditWallet } = await import("../src/lib/wallet.js");
  const list = (await staff("GET", "/api/client-services")).json();
  const cac = list.packages.find((p) => p.id === "cac-business-name");
  assert.equal((await staff("PUT", "/api/client-services/packages/cac-business-name", { ...cac, active: true, price: 3500000 })).statusCode, 200);
  const me = await customer("wallet-cac@example.com");
  const { rows: [c] } = await admin.ctx.db.query("SELECT id FROM customers WHERE email = 'wallet-cac@example.com'");

  // Not enough in the wallet: refused, nothing taken, the invoice stays payable.
  await creditWallet(admin.ctx.db, c.id, 1000000, "transfer received");
  const o1 = (await order(me, [{ kind: "service", packageId: "cac-business-name", details }])).json();
  const low = await me("POST", `/api/account/invoices/${o1.invoice.id}/pay-wallet`, {});
  assert.equal(low.statusCode, 402, low.body);
  assert.match(low.json().error, /not enough in your wallet/);
  assert.equal((await me("GET", "/api/account/wallet")).json().balance, 1000000);
  assert.equal((await me("GET", `/api/account/orders/${o1.id}`)).json().invoice.status, "pending");

  // Enough: paid, the balance goes down by exactly the invoice, the team sees the request, a second try changes nothing.
  await creditWallet(admin.ctx.db, c.id, 3000000, "transfer received");
  const ok = await me("POST", `/api/account/invoices/${o1.invoice.id}/pay-wallet`, {});
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(ok.json().balance, 500000);
  const paid = (await me("GET", `/api/account/orders/${o1.id}`)).json();
  assert.equal(paid.invoice.status, "paid");
  assert.equal((await me("POST", `/api/account/invoices/${o1.invoice.id}/pay-wallet`, {})).statusCode, 409);
  assert.equal((await me("GET", "/api/account/wallet")).json().balance, 500000);
  assert.ok((await staff("GET", "/api/client-services")).json().requests.some((r) => r.package_id === "cac-business-name" || r.packageId === "cac-business-name"), "the CAC request reaches the team");

  // Someone else's invoice, and a wallet top-up, can't be paid from this wallet.
  const other = await customer("wallet-other@example.com");
  assert.equal((await other("POST", `/api/account/invoices/${o1.invoice.id}/pay-wallet`, {})).statusCode, 404);
  const t = await order(me, [{ kind: "wallet_topup", amount: 500000 }]);
  assert.equal(t.statusCode, 201, t.body);
  assert.equal((await me("POST", `/api/account/invoices/${t.json().invoice.id}/pay-wallet`, {})).statusCode, 400);
});

test("owner account: everything free and delivered at once, no money counted; wallet top-ups still cost money", async () => {
  const cac = (await staff("GET", "/api/client-services")).json().packages.find((p) => p.id === "cac-business-name");
  assert.equal((await staff("PUT", "/api/client-services/packages/cac-business-name", { ...cac, active: true, price: 3500000 })).statusCode, 200);
  const me = await customer("owner-free@example.com");
  assert.equal((await me("GET", "/api/account/me")).json().customer.ownerFree, false);
  await admin.ctx.db.query("UPDATE customers SET owner_free = true WHERE email = 'owner-free@example.com'");
  const r = await order(me, [{ kind: "service", packageId: "cac-business-name", details }]);
  assert.equal(r.statusCode, 201, r.body);
  const o = r.json();
  assert.equal(Number(o.total), 0);
  assert.equal(Number(o.invoice.amount_kobo), 0);
  assert.equal(o.invoice.status, "paid");
  assert.ok(["paid", "fulfilling"].includes(o.status), o.status);
  assert.ok((await staff("GET", "/api/client-services")).json().requests.some((x) => (x.customer_email ?? x.email) === "owner-free@example.com" || x.order_id === o.id || x.orderId === o.id), "the request reaches the team");
  const money = (await staff("GET", "/api/money")).json();
  assert.ok(!JSON.stringify(money).includes("owner-free@example.com"), "₦0 orders are not money in");
  // A wallet top-up is real money: it is still charged.
  await admin.ctx.db.query("INSERT INTO wallets (customer_id) SELECT id FROM customers WHERE email = 'owner-free@example.com' ON CONFLICT DO NOTHING");
  const tr = await order(me, [{ kind: "wallet_topup", amount: 500000 }]);
  assert.equal(tr.statusCode, 201, tr.body);
  const t = tr.json();
  assert.ok(Number(t.invoice.amount_kobo) >= 500000);
  assert.equal(t.invoice.status, "pending");
});
