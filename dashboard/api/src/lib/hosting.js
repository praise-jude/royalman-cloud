// Web hosting (docs/HOSTING.md): the API side. The API runs without root, so every change on the server is a job
// file for scripts/linux/hostctl.mjs (root, started by royalman-hostctl.path): queue/<id>.json → results/<id>.json.
// The provisioner (admin worker, every 30 s) turns paid hosting orders into accounts and emails the customer.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { APP_PORTS, PREVIEWS_MAX, backupPolicy, newAccountName } from "./hosting-config.js";
import { previewHost, previewSlug, remoteHead, remoteRefs } from "./hosting-git.js";
import { createCdn } from "./cdn.js";
import { createHostingUptime } from "./hosting-uptime.js";
import { measure } from "./page-weight.js";

export const newPassword = () => crypto.randomBytes(18).toString("base64").replace(/[^A-Za-z0-9]/g, "").slice(0, 20).padEnd(20, "x");

// Filesystem job queue. `dir` is /var/lib/royalman/host-jobs (HOSTING_JOBS_DIR); without it hosting is off.
export function createHostQueue(dir, { timeoutMs = 90_000, pollMs = 500 } = {}) {
  const enabled = !!dir && fs.existsSync(path.join(dir, "queue"));
  return {
    enabled,
    async run(job, { timeoutMs: wait = timeoutMs } = {}) {
      if (!enabled) throw new Error("hosting is not set up on this server yet");
      const id = crypto.randomUUID();
      const tmp = path.join(dir, "queue", `.${id}.tmp`);
      fs.writeFileSync(tmp, JSON.stringify(job), { mode: 0o600 });
      fs.renameSync(tmp, path.join(dir, "queue", `${id}.json`)); // appears complete, never half-written
      const result = path.join(dir, "results", `${id}.json`);
      for (let waited = 0; waited < wait; waited += pollMs) {
        if (fs.existsSync(result)) {
          const out = JSON.parse(fs.readFileSync(result, "utf8"));
          fs.rmSync(result, { force: true });
          if (!out.ok) throw Object.assign(new Error(out.error || "hosting job failed"), { log: out.log });
          return out.result;
        }
        await new Promise((r) => setTimeout(r, pollMs));
      }
      throw new Error("the server didn't answer in time — it will be retried");
    },
  };
}

const LONG_MS = 35 * 60_000; // backups, restores, WordPress: the root helper allows 30 minutes per step
// How full the server's disk is, in %. Customer backups must never fill it (the database and every site share it).
export const rootDiskUsedPct = () => { try { const d = fs.statfsSync("/"); return Math.round((1 - d.bavail / d.blocks) * 100); } catch { return 0; } };
export const backupStamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15); // 20261118-020000

// Long jobs on one account (backup, restore, WordPress). Only one at a time per account (hosting_services.job);
// start() claims the account and returns at once, the work carries on in the background and records its outcome.
// Each site's app gets its own local port, chosen once (the unique column settles a race between two sites).
export async function ensurePort(db, site) {
  if (site.run_port) return site.run_port;
  for (let i = 0; i < 20; i++) {
    const port = APP_PORTS.min + crypto.randomInt(APP_PORTS.max - APP_PORTS.min + 1);
    try {
      const { rows: [r] } = await db.query("UPDATE hosting_sites SET run_port = COALESCE(run_port, $2) WHERE id = $1 RETURNING run_port", [site.id, port]);
      site.run_port = r.run_port;
      return r.run_port;
    } catch (e) { if (!/unique|duplicate/i.test(e.message)) throw e; }
  }
  throw new Error("no free app port — please contact support");
}

