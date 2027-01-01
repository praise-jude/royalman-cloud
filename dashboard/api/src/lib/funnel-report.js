// The weekly funnel report: every Monday from 08:00 Lagos time the owner gets last week's numbers on Telegram
// (automation.notify): visitors → product page → cart → orders → paid, new accounts, leads from the free reports,
// the emails to new customers, the biggest drop between two steps with what to look at, and which sources (our
// tracked post links show as "campaign: …") brought visitors who reached the cart or paid. Sent once a week
// (settings 'funnel_report'.last = that Monday's date); 'funnel_report'.enabled = false stops it.
import { naira } from "./billing.js";

const lagos = (d = new Date()) => new Date(d.toLocaleString("en-US", { timeZone: "Africa/Lagos" }));
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const pct = (a, b) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");

// Numbers for the 7 days from `from` days ago up to (not including) `to` days ago.
async function numbers(db, from, to) {
  const range = "BETWEEN current_date - $1::int AND current_date - $2::int - 1";
  const at = (col) => `${col} >= current_date - $1::int AND ${col} < current_date - $2::int`;
  const { rows: [v] } = await db.query(
    `SELECT count(*)::int AS visitors, count(*) FILTER (WHERE 'product' = ANY(steps))::int AS product,
       count(*) FILTER (WHERE 'cart' = ANY(steps))::int AS cart FROM site_visitors WHERE day ${range}`, [from, to]);
  const { rows: [o] } = await db.query(
    `SELECT (SELECT count(*) FROM customers WHERE ${at("created_at")})::int AS signups,
       (SELECT count(*) FROM orders WHERE ${at("created_at")})::int AS orders,
       (SELECT count(*) FROM orders WHERE ${at("paid_at")})::int AS paid,
       (SELECT coalesce(sum(total), 0) FROM orders WHERE ${at("paid_at")})::bigint AS revenue,
       (SELECT count(*) FROM website_checks WHERE ${at("lead_at")})::int + (SELECT count(*) FROM seo_scans WHERE ${at("lead_at")})::int AS leads,
       (SELECT count(*) FROM notifications WHERE kind = 'new_customer' AND ${at("created_at")})::int AS nurture`, [from, to]);
  return { ...v, ...o, revenue: Number(o.revenue) };
}

// What to look at when most people stop at a step.
const CHAIN = [
  ["visitors", "visited"], ["product", "opened a product page"], ["cart", "reached the cart"], ["orders", "placed an order"], ["paid", "paid"],
];
const ADVICE = {
  product: "Most visitors leave without opening a product page. Make posts point to one clear offer, and make the first screen say what you sell and from what price.",
  cart: "People look at products but don't go on to the cart. Check that prices are clear and the order button is easy to find on a phone.",
  orders: "People reach the cart but don't order. Signing up may be in the way; visitors from our posts get WELCOME10 in their cart.",
  paid: "Orders are placed but not paid. Reminders go out by themselves; check that card and transfer payments are working.",
};
export function biggestDrop(n) {
  let worst = null;
  for (let i = 1; i < CHAIN.length; i++) {
    const [prevKey] = CHAIN[i - 1], [key] = CHAIN[i];
    if (n[prevKey] < 5) continue; // too few people to say anything
    const rate = n[key] / n[prevKey];
    if (!worst || rate < worst.rate) worst = { key, from: CHAIN[i - 1][1], to: CHAIN[i][1], rate };
  }
  return worst;
}

export async function funnelReportText(db) {
  const week = await numbers(db, 7, 0), before = await numbers(db, 14, 7);
  const { rows: sources } = await db.query(
    `SELECT coalesce(referrer, 'direct / typed') AS source, count(*)::int AS visitors,
       count(*) FILTER (WHERE 'cart' = ANY(steps))::int AS cart,
       count(DISTINCT customer_id) FILTER (WHERE EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = site_visitors.customer_id AND o.paid_at >= current_date - 7))::int AS buyers
     FROM site_visitors WHERE day BETWEEN current_date - 7 AND current_date - 1 GROUP BY 1 ORDER BY buyers DESC, cart DESC, visitors DESC LIMIT 5`);
  const change = (a, b) => (a === b ? "same as the week before" : `${a > b ? "up" : "down"} ${Math.abs(a - b)} on the week before`);
  const end = lagos(); end.setDate(end.getDate() - 1);
  const start = new Date(end); start.setDate(start.getDate() - 6);
  const day = (d) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const drop = biggestDrop(week);
  return [
    `📊 Royalman funnel, ${day(start)} to ${day(end)}`,
    "",
    `Visitors: ${week.visitors} (${change(week.visitors, before.visitors)})`,
    `Opened a product page: ${week.product} (${pct(week.product, week.visitors)} of visitors)`,
    `Reached the cart: ${week.cart} (${pct(week.cart, week.product)} of those)`,
    `New accounts: ${week.signups}`,
    `Orders: ${week.orders}. Paid: ${week.paid}, ${naira(week.revenue)} (${change(week.paid, before.paid)})`,
    `Leads from the free reports: ${week.leads}`,
    `Emails to new customers: ${week.nurture}`,
    "",
    drop ? `Biggest drop: ${drop.from} → ${drop.to} (${Math.round(drop.rate * 100)}% went on). ${ADVICE[drop.key]}` : "Too few visitors last week to see where people drop off.",
    ...(sources.length ? ["", "Where visitors came from:", ...sources.map((s) => `• ${s.source}: ${s.visitors} visitor${s.visitors === 1 ? "" : "s"}, ${s.cart} reached the cart, ${s.buyers} paid`)] : []),
    "",
    "Full details: Admin → Analytics.",
  ].join("\n");
}

export function startFunnelReport(ctx) {
  const { automation, db } = ctx;
  if (!automation?.addCheck || ctx.cfg?.env === "test") return;
  automation.addCheck(async () => {
    const now = lagos();
    if (now.getDay() !== 1 || now.getHours() < 8) return [];
    const monday = ymd(now);
    const s = (await db.query("SELECT value FROM settings WHERE key = 'funnel_report'")).rows[0]?.value ?? {};
    if (s.enabled === false || s.last === monday) return [];
    // Marked first, so a slow or failed Telegram message is never sent twice.
    await db.query("INSERT INTO settings (key, value) VALUES ('funnel_report', $1) ON CONFLICT (key) DO UPDATE SET value = settings.value || EXCLUDED.value", [JSON.stringify({ last: monday })]);
    await automation.notify?.(await funnelReportText(db)).catch?.(() => {});
    return [];
  });
}
