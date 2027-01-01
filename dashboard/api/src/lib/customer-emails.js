// Friendly automatic emails to customers, beyond receipts and renewals:
//   welcome         once, when they confirm their email address;
//   unpaid order    a reminder 1 hour after an order was left unpaid (also on WhatsApp/Telegram if linked), another
//                   after 1 day and a last one after 3 days (up to a week); none once they've paid another order since;
//   left cart       one reminder 1 hour after a signed-in customer left items in the cart without checking out
//                   (email, Messages and Telegram; at most one every 3 days);
//   review request  once, 7 days after their first paid order, if they haven't reviewed us yet;
//   new customer    three short emails in their first two weeks if they haven't bought anything (sweepNewCustomers).
// Each goes through billing.notify, whose dedupe key makes sure nobody gets the same email twice, however often this runs.
import { naira } from "./billing.js";
import { ensureWelcomeCode, offerWords, welcomeOffer } from "./welcome-offer.js";
import { sweepUnconfirmed } from "./confirm-email.js";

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
    `All our products, and our community where you can ask questions and see what's new: ${url}/links`,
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
  n += await sweepNewCustomers(ctx);
  n += await sweepUnconfirmed(ctx); // signed up but never confirmed their email: two reminders naming their cart
  return n;
}

// New customers who haven't bought anything yet: three short emails, about a day, three days and a week after they
// signed up (the welcome email comes first, when they confirm their email). Only to customers who accept news and
// offers (each email has the one-click unsubscribe link), never to anyone who has paid an order, and not while an
// order of theirs is less than 3 days old (the unpaid-order reminders cover that). Each step has a window (day 1-3,
// 3-7, 7-14), so someone who signed up long ago never gets them, and nobody gets two of them within 36 hours.
// The third names the welcome offer's code (lib/welcome-offer.js). Switched off by welcome_offer.emails = false.
export async function sweepNewCustomers(ctx) {
  const { db, billing, cfg } = ctx;
  const o = await welcomeOffer(db);
  if (o.emails === false) return 0;
  await ensureWelcomeCode(db, o);
  const url = cfg.portalUrl || "";
  const { rows } = await db.query(
    `SELECT c.id, c.name, c.unsubscribe_token,
            CASE WHEN c.created_at < now() - interval '7 days' THEN 3 WHEN c.created_at < now() - interval '3 days' THEN 2 ELSE 1 END AS step
     FROM customers c
     WHERE c.status = 'active' AND c.email_verified_at IS NOT NULL AND c.email_news AND NOT COALESCE(c.owner_free, false)
       AND c.created_at < now() - interval '1 day' AND c.created_at > now() - interval '14 days'
       AND NOT EXISTS (SELECT 1 FROM orders p WHERE p.customer_id = c.id AND p.paid_at IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM orders r WHERE r.customer_id = c.id AND r.created_at > now() - interval '3 days')
       AND NOT EXISTS (SELECT 1 FROM notifications x WHERE x.customer_id = c.id AND x.kind = 'new_customer' AND x.created_at > now() - interval '36 hours')
     ORDER BY c.created_at LIMIT 50`);
  let n = 0;
  for (const c of rows) {
    const step = Number(c.step);
    if (step === 3 && !o.enabled) continue; // the third one is the offer
    const mail = NEW_CUSTOMER[step](first(c.name), url, o);
    const unsubscribe = `\n—\nDon't want tips and offers from Royalman Cloud? Unsubscribe: ${url}/unsubscribe?t=${c.unsubscribe_token}`;
    const { rows: [done] } = await db.query("SELECT 1 FROM notifications WHERE dedupe_key = $1", [`new_customer:${c.id}:${step}`]);
    if (done) continue;
    await billing.notify(c.id, "new_customer", mail.subject, `${mail.body.join("\n")}\n${unsubscribe}`, `new_customer:${c.id}:${step}`);
    n++;
  }
  return n;
}

// The three emails as the admin preview shows them (Admin → Follow-ups).
export const newCustomerPreview = (url, o) => [1, 2, 3].map((n) => { const m = NEW_CUSTOMER[n]("Ada", url, o); return { subject: m.subject, text: m.body.join("\n") }; });

const NEW_CUSTOMER = {
  1: (name, url) => ({
    subject: "What would help your business most this month?",
    body: [
      `Hello ${name}, thanks for opening a Royalman Cloud account.`,
      "",
      "Most business owners come to us for one of these:",
      `• To be found on Google: see what's stopping you, free, in about a minute: ${url}/website-report`,
      `• A website of their own, built for them: ${url}/website-builder`,
      `• A business name online (a domain like yourbusiness.com.ng): ${url}/domains`,
      `• Business email, hosting or a server in Lagos: ${url}/services`,
      "",
      "Not sure which one you need? Reply with one line about your business and we'll tell you honestly, even if the answer is \"you don't need us yet\".",
      `Or WhatsApp ${WHATSAPP}.`,
    ],
  }),
  2: (name, url) => ({
    subject: "How it works when you order from Royalman Cloud",
    body: [
      `Hello ${name}, a quick note on what happens when you order from us, so there are no surprises:`,
      "",
      "• You pay in naira: by card, bank transfer or from your Royalman wallet.",
      "• We set things up for you. You don't need to know anything technical.",
      "• A real person answers on WhatsApp and email, and we're in Karu, Nasarawa State.",
      "• If something we set up doesn't work, tell us and we fix it.",
      "",
      `See everything we do: ${url}/services`,
      `All our products and our community in one place: ${url}/links`,
      `Your account: ${url}/account`,
      "",
      `Questions before you start? Reply to this email or WhatsApp ${WHATSAPP}.`,
    ],
  }),
  3: (name, url, o) => ({
    subject: `${o.percent}% off your first order at Royalman Cloud`,
    body: [
      `Hello ${name}, you opened your Royalman Cloud account a week ago, so here's a small thank-you:`,
      "",
      `${offerWords(o)}, with the code ${o.code}.`,
      "",
      `This link puts the code in your cart for you: ${url}/services?code=${o.code}`,
      "It works on domains, hosting, websites and our other services (not wallet top-ups).",
      "",
      `Want help choosing? Reply to this email or WhatsApp ${WHATSAPP}.`,
    ],
  }),
};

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
