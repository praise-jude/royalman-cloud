// Admin Control Center engine.
// Every risky action goes through `request()`: the policy says whether it runs now ("auto") or waits in the
// approval queue ("approval"). Route modules register the executor for each action kind, so the same code
// runs whether a person clicked it, an approval released it, or the automation tick proposed it.
import { audit } from "./audit.js";
import { verifyTotp } from "./crypto.js";

export const ACTIONS = {
  "app.deploy":              { category: "Applications", label: "Deploy (button or git push)", mode: "auto", risk: "low" },
  "app.rollback":            { category: "Applications", label: "Roll back to previous image", mode: "auto", risk: "low" },
  "app.stop":                { category: "Applications", label: "Stop an application", mode: "approval", risk: "medium" },
  "app.limits":              { category: "Applications", label: "Raise CPU/RAM limits (proposed when an app runs hot)", mode: "approval", risk: "low" },
  "db.restore":              { category: "Data", label: "Restore a backup into a NEW database", mode: "auto", risk: "medium" },
  "db.swap":                 { category: "Data", label: "Replace a live database with a restored copy", mode: "approval", risk: "high" },
  "dns.change":              { category: "Domains", label: "DNS change request / cutover (applied by you at the registrar)", mode: "approval", risk: "high", locked: true },
  "vps.create_internal":     { category: "VPS", label: "Create internal VPS", mode: "auto", risk: "low" },
  "vps.reinstall":           { category: "VPS", label: "Reinstall a VPS (wipes disk)", mode: "approval", risk: "high" },
  "vps.delete":              { category: "VPS", label: "Delete a VPS (final snapshot kept 7 days)", mode: "approval", risk: "high" },
  "vps.suspend_unpaid":      { category: "Billing", label: "Suspend customer VPS 3 days after a failed payment", mode: "auto", risk: "medium" },
  "vps.delete_unpaid":       { category: "Billing", label: "Delete customer VPS 14 days after a failed payment", mode: "approval", risk: "high" },
  "vpn.revoke_stale":        { category: "VPN", label: "Revoke team devices unused for 30 days", mode: "approval", risk: "low" },
  "integration.redeploy":    { category: "Integrations", label: "Redeploy apps after a key rotation", mode: "auto", risk: "medium" },
  "ai.budget":               { category: "AI", label: "Raise a product's AI budget", mode: "approval", risk: "medium" },
  "billing.refund":          { category: "Billing", label: "Refund a customer for a failed domain/hosting item", mode: "approval", risk: "medium" },
  "forex.executor_on":       { category: "Forex", label: "Enable live order execution on an account", mode: "approval", risk: "high", locked: true },
  "user.promote_admin":      { category: "Users", label: "Give someone the Admin role", mode: "approval", risk: "high", locked: true },
};

// Always automatic — shown in the Control Center so the owner can see what runs without them.
export const BUILT_IN = [
  { name: "Zero-downtime deploys + auto-rollback", what: "Failed build, tests or health check → old version keeps serving.", where: "Deploy engine" },
  { name: "Container self-healing", what: "Crashed containers restart automatically (restart: unless-stopped).", where: "Docker" },
  { name: "HTTPS certificates", what: "Issued and renewed automatically by Caddy (Let's Encrypt).", where: "Caddy" },
  { name: "Nightly encrypted backups", what: "02:00 WAT databases, 03:00 files & config → local + Backblaze B2.", where: "restic · cron" },
  { name: "Monthly restore test", what: "Latest backup restored into a scratch container and checked.", where: "restic · cron" },
  { name: "Security updates", what: "OS security patches install themselves.", where: "unattended-upgrades" },
  { name: "Brute-force blocking", what: "IPs with repeated SSH failures are banned.", where: "fail2ban" },
  { name: "Alerts", what: "App down, disk > 85%, backup failure, cert < 14 days → email/Telegram within 5 min.", where: "Prometheus + Alertmanager" },
];

const RISK_RANK = { low: 0, medium: 1, high: 2 };

