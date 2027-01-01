// The welcome offer: a discount code for a new customer's first order (10% off, at most ₦2,000), named in the third
// new-customer email and shown to visitors who arrive from a tracked post link. Kept in settings 'welcome_offer'
// so the owner can change or stop it; the code itself is an ordinary discount code (first orders only), made
// when the offer is on. The ₦2,000 ceiling is applied in findDiscount (lib/discounts.js) for this code.
export const OFFER_DEFAULT = Object.freeze({ enabled: true, code: "WELCOME10", percent: 10, maxKobo: 200_000, emails: true });

export async function welcomeOffer(db) {
  const v = (await db.query("SELECT value FROM settings WHERE key = 'welcome_offer'")).rows[0]?.value ?? {};
  return { ...OFFER_DEFAULT, ...v };
}

const naira = (kobo) => `₦${(Number(kobo) / 100).toLocaleString("en-NG")}`;
export const offerWords = (o) => `${o.percent}% off your first order${o.maxKobo > 0 ? `, up to ${naira(o.maxKobo)}` : ""}`;

// Makes the code if it doesn't exist yet. An existing code is left as it is (the owner may have changed it in admin).
export async function ensureWelcomeCode(db, o) {
  if (!o.enabled) return;
  await db.query(
    "INSERT INTO discount_codes (code, percent, first_order_only, note) VALUES ($1, $2, true, $3) ON CONFLICT (code) DO NOTHING",
    [o.code, o.percent, `Welcome offer: ${offerWords(o)} (new-customer emails and tracked post links)`]);
}
