// Admin Control Center: approval queue, automation policy, what ran automatically, and notices.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { getSetting } from "./overview.js";
import { registrarName } from "../lib/registrar.js";
import { verifyTotp } from "../lib/crypto.js";

export default async function controlRoutes(app, { ctx }) {
  const { db, automation, cfg } = ctx;

  app.get("/api/control", { config: { perm: "read" } }, async (req) => {
    const { rows: pending } = await db.query("SELECT * FROM approvals WHERE status = 'pending' AND expires_at > now() ORDER BY CASE risk WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, created_at");
    const { rows: decided } = await db.query("SELECT id, kind, title, risk, status, requested_by, decided_by, decided_at, reason, result, source FROM approvals WHERE status <> 'pending' ORDER BY COALESCE(decided_at, created_at) DESC LIMIT 25");
    const { rows: overrides } = await db.query("SELECT action, mode, updated_by, updated_at FROM automation_policy");
    const ov = Object.fromEntries(overrides.map((o) => [o.action, o]));
    const { rows: autoActs } = await db.query(
      `SELECT at, actor, action, target, detail FROM audit_log
       WHERE (detail->>'auto') = 'true' OR actor = 'automation' OR actor LIKE 'github:%' ORDER BY at DESC LIMIT 30`);
    const { rows: [counts] } = await db.query(
      `SELECT (SELECT count(*) FROM audit_log WHERE ((detail->>'auto') = 'true') AND at > now() - interval '24 hours')::int AS auto_today,
              (SELECT count(*) FROM approvals WHERE status = 'executed' AND decided_at > now() - interval '24 hours')::int AS approved_today,
              (SELECT count(*) FROM deployments WHERE status = 'failed' AND started_at > now() - interval '24 hours')::int AS failed_deploys`);

    const notices = [];
    const { rows: expiring } = await db.query("SELECT name, env_key, expires_at FROM integrations WHERE expires_at IS NOT NULL AND expires_at < now() + interval '14 days'");
    for (const i of expiring) notices.push({ level: "warn", title: `${i.name} key expires in ${Math.max(0, Math.ceil((new Date(i.expires_at) - Date.now()) / 86400000))} days`, body: `Rotate ${i.env_key} in API services before then.`, link: { screen: "api" } });
    const bal = (await db.query("SELECT value FROM settings WHERE key = 'registrar_balance'")).rows[0]?.value;
    if (bal?.paused) notices.push({ level: "bad", title: "Domain sales are paused — reseller balance too low", body: `Available ${Number(bal.available).toFixed(2)} ${bal.currency}${bal.cheapest ? `; the cheapest domain on sale costs ${Number(bal.cheapest).toFixed(2)} ${bal.currency}, so add at least ${Math.max(0.01, bal.cheapest - bal.available).toFixed(2)} ${bal.currency} (more to sell several)` : ""}. Top up ${registrarName(cfg.registrar.provider)}; sales resume automatically within 15 minutes.`, link: { screen: "business" } });
    else if (bal?.low) notices.push({ level: "warn", title: `${registrarName(cfg.registrar.provider)} balance is low: ${Number(bal.available).toFixed(2)} ${bal.currency}`, body: "Top up soon so paid orders register straight away.", link: { screen: "business" } });
    if (bal?.error) notices.push({ level: "warn", title: `Can't read the ${registrarName(cfg.registrar.provider)} balance`, body: bal.error, link: { screen: "pricing" } });
    const { rows: failedTasks } = await db.query("SELECT kind, result, finished_at FROM host_tasks WHERE status = 'failed' AND finished_at > now() - interval '24 hours'");
    for (const t of failedTasks) notices.push({ level: "bad", title: `Host task failed: ${t.kind}`, body: (t.result || "").slice(0, 200), link: { screen: "security" } });
    const { rows: [stuck] } = await db.query("SELECT count(*)::int AS n FROM host_tasks WHERE status = 'pending' AND created_at < now() - interval '5 minutes'");
    if (stuck.n) notices.push({ level: "warn", title: `${stuck.n} host task(s) waiting over 5 minutes`, body: "These were made for the old server setup and nothing runs them now — they can be ignored", link: { screen: "security" } });
    const { rows: failedDeps } = await db.query("SELECT a.name, d.error FROM deployments d JOIN apps a ON a.id = d.app_id WHERE d.status = 'failed' AND d.started_at > now() - interval '24 hours'");
    for (const d of failedDeps) notices.push({ level: "dim", title: `${d.name}: deploy failed and was rolled back automatically`, body: d.error ?? "", link: { screen: "apps" } });

    return {
      pending: pending.map((a) => ({ id: a.id, kind: a.kind, category: automation.ACTIONS[a.kind]?.category, title: a.title, summary: a.summary, risk: a.risk, source: a.source, requestedBy: a.requested_by, createdAt: a.created_at, expiresAt: a.expires_at, needsTotp: a.risk === "high" && (cfg.adminMfaRequired || !!req.user?.totp_enabled) })),
      decided,
      policy: Object.entries(automation.ACTIONS).map(([action, d]) => ({ action, category: d.category, label: d.label, risk: d.risk, locked: !!d.locked, defaultMode: d.mode, mode: d.locked ? d.mode : ov[action]?.mode ?? d.mode, updatedBy: ov[action]?.updated_by ?? null })),
      builtIn: automation.BUILT_IN,
      activity: autoActs,
      notices,
      stats: { pending: pending.length, autoToday: counts.auto_today, approvedToday: counts.approved_today, failedDeploys: counts.failed_deploys },
      lastRun: await getSetting(db, "automation_last_run"),
    };
  });

  const decideBody = z.object({ totp: z.string().regex(/^\d{6}$/).optional(), reason: z.string().max(500).optional() });

  app.post("/api/control/approvals/:id/approve", { config: { perm: "approvals.decide" } }, async (req) => {
    const b = decideBody.parse(req.body ?? {});
    return automation.decide(req.params.id, true, req.user, { ...b, ip: req.ip });
  });

  app.post("/api/control/approvals/:id/reject", { config: { perm: "approvals.decide" } }, async (req) => {
    const b = decideBody.parse(req.body ?? {});
    return automation.decide(req.params.id, false, req.user, { ...b, ip: req.ip });
  });

  // Making a high-risk action automatic needs a TOTP code; locked actions can never be automatic.
  app.put("/api/control/policy/:action", { config: { perm: "automation.manage" } }, async (req, reply) => {
    const b = z.object({ mode: z.enum(["auto", "approval"]), totp: z.string().regex(/^\d{6}$/).optional() }).parse(req.body);
    const def = automation.ACTIONS[req.params.action];
    if (!def) return reply.code(404).send({ error: "unknown action" });
    if (def.locked) return reply.code(409).send({ error: "this action always needs approval" });
    if (b.mode === "auto" && def.risk === "high") {
      const u = req.user;
      const ok = (!u.totp_enabled && !cfg.adminMfaRequired) || (u.totp_enabled && verifyTotp(await ctx.sealer.open(u.totp_secret_enc), b.totp) !== null);
      if (!ok) return reply.code(401).send({ error: "a current 6-digit code is required to automate a high-risk action" });
    }
    await db.query("INSERT INTO automation_policy (action, mode, updated_by) VALUES ($1,$2,$3) ON CONFLICT (action) DO UPDATE SET mode = EXCLUDED.mode, updated_by = EXCLUDED.updated_by, updated_at = now()", [req.params.action, b.mode, req.user.name]);
    await audit(db, req, "automation.policy", req.params.action, { mode: b.mode });
    return { ok: true };
  });

  app.post("/api/control/automation/run", { config: { perm: "automation.manage" } }, async (req) => {
    const r = await automation.tick();
    await audit(db, req, "automation.run_now", "tick", r);
    return r;
  });
}
