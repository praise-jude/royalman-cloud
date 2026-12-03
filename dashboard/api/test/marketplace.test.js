import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { createMarketWorker } from "../src/lib/marketplace.js";
import { withdrawable } from "../src/lib/payment-links.js";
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

async function customer(email, name) {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email, password: "correct-horse-battery", name, acceptTerms: true } });
  assert.equal(r.statusCode, 201, r.body);
  await admin.ctx.db.query("UPDATE customers SET email_verified_at = now() WHERE email = $1", [email]);
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  const { rows: [c] } = await admin.ctx.db.query("SELECT id FROM customers WHERE email = $1", [email]);
  return { id: c.id, me: (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } }) };
}
const bal = async (id) => Number((await admin.ctx.db.query("SELECT balance FROM wallets WHERE customer_id = $1", [id])).rows[0]?.balance ?? 0);
const pub = (url) => portal.inject({ method: "GET", url });
const SETTINGS = { on_sale: true, fee_pct: 5, fee_min_kobo: 500000, min_price_kobo: 1000000, max_price_kobo: 5_000_000_000, inspect_days: 3 };
const listing = (title, priceNaira, extra = {}) => ({ title, url: "https://example.com.ng", category: "Online shop", summary: "A working online shop with customers",
  description: "Selling because I am moving on to a new project. Includes the domain, all the code and the product photos.", priceNaira, includes: ["domain", "code", "content"], ...extra });

async function approved(seller, title, priceNaira, extra) {
  const r = await seller.me("POST", "/api/account/market/listings", listing(title, priceNaira, extra));
  assert.equal(r.statusCode, 201, r.body);
  assert.equal((await staff("POST", `/api/market/listings/${r.json().id}/review`, { approve: true })).statusCode, 200);
  return r.json();
}
async function payFor(buyer, offerId) {
  const r = await buyer.me("POST", `/api/account/market/offers/${offerId}/pay`);
  assert.equal(r.statusCode, 200, r.body);
  assert.match(r.json().checkoutUrl, /checkout\/simulated/);
  return r.json().reference;
}
const status = async (buyer, ref) => (await buyer.me("GET", `/api/account/market/payment/${ref}`)).json().status;