export function createHostingJobs({ db, queue, log, sealer = null, cdn = null, weigh = measure, now = () => Date.now(), diskUsedPct = rootDiskUsedPct }) {
  // The "loads fast on 3G" score, measured again after anything that changes the website (in the background).
  const reweigh = (site) => {
    setTimeout(async () => {
      try {
        const { rows: [x] } = await db.query("SELECT domain FROM hosting_sites WHERE id = $1", [site.id]);
        if (!x) return;
        const w = await weigh(x.domain);
        await db.query("UPDATE hosting_sites SET weight = $2, weight_at = now() WHERE id = $1", [site.id, JSON.stringify(w)]);
      } catch { /* the site may not answer yet — the customer can press Test again */ }
    }, 5000).unref?.();
  };
  // A site with the global CDN on: Cloudflare's copy is cleared once the new version is live.
  const freshEdge = async (site) => {
    const { rows: [x] } = await db.query("SELECT domain, cdn FROM hosting_sites WHERE id = $1", [site.id]);
    if (!x?.cdn || !cdn?.configured) return;
    try { await cdn.purge([x.domain]); await db.query("UPDATE hosting_sites SET cdn_purged_at = now() WHERE id = $1", [site.id]); } catch (e) { log?.warn({ err: e.message, site: site.id }, "CDN purge failed"); }
  };
  const afterChange = async (site) => { await freshEdge(site); reweigh(site); };
  async function claim(svcId, job) {
    const { rows } = await db.query("UPDATE hosting_services SET job = $2, job_started_at = now(), job_error = NULL WHERE id = $1 AND job IS NULL RETURNING id", [svcId, job]);
    if (!rows.length) throw Object.assign(new Error("another task is still running on this hosting — try again when it has finished"), { statusCode: 409 });
  }
  const finish = (svcId, error) => db.query("UPDATE hosting_services SET job = NULL, job_started_at = NULL, job_error = $2 WHERE id = $1", [svcId, error ? String(error).slice(0, 500) : null]);
  const policyOf = async (svc) => backupPolicy((await db.query("SELECT backups FROM hosting_plans WHERE id = $1", [svc.plan_id])).rows[0]?.backups);
  async function record(svcId, file, kind, sizeMb, databases, removed = []) {
    await db.query("INSERT INTO hosting_backups (service_id, file, kind, size_mb, databases) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (service_id, file) DO NOTHING", [svcId, file, kind, sizeMb ?? 0, databases ?? []]);
    if (removed.length) await db.query("DELETE FROM hosting_backups WHERE service_id = $1 AND file = ANY($2)", [svcId, removed]);
  }
  // Runs `work` in the background after the claim; returns the promise (tests and the scheduler can wait on it).
  function background(svc, work) {
    return work().then(() => finish(svc.id, null), async (e) => { log?.warn({ err: e.message, service: svc.id }, "hosting job failed"); await finish(svc.id, e.message); });
  }

  // What every deploy needs: the site's app port (given once), its secret keys (opened here, only for the server),
  // the plan's limits, and how the live version runs (so a new app that fails to start can hand back to it).
  async function deploySetup(svc, site) {
    const port = await ensurePort(db, site);
    const { rows: keys } = await db.query("SELECT key, value_enc FROM hosting_env WHERE site_id = $1 ORDER BY key", [site.id]);
    if (keys.length && !sealer) throw new Error("secret keys can't be opened on this server");
    const env = {};
    for (const k of keys) env[k.key] = await sealer.open(k.value_enc);
    const { rows: [plan] } = await db.query("SELECT p.ram_mb, p.cpu, p.storage_gb, p.sites FROM hosting_plans p JOIN hosting_services s ON s.plan_id = p.id WHERE s.id = $1", [svc.id]);
    let liveSettings;
    if (site.git_release) {
      const { rows: [d] } = await db.query("SELECT runtime, start_cmd, spa FROM hosting_deploys WHERE site_id = $1 AND release = $2 AND status = 'ready' ORDER BY created_at DESC LIMIT 1", [site.id, site.git_release]);
      if (d?.runtime) liveSettings = { runtime: d.runtime, start: d.start_cmd || "", spa: d.spa };
    }
    return { port, env, plan: plan ? { ram_mb: plan.ram_mb, cpu: Number(plan.cpu), storage_gb: plan.storage_gb, sites: plan.sites } : {}, liveSettings };
  }
  // The newest 30 deploys of a site are kept (and any whose release is still on the server).
  const tidyHistory = (siteId, live) => db.query(`DELETE FROM hosting_deploys WHERE site_id = $1 AND release IS DISTINCT FROM $2 AND release IS NULL
    AND id NOT IN (SELECT id FROM hosting_deploys WHERE site_id = $1 ORDER BY created_at DESC LIMIT 30)`, [siteId, live ?? null]).catch(() => {});

  return {
    async backup(svc, kind = "manual") {
      if (diskUsedPct() >= 90) throw Object.assign(new Error("the server is short on disk space right now, so new backups are paused — your existing backups are safe; we've been alerted"), { statusCode: 507 });
      await claim(svc.id, "backup");
      const done = background(svc, async () => {
        const r = await queue.run({ action: "backup", user: svc.account, stamp: backupStamp(now()), kind, keep: (await policyOf(svc)).keep }, { timeoutMs: LONG_MS });
        await record(svc.id, r.file, kind, r.sizeMb, r.databases, r.removed);
        await db.query("UPDATE hosting_services SET last_backup_at = $2::timestamptz WHERE id = $1", [svc.id, new Date(now()).toISOString()]);
      });
      return { started: true, done };
    },
    async restore(svc, backup, what) {
      await claim(svc.id, "restore");
      const done = background(svc, async () => {
        const r = await queue.run({ action: "restore", user: svc.account, file: backup.file, what, stamp: backupStamp(now()), keep: (await policyOf(svc)).keep }, { timeoutMs: LONG_MS });
        await record(svc.id, r.safety, "safety", r.safetyMb, r.safetyDatabases, r.removed);
      });
      return { started: true, done };
    },
    // Deploy from GitHub (lib/hosting-git.js, hostctl git_deploy): clone, build, keep as a release, make it live.
    // Every deploy is a row in hosting_deploys with its log. The token, if any, is already opened by the caller.
    async deploy(svc, site, token = null, { trigger = "manual", sha = null } = {}) {
      await claim(svc.id, "deploy");
      let setup;
      try {
        setup = await deploySetup(svc, site);
        setup.id = (await db.query("INSERT INTO hosting_deploys (site_id, kind, trigger, branch, sha) VALUES ($1, 'deploy', $2, $3, $4) RETURNING id", [site.id, trigger, site.git_branch, sha])).rows[0].id;
        await db.query("UPDATE hosting_sites SET git_status = 'deploying', git_error = NULL WHERE id = $1", [site.id]);
      } catch (e) { await finish(svc.id, e.message); throw e; }
      const { id, port, env, plan, liveSettings } = setup;
      const done = background(svc, async () => {
        try {
          const r = await queue.run({ action: "git_deploy", user: svc.account, domain: site.domain, repo: site.git_repo, branch: site.git_branch, dir: site.git_dir || "", token,
            mode: site.git_mode || "auto", install: site.git_install_cmd || "", build: site.git_build_cmd || "", start: site.git_start_cmd || "",
            env, stamp: backupStamp(now()), port, plan, live: site.git_release ?? undefined, liveSettings, images: site.git_images !== false }, { timeoutMs: LONG_MS });
          await db.query(`UPDATE hosting_deploys SET status = 'ready', sha = $2, message = $3, log = $4, release = $5, runtime = $6, framework = $7, spa = $8, start_cmd = $9, size_mb = $10, finished_at = now() WHERE id = $1`,
            [id, r.sha, r.message ?? null, r.log ?? null, r.release, r.runtime, r.framework ?? null, !!r.spa, r.start || null, r.sizeMb ?? null]);
          await db.query(`UPDATE hosting_sites SET git_status = 'live', git_sha = $2, git_message = $3, git_error = NULL, git_failed_sha = NULL, git_skip_sha = NULL, git_deployed_at = now(),
            git_release = $4, git_runtime = $5, git_framework = $6 WHERE id = $1`, [site.id, r.sha, r.message ?? null, r.release, r.runtime, r.framework ?? null]);
          if (r.removed?.length) await db.query("UPDATE hosting_deploys SET release = NULL WHERE site_id = $1 AND release = ANY($2)", [site.id, r.removed]);
          await tidyHistory(site.id, r.release);
          await afterChange(site);
        } catch (e) {
          await db.query("UPDATE hosting_deploys SET status = 'failed', error = $2, log = $3, finished_at = now() WHERE id = $1", [id, String(e.message).slice(0, 300), e.log ?? null]);
          await db.query("UPDATE hosting_sites SET git_status = 'failed', git_error = $2 WHERE id = $1", [site.id, String(e.message).slice(0, 300)]);
          throw e;
        }
      });
      return { started: true, done, deployId: id };
    },
    // One-click rollback to a kept release. The commit rolled back from isn't redeployed by itself; the next push is.
    async rollback(svc, site, dep) {
      await claim(svc.id, "deploy");
      let setup;
      try {
        setup = await deploySetup(svc, site);
        setup.id = (await db.query(`INSERT INTO hosting_deploys (site_id, kind, trigger, branch, sha, message, release, runtime, framework, spa, start_cmd, size_mb)
          VALUES ($1, 'rollback', 'rollback', $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`, [site.id, dep.branch, dep.sha, dep.message, dep.release, dep.runtime, dep.framework, dep.spa, dep.start_cmd, dep.size_mb])).rows[0].id;
        await db.query("UPDATE hosting_sites SET git_status = 'deploying', git_error = NULL WHERE id = $1", [site.id]);
      } catch (e) { await finish(svc.id, e.message); throw e; }
      const { id, port, env, plan, liveSettings } = setup;
      const done = background(svc, async () => {
        try {
          const r = await queue.run({ action: "git_activate", user: svc.account, domain: site.domain, release: dep.release, runtime: dep.runtime, start: dep.start_cmd || "", spa: dep.spa, port, env, plan,
            live: site.git_release ?? undefined, liveSettings }, { timeoutMs: LONG_MS });
          await db.query("UPDATE hosting_deploys SET status = 'ready', log = $2, finished_at = now() WHERE id = $1", [id, r.log ?? null]);
          await db.query(`UPDATE hosting_sites SET git_status = 'live', git_sha = $2, git_message = $3, git_error = NULL, git_deployed_at = now(), git_release = $4, git_runtime = $5, git_framework = $6,
            git_skip_sha = COALESCE($7, git_skip_sha) WHERE id = $1`, [site.id, dep.sha, dep.message, dep.release, dep.runtime, dep.framework, site.git_sha]);
          await afterChange(site);
        } catch (e) {
          await db.query("UPDATE hosting_deploys SET status = 'failed', error = $2, log = $3, finished_at = now() WHERE id = $1", [id, String(e.message).slice(0, 300), e.log ?? null]);
          await db.query("UPDATE hosting_sites SET git_status = $2, git_error = $3 WHERE id = $1", [site.id, site.git_release ? "live" : "failed", `rollback failed: ${String(e.message).slice(0, 280)}`]);
          throw e;
        }
      });
      return { started: true, done, deployId: id };
    },
    // A branch's preview link (static builds only): built like a deploy, put at its own address, the live site untouched.
    async preview(svc, site, token, pv, sha) {
      await claim(svc.id, "deploy");
      let setup;
      try {
        setup = await deploySetup(svc, site);
        setup.id = (await db.query("INSERT INTO hosting_deploys (site_id, kind, trigger, branch, sha, preview_host) VALUES ($1, 'preview', 'push', $2, $3, $4) RETURNING id", [site.id, pv.branch, sha, pv.host])).rows[0].id;
        await db.query("UPDATE hosting_previews SET status = 'building', error = NULL WHERE id = $1", [pv.id]);
      } catch (e) { await finish(svc.id, e.message); throw e; }
      const { id, env, plan } = setup;
      const done = background(svc, async () => {
        try {
          const r = await queue.run({ action: "git_deploy", user: svc.account, domain: site.domain, repo: site.git_repo, branch: pv.branch, dir: site.git_dir || "", token,
            mode: site.git_mode === "app" ? "auto" : site.git_mode || "auto", install: site.git_install_cmd || "", build: site.git_build_cmd || "", start: "",
            env, stamp: backupStamp(now()), plan, preview: { slug: pv.slug, host: pv.host } }, { timeoutMs: LONG_MS });
          await db.query("UPDATE hosting_deploys SET status = 'ready', sha = $2, message = $3, log = $4, runtime = 'static', framework = $5, size_mb = $6, finished_at = now() WHERE id = $1", [id, r.sha, r.message ?? null, r.log ?? null, r.framework ?? null, r.sizeMb ?? null]);
          await db.query("UPDATE hosting_previews SET status = 'live', sha = $2, failed_sha = NULL, error = NULL, deployed_at = now() WHERE id = $1", [pv.id, r.sha]);
        } catch (e) {
          await db.query("UPDATE hosting_deploys SET status = 'failed', error = $2, log = $3, finished_at = now() WHERE id = $1", [id, String(e.message).slice(0, 300), e.log ?? null]);
          await db.query("UPDATE hosting_previews SET status = 'failed', failed_sha = $2, error = $3 WHERE id = $1", [pv.id, sha, String(e.message).slice(0, 300)]);
          throw e;
        }
        await tidyHistory(site.id, site.git_release);
      });
      return { started: true, done, deployId: id };
    },
    // "Shrink images" for a website uploaded by SFTP (photos re-saved smaller, in place, as the customer).
    async shrinkImages(svc, site) {
      await claim(svc.id, "images");
      let result = null;
      const done = background(svc, async () => {
        result = await queue.run({ action: "shrink_images", user: svc.account, domain: site.domain }, { timeoutMs: LONG_MS });
        await afterChange(site);
      });
      return { started: true, done, result: () => result };
    },
    measureNow: async (site) => { const w = await weigh(site.domain); await db.query("UPDATE hosting_sites SET weight = $2, weight_at = now() WHERE id = $1", [site.id, JSON.stringify(w)]); return w; },
    // A preview whose branch is gone (or previews turned off / repo disconnected).
    async removePreview(svc, site, pv) {
      await claim(svc.id, "preview");
      const done = background(svc, async () => {
        await queue.run({ action: "preview_remove", user: svc.account, domain: site.domain, slug: pv.slug }, { timeoutMs: LONG_MS });
        await db.query("DELETE FROM hosting_previews WHERE id = $1", [pv.id]);
      });
      return { started: true, done };
    },
    // Passwords are made here and returned once: the admin password for the customer, the database one only to the server.
    async installWordpress(svc, site, { title, adminUser, adminEmail }) {
      const { rows: dbs } = await db.query("SELECT name FROM hosting_databases WHERE service_id = $1", [svc.id]);
      let n = 1; while (dbs.some((d) => d.name === `${svc.account}_wp${n === 1 ? "" : n}`)) n++;
      const dbName = `wp${n === 1 ? "" : n}`;
      await claim(svc.id, "wordpress");
      await db.query("UPDATE hosting_sites SET app = 'wordpress', app_status = 'installing', app_error = NULL WHERE id = $1", [site.id]);
      const adminPassword = newPassword();
      const done = background(svc, async () => {
        try {
          const r = await queue.run({ action: "install_wordpress", user: svc.account, domain: site.domain, dbName, dbPassword: newPassword(), adminPassword, adminUser, adminEmail, title }, { timeoutMs: LONG_MS });
          await db.query("INSERT INTO hosting_databases (service_id, name) VALUES ($1,$2) ON CONFLICT (name) DO NOTHING", [svc.id, r.database]);
          await db.query("UPDATE hosting_sites SET app_status = 'installed' WHERE id = $1", [site.id]);
        } catch (e) {
          await db.query("UPDATE hosting_sites SET app_status = 'failed', app_error = $2 WHERE id = $1", [site.id, String(e.message).slice(0, 300)]);
          throw e;
        }
      });
      return { adminUser, adminPassword, adminUrl: `https://${site.domain}/wp-admin/`, done };
    },
  };
}

