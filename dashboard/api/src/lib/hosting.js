// Web hosting (docs/HOSTING.md): the API side. The API runs without root, so every change on the server is a job
// file for scripts/linux/hostctl.mjs (root, started by royalman-hostctl.path): queue/<id>.json → results/<id>.json.
// The provisioner (admin worker, every 30 s) turns paid hosting orders into accounts and emails the customer.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { newAccountName } from "./hosting-config.js";

export const newPassword = () => crypto.randomBytes(18).toString("base64").replace(/[^A-Za-z0-9]/g, "").slice(0, 20).padEnd(20, "x");

// Filesystem job queue. `dir` is /var/lib/royalman/host-jobs (HOSTING_JOBS_DIR); without it hosting is off.
export function createHostQueue(dir, { timeoutMs = 90_000, pollMs = 500 } = {}) {
  const enabled = !!dir && fs.existsSync(path.join(dir, "queue"));
  return {
    enabled,
    async run(job) {
      if (!enabled) throw new Error("hosting is not set up on this server yet");
      const id = crypto.randomUUID();
      const tmp = path.join(dir, "queue", `.${id}.tmp`);
      fs.writeFileSync(tmp, JSON.stringify(job), { mode: 0o600 });
      fs.renameSync(tmp, path.join(dir, "queue", `${id}.json`)); // appears complete, never half-written
      const result = path.join(dir, "results", `${id}.json`);
      for (let waited = 0; waited < timeoutMs; waited += pollMs) {
        if (fs.existsSync(result)) {
          const out = JSON.parse(fs.readFileSync(result, "utf8"));
          fs.rmSync(result, { force: true });
          if (!out.ok) throw new Error(out.error || "hosting job failed");
          return out.result;
        }
        await new Promise((r) => setTimeout(r, pollMs));
      }
      throw new Error("the server didn't answer in time — it will be retried");
    },
  };
}

export function createHosting({ db, cfg, queue, mailer, log }) {
  const base = cfg.appsBaseDomain || "royalmancloud.com";
  const tempDomain = (account) => `h-${account}.${base}`;

  async function notify(customerId, kind, subject, body, key) {
    const { rows } = await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id", [customerId, kind, subject, body, key]);
    const m = typeof mailer === "function" ? mailer() : mailer;
    if (rows.length) await m?.deliver(rows[0].id).catch(() => {});
  }

  // One paid order → one account. Claims the row first so two workers never set up the same order twice.
  async function provisionOne(svc) {
    const { rows: [claimed] } = await db.query("UPDATE hosting_services SET status = 'provisioning', last_error = NULL WHERE id = $1 AND status = 'pending_provisioning' RETURNING *", [svc.id]);
    if (!claimed) return null;
    const { rows: [plan] } = await db.query("SELECT * FROM hosting_plans WHERE id = $1", [claimed.plan_id]);
    let account = claimed.account;
    for (let i = 0; !account && i < 5; i++) {
      const name = newAccountName();
      const { rowCount } = await db.query("UPDATE hosting_services SET account = $2 WHERE id = $1 AND account IS NULL AND NOT EXISTS (SELECT 1 FROM hosting_services WHERE account = $2)", [claimed.id, name]);
      if (rowCount) account = name;
    }
    try {
      const domain = tempDomain(account);
      await queue.run({ action: "create_account", user: account, sftpPassword: newPassword(), dbPassword: newPassword(), domain, plan });
      await db.query("INSERT INTO hosting_sites (service_id, domain, temporary, status) VALUES ($1,$2,true,'active') ON CONFLICT (domain) DO UPDATE SET status = 'active'", [claimed.id, domain]);
      const months = claimed.billing_cycle === "annual" ? 12 : 1;
      await db.query(`UPDATE hosting_services SET status = 'active', paid_until = COALESCE(paid_until, now() + interval '${months} months') WHERE id = $1`, [claimed.id]);
      await notify(claimed.customer_id, "hosting_ready", `Your ${plan?.name ?? ""} hosting is ready`.replace("  ", " "),
        `Your hosting account is set up.\n\nYour website is already online at https://${domain} — you can add your own domain in your account.\n\nTo upload your website: open ${cfg.portalUrl || ""}/account/hosting, press "Set SFTP password", and use the details shown there with FileZilla or any SFTP app.`,
        `hosting_ready:${claimed.id}`);
      return { account, domain };
    } catch (e) {
      // Back to the queue (retried next round) unless the error is permanent; the owner sees it in the admin.
      await db.query("UPDATE hosting_services SET status = 'pending_provisioning', last_error = $2 WHERE id = $1", [claimed.id, String(e.message).slice(0, 500)]);
      log?.warn({ err: e.message, service: claimed.id }, "hosting setup failed");
      throw e;
    }
  }

  async function tick() {
    if (!queue.enabled) return 0;
    const { rows } = await db.query("SELECT * FROM hosting_services WHERE status = 'pending_provisioning' ORDER BY created_at LIMIT 5");
    let done = 0;
    for (const s of rows) if (await provisionOne(s).catch(() => null)) done++;
    return done;
  }

  let timer = null;
  return {
    tempDomain, provisionOne, tick,
    run: (job) => queue.run(job),
    enabled: queue.enabled,
    start(ms = 30_000) { if (!queue.enabled) return; tick().catch(() => {}); timer = setInterval(() => tick().catch(() => {}), ms); timer.unref?.(); },
    stop() { clearInterval(timer); },
  };
}