test("website marketplace: listed after a check; offer accepted; money held until the buyer confirms; seller paid less the fee, withdrawable", async () => {
  const { db, payments } = admin.ctx;
  const seller = await customer("shop-seller@example.com", "Chidi Okafor");
  const buyer = await customer("shop-buyer@example.com", "Funke Bello");
  assert.equal((await seller.me("POST", "/api/account/market/listings", listing("Lagos Shoe Shop", 500000))).statusCode, 503, "off until switched on");
  assert.equal((await staff("POST", "/api/customer-apis/settings/site_market", SETTINGS)).statusCode, 200);
  assert.equal((await staff("POST", "/api/customer-apis/settings/site_market", { ...SETTINGS, fee_pct: 1 })).statusCode, 400, "never below Korapay's fee");

  assert.equal((await seller.me("POST", "/api/account/market/listings", listing("Too cheap", 5000))).statusCode, 400);
  const made = (await seller.me("POST", "/api/account/market/listings", listing("Lagos Shoe Shop", 500000))).json();
  assert.equal(made.status, "review");
  assert.equal((await pub("/api/public/market")).json().listings.length, 0, "not shown before the check");
  assert.equal((await pub(`/api/public/market/${made.slug}`)).statusCode, 404);
  assert.equal((await staff("POST", `/api/market/listings/${made.id}/review`, { approve: true })).statusCode, 200);
  const page = (await pub(`/api/public/market/${made.slug}`)).json();
  assert.deepEqual({ title: page.title, price: page.price, seller: page.seller }, { title: "Lagos Shoe Shop", price: 50_000_000, seller: "Chidi" });
  assert.equal(page.email, undefined, "no contact details on the public page");

  assert.equal((await seller.me("POST", "/api/account/market/offers", { listingId: page.id, amountNaira: 400000 })).statusCode, 400, "not on your own listing");
  assert.equal((await buyer.me("POST", "/api/account/market/offers", { listingId: page.id, amountNaira: 600000 })).statusCode, 400, "not above the asking price");
  const offer = (await buyer.me("POST", "/api/account/market/offers", { listingId: page.id, amountNaira: 400000, message: "Can you include the Instagram page?" })).json();
  assert.equal(offer.status, "open");
  assert.equal((await buyer.me("POST", `/api/account/market/offers/${offer.id}/pay`)).statusCode, 409, "can't pay before the seller accepts");
  assert.equal((await buyer.me("POST", `/api/account/market/offers/${offer.id}/accept`)).statusCode, 409, "only the seller accepts");
  const mine = (await seller.me("GET", "/api/account/market")).json();
  assert.equal(mine.offersReceived[0].buyer, "Funke");
  assert.equal((await seller.me("POST", `/api/account/market/offers/${offer.id}/accept`)).statusCode, 200);

  const ref = await payFor(buyer, offer.id);
  assert.equal(await status(buyer, ref), "awaiting_payment");
  let deal = (await seller.me("GET", "/api/account/market")).json().deals;
  assert.equal(deal.length, 0, "seller doesn't see an unpaid checkout");
  payments.markPaid(ref, 40_000_000);
  assert.equal(await status(buyer, ref), "paid");
  assert.equal(await status(buyer, ref), "paid", "checked twice, held once");
  assert.equal(await bal(seller.id), 0, "held — not in the seller's wallet yet");
  assert.equal((await pub(`/api/public/market/${made.slug}`)).json().status, "under_offer");
  deal = (await seller.me("GET", "/api/account/market")).json().deals[0];
  assert.deepEqual({ role: deal.role, status: deal.status, fee: deal.fee, other: deal.other.email }, { role: "seller", status: "paid", fee: 2_000_000, other: "shop-buyer@example.com" });

  assert.equal((await seller.me("POST", `/api/account/market/deals/${deal.id}/confirm`)).statusCode, 409, "the seller can't confirm for the buyer");
  assert.equal((await seller.me("POST", `/api/account/market/deals/${deal.id}/delivered`, { note: "Domain moved to your registrar, code on GitHub" })).statusCode, 200);
  assert.equal((await buyer.me("POST", `/api/account/market/deals/${deal.id}/confirm`)).statusCode, 200);
  assert.equal(await bal(seller.id), 40_000_000 - 2_000_000, "price less 5%");
  assert.equal(await withdrawable(db, seller.id), 38_000_000, "sale money can go to the bank");
  assert.equal((await buyer.me("POST", `/api/account/market/deals/${deal.id}/confirm`)).statusCode, 409, "paid once");
  assert.equal(await bal(seller.id), 38_000_000);
  assert.equal((await pub(`/api/public/market/${made.slug}`)).json().status, "sold");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE customer_id = $1 AND kind = 'market'", [seller.id])).rows[0].n >= 3, true);
});

test("website marketplace: dispute refunded to the buyer's wallet; silent buyer → seller paid after the inspection days; two buyers paying at once", async () => {
  const { db, payments } = admin.ctx;
  await staff("POST", "/api/customer-apis/settings/site_market", SETTINGS);
  const seller = await customer("blog-seller@example.com", "Tunde Ade");
  const buyer = await customer("blog-buyer@example.com", "Amaka Eze");
  const other = await customer("blog-other@example.com", "Musa Bala");

  // dispute → refund
  const a = await approved(seller, "Naija Recipes Blog", 200000, { acceptsOffers: false });
  const aid = (await pub(`/api/public/market/${a.slug}`)).json().id;
  assert.equal((await buyer.me("POST", "/api/account/market/offers", { listingId: aid, amountNaira: 150000 })).statusCode, 400, "fixed price only");
  const buy = (await buyer.me("POST", "/api/account/market/offers", { listingId: aid, buyNow: true })).json();
  assert.equal(buy.status, "accepted");
  const ref = await payFor(buyer, buy.id);
  payments.markPaid(ref, 20_000_000);
  assert.equal(await status(buyer, ref), "paid");
  const d = (await buyer.me("GET", "/api/account/market")).json().deals[0];
  assert.equal((await buyer.me("POST", `/api/account/market/deals/${d.id}/dispute`, { reason: "short" })).statusCode, 400);
  assert.equal((await buyer.me("POST", `/api/account/market/deals/${d.id}/dispute`, { reason: "The seller hasn't answered for a week" })).statusCode, 200);
  assert.equal((await staff("POST", `/api/market/deals/${d.id}/resolve`, { outcome: "refund" })).statusCode, 400, "a reason is needed");
  assert.equal((await staff("POST", `/api/market/deals/${d.id}/resolve`, { outcome: "refund", note: "seller never handed it over" })).statusCode, 200);
  assert.equal(await bal(buyer.id), 20_000_000);
  assert.equal(await withdrawable(db, buyer.id), 20_000_000, "a refund can go back to the bank");
  assert.equal(await bal(seller.id), 0);
  assert.equal((await staff("POST", `/api/market/deals/${d.id}/resolve`, { outcome: "release", note: "again" })).statusCode, 409, "decided once");
  assert.equal((await db.query("SELECT status FROM site_listings WHERE slug = $1", [a.slug])).rows[0].status, "hidden");

  // the buyer goes quiet after the handover → paid after inspect_days
  const b = await approved(seller, "Abuja Jobs Board", 300000);
  const bid = (await pub(`/api/public/market/${b.slug}`)).json().id;
  const o = (await other.me("POST", "/api/account/market/offers", { listingId: bid, buyNow: true })).json();
  const ref2 = await payFor(other, o.id);
  payments.markPaid(ref2, 30_000_000);
  assert.equal(await status(other, ref2), "paid");
  const d2 = (await seller.me("GET", "/api/account/market")).json().deals.find((x) => x.status === "paid");
  await seller.me("POST", `/api/account/market/deals/${d2.id}/delivered`);
  const worker = createMarketWorker(admin.ctx);
  await worker();
  assert.equal(await bal(seller.id), 0, "not before the inspection days");
  await db.query("UPDATE site_deals SET delivered_at = now() - interval '4 days' WHERE id = $1", [d2.id]);
  await worker();
  assert.equal(await bal(seller.id), 30_000_000 - 1_500_000);

  // two buyers pay for the same site: the first gets it, the second is refunded at once
  const c = await approved(seller, "Port Harcourt Hotel Site", 100000);
  const cid = (await pub(`/api/public/market/${c.slug}`)).json().id;
  const o1 = (await buyer.me("POST", "/api/account/market/offers", { listingId: cid, buyNow: true })).json();
  const o2 = (await other.me("POST", "/api/account/market/offers", { listingId: cid, buyNow: true })).json();
  const r1 = await payFor(buyer, o1.id), r2 = await payFor(other, o2.id);
  payments.markPaid(r1, 10_000_000); payments.markPaid(r2, 10_000_000);
  const before2 = await bal(other.id);
  assert.equal(await status(buyer, r1), "paid");
  assert.equal(await status(other, r2), "refunded");
  assert.equal(await bal(other.id), before2 + 10_000_000);
});

