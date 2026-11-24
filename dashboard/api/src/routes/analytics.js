// "Visitors & usage": who is on the website today and right now (portal/visits.js), and how many customers are
// using each service. Visitor rows older than 120 days are removed.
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

  app.get("/api/analytics", { config: { perm: "read" } }, async () => {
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
    return { today: { ...t, online: o.online, onlineCustomers: o.customers }, days, pages, countries, referrers: refs, services, vpn: await vpnNow() };
  });

  ctx.automation?.addCheck(async () => {
    await db.query("DELETE FROM site_visitors WHERE day < current_date - 120").catch(() => {});
    await db.query("DELETE FROM site_page_views WHERE day < current_date - 120").catch(() => {});
    return [];
  });
}
