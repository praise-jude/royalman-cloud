// Website marketplace: customers sell websites to each other and we hold the money in between (escrow).
//   list (staff check it) → offer / buy now → seller accepts → buyer pays through Korapay (money HELD, not in anyone's
//   wallet) → seller hands over and marks it delivered → buyer confirms, or INSPECT_DAYS pass with no complaint →
//   the price less our fee goes to the seller's wallet (withdrawable, like payment-link money).
//   Either side can open a dispute while the money is held; staff then release it to the seller or refund the buyer's
//   wallet (also withdrawable). Off until the owner switches it on (settings.site_market).
import crypto from "node:crypto";
import { creditWallet } from "./wallet.js";
import { notifier } from "./virtual-accounts.js";
import { ngn } from "./payment-links.js";

export const MARKET_DEFAULTS = { on_sale: false, fee_pct: 5, fee_min_kobo: 500000, min_price_kobo: 1000000, max_price_kobo: 5_000_000_000, inspect_days: 3 };
export async function marketSettings(db) {
  return { ...MARKET_DEFAULTS, ...((await db.query("SELECT value FROM settings WHERE key = 'site_market'")).rows[0]?.value ?? {}) };
}
// Every listing column except the picture's bytes (served on their own by /api/public/market/:slug/image).
export const LCOLS = (a = "") => ["id", "customer_id", "slug", "title", "url", "category", "summary", "description", "price", "monthly_revenue", "monthly_visitors", "includes", "tech",
  "accepts_offers", "status", "review_note", "created_at", "updated_at", "image_at"].map((c) => `${a}${c}`).join(", ");
export const CATEGORIES = ["Online shop", "Blog / content", "Business website", "SaaS / web app", "Betting / gaming", "Fintech / payments", "Education", "Directory / classifieds", "Other"];
export const INCLUDES = ["domain", "code", "hosting", "content", "social", "app", "customers"];
const bad = (msg, code = 400) => Object.assign(new Error(msg), { statusCode: code });
// Our fee comes off the seller's side, in whole naira.
export const marketFee = (amount, s) => Math.min(amount, Math.max(Number(s.fee_min_kobo), Math.ceil((amount * Number(s.fee_pct)) / 100 / 100) * 100));
export const newListingSlug = (title) => `${String(title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "site"}-${crypto.randomBytes(3).toString("hex")}`;

const listingOf = async (db, id) => (await db.query(`SELECT ${LCOLS()} FROM site_listings WHERE id = $1`, [id])).rows[0];
const who = async (db, id) => (await db.query("SELECT id, name, email FROM customers WHERE id = $1", [id])).rows[0];

// ---------- offers ----------
export async function makeOffer(ctx, buyer, listingId, { amount, message, buyNow }) {
  const { db } = ctx;
  const s = await marketSettings(db);
  if (!s.on_sale) throw bad("the marketplace isn't open", 503);
  if (!buyer.email_verified_at) throw bad("confirm your account email first", 403);
  const l = await listingOf(db, listingId);
  if (!l || l.status !== "live") throw bad("this website isn't for sale right now", 404);
  if (l.customer_id === buyer.id) throw bad("that's your own listing", 400);
  const a = buyNow ? Number(l.price) : Number(amount);
  if (!buyNow && !l.accepts_offers) throw bad("the seller only sells at the asking price — use Buy now", 400);
  if (!Number.isInteger(a) || a % 100 !== 0 || a < Number(s.min_price_kobo)) throw bad(`offers start at ${ngn(s.min_price_kobo)} (whole naira)`);
  if (a > Number(l.price) || a > Number(s.max_price_kobo)) throw bad("an offer can't be more than the asking price");
  const { rows: [open] } = await db.query("SELECT count(*)::int AS n FROM site_offers WHERE listing_id = $1 AND buyer_id = $2 AND status IN ('open', 'accepted')", [l.id, buyer.id]);
  if (open.n) throw bad("you already have an offer on this website — wait for the seller, or withdraw it first", 409);
  const status = buyNow ? "accepted" : "open";
  const { rows: [o] } = await db.query("INSERT INTO site_offers (listing_id, buyer_id, amount, message, status, decided_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
    [l.id, buyer.id, a, message || null, status, buyNow ? new Date() : null]);
  await notifier(ctx)(l.customer_id, "market", buyNow ? `${buyer.name} wants to buy "${l.title}" at your price` : `New offer of ${ngn(a)} for "${l.title}"`,
    buyNow ? `${buyer.name} chose Buy now at ${ngn(a)}. When they pay, we hold the money and tell you to hand the website over.`
      : `${buyer.name} offers ${ngn(a)} for "${l.title}" (you ask ${ngn(l.price)}).${message ? ` Their message: "${message}".` : ""} Accept or decline in Account → Marketplace.`, `market-offer:${o.id}`);
  return o;
}