export function createHosting({ db, cfg, queue, mailer, log, domains = null, sealer = null, cdn = createCdn(cfg, { db, log }), uptimeChecks = cfg.env === "production", uptimeFetch = fetch, gitHead = remoteHead, gitRefs = remoteRefs, now = () => Date.now(), diskUsedPct = rootDiskUsedPct }) {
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

  const fmt = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const GRACE_DAYS = 7;

  // Renewals and limits: reminder 7 days before the end, paused 7 days after it (nothing deleted), back on when paid;
  // own domains checked with Cloudflare; disk use measured once a day.
  async function lifecycle() {
    const at = new Date(now()).toISOString();
    const page = `${cfg.portalUrl || ""}/account/hosting`;
    // The owner's own account (owner_free) never pays: its hosting renews itself a year ahead whenever less than 30
    // days are left, so it gets no reminders and is never paused (paused before this rule: it comes back just below).
    await db.query(`UPDATE hosting_services s SET paid_until = greatest(s.paid_until, $1::timestamptz) + interval '1 year'
      FROM customers c WHERE c.id = s.customer_id AND c.owner_free AND s.status IN ('active', 'suspended') AND s.account IS NOT NULL
      AND (s.status = 'active' OR s.suspend_reason = 'unpaid') AND s.paid_until < $1::timestamptz + interval '30 days'`, [at]);
    const { rows: due } = await db.query("SELECT * FROM hosting_services WHERE status = 'active' AND paid_until > $1::timestamptz AND paid_until <= $1::timestamptz + interval '7 days'", [at]);
    for (const s of due) await notify(s.customer_id, "hosting_due", `Your hosting ends on ${fmt(s.paid_until)}`,
      `Your hosting (${s.account}) is paid until ${fmt(s.paid_until)}. Renew it to keep your websites online: ${page}

If it isn't renewed, your websites are paused ${GRACE_DAYS} days after that date. Nothing is deleted.`,
      `hosting_due:${s.id}:${new Date(s.paid_until).toISOString().slice(0, 10)}`);

    const { rows: late } = await db.query(`SELECT * FROM hosting_services WHERE status = 'active' AND account IS NOT NULL AND paid_until < $1::timestamptz - interval '${GRACE_DAYS} days'`, [at]);
    for (const s of late) {
      try {
        await queue.run({ action: "suspend", user: s.account });
        await db.query("UPDATE hosting_services SET status = 'suspended', suspend_reason = 'unpaid', suspended_at = now() WHERE id = $1", [s.id]);
        await notify(s.customer_id, "hosting_paused", "Your websites are paused", `Your hosting (${s.account}) wasn't renewed, so your websites are paused. Your files and databases are kept. Renew to bring everything back at once: ${page}`, `hosting_paused:${s.id}:${new Date(s.paid_until).toISOString().slice(0, 10)}`);
      } catch (e) { log?.warn({ err: e.message, service: s.id }, "hosting suspend failed"); }
    }
    const { rows: renewed } = await db.query("SELECT * FROM hosting_services WHERE status = 'suspended' AND suspend_reason = 'unpaid' AND paid_until > $1::timestamptz", [at]);
    for (const s of renewed) {
      try {
        await queue.run({ action: "unsuspend", user: s.account });
        await db.query("UPDATE hosting_services SET status = 'active', suspend_reason = NULL, suspended_at = NULL WHERE id = $1", [s.id]);
        await notify(s.customer_id, "hosting_back", "Your websites are back online", `Thank you for renewing. Your hosting (${s.account}) is active again until ${fmt(s.paid_until)}.`, `hosting_back:${s.id}:${new Date(s.paid_until).toISOString().slice(0, 10)}`);
      } catch (e) { log?.warn({ err: e.message, service: s.id }, "hosting unsuspend failed"); }
    }

    if (domains?.configured) {
      const { rows: pend } = await db.query("SELECT h.*, s.customer_id FROM hosting_sites h JOIN hosting_services s ON s.id = h.service_id WHERE h.cf_id IS NOT NULL AND h.cf_status = 'pending' LIMIT 100");
      for (const h of pend) {
        const st = await domains.check(h.cf_id).catch(() => null);
        if (!st) continue;
        await db.query("UPDATE hosting_sites SET cf_status = $2, cf_error = $3 WHERE id = $1", [h.id, st.status, st.error]);
        if (st.status === "active") await notify(h.customer_id, "hosting_domain", `${h.domain} is live`, `Your website now opens at https://${h.domain} with a secure HTTPS address.`, `hosting_domain:${h.id}`);
      }
    }

    // Daily: disk and traffic. Traffic adds up per calendar month (the server counts what was served since yesterday).
    const month = at.slice(0, 7);
    const { rows: measure } = await db.query("SELECT s.*, p.storage_gb, p.bandwidth_gb FROM hosting_services s JOIN hosting_plans p ON p.id = s.plan_id WHERE s.status = 'active' AND s.account IS NOT NULL AND (s.disk_checked_at IS NULL OR s.disk_checked_at < $1::timestamptz - interval '1 day') LIMIT 20", [at]);
    for (const s of measure) {
      const u = await queue.run({ action: "usage", user: s.account }).catch(() => null);
      if (!u) continue;
      const traffic = (s.traffic_month === month ? Number(s.traffic_mb) : 0) + (Number(u.trafficMb) || 0);
      await db.query("UPDATE hosting_services SET disk_mb = $2, disk_checked_at = $3::timestamptz, traffic_month = $4, traffic_mb = $5 WHERE id = $1", [s.id, u.diskMb, at, month, traffic]);
      if (u.diskMb > s.storage_gb * 1024) await notify(s.customer_id, "hosting_disk", "Your hosting is over its storage limit",
        `Your hosting (${s.account}) uses ${(u.diskMb / 1024).toFixed(1)} GB of the ${s.storage_gb} GB in your plan. Please delete old files or backups, or upgrade your plan: ${page}`, `hosting_disk:${s.id}:${month}`);
      if (traffic > s.bandwidth_gb * 1024) await notify(s.customer_id, "hosting_traffic", "Your websites passed this month's traffic allowance",
        `Your hosting (${s.account}) has served ${(traffic / 1024).toFixed(1)} GB this month; your plan includes ${s.bandwidth_gb} GB. Your websites stay online — if this keeps happening, please upgrade your plan: ${page}`, `hosting_traffic:${s.id}:${month}`);
    }

    await gitCheck(at, page);
    // Uptime promise: checks every 2 minutes, refunds on the 1st of the month.
    if (uptimeChecks) {
      await uptime.round().catch((e) => log?.warn({ err: e.message }, "uptime round failed"));
      await uptime.monthly().catch((e) => log?.warn({ err: e.message }, "uptime refunds failed"));
    }
    // Global CDN: each active site's nginx gets its cache time (on by default for every site), then the rule follows.
    if (cdn?.configured && (await cdn.globalOn())) {
      const { rows: todo } = await db.query(`SELECT h.id, h.domain, h.cdn, h.cdn_ttl, s.account FROM hosting_sites h JOIN hosting_services s ON s.id = h.service_id
        WHERE s.status = 'active' AND s.account IS NOT NULL AND s.job IS NULL AND h.status = 'active'
          AND (CASE WHEN h.cdn THEN h.cdn_ttl END) IS DISTINCT FROM h.cdn_applied LIMIT 20`);
      for (const x of todo) {
        const ttl = x.cdn ? x.cdn_ttl : null;
        try { await queue.run({ action: "set_site_cdn", user: x.account, domain: x.domain, ttl }); await db.query("UPDATE hosting_sites SET cdn_applied = $2 WHERE id = $1", [x.id, ttl]); lastCdnSync = 0; }
        catch (e) { log?.warn({ err: e.message, site: x.id }, "CDN setting not applied"); }
      }
    }
    // The CDN rule follows the sites (paused, renewed, domain gone live) — checked hourly, or at once after a change.
    if (cdn?.configured && (!lastCdnSync || now() - lastCdnSync > 3600_000)) { lastCdnSync = now(); await cdn.sync(); }

    // A job whose process restarted never finishes by itself.
    await db.query("UPDATE hosting_sites SET git_status = 'failed', git_error = 'interrupted — please try again' WHERE git_status = 'deploying' AND service_id IN (SELECT id FROM hosting_services WHERE job IS NOT NULL AND job_started_at < $1::timestamptz - interval '2 hours')", [at]);
    await db.query("UPDATE hosting_deploys SET status = 'failed', error = 'interrupted — please try again', finished_at = now() WHERE status = 'building' AND created_at < $1::timestamptz - interval '2 hours'", [at]);
    await db.query("UPDATE hosting_previews SET status = 'failed', error = 'interrupted — it will be tried again on the next push' WHERE status = 'building' AND id IN (SELECT p.id FROM hosting_previews p JOIN hosting_sites h ON h.id = p.site_id JOIN hosting_services s ON s.id = h.service_id WHERE s.job IS NULL)", []);
    await db.query("UPDATE hosting_sites SET app_status = 'failed', app_error = 'interrupted — please try again' WHERE app_status = 'installing' AND service_id IN (SELECT id FROM hosting_services WHERE job IS NOT NULL AND job_started_at < $1::timestamptz - interval '2 hours')", [at]);
    await db.query("UPDATE hosting_services SET job = NULL, job_started_at = NULL, job_error = 'interrupted — please try again' WHERE job IS NOT NULL AND job_started_at < $1::timestamptz - interval '2 hours'", [at]);

    // Scheduled backups at night (01:00–06:00 Lagos), one account at a time, without holding up the rest of the tick.
    const hour = new Date(now()).getUTCHours();
    const full = diskUsedPct() >= 85;
    if (hour < 5 && full) log?.warn({ diskUsedPct: diskUsedPct() }, "scheduled hosting backups paused: server disk over 85%");
    if (hour < 5 && !scheduled && !full) {
      const { rows: [s] } = await db.query(`SELECT s.*, p.backups FROM hosting_services s JOIN hosting_plans p ON p.id = s.plan_id
        WHERE s.status = 'active' AND s.account IS NOT NULL AND s.job IS NULL
          AND (s.last_backup_at IS NULL OR s.last_backup_at < $1::timestamptz - (CASE WHEN p.backups ILIKE '%daily%' THEN interval '20 hours' ELSE interval '6 days 20 hours' END))
        ORDER BY s.last_backup_at NULLS FIRST LIMIT 1`, [at]);
      if (s) {
        const kind = backupPolicy(s.backups).everyDays === 7 || new Date(now()).getUTCDay() === 0 ? "weekly" : "daily";
        scheduled = jobs.backup(s, kind).then((r) => r.done).catch((e) => log?.warn({ err: e.message, service: s.id }, "scheduled backup failed")).finally(() => { scheduled = null; });
      }
    }
  }
  // Deploy from GitHub: every 3 minutes (or at once after a push hook cleared git_checked_at) each connected site's
  // branch is checked; a new commit is deployed. A commit that failed waits for a newer one (or "Deploy now").
  const GIT_EVERY_MIN = 3;
  async function gitCheck(at, page) {
    const { rows } = await db.query(`SELECT h.*, s.customer_id, s.account, s.status AS svc_status, s.job FROM hosting_sites h JOIN hosting_services s ON s.id = h.service_id
      WHERE h.git_repo IS NOT NULL AND h.git_auto AND s.status = 'active' AND s.account IS NOT NULL AND s.job IS NULL
        AND (h.git_checked_at IS NULL OR h.git_checked_at < $1::timestamptz - interval '${GIT_EVERY_MIN} minutes')
      ORDER BY h.git_checked_at NULLS FIRST LIMIT 10`, [at]);
    for (const site of rows) {
      await db.query("UPDATE hosting_sites SET git_checked_at = $2::timestamptz WHERE id = $1", [site.id, at]);
      try {
        const token = site.git_token_enc && sealer ? await sealer.open(site.git_token_enc) : null;
        // With preview links on, every branch is read at once (the same single request to GitHub).
        const refs = site.git_previews ? await gitRefs(site.git_repo, token) : null;
        const head = refs ? refs.get(site.git_branch) : await gitHead(site.git_repo, site.git_branch, token);
        if (!head) throw new Error(`there's no branch "${site.git_branch}" in ${site.git_repo}`);
        const svc = { id: site.service_id, account: site.account, plan_id: null };
        if (head === site.git_sha || head === site.git_failed_sha || head === site.git_skip_sha) {
          if (refs) await previewCheck(svc, site, token, refs, page);
          continue;
        }
        const r = await jobs.deploy(svc, site, token, { trigger: "push", sha: head }).catch(() => null); // another task started meanwhile: next round
        r?.done.then(async () => {
          const { rows: [after] } = await db.query("SELECT git_status, git_error FROM hosting_sites WHERE id = $1", [site.id]);
          if (after?.git_status !== "failed") return;
          await db.query("UPDATE hosting_sites SET git_failed_sha = $2 WHERE id = $1", [site.id, head]);
          await notify(site.customer_id, "hosting_git_failed", `Deploying ${site.domain} from GitHub didn't work`,
            `We tried to put the newest commit (${head.slice(0, 7)}) of ${site.git_repo} (${site.git_branch}) on ${site.domain}, but it failed:\n\n${after.git_error}\n\nYour website still shows the last version that worked. Fix it and push again, or press "Deploy now": ${page}`,
            `hosting_git_failed:${site.id}:${head}`);
        });
      } catch (e) {
        await db.query("UPDATE hosting_sites SET git_error = $2 WHERE id = $1", [site.id, String(e.message).slice(0, 300)]);
      }
    }
  }
  // Preview links: a branch that's gone loses its preview; a new or changed branch (up to PREVIEWS_MAX) gets built.
  // One job per round (the account does one task at a time).
  async function previewCheck(svc, site, token, refs) {
    const { rows: pvs } = await db.query("SELECT * FROM hosting_previews WHERE site_id = $1 ORDER BY created_at", [site.id]);
    const gone = pvs.find((p) => !refs.has(p.branch) || p.branch === site.git_branch);
    if (gone) { await jobs.removePreview(svc, site, gone).catch(() => null); return; }
    if (!site.git_preview_key) return;
    for (const branch of [...refs.keys()].filter((b) => b !== site.git_branch).sort()) {
      const sha = refs.get(branch);
      let pv = pvs.find((p) => p.branch === branch);
      if (!pv) {
        if (pvs.length >= PREVIEWS_MAX) continue;
        let slug = previewSlug(branch);
        for (let n = 2; pvs.some((p) => p.slug === slug); n++) slug = `${previewSlug(branch).slice(0, 27)}-${n}`;
        pv = (await db.query("INSERT INTO hosting_previews (site_id, branch, slug, host) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING *", [site.id, branch, slug, previewHost(slug, site.git_preview_key, base)])).rows[0];
        if (!pv) continue;
        pvs.push(pv);
      }
      if (pv.sha === sha || pv.failed_sha === sha) continue;
      await jobs.preview(svc, site, token, pv, sha).catch(() => null);
      return;
    }
  }

  const jobs = createHostingJobs({ db, queue, log, sealer, cdn, now, diskUsedPct });
  const uptime = createHostingUptime({ db, cfg, log, notify, fetchImpl: uptimeFetch, now });
  let scheduled = null, busy = false, lastCdnSync = 0;

  async function tick() {
    if (!queue.enabled || busy) return 0;
    busy = true;
    try { return await tickOnce(); } finally { busy = false; }
  }
  async function tickOnce() {
    await lifecycle().catch((e) => log?.warn({ err: e.message }, "hosting lifecycle failed"));
    const { rows } = await db.query("SELECT * FROM hosting_services WHERE status = 'pending_provisioning' ORDER BY created_at LIMIT 5");
    let done = 0;
    for (const s of rows) if (await provisionOne(s).catch(() => null)) done++;
    return done;
  }

  let timer = null;
  return {
    tempDomain, provisionOne, tick, lifecycle, jobs, uptime,
    scheduledBackup: () => scheduled, // the backup the night schedule started, if one is running (tests wait on it)
    run: (job) => queue.run(job),
    enabled: queue.enabled,
    start(ms = 30_000) { if (!queue.enabled) return; tick().catch(() => {}); timer = setInterval(() => tick().catch(() => {}), ms); timer.unref?.(); },
    stop() { clearInterval(timer); },
  };
}
