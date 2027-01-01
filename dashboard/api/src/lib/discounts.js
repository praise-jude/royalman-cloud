// Discount codes (e.g. FIRST10 in an ad). Checked when the order is created; the discount is taken off each
// eligible line, never below that line's wholesale cost, and never off wallet top-ups (that's just money).
import { welcomeOffer } from "./welcome-offer.js";
const bad = (msg, code = 400) => Object.assign(new Error(msg), { statusCode: code });
const NOT_DISCOUNTED = new Set(["wallet_topup"]);

export const normalizeCode = (c) => String(c ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");

// Returns the usable code row, or throws a message the customer can act on.
export async function findDiscount(db, customerId, raw) {
  const code = normalizeCode(raw);
  if (!code) throw bad("enter a discount code");
  const { rows: [d] } = await db.query("SELECT * FROM discount_codes WHERE code = $1", [code]);
  if (!d || !d.active) throw bad(`the code ${code} isn't valid`);
  if (d.expires_at && new Date(d.expires_at) < new Date()) throw bad(`the code ${code} has expired`);
  if (d.max_uses !== null && d.uses >= d.max_uses) throw bad(`the code ${code} has been fully used`);
  if (d.first_order_only && customerId) {
    const { rows: [p] } = await db.query("SELECT 1 FROM orders WHERE customer_id = $1 AND paid_at IS NOT NULL LIMIT 1", [customerId]);
    if (p) throw bad(`the code ${code} is for first orders only`);
  }
  // The welcome offer's code takes at most its ceiling off (lib/welcome-offer.js).
  const o = await welcomeOffer(db);
  d.max_off = o.code === d.code && o.maxKobo > 0 ? o.maxKobo : null;
  return d;
}

// Mutates lines' amounts; returns the total taken off. `cap` (kobo) is the most taken off the whole order.
export function applyDiscount(lines, percent, cap = Infinity) {
  let off = 0;
  for (const l of lines) {
    if (NOT_DISCOUNTED.has(l.kind) || !(l.amount > 0)) continue;
    const floor = Number(l.wholesale || 0);
    const want = Math.min(l.amount - Math.round(l.amount * (100 - percent) / 100), Math.max(0, cap - off));
    const next = Math.max(floor, l.amount - want);
    if (next < l.amount) { off += l.amount - next; l.amount = next; }
  }
  return off;
}
