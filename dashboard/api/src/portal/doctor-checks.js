// Digital Support Centre (royalmancloud.com/support-centre): the Email, API, WebGuard and Speed doctors. A check takes
// seconds, so the answer comes back in the same request. Same pattern as the SEO scan: the visitor sees the score and
// how many problems there are, the problems open once the fix is paid for, and "help me fix it" reaches the team.
import { z } from "zod";
import { sha256 } from "../lib/crypto.js";
import { DOCTORS, KINDS, runDoctor } from "../lib/doctors.js";
import { lockResult } from "../lib/seo-scan.js";

export default async function doctorChecksRoutes(app, { ctx }) {
  const { db } = ctx;
  const test = ctx.cfg.env === "test";

  app.post("/api/public/doctor-check", { config: { public: true } }, async (req, reply) => {
    const b = z.object({ kind: z.enum(KINDS), target: z.string().trim().min(3).max(300) }).parse(req.body ?? {});
    const ip = sha256(`doctor-check:${req.ip}`);
    const { rows: [n] } = await db.query("SELECT count(*)::int AS mine FROM doctor_checks WHERE ip_hash = $1 AND created_at > now() - interval '1 hour'", [ip]);
    if (n.mine >= (test ? 1000 : 12)) return reply.code(429).send({ error: "You've run a lot of checks in the last hour. Please try again a little later." });
    let r;
    try {
      r = await runDoctor(b.kind, b.target, ctx);
    } catch (e) { return reply.code(400).send({ error: String(e.message).slice(0, 300) }); }
    const { rows: [row] } = await db.query("INSERT INTO doctor_checks (kind, target, score, result, ip_hash) VALUES ($1, $2, $3, $4, $5) RETURNING id", [b.kind, r.target, r.score, JSON.stringify(r), ip]);
    return reply.code(201).send({ id: row.id });
  });

  app.get("/api/public/doctor-check/:id", { config: { public: true } }, async (req, reply) => {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) return reply.code(404).send({ error: "Check not found" });
    const { rows: [c] } = await db.query("SELECT id, kind, target, score, result, owner_key, lead_at, created_at FROM doctor_checks WHERE id = $1", [id.data]);
    if (!c) return reply.code(404).send({ error: "Check not found" });
    // Open for the owner's link, or when the fix for this target has been ordered.
    let unlocked = req.query?.key === c.owner_key;
    if (!unlocked) {
      const host = c.target.split("/")[0].replace(/^www\./, "");
      const { rows } = await db.query(`SELECT 1 FROM service_requests WHERE package_id = $1 AND status <> 'cancelled' AND regexp_replace(lower(domain_name), '^www\\.', '') = $2 LIMIT 1`, [DOCTORS[c.kind].fix, host]);
      unlocked = rows.length > 0;
    }
    const { rows: [fix] } = unlocked ? { rows: [] } : await db.query("SELECT id, name, tagline, description, features, price, billing, needs_domain, delivery_days, category FROM service_packages WHERE id = $1 AND active", [DOCTORS[c.kind].fix]).catch(() => ({ rows: [] }));
    return { id: c.id, kind: c.kind, target: c.target, score: c.score, result: unlocked ? c.result : lockResult(c.result), locked: !unlocked,
      fix: fix ? { ...fix, price: Number(fix.price) } : null, lead: Boolean(c.lead_at), createdAt: c.created_at };
  });

  app.post("/api/public/doctor-check/:id/lead", { config: { public: true } }, async (req, reply) => {
    const id = z.string().uuid().parse(req.params.id);
    const b = z.object({ name: z.string().trim().min(2).max(80), email: z.string().trim().email().max(200), phone: z.string().trim().max(30).optional() }).parse(req.body ?? {});
    const { rows: [c] } = await db.query("UPDATE doctor_checks SET name = $2, email = lower($3), phone = $4, lead_at = now() WHERE id = $1 AND lead_at IS NULL RETURNING kind, target, score", [id, b.name, b.email, b.phone || null]);
    if (!c) return reply.code(404).send({ error: "Check not found, or details already sent" });
    const line = `${DOCTORS[c.kind].label} lead: ${b.name} <${b.email}>${b.phone ? `, ${b.phone}` : ""} wants help with ${c.target}, which scored ${c.score}/100.`;
    await db.query("INSERT INTO notifications (kind, subject, body, channel) VALUES ('doctor_lead', $1, $2, 'staff')", [`${DOCTORS[c.kind].label} lead: ${c.target} (${c.score}/100)`, line]);
    await ctx.automation?.notify?.(`🟢 ${line}`)?.catch?.(() => {});
    return { ok: true };
  });
}
