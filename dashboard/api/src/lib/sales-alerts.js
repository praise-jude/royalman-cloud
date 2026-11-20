// Sales alerts for the owner on Telegram (admin service only — the portal has no automation):
//   🛒 every newly paid invoice (whichever service confirmed it), ✅/❌ when its domain is registered or fails,
//   📊 a daily summary at SALES_SUMMARY_HOUR (Lagos time, default 21:00).
// Cursors live in settings so a restart neither repeats nor skips messages; the first run starts from "now".
// Times are compared at millisecond precision: the cursor goes through a JS Date (ms), Postgres keeps microseconds, so
// comparing the raw column would see the last alerted row as newer than the cursor and announce it on every check.
import { naira } from "./billing.js";
import { getSetting, setSetting } from "../routes/overview.js";

const LAGOS_OFFSET_H = 1; // Africa/Lagos is UTC+1 all year (no daylight saving)
const lagosDate = (d = new Date()) => new Date(d.getTime() + LAGOS_OFFSET_H * 3600_000).toISOString().slice(0, 10);
const lagosHour = (d = new Date()) => new Date(d.getTime() + LAGOS_OFFSET_H * 3600_000).getUTCHours();

export function startSalesAlerts(ctx) {
  const { db, automation, cfg } = ctx;
  if (!automation) return;
  const summaryHour = Number(process.env.SALES_SUMMARY_HOUR ?? 21);

  async function paidOrders(cur) {
    const { rows } = await db.query(
      `SELECT i.id, i.number AS invoice, i.amount_kobo, date_trunc('milliseconds', i.paid_at) AS paid_at, o.number AS order_no, c.email, c.name,
              (SELECT string_agg(oi.description, ', ' ORDER BY oi.description) FROM order_items oi WHERE oi.order_id = o.id) AS items
       FROM invoices i JOIN customers c ON c.id = i.customer_id LEFT JOIN orders o ON o.id = i.order_id
       WHERE i.status = 'paid' AND date_trunc('milliseconds', i.paid_at) > $1 ORDER BY i.paid_at LIMIT 20`, [cur]);
    for (const r of rows) {
      await automation.notify(`🛒 New paid order ${r.order_no ?? r.invoice} · ${naira(r.amount_kobo)}\n${r.items ?? "payment"}\nCustomer: ${r.name} <${r.email}>`);
    }
    return rows.length ? rows[rows.length - 1].paid_at : cur;
  }

  async function finishedItems(cur) {
    const { rows } = await db.query(
      `SELECT oi.id, oi.description, oi.status, oi.result, o.number, oi.ref->>'domain' AS domain,
              date_trunc('milliseconds', GREATEST(COALESCE(j.updated_at, o.paid_at), o.paid_at)) AS at
       FROM order_items oi JOIN orders o ON o.id = oi.order_id LEFT JOIN provisioning_jobs j ON j.order_item_id = oi.id
       WHERE oi.status IN ('done','failed') AND date_trunc('milliseconds', COALESCE(j.updated_at, o.paid_at)) > $1
       ORDER BY COALESCE(j.updated_at, o.paid_at) LIMIT 20`, [cur]);
    for (const r of rows) {
      await automation.notify(r.status === "done"
        ? `✅ Done: ${r.description} (${r.number})`
        : `❌ Failed: ${r.description} (${r.number}) — a refund request is waiting in the Control Center.`);
    }
    return rows.length ? rows[rows.length - 1].at : cur;
  }

  async function dailySummary() {
    const day = lagosDate();
    const { rows: [s] } = await db.query(
      `SELECT
         (SELECT count(*) FROM invoices WHERE status = 'paid' AND paid_at >= $1::timestamptz)::int AS paid,
         (SELECT COALESCE(sum(amount_kobo), 0) FROM invoices WHERE status = 'paid' AND paid_at >= $1::timestamptz)::bigint AS revenue,
         (SELECT count(*) FROM customers WHERE created_at >= $1::timestamptz)::int AS new_customers,
         (SELECT count(*) FROM orders WHERE status = 'pending_payment' AND created_at >= $1::timestamptz)::int AS unpaid,
         (SELECT count(*) FROM customer_domains WHERE status IN ('registration_pending','transfer_pending'))::int AS domains_waiting,
         (SELECT count(*) FROM support_tickets WHERE status <> 'closed')::int AS open_tickets,
         (SELECT count(*) FROM customer_domains WHERE status = 'active' AND expires_at < now() + interval '30 days')::int AS expiring`,
      [`${day}T00:00:00+0${LAGOS_OFFSET_H}:00`]);
    const bal = await getSetting(db, "registrar_balance");
    const paused = (await getSetting(db, "domain_sales_paused"))?.paused;
    const lines = [
      `📊 Royalman Cloud — ${day}`,
      `Paid orders: ${s.paid} · Revenue: ${naira(s.revenue)}`,
      `New customers: ${s.new_customers} · Unpaid carts: ${s.unpaid}`,
      `Domains waiting to register: ${s.domains_waiting} · Expiring in 30 days: ${s.expiring}`,
      `Open support tickets: ${s.open_tickets}`,
      bal && !bal.error ? `Registrar balance: ${Number(bal.available).toFixed(2)} ${bal.currency}${paused ? " — ⛔ domain sales paused, top up" : ""}` : null,
    ].filter(Boolean);
    await automation.notify(lines.join("\n"));
  }

  automation.addCheck(async () => {
    const st = await getSetting(db, "sales_alerts", null);
    const now = new Date().toISOString();
    if (!st) { await setSetting(db, "sales_alerts", { paidAfter: now, itemsAfter: now, summaryDay: null }); return []; }
    const next = { ...st };
    next.paidAfter = await paidOrders(st.paidAfter);
    next.itemsAfter = await finishedItems(st.itemsAfter);
    if (lagosHour() >= summaryHour && st.summaryDay !== lagosDate() && !cfg.demo) {
      await dailySummary();
      next.summaryDay = lagosDate();
    }
    if (JSON.stringify(next) !== JSON.stringify(st)) await setSetting(db, "sales_alerts", next);
    return [];
  });

  return { dailySummary };
}
