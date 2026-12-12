// Sends what would otherwise only sit in the database: alerts for the team (channel 'staff', by email and Telegram) and
// customer emails whose first try failed. Retries every 30 minutes for two days. It also leaves a heartbeat, so
// maintenance notices if the background jobs inside the API stop running.
const EVERY_MS = 30 * 60 * 1000;

export async function sendWaiting(ctx, { now = Date.now() } = {}) {
  const { db, automation, mailer } = ctx;
  // Telegram once per alert (doctor leads already send their own); email is tried until it goes.
  const { rows: fresh } = await db.query(`SELECT id, subject, body FROM notifications WHERE channel = 'staff' AND kind <> 'doctor_lead' AND sent_at IS NULL AND error IS NULL
    AND created_at > $1 ORDER BY created_at LIMIT 10`, [new Date(now - 48 * 3600_000)]);
  for (const n of fresh) await automation?.notify?.(`🔔 ${n.subject}\n${String(n.body).slice(0, 1500)}`);
  const { rows: failed } = await db.query(`SELECT id FROM notifications WHERE sent_at IS NULL AND error IS NOT NULL AND broadcast_id IS NULL AND created_at > $1 ORDER BY created_at LIMIT 10`,
    [new Date(now - 48 * 3600_000)]);
  const { rows: staff } = await db.query(`SELECT id FROM notifications WHERE channel = 'staff' AND sent_at IS NULL AND created_at > $1 ORDER BY created_at LIMIT 20`, [new Date(now - 48 * 3600_000)]);
  for (const n of new Set([...staff, ...failed].map((r) => r.id))) await mailer?.deliver(n).catch(() => {});
  // Without email set up an alert stays unsent; mark it so Telegram doesn't repeat it.
  for (const n of fresh) await db.query("UPDATE notifications SET error = COALESCE(error, 'sent by Telegram only') WHERE id = $1 AND sent_at IS NULL", [n.id]);
  return { alerts: fresh.length, retried: failed.length };
}

export function startAlertSender(ctx) {
  const { automation, db } = ctx;
  if (!automation) return;
  let last = 0, lastRetry = 0;
  automation.addCheck(async () => {
    if (Date.now() - last < 2 * 60_000) return [];
    last = Date.now();
    await db.query("INSERT INTO settings (key, value) VALUES ('jobs_worker', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ at: new Date().toISOString() })]).catch(() => {});
    // New alerts go at once; failed ones are retried less often.
    const { rows: [w] } = await db.query("SELECT count(*)::int AS n FROM notifications WHERE channel = 'staff' AND sent_at IS NULL AND error IS NULL AND created_at > now() - interval '2 days'").catch(() => ({ rows: [{ n: 0 }] }));
    if (!w.n && Date.now() - lastRetry < EVERY_MS) return [];
    lastRetry = Date.now();
    await sendWaiting(ctx).catch((e) => ctx.log?.warn?.({ err: e.message }, "alert sender"));
    return [];
  });
}
