// AI Website Doctor plans (migration 051). Free: websites hosted with us only, checked at most hourly, repairs on
// approval (restarting a stopped site stays automatic for everyone — it protects the uptime promise). Basic and Pro
// add websites hosted elsewhere, faster checks, more scans, and (Pro) automatic repairs and WhatsApp alerts.
import { activePlan } from "../dev-plans.js";

export const FREE_DOCTOR = { sites: 0, minInterval: 60, autoRepairs: false, whatsapp: false, scansPerDay: 3 };
export const ALWAYS_AUTO = new Set(["restart_app"]);

// An unlimited account (customers.unlimited): everything in Pro, with no cap on websites or scans.
const NO_CAP = 1_000_000;

export async function doctorPlan(db, customerId) {
  const { rows: [c] } = await db.query("SELECT unlimited FROM customers WHERE id = $1", [customerId]);
  if (c?.unlimited) return { plan: "pro", name: "Unlimited", paidUntil: null, sites: NO_CAP, minInterval: 5, autoRepairs: true, whatsapp: true, scansPerDay: NO_CAP, unlimited: true };
  const pro = await activePlan(db, customerId, "doctor_pro");
  if (pro) return { plan: "pro", name: pro.name, paidUntil: pro.paidUntil, ...FREE_DOCTOR, ...pro.limits };
  const basic = await activePlan(db, customerId, "doctor_basic");
  if (basic) return { plan: "basic", name: basic.name, paidUntil: basic.paidUntil, ...FREE_DOCTOR, ...basic.limits };
  return { plan: "free", name: "Free with hosting", paidUntil: null, ...FREE_DOCTOR };
}

// Within the plan: checks no more often than allowed, outside websites over the limit paused (oldest keep running).
export async function enforceDoctorLimits(db, customerId) {
  const l = await doctorPlan(db, customerId);
  await db.query("UPDATE doctor_sites SET interval_min = $2 WHERE customer_id = $1 AND interval_min < $2", [customerId, l.minInterval]);
  await db.query(`UPDATE doctor_sites d SET paused = (r.n > $2) FROM (
      SELECT id, row_number() OVER (ORDER BY created_at) AS n FROM doctor_sites WHERE customer_id = $1 AND hosting_site_id IS NULL) r
    WHERE d.id = r.id AND d.paused <> (r.n > $2)`, [customerId, l.sites]);
  await db.query("UPDATE doctor_sites SET paused = false WHERE customer_id = $1 AND hosting_site_id IS NOT NULL AND paused", [customerId]);
  return l;
}
