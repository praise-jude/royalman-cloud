// A new "confirm your email" link for a customer whose email isn't confirmed yet: the same email and 48-hour link as at
// sign-up. Used by the customer's own "Send me a new link" button and by staff (one customer, or everyone unconfirmed).
// Nobody is sent more than one link an hour, so a button pressed many times doesn't fill their inbox.
import { randomToken, sha256 } from "./crypto.js";

export const RESEND_GAP_MINUTES = 60;

const first = (name) => String(name ?? "").trim().split(/\s+/)[0] || "there";
const naira = (kobo) => "₦" + (Number(kobo) / 100).toLocaleString("en-NG", { maximumFractionDigits: 0 });
const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

// What's waiting in their saved cart (if they haven't ordered since), so the email can say what confirming unlocks.
async function waitingCart(db, customerId) {
  const { rows: [s] } = await db.query(
    `SELECT s.labels, s.estimate_kobo FROM saved_carts s WHERE s.customer_id = $1 AND cardinality(s.labels) > 0
       AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = s.customer_id AND o.created_at > s.updated_at)`, [customerId]).catch(() => ({ rows: [] }));
  return s ?? null;
}

// Returns "sent", "confirmed" (nothing to do), "recent" (a link went out within the last hour), "closed", "missing", or
// "done" (this reminder, named by opts.dedupeKey, was sent before).
export async function sendConfirmationLink(ctx, customerId, opts = {}) {
  const { db, cfg, billing } = ctx;
  const { rows: [c] } = await db.query("SELECT id, name, status, email_verified_at FROM customers WHERE id = $1", [customerId]).catch(() => ({ rows: [] }));
  if (!c) return "missing";
  if (c.email_verified_at) return "confirmed";
  if (c.status && c.status !== "active") return "closed";
  if (opts.dedupeKey) {
    const { rows: [was] } = await db.query("SELECT 1 FROM notifications WHERE dedupe_key = $1", [opts.dedupeKey]);
    if (was) return "done";
  }
  const { rows: [recent] } = await db.query(
    `SELECT 1 FROM notifications WHERE customer_id = $1 AND kind = 'verify_email' AND created_at > now() - make_interval(mins => $2) LIMIT 1`, [c.id, RESEND_GAP_MINUTES]);
  if (recent) return "recent";
  const t = randomToken();
  await db.query("INSERT INTO customer_tokens (customer_id, kind, token_hash, expires_at) VALUES ($1, 'verify_email', $2, now() + interval '48 hours')", [c.id, sha256(t)]);
  const link = `${cfg.portalUrl}/verify-email?token=${t}`;
  const cart = await waitingCart(db, c.id);
  let subject = "Confirm your email for Royalman Cloud", body;
  if (cart) {
    const labels = cart.labels;
    subject = labels.length === 1 ? `Confirm your email to finish getting ${labels[0]}` : "Confirm your email to finish your order";
    body = [
      `Hello ${first(c.name)}, you're one step away. Your cart is saved with your account:`,
      ...labels.slice(0, 8).map((l) => `• ${l}`),
      ...(labels.length > 8 ? [`• and ${labels.length - 8} more`] : []),
      ...(Number(cart.estimate_kobo) > 0 ? [`Estimated total: about ${naira(cart.estimate_kobo)}`] : []),
      "",
      `Confirm your email, then pay for your cart: ${link}`,
      `(The link works for 48 hours. After confirming, your cart is here: ${cfg.portalUrl}/cart)`,
      ...(labels.some((l) => DOMAIN.test(l)) ? ["", "Domain names can be taken by someone else at any time, so it's best not to wait too long."] : []),
      "",
      "Questions or a problem paying? Reply to this email and a real person will help.",
      "If you didn't create this account, you can ignore this email.",
    ].join("\n");
  } else {
    body = `Hello ${c.name}, please confirm your email address to finish setting up your Royalman Cloud account: ${link}\n\nThe link works for 48 hours. If you didn't create this account, you can ignore this email.`;
  }
  await billing.notify(c.id, "verify_email", subject, body, opts.dedupeKey ?? `verify:${c.id}:${Date.now()}`);
  return "sent";
}

// Two automatic reminders for customers who signed up but never confirmed their email (so they get none of the other
// emails: cart reminders and the new-customer emails only go to confirmed addresses): one about a day after signing up,
// one after 4 days, then nothing more. Each names what is waiting in their cart. Skipped if a link, the welcome or a
// message from staff went out in the last 20 hours, and never after 10 days. Returns how many were sent.
export async function sweepUnconfirmed(ctx) {
  const { rows } = await ctx.db.query(
    `SELECT c.id, CASE WHEN c.created_at < now() - interval '4 days' THEN 2 ELSE 1 END AS step FROM customers c
     WHERE c.email_verified_at IS NULL AND (c.status IS NULL OR c.status = 'active') AND NOT COALESCE(c.owner_free, false)
       AND c.created_at < now() - interval '20 hours' AND c.created_at > now() - interval '10 days'
       AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.customer_id = c.id AND n.kind IN ('verify_email', 'welcome', 'staff_message') AND n.created_at > now() - interval '20 hours')
     ORDER BY c.created_at LIMIT 50`);
  let n = 0;
  for (const r of rows) if ((await sendConfirmationLink(ctx, r.id, { dedupeKey: `verify_remind:${r.id}:${r.step}` }).catch(() => "error")) === "sent") n++;
  return n;
}

// Everyone active whose email isn't confirmed. Returns how many were sent a link and how many were skipped.
export async function sendConfirmationLinksToAll(ctx) {
  const { rows } = await ctx.db.query("SELECT id FROM customers WHERE email_verified_at IS NULL AND (status IS NULL OR status = 'active') ORDER BY created_at");
  const out = { sent: 0, recent: 0, other: 0, total: rows.length };
  for (const r of rows) {
    const s = await sendConfirmationLink(ctx, r.id).catch(() => "error");
    if (s === "sent") out.sent++; else if (s === "recent") out.recent++; else out.other++;
  }
  return out;
}
