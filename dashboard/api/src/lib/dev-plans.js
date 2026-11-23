// Developer products paid by subscription (migration 021). A customer has a product while paid_until is in the
// future; a paid 'dev_plan' order item moves it forward (billing.js). This file answers "what may this customer
// do", sends renewal reminders, and puts accounts back on the free limits when a plan runs out.

export const FREE_MONITORING = { monitors: 5, minInterval: 300, statusPages: 0, webhooks: false, keywords: false, historyDays: 7 };

export async function activePlan(db, customerId, productId) {
  const { rows: [s] } = await db.query(
    `SELECT s.paid_until, p.limits, p.name FROM dev_subscriptions s JOIN dev_products p ON p.id = s.product_id
     WHERE s.customer_id = $1 AND s.product_id = $2 AND s.paid_until > now()`, [customerId, productId]);
  return s ? { paidUntil: s.paid_until, limits: s.limits, name: s.name } : null;
}

export async function monitoringLimits(db, customerId) {
  const pro = await activePlan(db, customerId, "monitoring_pro");
  return pro ? { pro: true, paidUntil: pro.paidUntil, ...FREE_MONITORING, ...pro.limits } : { pro: false, paidUntil: null, ...FREE_MONITORING };
}

export const FREE_CRON = { jobs: 2, minGapMinutes: 60, inboxes: 1, historyDays: 3, retries: 0 };
export async function cronLimits(db, customerId) {
  const pro = await activePlan(db, customerId, "cron_pro");
  return pro ? { pro: true, paidUntil: pro.paidUntil, ...FREE_CRON, ...pro.limits } : { pro: false, paidUntil: null, ...FREE_CRON };
}
// Over the free limits after a plan ends: extra jobs and inboxes are paused/kept (never deleted); too-frequent jobs pause.
export async function enforceCronLimits(db, customerId) {
  const l = await cronLimits(db, customerId);
  const { shortestGapMinutes } = await import("./cron-expr.js");
  const { rows } = await db.query("SELECT id, schedule FROM cron_jobs WHERE customer_id = $1 ORDER BY created_at", [customerId]);
  let n = 0;
  for (const j of rows) {
    let ok = true;
    try { ok = shortestGapMinutes(j.schedule) >= l.minGapMinutes; } catch { ok = false; }
    const keep = ok && n < l.jobs;
    if (keep) n++;
    await db.query("UPDATE cron_jobs SET paused = $2 WHERE id = $1 AND paused <> $2", [j.id, !keep]);
  }
  return l;
}

// Bring a customer's monitors within their limits: slower checks back to the allowed interval, Pro-only keyword
// checks dropped, and anything over the monitor limit paused (the oldest ones keep running). Nothing is deleted.
export async function enforceMonitoringLimits(db, customerId) {
  const l = await monitoringLimits(db, customerId);
  await db.query("UPDATE uptime_monitors SET interval_s = $2 WHERE customer_id = $1 AND interval_s < $2", [customerId, l.minInterval]);
  if (!l.keywords) await db.query("UPDATE uptime_monitors SET keyword = NULL WHERE customer_id = $1 AND keyword IS NOT NULL", [customerId]);
  await db.query(
    `UPDATE uptime_monitors m SET paused = (r.n > $2) FROM (
       SELECT id, row_number() OVER (ORDER BY created_at) AS n FROM uptime_monitors WHERE customer_id = $1) r
     WHERE m.id = r.id AND m.paused <> (r.n > $2)`, [customerId, l.monitors]);
  return l;
}

export function createDevPlans({ db, notify, portalUrl = "", log, customerPg = null, now = () => Date.now() }) {
  async function tick() {
    // Renewal reminder 5 days before the end (once per period).
    const { rows: soon } = await db.query(
      `SELECT s.*, p.name FROM dev_subscriptions s JOIN dev_products p ON p.id = s.product_id
       WHERE s.paid_until > to_timestamp($1 / 1000.0) AND s.paid_until <= to_timestamp($1 / 1000.0) + interval '5 days'
         AND (s.reminded_for IS NULL OR s.reminded_for <> s.paid_until)`, [now()]);
    for (const s of soon) {
      await notify?.(s.customer_id, "dev_plan_due", `${s.name} ends on ${new Date(s.paid_until).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}`,
        `Your ${s.name} plan is paid until ${new Date(s.paid_until).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}. Renew it to keep everything running: ${portalUrl}/account/monitoring`,
        `dev_plan_due:${s.id}:${new Date(s.paid_until).toISOString().slice(0, 10)}`).catch((e) => log?.warn({ err: e.message }, "dev plan reminder failed"));
      await db.query("UPDATE dev_subscriptions SET reminded_for = paid_until WHERE id = $1", [s.id]);
    }
    // Plans that ran out in the last 2 days: back to the free limits (monitors paused, never deleted).
    const { rows: ended } = await db.query(
      `SELECT DISTINCT customer_id FROM dev_subscriptions WHERE product_id = 'monitoring_pro'
       AND paid_until <= to_timestamp($1 / 1000.0) AND paid_until > to_timestamp($1 / 1000.0) - interval '2 days'`, [now()]);
    for (const { customer_id } of ended) await enforceMonitoringLimits(db, customer_id).catch((e) => log?.warn({ err: e.message }, "monitoring downgrade failed"));
    const { rows: cronEnded } = await db.query(
      `SELECT DISTINCT customer_id FROM dev_subscriptions WHERE product_id = 'cron_pro'
       AND paid_until <= to_timestamp($1 / 1000.0) AND paid_until > to_timestamp($1 / 1000.0) - interval '2 days'`, [now()]);
    for (const { customer_id } of cronEnded) await enforceCronLimits(db, customer_id).catch((e) => log?.warn({ err: e.message }, "cron downgrade failed"));
    // Customer databases: sizes, the plan's size and count limits, plan changes (lib/customer-pg.js).
    if (customerPg?.configured) {
      const { enforcePostgres } = await import("./customer-pg.js");
      await enforcePostgres(db, customerPg, { notify, portalUrl, log }).catch((e) => log?.warn({ err: e.message }, "database limits check failed"));
    }
  }

  let timer = null;
  return {
    tick,
    start(intervalMs = 15 * 60_000) { timer = setInterval(() => tick().catch(() => {}), intervalMs); timer.unref?.(); },
    stop() { clearInterval(timer); },
  };
}