export async function decideOffer(ctx, seller, offerId, accept) {
  const { db } = ctx;
  const { rows: [o] } = await db.query(`UPDATE site_offers o SET status = $3, decided_at = now() FROM site_listings l
    WHERE o.id = $1 AND o.listing_id = l.id AND l.customer_id = $2 AND o.status = 'open' AND l.status = 'live' RETURNING o.*, l.title`, [offerId, seller.id, accept ? "accepted" : "declined"]);
  if (!o) throw bad("that offer isn't waiting any more", 409);
  await notifier(ctx)(o.buyer_id, "market", accept ? `Offer accepted: "${o.title}" for ${ngn(o.amount)}` : `Offer declined: "${o.title}"`,
    accept ? `The seller accepted your ${ngn(o.amount)} offer. Pay in Account → Marketplace — we hold the money until you confirm you have the website.`
      : `The seller declined your ${ngn(o.amount)} offer for "${o.title}". You can make another one.`, `market-offer:${o.id}:${o.status}`);
  return o;
}

// ---------- paying (money held) ----------
export async function startDeal(ctx, buyer, offerId, callbackUrl) {
  const { db } = ctx;
  const s = await marketSettings(db);
  if (!s.on_sale) throw bad("the marketplace isn't open", 503);
  const { rows: [o] } = await db.query("SELECT o.*, l.customer_id AS seller_id, l.status AS lstatus, l.title FROM site_offers o JOIN site_listings l ON l.id = o.listing_id WHERE o.id = $1 AND o.buyer_id = $2", [offerId, buyer.id]);
  if (!o || o.status !== "accepted") throw bad("this offer isn't ready to pay", 409);
  if (o.lstatus !== "live") throw bad("someone else is already buying this website", 409);
  if (!ctx.payments) throw bad("payments are unavailable right now", 503);
  await db.query("UPDATE site_deals SET status = 'cancelled' WHERE offer_id = $1 AND status = 'awaiting_payment'", [o.id]);
  const reference = `sm-${crypto.randomBytes(9).toString("hex")}`;
  await db.query("INSERT INTO site_deals (listing_id, offer_id, buyer_id, seller_id, amount, fee, reference) VALUES ($1,$2,$3,$4,$5,$6,$7)",
    [o.listing_id, o.id, buyer.id, o.seller_id, o.amount, marketFee(Number(o.amount), s), reference]);
  const r = await ctx.payments.initialize({ email: buyer.email, amount: Number(o.amount), reference, callbackUrl: `${callbackUrl}${callbackUrl.includes("?") ? "&" : "?"}reference=${reference}`, metadata: { kind: "site_market" } });
  return { reference, checkoutUrl: r.authorizationUrl, amount: Number(o.amount) };
}

