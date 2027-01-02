// AI Website Doctor — the owner's control centre: every website, system-wide incidents, repair jobs (approve or
// cancel), which repairs may run by themselves, quotas, the worker's health, the AI provider, and the audit trail.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { followUpSummary, outreachMail, startFollowUps, MIN_DAYS, MAX_EMAILS } from "../lib/outreach-followup.js";
import { REPAIRS, REPAIR_CODES } from "../lib/doctor/repairs.js";

export default async function doctorAdminRoutes(app, { ctx }) {
  const { db } = ctx;
  const doc = () => ctx.doctor;
  app.get("/api/doctor", { config: { perm: "read" } }, async () => {
    const { rows: sites } = await db.query(`SELECT d.id, d.domain, d.status, d.health, d.response_ms, d.last_full_at, d.last_quick_at, d.interval_min, d.checks_ok, d.checks_total, d.hosting_site_id IS NOT NULL AS hosted, d.verified_at IS NOT NULL AS verified,
        c.email AS customer, (SELECT count(*)::int FROM doctor_issues i WHERE i.site_id = d.id AND i.status = 'open') AS open_issues
      FROM doctor_sites d JOIN customers c ON c.id = d.customer_id ORDER BY d.status = 'offline' DESC, d.health NULLS FIRST LIMIT 1000`);
    const { rows: incidents } = await db.query(`SELECT i.id, i.code, i.severity, i.title, i.first_seen, i.last_seen, d.domain, c.email AS customer FROM doctor_issues i JOIN doctor_sites d ON d.id = i.site_id JOIN customers c ON c.id = d.customer_id
      WHERE i.status = 'open' AND i.severity IN ('critical','high') ORDER BY i.severity, i.first_seen DESC LIMIT 200`);
    const { rows: repairs } = await db.query(`SELECT r.id, r.code, r.status, r.stage, r.verified, r.error, r.approved_by, r.created_at, r.finished_at, r.steps, r.backup, d.domain, c.email AS customer
      FROM doctor_repairs r JOIN doctor_sites d ON d.id = r.site_id JOIN customers c ON c.id = r.customer_id ORDER BY r.created_at DESC LIMIT 200`);
    const { rows: [counts] } = await db.query(`SELECT (SELECT count(*)::int FROM doctor_scans WHERE started_at > now() - interval '1 day') AS scans_today,
        (SELECT count(*)::int FROM doctor_scans WHERE status = 'failed' AND started_at > now() - interval '1 day') AS scans_failed,
        (SELECT count(*)::int FROM doctor_repairs WHERE status = 'done') AS repaired, (SELECT count(*)::int FROM doctor_repairs WHERE status IN ('failed','rolled_back')) AS undone`);
    const worker = (await db.query("SELECT value FROM settings WHERE key = 'doctor_worker'")).rows[0]?.value ?? null;
    return { portalUrl: String(ctx.cfg.portalUrl ?? "").replace(/\/$/, ""), sites, incidents, repairs: repairs.map((r) => ({ ...r, title: REPAIRS[r.code]?.title ?? r.code })), counts, worker, aiProvider: doc().ai.provider ?? "none (built-in explanations)",
      settings: await doc().settings(), catalog: Object.fromEntries(REPAIR_CODES.map((k) => [k, { title: REPAIRS[k].title, risk: REPAIRS[k].risk, plan: REPAIRS[k].plan, defaultMode: REPAIRS[k].mode }])) };
  });
  // The owner writes to a client about their website, at any address they type (a prospect needn't have an account).
  // Sent from the separate prospecting address (lib/outreach-followup.js outreachMail); replies come back to the
  // business address.
  app.post("/api/outreach/email", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = z.object({ to: z.string().trim().email().max(200), subject: z.string().trim().min(2).max(150), body: z.string().trim().min(1).max(5000), domain: z.string().trim().max(253).default("") }).parse(req.body);
    const out = outreachMail(ctx);
    if (!out.ready) return reply.code(409).send({ error: out.why });
    const r = await out.send({ to: b.to, subject: b.subject, text: b.body });
    if (!r.ok) return reply.code(502).send({ error: `The email wasn't sent: ${r.error}` });
    await db.query("INSERT INTO outreach_emails (to_email, domain, subject, body) VALUES (lower($1), $2, $3, $4)", [b.to, b.domain.toLowerCase().replace(/^www\./, ""), b.subject, b.body]);
    await audit(db, req, "outreach.email", "email", { to: b.to, subject: b.subject });
    return { ok: true };
  });
  // How many are due a follow-up, and one press to send them all (see lib/outreach-followup.js for the safeguards).
  app.get("/api/outreach/followups", { config: { perm: "billing.manage" } }, async () => followUpSummary(ctx));
  app.post("/api/outreach/follow-up-all", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const only = z.object({ people: z.array(z.object({ email: z.string().max(200), domain: z.string().max(200).optional() })).min(1).max(200).optional() }).parse(req.body ?? {}).people ?? null;
    const r = await startFollowUps(ctx, { only, audit: (n) => audit(db, req, "outreach.follow_up_all", "email", { queued: n, picked: !!only }) });
    if (r.already) return reply.code(409).send({ error: "A follow-up run is already sending. Wait for it to finish." });
    if (r.error) return reply.code(409).send({ error: r.error });
    if (!r.queued) return reply.code(409).send({ error: `Nobody is due. People are only written to again ${MIN_DAYS} days after the last email, up to ${MAX_EMAILS} emails each, and never after they reply or become a customer.` });
    return { ok: true, queued: r.queued };
  });
  app.get("/api/outreach/history", { config: { perm: "billing.manage" } }, async () =>
    (await db.query('SELECT id, to_email AS "to", domain, subject, body, sent_at AS at FROM outreach_emails ORDER BY sent_at DESC LIMIT 500')).rows);
  app.post("/api/doctor/settings", { config: { perm: "billing.manage" } }, async (req) => {
    const b = z.object({ enabled: z.boolean().optional(), repairs: z.partialRecord(z.enum(REPAIR_CODES), z.enum(["auto", "approval", "off"])).optional(),
      maxSites: z.number().int().min(1).max(500).optional(), scansPerDay: z.number().int().min(1).max(1000).optional(), defaultInterval: z.number().int().refine((n) => [5, 15, 30, 60, 1440].includes(n)).optional() }).parse(req.body);
    const cur = await doc().settings();
    const next = { ...cur, ...b, repairs: { ...cur.repairs, ...(b.repairs ?? {}) } };
    await db.query("INSERT INTO settings (key, value) VALUES ('doctor', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(next)]);
    await audit(db, req, "doctor.settings", "settings", b);
    return next;
  });
  app.post("/api/doctor/repairs/:id/approve", { config: { perm: "billing.manage" } }, async (req, reply) => {
    try { await doc().approve(req.params.id, `owner ${req.user?.email ?? ""}`.trim()); } catch (e) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
    await audit(db, req, "doctor.repair_approve", "doctor_repair", { id: req.params.id });
    doc().runRepairs().catch(() => {});
    return { ok: true };
  });
  app.post("/api/doctor/repairs/:id/cancel", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const { rowCount } = await db.query("UPDATE doctor_repairs SET status = 'cancelled', stage = 'cancelled' WHERE id = $1 AND status IN ('needs_approval','queued')", [req.params.id]);
    if (!rowCount) return reply.code(409).send({ error: "only a waiting repair can be cancelled" });
    await audit(db, req, "doctor.repair_cancel", "doctor_repair", { id: req.params.id });
    return { ok: true };
  });
  app.post("/api/doctor/repairs/:id/rollback", { config: { perm: "billing.manage" } }, async (req, reply) => {
    try { await doc().rollback(req.params.id, `owner ${req.user?.email ?? ""}`.trim()); } catch (e) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
    await audit(db, req, "doctor.repair_rollback", "doctor_repair", { id: req.params.id });
    return { ok: true };
  });
  // "Fix now": every safe repair for a website we host, started by the owner. Websites hosted elsewhere can't be
  // changed from here.
  app.post("/api/doctor/sites/:id/fix", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const { rows: [s] } = await db.query("SELECT id, domain, hosting_site_id FROM doctor_sites WHERE id = $1", [req.params.id]).catch(() => ({ rows: [] }));
    if (!s) return reply.code(404).send({ error: "website not found" });
    if (!s.hosting_site_id) return reply.code(409).send({ error: "this website is hosted elsewhere — move it to Royalman Cloud to repair it from here" });
    const { rows } = await db.query("SELECT id, repair FROM doctor_issues WHERE site_id = $1 AND status = 'open' AND repair IS NOT NULL", [s.id]);
    let started = 0;
    for (const i of rows.filter((x) => REPAIRS[x.repair]?.risk === "low")) {
      try {
        const id = await doc().request(i.id, { by: `owner ${req.user?.email ?? ""}`.trim(), approved: true });
        await db.query("UPDATE doctor_repairs SET status = 'queued', stage = 'queued' WHERE id = $1 AND status = 'needs_approval'", [id]);
        started++;
      } catch { /* switched off, or no longer open */ }
    }
    if (!started) return reply.code(409).send({ error: "nothing here can be repaired automatically — open the website's problems and fix them by hand" });
    await audit(db, req, "doctor.fix_now", "doctor_site", { domain: s.domain, repairs: started });
    doc().runRepairs(5).catch(() => {});
    return { started };
  });
  app.post("/api/doctor/sites/:id/scan", { config: { perm: "billing.manage" } }, async (req, reply) => {
    try { const r = await doc().scanSite(req.params.id, "full"); return { health: r.health, status: r.status, issues: r.issues.length }; }
    catch (e) { return reply.code(400).send({ error: e.message }); }
  });
}
