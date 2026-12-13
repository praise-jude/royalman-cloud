// Account → Reminders (lib/reminders.js). Free. Domain expiry dates are shown alongside (they have their own emails).
import { z } from "zod";
import { KINDS, STEPS, addMonths, daysLeft, today } from "../lib/reminders.js";

export default async function reminderRoutes(app, { ctx }) {
  const { db } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const Body = z.object({ kind: z.enum(Object.keys(KINDS)), title: z.string().trim().min(2).max(100),
    due: z.string().regex(/^20\d{2}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d)),
    repeat: z.enum(["none", "monthly", "quarterly", "yearly"]).default("none"), notes: z.string().trim().max(300).default("") });
  const mine = async (req) => /^[0-9a-f-]{36}$/i.test(req.params.id)
    ? (await db.query("SELECT *, to_char(due_date, 'YYYY-MM-DD') AS due FROM customer_reminders WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id])).rows[0] : null;

  app.get("/api/account/reminders", { config: { customer: true } }, async (req) => {
    const { rows } = await db.query("SELECT id, kind, title, to_char(due_date, 'YYYY-MM-DD') AS due, repeat, notes FROM customer_reminders WHERE customer_id = $1 ORDER BY due_date", [req.customer.id]);
    const { rows: domains } = await db.query("SELECT name, to_char(expires_at, 'YYYY-MM-DD') AS due FROM customer_domains WHERE customer_id = $1 AND status IN ('active', 'renewal_due') AND expires_at IS NOT NULL ORDER BY expires_at", [req.customer.id]);
    const now = today();
    return { kinds: KINDS, email: req.customer.email, emailVerified: !!req.customer.email_verified_at,
      reminders: rows.map((r) => ({ ...r, daysLeft: daysLeft(r.due, now) })), domains: domains.map((d) => ({ ...d, daysLeft: daysLeft(d.due, now) })) };
  });
  app.post("/api/account/reminders", { config: { customer: true } }, async (req, reply) => {
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your account email first, so the reminders reach you");
    const b = Body.safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "say what it is and the date it is due");
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM customer_reminders WHERE customer_id = $1", [req.customer.id]);
    if (n.n >= 50) return bad(reply, 400, "up to 50 reminders — remove one you no longer need");
    const v = b.data;
    const { rows: [r] } = await db.query("INSERT INTO customer_reminders (customer_id, kind, title, due_date, repeat, notes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
      [req.customer.id, v.kind, v.title, v.due, v.repeat, v.notes]);
    return reply.code(201).send(r);
  });
  // Done: a repeating reminder moves to its next date, a one-off is removed.
  app.post("/api/account/reminders/:id/done", { config: { customer: true } }, async (req, reply) => {
    const r = await mine(req);
    if (!r) return bad(reply, 404, "reminder not found");
    if (r.repeat === "none") { await db.query("DELETE FROM customer_reminders WHERE id = $1", [r.id]); return { removed: true }; }
    const next = addMonths(r.due, STEPS[r.repeat]);
    await db.query("UPDATE customer_reminders SET due_date = $2 WHERE id = $1", [r.id, next]);
    return { due: next };
  });
  app.delete("/api/account/reminders/:id", { config: { customer: true } }, async (req, reply) => {
    const r = await mine(req);
    if (!r) return bad(reply, 404, "reminder not found");
    await db.query("DELETE FROM customer_reminders WHERE id = $1", [r.id]);
    return { ok: true };
  });
}