// Korapay says it's paid (we ask; a redirect proves nothing): hold it and take the site off sale. If another buyer
// paid first (rare race), this payment is refunded to the buyer's wallet at once.
export async function confirmDealPayment(ctx, reference) {
  const { db } = ctx;
  const { rows: [d] } = await db.query("SELECT d.*, l.title FROM site_deals d JOIN site_listings l ON l.id = d.listing_id WHERE d.reference = $1", [reference]);
  if (!d) return null;
  if (!["awaiting_payment", "cancelled"].includes(d.status)) return d;
  const v = await ctx.payments.verify(reference);
  if (!v.paid) return d;
  if (Number(v.amount) !== Number(d.amount) || (v.currency && v.currency !== "NGN")) { ctx.log?.warn?.({ reference, want: d.amount, got: v.amount }, "marketplace amount mismatch"); return d; }
  const notify = notifier(ctx);
  let held = null;
  try {
    held = await db.tx(async (t) => {
      // the website first: only one paid sale per website (another buyer may have paid a moment earlier)
      const { rows: [l] } = await t.query("UPDATE site_listings SET status = 'under_offer', updated_at = now() WHERE id = $1 AND status = 'live' RETURNING id", [d.listing_id]);
      if (!l) throw Object.assign(new Error("taken"), { taken: true });
      const { rows: [x] } = await t.query("UPDATE site_deals SET status = 'paid', paid_at = now() WHERE id = $1 AND status IN ('awaiting_payment', 'cancelled') RETURNING *", [d.id]);
      if (!x) throw Object.assign(new Error("already handled"), { handled: true });
      await t.query("UPDATE site_offers SET status = 'closed' WHERE listing_id = $1 AND id <> $2 AND status IN ('open', 'accepted')", [d.listing_id, d.offer_id]);
      return x;
    });
  } catch (e) {
    if (e.handled) return (await db.query("SELECT * FROM site_deals WHERE id = $1", [d.id])).rows[0];
    if (!e.taken) throw e;
    await creditWallet(db, d.buyer_id, Number(d.amount), `Refund: "${d.title}" was sold to someone else before your payment arrived`, { transferRef: `sitedeal-refund:${d.id}`, kind: "refund" });
    const { rows: [x] } = await db.query("UPDATE site_deals SET status = 'refunded', resolution = 'sold to another buyer first' WHERE id = $1 RETURNING *", [d.id]);
    await notify(d.buyer_id, "market", `Refunded: "${d.title}" was already sold`, `Another buyer paid first, so your ${ngn(d.amount)} is back in your wallet. You can withdraw it to your bank.`, `market-deal:${d.id}:taken`);
    return x;
  }
  if (!held) return (await db.query("SELECT * FROM site_deals WHERE id = $1", [d.id])).rows[0];
  const b = await who(db, d.buyer_id);
  await notify(d.seller_id, "market", `Paid: hand over "${d.title}" now`, `${b.name} paid ${ngn(d.amount)} and we're holding it. Hand the website over (domain, code, hosting, logins — whatever your listing promised), then press "I've handed it over" in Account → Marketplace. The buyer's email: ${b.email}. You get ${ngn(Number(d.amount) - Number(d.fee))} when they confirm.`, `market-deal:${d.id}:paid`);
  await notify(d.buyer_id, "market", `Payment held: "${d.title}"`, `We're holding your ${ngn(d.amount)}. The seller has been told to hand the website over. Only confirm in Account → Marketplace once you have everything; if something's wrong, open a dispute and we'll step in.`, `market-deal:${d.id}:held`);
  await db.query("INSERT INTO notifications (kind, subject, body, channel) VALUES ('market', $1, $2, 'staff')", [`Marketplace sale paid: ${ngn(d.amount)} held`, `"${d.title}" — ${b.email} paid ${ngn(d.amount)}. Money is held until the buyer confirms.`]);
  return held;
}

export async function markDelivered(ctx, seller, dealId, note) {
  const { rows: [d] } = await ctx.db.query("UPDATE site_deals SET status = 'delivered', delivered_at = now(), delivery_note = $3 WHERE id = $1 AND seller_id = $2 AND status = 'paid' RETURNING *", [dealId, seller.id, note || null]);
  if (!d) throw bad("this sale isn't waiting for handover", 409);
  const s = await marketSettings(ctx.db);
  const l = await listingOf(ctx.db, d.listing_id);
  await notifier(ctx)(d.buyer_id, "market", `Handed over: check "${l.title}" now`, `The seller says they've handed the website over${note ? `: "${note}"` : ""}. Check you have everything, then confirm in Account → Marketplace. If you don't confirm or open a dispute within ${s.inspect_days} days, the money goes to the seller.`, `market-deal:${d.id}:delivered`);
  return d;
}

// Money to the seller (buyer confirmed, the inspection days passed, or staff decided).
export async function releaseDeal(ctx, d, why) {
  const { db } = ctx;
  const net = Number(d.amount) - Number(d.fee);
  const l = await listingOf(db, d.listing_id);
  const done = await db.tx(async (t) => {
    const { rows: [x] } = await t.query("UPDATE site_deals SET status = 'completed', completed_at = now(), resolution = COALESCE(resolution, $2) WHERE id = $1 AND status IN ('paid', 'delivered', 'disputed') RETURNING *", [d.id, why]);
    if (!x) return null;
    await t.query("UPDATE site_listings SET status = 'sold', updated_at = now() WHERE id = $1", [d.listing_id]);
    return x;
  });
  if (!done) throw bad("this sale isn't holding money any more", 409);
  await creditWallet(db, d.seller_id, net, `Website sold: "${l.title}" for ${ngn(d.amount)} (fee ${ngn(d.fee)})`, { transferRef: `sitedeal:${d.id}`, kind: "credit" });
  await notifier(ctx)(d.seller_id, "market", `${ngn(net)} received — "${l.title}" sold`, `The sale is complete (${why}). After the ${ngn(d.fee)} fee, ${ngn(net)} is in your wallet; you can withdraw it to your bank.`, `market-deal:${d.id}:released`);
  await notifier(ctx)(d.buyer_id, "market", `Sale complete: "${l.title}" is yours`, `The sale is complete and the seller has been paid. Enjoy your new website!`, `market-deal:${d.id}:done`);
  return done;
}