test("website marketplace: the owner lists a website from the admin with a picture; it shows at once; edit, hide", async () => {
  await customer("house@example.com", "Royalman Digital");
  const body = listing("Wealthora Bet", 10_000_000, { sellerEmail: "House@Example.com", category: "Betting / gaming", includes: ["domain", "code", "app"] });
  assert.equal((await staff("POST", "/api/market/listings", { ...body, sellerEmail: "nobody@example.com" })).statusCode, 400, "the seller needs an account");
  const r = await staff("POST", "/api/market/listings", body);
  assert.equal(r.statusCode, 201, r.body);
  const { id, slug } = r.json();
  let pubL = (await pub(`/api/public/market/${slug}`)).json();
  assert.equal(pubL.status, "live", "no check needed for the owner's own listing");
  assert.equal(pubL.image, null);

  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
  assert.equal((await staff("POST", `/api/market/listings/${id}/image`, { data: Buffer.from("<svg onload=alert(1)>").toString("base64") })).statusCode, 400, "only real pictures");
  assert.equal((await staff("POST", `/api/market/listings/${id}/image`, { data: `data:image/png;base64,${png.toString("base64")}` })).statusCode, 200);
  pubL = (await pub(`/api/public/market/${slug}`)).json();
  assert.ok(pubL.image.startsWith(`/api/public/market/${slug}/image?v=`), pubL.image);
  const img = await pub(`/api/public/market/${slug}/image`);
  assert.equal(img.statusCode, 200); assert.equal(img.headers["content-type"], "image/png"); assert.equal(img.rawPayload.length, png.length);
  assert.ok((await pub("/api/public/market")).json().listings.some((l) => l.slug === slug && l.image));

  assert.equal((await staff("PATCH", `/api/market/listings/${id}`, { priceNaira: 8_000_000 })).statusCode, 200);
  assert.equal((await pub(`/api/public/market/${slug}`)).json().price, 800_000_000);
  assert.equal((await staff("PATCH", `/api/market/listings/${id}`, { status: "hidden" })).statusCode, 200);
  assert.equal((await pub(`/api/public/market/${slug}`)).statusCode, 404);
  assert.equal((await pub(`/api/public/market/${slug}/image`)).statusCode, 404, "a hidden listing's picture isn't served");
  const adm = (await staff("GET", "/api/market/admin")).json();
  assert.ok(adm.listings.some((l) => l.id === id && l.status === "hidden" && l.seller === "house@example.com"));
});