export function createAutomation(ctx) {
  const { db, sealer, cfg } = ctx;
  const executors = new Map();
  let timer = null;

  async function modeFor(kind) {
    const def = ACTIONS[kind];
    if (!def) throw new Error(`unknown action ${kind}`);
    if (def.locked) return def.mode;
    const { rows: [p] } = await db.query("SELECT mode FROM automation_policy WHERE action = $1", [kind]);
    return p?.mode ?? def.mode;
  }

  async function notify(text) {
    const t = cfg.telegram;
    if (!t?.token || !t.chatId) return;
    await fetch(`https://api.telegram.org/bot${t.token}/sendMessage`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: t.chatId, text: cfg.dashboardUrl ? `${text}\n${cfg.dashboardUrl}/control` : text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(5000),
    }).catch(() => {});
  }

  async function execute(kind, payload, actor) {
    const fn = executors.get(kind);
    if (!fn) throw new Error(`no executor registered for ${kind}`);
    return (await fn(payload, actor)) ?? { ok: true };
  }

  return {
    ACTIONS, BUILT_IN, modeFor,
    register(kind, fn) { executors.set(kind, fn); },

    // → { status: "executed", result } | { status: "pending", approvalId }
    async request({ kind, title, summary, payload = {}, dedupeKey, req, source = "user", risk }) {
      const def = ACTIONS[kind];
      const actor = req?.user ? { id: req.user.id, name: req.user.name } : { id: null, name: "automation" };
      if ((await modeFor(kind)) === "auto") {
        const result = await execute(kind, payload, actor);
        await audit(db, { user: req?.user ?? { id: null, name: "automation" }, ip: req?.ip }, kind, title, { auto: true, ...(result?.auditDetail ?? {}) });
        return { status: "executed", result };
      }
      const { rows } = await db.query(
        `INSERT INTO approvals (kind, title, summary, payload, risk, dedupe_key, source, requested_by, requested_by_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (dedupe_key) WHERE status = 'pending' AND dedupe_key IS NOT NULL DO NOTHING RETURNING id`,
        [kind, title, summary, JSON.stringify(payload), risk ?? def.risk, dedupeKey ?? null, source, actor.name, actor.id]);
      if (!rows.length) {
        const { rows: [ex] } = await db.query("SELECT id FROM approvals WHERE dedupe_key = $1 AND status = 'pending'", [dedupeKey]);
        return { status: "pending", approvalId: ex.id, duplicate: true };
      }
      await audit(db, { user: req?.user ?? { id: null, name: "automation" }, ip: req?.ip }, "approval.requested", title, { kind, approval: rows[0].id });
      await notify(`🟡 Approval needed (${risk ?? def.risk} risk): ${title}\n${summary}`);
      return { status: "pending", approvalId: rows[0].id };
    },

    // High-risk approvals require a fresh TOTP code from the deciding admin.
    async decide(id, approve, user, { totp, reason, ip } = {}) {
      const { rows: [a] } = await db.query("SELECT * FROM approvals WHERE id = $1", [id]).catch(() => ({ rows: [] }));
      if (!a) throw Object.assign(new Error("no such approval"), { statusCode: 404 });
      if (a.status !== "pending") throw Object.assign(new Error(`already ${a.status}`), { statusCode: 409 });
      if (new Date(a.expires_at) < new Date()) {
        await db.query("UPDATE approvals SET status = 'expired' WHERE id = $1", [id]);
        throw Object.assign(new Error("this request expired — ask for it again"), { statusCode: 409 });
      }
      if (approve && RISK_RANK[a.risk] >= RISK_RANK.high && (user.totp_enabled || cfg.adminMfaRequired)) {
        if (!user.totp_enabled) throw Object.assign(new Error("enrol TOTP before approving high-risk actions"), { statusCode: 403 });
        const counter = verifyTotp(await sealer.open(user.totp_secret_enc), totp);
        if (counter === null || (user.totp_last_counter !== null && counter <= Number(user.totp_last_counter))) throw Object.assign(new Error("a current 6-digit code is required for high-risk approvals"), { statusCode: 401 });
        await db.query("UPDATE users SET totp_last_counter = $2 WHERE id = $1", [user.id, counter]);
      }
      const req = { user, ip };
      if (!approve) {
        await db.query("UPDATE approvals SET status = 'rejected', decided_by = $2, decided_at = now(), reason = $3 WHERE id = $1", [id, user.name, reason ?? null]);
        await audit(db, req, "approval.rejected", a.title, { kind: a.kind, reason });
        return { status: "rejected" };
      }
      await db.query("UPDATE approvals SET status = 'approved', decided_by = $2, decided_at = now(), reason = $3 WHERE id = $1", [id, user.name, reason ?? null]);
      await audit(db, req, "approval.approved", a.title, { kind: a.kind });
      try {
        const result = await execute(a.kind, a.payload, { id: user.id, name: user.name, approvedRequestFrom: a.requested_by });
        await db.query("UPDATE approvals SET status = 'executed', result = $2 WHERE id = $1", [id, JSON.stringify(result)]);
        await audit(db, req, a.kind, a.title, { approval: id, requestedBy: a.requested_by });
        return { status: "executed", result };
      } catch (e) {
        await db.query("UPDATE approvals SET status = 'failed', result = $2 WHERE id = $1", [id, JSON.stringify({ error: e.message })]);
        await audit(db, req, "approval.failed", a.title, { kind: a.kind, error: e.message });
        await notify(`🔴 Approved action failed: ${a.title}\n${e.message}`);
        return { status: "failed", error: e.message };
      }
    },

    // One automation pass. Safe follow-ups run; risky ones become proposals. Idempotent (dedupe keys).
    async tick() {
      const done = { expired: 0, proposals: 0, executed: 0 };
      done.expired = (await db.query("UPDATE approvals SET status = 'expired' WHERE status = 'pending' AND expires_at < now()")).rowCount ?? 0;
      for (const check of this.checks) {
        for (const p of await check().catch((e) => { ctx.log?.warn({ err: e.message }, "automation check failed"); return []; })) {
          const r = await this.request({ ...p, source: "automation" }).catch((e) => ({ status: "error", error: e.message }));
          if (r.status === "executed") done.executed++;
          else if (r.status === "pending" && !r.duplicate) done.proposals++;
        }
      }
      await db.query("INSERT INTO settings (key, value) VALUES ('automation_last_run', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
        [JSON.stringify({ at: new Date().toISOString(), ...done })]);
      return done;
    },
    checks: [],
    addCheck(fn) { this.checks.push(fn); },
    start(intervalMs = 60_000) { timer = setInterval(() => this.tick().catch(() => {}), intervalMs); timer.unref?.(); },
    stop() { clearInterval(timer); },
    notify,
  };
}
