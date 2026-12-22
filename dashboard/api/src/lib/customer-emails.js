// Friendly automatic emails to customers, beyond receipts and renewals:
//   welcome         once, when they confirm their email address;
//   unpaid order    a reminder 1 hour after an order was left unpaid (also on WhatsApp/Telegram if linked), another
//                   after 1 day and a last one after 3 days (up to a week); none once they've paid another order since;
//   left cart       one reminder 1 hour after a signed-in customer left items in the cart without checking out
//                   (email, Messages and Telegram; at most one every 3 days);
//   review request  once, 7 days after their first paid order, if they haven't reviewed us yet.
// Each goes through billing.notify, whose dedupe key makes sure nobody gets the same email twice, however often this runs.
import { naira } from "./billing.js";

const WHATSAPP = "+234 803 630 5562";
const first = (name) => String(name ?? "").trim().split(/\s+/)[0] || "there";

export async function sendWelcome(ctx, customerId) {
  const { rows: [c] } = await ctx.db.query("SELECT id, name FROM customers WHERE id = $1", [customerId]);
  if (!c) return;
  const url = ctx.cfg.portalUrl || "";
  await ctx.billing.notify(c.id, "welcome", "Welcome to Royalman Cloud", [
    `Hello ${first(c.name)}, welcome to Royalman Cloud. Your email is confirmed and your account is ready.`,
    "",
    "Where most people start:",
    `• Get a domain name for your business: ${url}/domains`,
    `• Have us build your website: ${url}/website-builder`,
    `• Check how your website looks to Google, free: ${url}/seo-scan`,
    `• Keep your website healthy and fixed automatically: ${url}/website-doctor`,
    "",
    `Your account: ${url}/account`,
    `Questions? Reply to this email or WhatsApp ${WHATSAPP}. A real person will answer.`,
  ].join("\n"), `welcome:${c.id}`);
}

// Returns how many emails were queued (the same ones are ignored if they were sent before).
export async function sweepCustomerEmails(ctx) {
  const { db, billing, cfg } = ctx;
  const url = cfg.portalUrl || "";
  let n = 0;

  const { rows: unpaid } = await db.query(
    `SELECT o.id, o.number, o.total, o.customer_id, c.name,
            CASE WHEN o.created_at < now() - interval '72 hours' THEN 2 WHEN o.created_at < now() - interval '24 hours' THEN 1 ELSE 0 END AS stage,
            (SELECT string_agg(oi.description, ', ' ORDER BY oi.description) FROM order_items oi WHERE oi.order_id = o.id) AS items
     FROM orders o JOIN customers c ON c.id = o.customer_id
     WHERE o.status = 'pending_payment' AND c.status = 'active' AND c.email_verified_at IS NOT NULL
       AND o.created_at < now() - interval '1 hour' AND o.created_at > now() - interval '7 days'
       AND EXISTS (SELECT 1 FROM invoices i WHERE i.order_id = o.id AND i.status = 'pending')
       AND NOT EXISTS (SELECT 1 FROM orders p WHERE p.customer_id = o.customer_id AND p.paid_at > o.created_at)
     ORDER BY o.created_at LIMIT 50`);
  for (const o of unpaid) {
    // The first one (after an hour) is its own kind so it also reaches WhatsApp/Telegram for customers who linked them.
    await billing.notify(o.customer_id, o.stage === 0 ? "order_waiting" : "order_unpaid", o.stage === 2 ? `Last reminder: order ${o.number} is still unpaid` : `Your order ${o.number} is waiting for payment`, [
      `Hello ${first(o.name)}, your order ${o.number} (${naira(Number(o.total))}) has not been paid yet.${o.items ? ` It's for: ${o.items}.` : ""}`,
      "",
      `Finish and pay here: ${url}/account/orders/${o.id}`,
      "",
      o.stage < 2 ? "Your items are kept for you, and paying takes about a minute." : "If you no longer need it, you can ignore this email.",
      `If something stopped you, or you want to change the order, reply to this email or WhatsApp ${WHATSAPP}.`,
    ].join("\n"), `order_unpaid:${o.id}:${o.stage}`);
    n++;
  }

  // Left in the cart (never checked out). The cart is on the customer's device and saved with their account.
  const { rows: carts } = await db.query(
    `SELECT s.customer_id, s.labels, s.estimate_kobo, s.updated_at, c.name
     FROM saved_carts s JOIN customers c ON c.id = s.customer_id
     WHERE s.reminded_at IS NULL AND s.updated_at < now() - interval '1 hour' AND s.updated_at > now() - interval '3 days'
       AND c.status = 'active' AND c.email_verified_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = s.customer_id AND o.created_at > s.updated_at)
       AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.customer_id = s.customer_id AND n.kind = 'cart_left' AND n.created_at > now() - interval '3 days')
     ORDER BY s.updated_at LIMIT 50`);
  for (const c of carts) {
    const list = c.labels.slice(0, 8).map((l) => `• ${l}`);
    if (c.labels.length > 8) list.push(`• and ${c.labels.length - 8} more`);
    await billing.notify(c.customer_id, "cart_left", "You left something in your cart", [
      `Hello ${first(c.name)}, you left ${c.labels.length === 1 ? "this" : "these"} in your Royalman Cloud cart:`,
      ...list,
      Number(c.estimate_kobo) > 0 ? `Estimated total: ${naira(Number(c.estimate_kobo))}` : null,
      "",
      `Pick up where you left off: ${url}/cart`,
      "Domain names can be taken by someone else at any time, so it's best not to wait too long.",
      `Questions or a problem paying? Reply to this email or WhatsApp ${WHATSAPP}.`,
    ].filter((l) => l !== null).join("\n"), `cart_left:${c.customer_id}:${new Date(c.updated_at).getTime()}`);
    await db.query("UPDATE saved_carts SET reminded_at = now() WHERE customer_id = $1", [c.customer_id]);
    n++;
  }

  const { rows: happy } = await db.query(
    `SELECT c.id, c.name FROM customers c
     WHERE c.status = 'active' AND c.email_verified_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.customer_id = c.id)
       AND (SELECT min(o.paid_at) FROM orders o WHERE o.customer_id = c.id AND o.status IN ('paid', 'fulfilling', 'completed'))
           BETWEEN now() - interval '60 days' AND now() - interval '7 days'
     LIMIT 50`);
  for (const c of happy) {
    await billing.notify(c.id, "review_request", "How are we doing? A quick review helps a lot", [
      `Hello ${first(c.name)}, thank you for ordering from Royalman Cloud.`,
      "",
      "If we did a good job, would you leave a short review? It takes a minute and helps other business owners trust us:",
      `${url}/account/review`,
      "",
      `If something wasn't right, tell us first. Reply to this email or WhatsApp ${WHATSAPP}, and we will fix it.`,
    ].join("\n"), `review_ask:${c.id}`);
    n++;
  }
  return n;
}

export function startCustomerEmails(ctx) {
  const { automation } = ctx;
  if (!automation) return;
  let last = 0;
  automation.addCheck(async () => {
    if (Date.now() - last < 10 * 60_000) return [];
    last = Date.now();
    await sweepCustomerEmails(ctx).catch((e) => ctx.log?.warn?.({ err: e.message }, "customer emails"));
    return [];
  });
}