export async function refundDeal(ctx, d, why) {
  const { db } = ctx;
  const l = await listingOf(db, d.listing_id);
  const done = await db.tx(async (t) => {
    const { rows: [x] } = await t.query("UPDATE site_deals SET status = 'refunded', resolution = $2 WHERE id = $1 AND status IN ('paid', 'delivered', 'disputed') RETURNING *", [d.id, why]);
    if (!x) return null;
    await t.query("UPDATE site_listings SET status = 'hidden', updated_at = now() WHERE id = $1 AND status = 'under_offer'", [d.listing_id]);
    return x;
  });
  if (!done) throw bad("this sale isn't holding money any more", 409);
  await creditWallet(db, d.buyer_id, Number(d.amount), `Refund: "${l.title}" — ${why}`, { transferRef: `sitedeal-refund:${d.id}`, kind: "refund" });
  await notifier(ctx)(d.buyer_id, "market", `Refunded ${ngn(d.amount)} — "${l.title}"`, `We've refunded your ${ngn(d.amount)} to your wallet (${why}). You can withdraw it to your bank.`, `market-deal:${d.id}:refunded`);
  await notifier(ctx)(d.seller_id, "market", `Sale cancelled — "${l.title}"`, `The buyer was refunded (${why}). Your listing is hidden; you can put it back on sale from Account → Marketplace.`, `market-deal:${d.id}:refunded-seller`);
  return done;
}

export async function confirmReceived(ctx, buyer, dealId) {
  const { rows: [d] } = await ctx.db.query("SELECT * FROM site_deals WHERE id = $1 AND buyer_id = $2 AND status IN ('paid', 'delivered')", [dealId, buyer.id]);
  if (!d) throw bad("this sale isn't waiting for you", 409);
  return releaseDeal(ctx, d, "the buyer confirmed they have the website");
}

export async function openDispute(ctx, person, dealId, reason) {
  const { db } = ctx;
  const { rows: [d] } = await db.query(`UPDATE site_deals SET status = 'disputed', dispute_reason = $3, dispute_by = CASE WHEN buyer_id = $2 THEN 'buyer' ELSE 'seller' END
    WHERE id = $1 AND (buyer_id = $2 OR seller_id = $2) AND status IN ('paid', 'delivered') RETURNING *`, [dealId, person.id, reason]);
  if (!d) throw bad("this sale can't be disputed now", 409);
  const l = await listingOf(db, d.listing_id);
  const other = d.dispute_by === "buyer" ? d.seller_id : d.buyer_id;
  await notifier(ctx)(other, "market", `Dispute opened — "${l.title}"`, `The ${d.dispute_by} opened a dispute: "${reason}". The money stays held while our team looks at it; reply to this email with anything that helps.`, `market-deal:${d.id}:dispute`);
  await db.query("INSERT INTO notifications (kind, subject, body, channel) VALUES ('market', $1, $2, 'staff')", [`Marketplace dispute: "${l.title}" (${ngn(d.amount)})`, `The ${d.dispute_by} says: "${reason}". Decide in Admin → API services → Website marketplace: release to the seller or refund the buyer.`]);
  return d;
}

// Worker: check payments buyers didn't come back from, release sales the buyer didn't confirm or dispute in time,
// and drop unpaid checkouts after a day.
export function createMarketWorker(ctx) {
  let last = 0;
  return async () => {
    if (!ctx.payments || Date.now() - last < (ctx.cfg.env === "test" ? 0 : 120_000)) return [];
    last = Date.now();
    const { db } = ctx;
    const { rows } = await db.query("SELECT reference FROM site_deals WHERE status = 'awaiting_payment' AND created_at > now() - interval '24 hours' ORDER BY created_at DESC LIMIT 30");
    for (const r of rows) await confirmDealPayment(ctx, r.reference).catch((e) => ctx.log?.warn?.({ err: e.message }, "marketplace payment check"));
    await db.query("UPDATE site_deals SET status = 'cancelled' WHERE status = 'awaiting_payment' AND created_at < now() - interval '24 hours'");
    const s = await marketSettings(db);
    const { rows: due } = await db.query("SELECT * FROM site_deals WHERE status = 'delivered' AND delivered_at < now() - make_interval(days => $1::int)", [Number(s.inspect_days)]);
    for (const d of due) await releaseDeal(ctx, d, `${s.inspect_days} days passed with no complaint from the buyer`).catch((e) => ctx.log?.warn?.({ err: e.message }, "marketplace release"));
    return [];
  };
}
