// Email customers (Admin → Email customers). A broadcast becomes one notification per recipient straight away (so it
// shows under their bell), and the admin service emails them in small batches, never more than BROADCAST_DAILY_LIMIT a
// day — Resend's free plan allows about 100 emails a day in total, and receipts and order emails need room too.
// "news" broadcasts go only to customers who accept news and offers, plus confirmed newsletter subscribers, and carry
// a one-click unsubscribe link.
const LAGOS_MS = 3600_000; // Africa/Lagos is UTC+1 all year

export function createBroadcasts(ctx) {
  const { db, cfg } = ctx;
  const dailyLimit = Number(process.env.BROADCAST_DAILY_LIMIT) || 80;
  const portal = (cfg.portalUrl || "https://royalmancloud.com").replace(/\/$/, "");
  const lagosMidnight = () => { const d = new Date(Date.now() + LAGOS_MS); d.setUTCHours(0, 0, 0, 0); return new Date(d.getTime() - LAGOS_MS); };

  const WHO = { everyone: "TRUE", news: "c.email_news" };
  const base = "c.password_hash IS NOT NULL AND c.status <> 'closed'";

  async function audience() {
    const { rows: [a] } = await db.query(`SELECT
      count(*) FILTER (WHERE TRUE)::int AS everyone,
      count(*) FILTER (WHERE c.email_news)::int AS news,
      count(*) FILTER (WHERE c.email_verified_at IS NULL)::int AS unverified
      FROM customers c WHERE ${base}`);
    const { rows: [s] } = await db.query(`SELECT
      count(*) FILTER (WHERE status = 'active')::int AS subscribers,
      count(*) FILTER (WHERE status = 'pending')::int AS pending
      FROM subscribers`);
    return { ...a, subscribers: s.subscribers, subscribersPending: s.pending };
  }

  async function sentToday() {
    const { rows: [r] } = await db.query("SELECT count(*)::int AS n FROM notifications WHERE broadcast_id IS NOT NULL AND channel = 'email' AND sent_at >= $1", [lagosMidnight()]);
    return r.n;
  }

  // Customers with a confirmed email get it by email and in their inbox; unconfirmed ones only in their inbox.
  async function create({ subject, body, audience: who, by }) {
    return db.tx(async (t) => {
      const { rows: [b] } = await t.query("INSERT INTO broadcasts (subject, body, audience, created_by) VALUES ($1,$2,$3,$4) RETURNING *", [subject, body, who, by]);
      const unsubscribe = who === "news" ? `\n\n—\nDon't want news and offers from Royalman Cloud? Unsubscribe: ${portal}/unsubscribe?t=` : null;
      const { rowCount } = await t.query(
        `INSERT INTO notifications (customer_id, kind, subject, body, sender, channel, sent_at, broadcast_id, dedupe_key)
         SELECT c.id, 'broadcast', $1::text, $2::text || COALESCE($5::text || c.unsubscribe_token::text, ''), $3::text,
                CASE WHEN c.email_verified_at IS NULL THEN 'inbox' ELSE 'email' END,
                CASE WHEN c.email_verified_at IS NULL THEN now() ELSE NULL END,
                $4::uuid, 'bc:' || $4::text || ':' || c.id::text
         FROM customers c WHERE ${base} AND ${WHO[who]}`,
        [subject, body, by, b.id, unsubscribe]);
      // News also reaches confirmed newsletter subscribers (009_newsletter.sql), once per address: someone who is
      // also a customer getting news already has a copy above.
      const { rowCount: subs } = who !== "news" ? { rowCount: 0 } : await t.query(
        `INSERT INTO notifications (subscriber_id, kind, subject, body, sender, channel, broadcast_id, dedupe_key)
         SELECT s.id, 'broadcast', $1::text, $2::text || $5::text || s.unsubscribe_token::text, $3::text, 'email', $4::uuid, 'bc:' || $4::text || ':s:' || s.id::text
         FROM subscribers s WHERE s.status = 'active'
           AND NOT EXISTS (SELECT 1 FROM customers c WHERE lower(c.email) = s.email AND ${base} AND c.email_news AND c.email_verified_at IS NOT NULL)`,
        [subject, body, by, b.id, unsubscribe]);
      await t.query("UPDATE broadcasts SET recipients = $2 WHERE id = $1", [b.id, rowCount + subs]);
      return { ...b, recipients: rowCount + subs };
    });
  }

  async function list() {
    const { rows } = await db.query(`SELECT b.*,
        count(n.id) FILTER (WHERE n.channel = 'email' AND n.sent_at IS NOT NULL)::int AS emailed,
        count(n.id) FILTER (WHERE n.channel = 'email' AND n.sent_at IS NULL AND n.error IS NULL)::int AS waiting,
        count(n.id) FILTER (WHERE n.error IS NOT NULL)::int AS failed,
        count(n.id) FILTER (WHERE n.channel = 'inbox')::int AS inbox_only,
        count(n.id) FILTER (WHERE n.read_at IS NOT NULL)::int AS opened
      FROM broadcasts b LEFT JOIN notifications n ON n.broadcast_id = b.id GROUP BY b.id ORDER BY b.created_at DESC LIMIT 30`);
    return rows;
  }

  // One sending pass: up to 10 emails, 0.6 s apart (Resend allows about 2 a second), within today's allowance.
  async function tick() {
    if (!ctx.mailer?.configured) return { skipped: "email not configured" };
    const room = Math.min(10, dailyLimit - (await sentToday()));
    if (room <= 0) return { skipped: "daily limit reached" };
    const { rows } = await db.query("SELECT id FROM notifications WHERE broadcast_id IS NOT NULL AND sent_at IS NULL AND error IS NULL ORDER BY created_at, id LIMIT $1", [room]);
    for (const [i, n] of rows.entries()) {
      if (i) await new Promise((r) => setTimeout(r, 600));
      await ctx.mailer.deliver(n.id).catch(() => {});
    }
    await db.query(`UPDATE broadcasts b SET status = 'done', finished_at = now() WHERE status = 'sending'
      AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.broadcast_id = b.id AND n.sent_at IS NULL AND n.error IS NULL)`);
    return { sent: rows.length };
  }

  return { audience, sentToday, create, list, tick, dailyLimit };
}
