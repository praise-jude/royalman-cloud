// Business reminders: dates a business must not miss (CAC annual returns, tax, licences, rent, domain and others).
// The owner is emailed 30, 7 and 1 days before, on the day, and once after it has passed.
import { notifier } from "./virtual-accounts.js";

export const KINDS = { cac: "CAC annual return", tax: "Tax filing", licence: "Licence or permit renewal", rent: "Rent", domain: "Domain or website renewal", ndpa: "Data protection (NDPC)", other: "Other" };
export const STEPS = { monthly: 1, quarterly: 3, yearly: 12 };
const day = 86_400_000;
// Today in Lagos (UTC+1, no daylight saving).
export const today = (now = Date.now()) => new Date(now + 3_600_000).toISOString().slice(0, 10);
export const daysLeft = (due, from = today()) => Math.round((Date.parse(due) - Date.parse(from)) / day);
// Same day-of-month next time, or the month's last day when there isn't one (31 Jan + 1 month → 28/29 Feb).
export function addMonths(date, n) {
  const [y, m, d] = date.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}
// Which message is due now: "30", "7", "1", "0" days, "late", or nothing.
export const stage = (left) => (left < 0 ? "late" : [0, 1, 7, 30].find((n) => left <= n)?.toString() ?? null);

export function createReminderCheck(ctx) {
  let last = 0;
  return async () => {
    if (Date.now() - last < (ctx.cfg.env === "test" ? 0 : 3_600_000)) return [];
    last = Date.now();
    const now = today();
    const { rows } = await ctx.db.query(`SELECT id, customer_id, kind, title, notes, to_char(due_date, 'YYYY-MM-DD') AS due FROM customer_reminders
      WHERE due_date <= $1::date + 30 AND due_date > $1::date - 14`, [now]);
    for (const r of rows) {
      const left = daysLeft(r.due, now), s = stage(left);
      if (s === null) continue;
      const when = left < 0 ? `was due on ${r.due}` : left === 0 ? "is due today" : `is due in ${left} day${left === 1 ? "" : "s"} (${r.due})`;
      const help = r.kind === "cac" ? `\n\nWe can help you file it: ${ctx.cfg.portalUrl}/contact` : "";
      await notifier(ctx)(r.customer_id, "reminder", `Reminder: ${r.title} ${when}`,
        `${r.title} ${when}.${r.notes ? `\nYour note: ${r.notes}` : ""}${help}\n\nMark it done or change the date: ${ctx.cfg.portalUrl}/account/reminders`, `reminder:${r.id}:${r.due}:${s}`);
    }
    return [];
  };
}
