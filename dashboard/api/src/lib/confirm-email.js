// A new "confirm your email" link for a customer whose email isn't confirmed yet: the same email and 48-hour link as at
// sign-up. Used by the customer's own "Send me a new link" button and by staff (one customer, or everyone unconfirmed).
// Nobody is sent more than one link an hour, so a button pressed many times doesn't fill their inbox.
import { randomToken, sha256 } from "./crypto.js";

export const RESEND_GAP_MINUTES = 60;

// Returns "sent", "confirmed" (nothing to do), "recent" (a link went out within the last hour), "closed" or "missing".
export async function sendConfirmationLink(ctx, customerId) {
  const { db, cfg, billing } = ctx;
  const { rows: [c] } = await db.query("SELECT id, name, status, email_verified_at FROM customers WHERE id = $1", [customerId]).catch(() => ({ rows: [] }));
  if (!c) return "missing";
  if (c.email_verified_at) return "confirmed";
  if (c.status && c.status !== "active") return "closed";
  const { rows: [recent] } = await db.query(
    `SELECT 1 FROM notifications WHERE customer_id = $1 AND kind = 'verify_email' AND created_at > now() - make_interval(mins => $2) LIMIT 1`, [c.id, RESEND_GAP_MINUTES]);
  if (recent) return "recent";
  const t = randomToken();
  await db.query("INSERT INTO customer_tokens (customer_id, kind, token_hash, expires_at) VALUES ($1, 'verify_email', $2, now() + interval '48 hours')", [c.id, sha256(t)]);
  await billing.notify(c.id, "verify_email", "Confirm your email for Royalman Cloud",
    `Hello ${c.name}, please confirm your email address to finish setting up your Royalman Cloud account: ${cfg.portalUrl}/verify-email?token=${t}\n\nThe link works for 48 hours. If you didn't create this account, you can ignore this email.`,
    `verify:${c.id}:${Date.now()}`);
  return "sent";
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
