// "Visitors & usage": who is on the website today and right now (portal/visits.js), and how many customers are
// using each service. Visitor rows older than 120 days are removed.
import { startFunnelReport } from "../lib/funnel-report.js";

const VPN_SERVERS_URL = "https://vpn.royalmancloud.com/api/servers";

export default async function analyticsRoutes(app, { ctx }) {
  const { db } = ctx;
  let vpnCache = { at: 0, value: null };
  async function vpnNow() {
    if (ctx.cfg.env === "test") return null;
    if (Date.now() - vpnCache.at < 60000) return vpnCache.value;
    let value = null;
    try {
      const r = await fetch(VPN_SERVERS_URL, { signal: AbortSignal.timeout(5000) });
      const j = await r.json();
      const live = (j.servers ?? j ?? []).filter((s) => s.live);
      value = { connected: live.reduce((n, s) => n + (Number(s.activeUsers) || 0), 0), servers: live.map((s) => ({ city: s.city, users: s.activeUsers ?? 0, status: s.status })) };
    } catch { value = null; }
    vpnCache = { at: Date.now(), value };
    return value;
  }
  const one = async (sql) => (await db.query(sql).catch(() => ({ rows: [{ n: 0 }] }))).rows[0]?.n ?? 0;

  // Sales funnel over the last N days: website steps come from anonymous visitor rows (each person counted once a
  // day), sign-ups and orders from the real tables. By source shows which referrers bring people who reach the cart.
  async function funnel(days) {
    const since = `current_date - ${days - 1}`;
    const { rows: [v] } = await db.query(
      `SELECT count(*)::int AS visitors,
         count(*) FILTER (WHERE 'product' = ANY(steps))::int AS product,
         count(*) FILTER (WHERE 'cart' = ANY(steps))::int AS cart,
         count(*) FILTER (WHERE 'register' = ANY(steps))::int AS register,
         count(*) FILTER (WHERE customer_id IS NOT NULL)::int AS signed_in,
         count(*) FILTER (WHERE 'vpn_page' = ANY(steps))::int AS vpn_page,
         count(*) FILTER (WHERE 'vpn_download' = ANY(steps))::int AS vpn_download,
         count(*) FILTER (WHERE 'numbers_page' = ANY(steps))::int AS numbers_page
       FROM site_visitors WHERE day >= ${since}`);
    const { rows: [o] } = await db.query(
      `SELECT (SELECT count(*) FROM customers WHERE created_at >= ${since})::int AS signups,
         (SELECT count(*) FROM orders WHERE created_at >= ${since})::int AS orders,
         (SELECT count(*) FROM orders WHERE paid_at >= ${since})::int AS paid,
         (SELECT coalesce(sum(total), 0) FROM orders WHERE paid_at >= ${since})::bigint AS revenue,
         (SELECT count(DISTINCT o.id) FROM orders o JOIN order_items i ON i.order_id = o.id
            WHERE i.kind = 'number' AND i.ref->>'renewOf' IS NULL AND o.created_at >= ${since})::int AS number_orders,
         (SELECT count(DISTINCT o.id) FROM orders o JOIN order_items i ON i.order_id = o.id
            WHERE i.kind = 'number' AND i.ref->>'renewOf' IS NULL AND o.paid_at >= ${since})::int AS number_paid`);
    const { rows: sources } = await db.query(
      `SELECT coalesce(referrer, 'direct / typed') AS source, count(*)::int AS visitors,
         count(*) FILTER (WHERE 'product' = ANY(steps))::int AS product,
         count(*) FILTER (WHERE 'cart' = ANY(steps))::int AS cart,
         count(*) FILTER (WHERE customer_id IS NOT NULL)::int AS signed_in,
         count(DISTINCT customer_id) FILTER (WHERE EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = site_visitors.customer_id AND o.paid_at >= ${since}))::int AS buyers
       FROM site_visitors WHERE day >= ${since} GROUP BY 1 ORDER BY buyers DESC, visitors DESC LIMIT 12`);
    return {
      days,
      steps: [
        { key: "visitors", label: "Visited the website", n: v.visitors },
        { key: "product", label: "Looked at a product page", n: v.product },
        { key: "cart", label: "Opened the cart / checkout", n: v.cart },
        { key: "signups", label: "Created an account", n: o.signups },
        { key: "orders", label: "Placed an order", n: o.orders },
        { key: "paid", label: "Paid", n: o.paid },
      ],
      vpn: [
        { key: "vpn_page", label: "Opened the Royal-VPN page", n: v.vpn_page },
        { key: "vpn_download", label: "Tapped Download", n: v.vpn_download },
      ],
      numbers: [
        { key: "numbers_page", label: "Opened the numbers page", n: v.numbers_page },
        { key: "number_orders", label: "Ordered a new number", n: o.number_orders },
        { key: "number_paid", label: "Paid for a new number", n: o.number_paid },
      ],
      revenueKobo: Number(o.revenue), signedInVisitors: v.signed_in, registerPage: v.register, sources,
    };
  }

  app.get("/api/analytics", { config: { perm: "read" } }, async (req) => {
    const today = new Date().toISOString().slice(0, 10);
    const { rows: [t] } = await db.query(
      `SELECT count(*)::int AS visitors, coalesce(sum(pages), 0)::int AS views,
         count(*) FILTER (WHERE customer_id IS NOT NULL)::int AS signed_in
       FROM site_visitors WHERE day = $1`, [today]);
    const { rows: [o] } = await db.query(
      `SELECT count(*)::int AS online, count(DISTINCT customer_id)::int AS customers
       FROM site_visitors WHERE day >= current_date - 1 AND last_seen > now() - interval '5 minutes'`);
    const { rows: days } = await db.query(
      `SELECT d::date AS day, coalesce(v.visitors, 0)::int AS visitors, coalesce(v.views, 0)::int AS views
       FROM generate_series(current_date - 13, current_date, interval '1 day') d
       LEFT JOIN (SELECT day, count(*) AS visitors, sum(pages) AS views FROM site_visitors GROUP BY day) v ON v.day = d::date ORDER BY d`);
    const { rows: pages } = await db.query("SELECT path, views FROM site_page_views WHERE day = $1 ORDER BY views DESC LIMIT 8", [today]);
    const { rows: countries } = await db.query("SELECT coalesce(country, '??') AS country, count(*)::int AS n FROM site_visitors WHERE day = $1 GROUP BY 1 ORDER BY n DESC LIMIT 8", [today]);
    const { rows: refs } = await db.query("SELECT coalesce(referrer, 'direct / typed') AS source, count(*)::int AS n FROM site_visitors WHERE day = $1 GROUP BY 1 ORDER BY n DESC LIMIT 8", [today]);

    const services = {
      customers: await one("SELECT count(*)::int AS n FROM customers"),
      newCustomersToday: await one("SELECT count(*)::int AS n FROM customers WHERE created_at::date = current_date"),
      paidOrdersToday: await one("SELECT count(*)::int AS n FROM orders WHERE paid_at::date = current_date"),
      revenueTodayKobo: Number(await one("SELECT coalesce(sum(total), 0)::bigint AS n FROM orders WHERE paid_at::date = current_date")),
      activeDomains: await one("SELECT count(*)::int AS n FROM customer_domains WHERE status IN ('active', 'renewal_due')"),
      hosting: await one("SELECT count(*)::int AS n FROM hosting_services WHERE status = 'active'"),
      vps: await one("SELECT count(*)::int AS n FROM vps WHERE owner = 'customer' AND status = 'running' AND deleted_at IS NULL"),
      numbers: await one("SELECT count(*)::int AS n FROM phone_numbers WHERE status = 'active'"),
      websitePro: await one("SELECT count(*)::int AS n FROM sites WHERE plan = 'pro' AND pro_until > now()"),
      devPlans: await one("SELECT count(*)::int AS n FROM dev_subscriptions WHERE paid_until > now()"),
      databases: await one("SELECT count(*)::int AS n FROM customer_databases"),
    };
    const range = [1, 7, 30, 90].includes(Number(req.query?.funnel)) ? Number(req.query.funnel) : 7;
    return { today: { ...t, online: o.online, onlineCustomers: o.customers }, days, pages, countries, referrers: refs, services, vpn: await vpnNow(), funnel: await funnel(range) };
  });

  startFunnelReport(ctx); // Monday's funnel report on Telegram (lib/funnel-report.js)
  ctx.automation?.addCheck(async () => {
    await db.query("DELETE FROM site_visitors WHERE day < current_date - 120").catch(() => {});
    await db.query("DELETE FROM site_page_views WHERE day < current_date - 120").catch(() => {});
    return [];
  });
}
