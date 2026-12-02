// Web hosting — customer API (docs/HOSTING.md, stage H2). Every query is scoped to req.customer.id; every change on
// the server is a job for scripts/linux/hostctl.mjs (root) through the queue in lib/hosting.js.
import crypto from "node:crypto";
import fs from "node:fs";
import { z } from "zod";
import { createHostQueue, createHostingJobs, newPassword } from "../lib/hosting.js";
import { BACKUP_ROOT, isBackupFile, isEmail, isWpTitle, isWpUser } from "../lib/hosting-config.js";
import { createCustomDomains, hostnameProblem } from "../lib/custom-domains.js";
import { ENV_MAX, GIT_MODES, PREVIEWS_MAX, isCmd, isEnvKey, isEnvValue, isGitToken } from "../lib/hosting-config.js";
import { normaliseBranch, normaliseDir, normaliseRepo, remoteHead } from "../lib/hosting-git.js";
import { randomToken } from "../lib/crypto.js";
import { CDN_TTLS, createCdn } from "../lib/cdn.js";
import { createHostingUptime, CREDIT_TIERS, PROMISE } from "../lib/hosting-uptime.js";

export default async function hostingRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const queue = ctx.hostQueue ?? createHostQueue(cfg.hostingJobsDir);
  const domains = ctx.customDomains ?? createCustomDomains(cfg);
  const cdn = ctx.cdn ?? createCdn(cfg, { db, log: app.log }); // ctx.cdn: tests only
  const jobs = createHostingJobs({ db, queue, log: app.log, sealer: ctx.sealer, cdn, weigh: ctx.weigh, diskUsedPct: ctx.diskUsedPct }); // ctx.weigh: tests only
  const uptime = createHostingUptime({ db, cfg, log: app.log }); // ctx.diskUsedPct: tests only
  const gitHead = ctx.gitHead ?? remoteHead; // ctx.gitHead: tests only
  const backupsDir = cfg.hostingBackupsDir || BACKUP_ROOT;
  const base = cfg.appsBaseDomain || "royalmancloud.com";
  const sftpHost = cfg.hostingSftpHost || `ssh.${base}`;
  const limit = async (req, reply, key, perMin) => {
    const r = await limiter.take(`${key}:${req.ip}`, cfg.env === "test" ? perMin * 100 : perMin);
    if (!r.ok) { reply.code(429).header("retry-after", String(r.retryAfterSec)).send({ error: "too many requests, slow down" }); return false; }
    return true;
  };
  const bad = (reply, code, error) => { reply.code(code).send({ error }); return null; };

  // The customer's own, set-up (active) account, or a reply explaining why not.
  async function own(req, reply, { active = true } = {}) {
    const { rows: [s] } = await db.query(
      "SELECT s.*, p.name AS plan_name, p.sites AS max_sites, p.storage_gb, p.ram_mb, p.cpu, p.bandwidth_gb, p.backups AS plan_backups FROM hosting_services s JOIN hosting_plans p ON p.id = s.plan_id WHERE s.id = $1 AND s.customer_id = $2",
      [req.params.id, req.customer.id]).catch(() => ({ rows: [] }));
    if (!s) return bad(reply, 404, "hosting not found");
    if (active && s.status !== "active") return bad(reply, 409, s.status === "suspended" ? "this hosting is paused — renew it or contact support" : "your hosting is still being set up — try again in a minute");
    if (!queue.enabled) return bad(reply, 503, "hosting is being updated — try again shortly");
    return s;
  }
  const hookUrl = (key) => `${(cfg.portalUrl || `https://${base}`).replace(/\/$/, "")}/api/hooks/hosting-git/${key}`;
  const deployView = (d, site) => ({
    id: d.id, kind: d.kind, trigger: d.trigger, branch: d.branch, sha: d.sha, message: d.message, status: d.status, error: d.error, framework: d.framework, runtime: d.runtime,
    sizeMb: d.size_mb == null ? null : Number(d.size_mb), previewHost: d.preview_host, createdAt: d.created_at, finishedAt: d.finished_at, hasLog: !!d.has_log,
    kept: !!d.release, canRollback: !!d.release && d.status === "ready" && d.kind !== "preview" && d.release !== site.git_release,
  });
  const gitView = (x, extra = {}) => {
    if (!x.git_repo) return null;
    const deploys = (extra.deploys ?? []).filter((d) => d.site_id === x.id).slice(0, 20);
    const liveId = deploys.find((d) => d.release && d.release === x.git_release && d.status === "ready")?.id ?? null;
    return {
      repo: x.git_repo, branch: x.git_branch, dir: x.git_dir || "", private: !!x.git_token_enc, auto: x.git_auto, sha: x.git_sha, message: x.git_message,
      status: x.git_status, error: x.git_error, deployedAt: x.git_deployed_at, checkedAt: x.git_checked_at, hookUrl: x.git_hook_key ? hookUrl(x.git_hook_key) : null,
      mode: x.git_mode, install: x.git_install_cmd || "", build: x.git_build_cmd || "", start: x.git_start_cmd || "", runtime: x.git_runtime, framework: x.git_framework,
      port: x.git_runtime && x.git_runtime !== "static" ? x.run_port : null, rolledBack: !!x.git_skip_sha,
      previewsOn: x.git_previews, previewsMax: PREVIEWS_MAX,
      previews: (extra.previews ?? []).filter((p) => p.site_id === x.id).map((p) => ({ branch: p.branch, url: `https://${p.host}`, sha: p.sha, status: p.status, error: p.error, deployedAt: p.deployed_at })),
      env: (extra.env ?? []).filter((e) => e.site_id === x.id).map((e) => ({ key: e.key, updatedAt: e.updated_at })), envMax: ENV_MAX,
      deploys: deploys.map((d) => ({ ...deployView(d, x), live: d.id === liveId })),
    };
  };
  const view = async (s) => {
    const cdnOn = cdn.configured && (await cdn.globalOn());
    const { rows: sites } = await db.query("SELECT * FROM hosting_sites WHERE service_id = $1 ORDER BY temporary DESC, created_at", [s.id]);
    const { rows: dbs } = await db.query("SELECT name, created_at FROM hosting_databases WHERE service_id = $1 ORDER BY created_at", [s.id]);
    const { rows: backups } = await db.query("SELECT id, kind, size_mb, databases, created_at FROM hosting_backups WHERE service_id = $1 ORDER BY created_at DESC LIMIT 50", [s.id]);
    const git = sites.some((x) => x.git_repo) ? {
      deploys: (await db.query(`SELECT d.id, d.site_id, d.kind, d.trigger, d.branch, d.sha, d.message, d.status, d.error, d.release, d.runtime, d.framework, d.size_mb, d.preview_host, d.created_at, d.finished_at, d.log IS NOT NULL AS has_log
        FROM hosting_deploys d JOIN hosting_sites h ON h.id = d.site_id WHERE h.service_id = $1 ORDER BY d.created_at DESC LIMIT 200`, [s.id])).rows,
      env: (await db.query("SELECT e.site_id, e.key, e.updated_at FROM hosting_env e JOIN hosting_sites h ON h.id = e.site_id WHERE h.service_id = $1 ORDER BY e.key", [s.id])).rows,
      previews: (await db.query("SELECT p.* FROM hosting_previews p JOIN hosting_sites h ON h.id = p.site_id WHERE h.service_id = $1 ORDER BY p.branch", [s.id])).rows,
    } : {};
    return {
      id: s.id, plan: s.plan_name, planId: s.plan_id, status: s.status, cycle: s.billing_cycle, paidUntil: s.paid_until, suspendReason: s.suspend_reason, createdAt: s.created_at,
      limits: { sites: s.max_sites, storageGb: s.storage_gb, ramMb: s.ram_mb, cpu: Number(s.cpu), bandwidthGb: s.bandwidth_gb, backups: s.plan_backups }, diskMb: s.disk_mb,
      trafficMb: s.traffic_month === new Date().toISOString().slice(0, 7) ? Number(s.traffic_mb) : 0,
      job: s.job, jobError: s.job_error, lastBackupAt: s.last_backup_at,
      backups: backups.map((b) => ({ id: b.id, kind: b.kind, sizeMb: Number(b.size_mb), databases: b.databases, createdAt: b.created_at })),
      sftp: s.account ? { host: sftpHost, port: 22, user: s.account, folder: "sites/<your domain>/public_html" } : null,
      database: s.account ? { host: "localhost", user: s.account, prefix: `${s.account}_` } : null,
      cnameTarget: domains.target,
      sites: sites.map((x) => ({ id: x.id, domain: x.domain, aliases: x.aliases ?? [], temporary: x.temporary, live: x.status === "active" && (x.temporary || x.cf_status === "active"), status: x.status, cfStatus: x.cf_status, cfError: x.cf_error, app: x.app, appStatus: x.app_status, appError: x.app_error, git: gitView(x, git),
        weight: x.weight ? { ...x.weight, at: x.weight_at } : null, images: x.git_images,
        cdn: { available: cdnOn, on: x.cdn, ttl: x.cdn_ttl, ttls: CDN_TTLS, purgedAt: x.cdn_purged_at, kind: x.git_runtime === "node" || x.git_runtime === "python" ? "app" : x.app === "wordpress" ? "wordpress" : "files" } })),
      databases: dbs.map((d) => d.name),
      uptime: { ...(await uptime.current(s.id)), tiers: CREDIT_TIERS,
        credits: (await db.query("SELECT month, uptime_pct, credit_pct, credit_kobo, created_at FROM hosting_sla_credits WHERE service_id = $1 ORDER BY month DESC LIMIT 12", [s.id])).rows
          .map((c) => ({ month: c.month, uptime: Number(c.uptime_pct), pct: c.credit_pct, naira: Number(c.credit_kobo) / 100, at: c.created_at })) },
    };
  };

  app.get("/api/account/hosting", { config: { customer: true } }, async (req) => {
    const { rows } = await db.query(
      "SELECT s.*, p.name AS plan_name, p.sites AS max_sites, p.storage_gb, p.ram_mb, p.cpu, p.bandwidth_gb, p.backups AS plan_backups FROM hosting_services s JOIN hosting_plans p ON p.id = s.plan_id WHERE s.customer_id = $1 AND s.status <> 'terminated' ORDER BY s.created_at", [req.customer.id]);
    return Promise.all(rows.map(view));
  });

  // Passwords are made here, sent to the server once and shown to the customer once — never stored.
  app.post("/api/account/hosting/:id/sftp-password", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "hosting-pw", 5))) return;
    const s = await own(req, reply); if (!s) return;
    const password = newPassword();
    await queue.run({ action: "set_sftp_password", user: s.account, sftpPassword: password });
    return { user: s.account, host: sftpHost, port: 22, password };
  });
  app.post("/api/account/hosting/:id/db-password", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "hosting-pw", 5))) return;
    const s = await own(req, reply); if (!s) return;
    const password = newPassword();
    await queue.run({ action: "set_db_password", user: s.account, dbPassword: password });
    return { user: s.account, host: "localhost", password };
  });

  app.post("/api/account/hosting/:id/databases", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "hosting-db", 10))) return;
    const s = await own(req, reply); if (!s) return;
    const { name } = z.object({ name: z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]{0,15}$/, "use up to 16 letters, numbers or _ (start with a letter)") }).parse(req.body);
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM hosting_databases WHERE service_id = $1", [s.id]);
    if (n.n >= Math.max(5, s.max_sites * 3)) return bad(reply, 400, "database limit reached for your plan");
    const r = await queue.run({ action: "create_db", user: s.account, name });
    await db.query("INSERT INTO hosting_databases (service_id, name) VALUES ($1,$2) ON CONFLICT (name) DO NOTHING", [s.id, r.database]);
    return reply.code(201).send({ database: r.database });
  });

  // Own domain: Cloudflare custom hostname (HTTPS) + the site on the server; the customer adds one CNAME record.
  app.post("/api/account/hosting/:id/sites", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "hosting-site", 10))) return;
    const s = await own(req, reply); if (!s) return;
    if (!domains.configured) return bad(reply, 503, "adding your own domain is briefly unavailable");
    const { host, problem } = hostnameProblem(z.object({ domain: z.string().max(260) }).parse(req.body).domain, base);
    if (problem) return bad(reply, 400, problem);
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM hosting_sites WHERE service_id = $1 AND NOT temporary", [s.id]);
    if (n.n >= s.max_sites) return bad(reply, 400, `your ${s.plan_name} plan includes ${s.max_sites} website${s.max_sites > 1 ? "s" : ""} — upgrade for more`);
    const { rows: taken } = await db.query("SELECT 1 FROM hosting_sites WHERE domain = $1 UNION SELECT 1 FROM sites WHERE custom_domain = $1", [host]);
    if (taken.length) return bad(reply, 400, "this domain is already connected to a website");
    const cf = await domains.add(host).catch((e) => ({ failed: e.message }));
    if (cf.failed) return bad(reply, 400, `Cloudflare couldn't add this domain: ${cf.failed}`);
    const { rows: [site] } = await db.query("INSERT INTO hosting_sites (service_id, domain, status, cf_id, cf_status, cf_error) VALUES ($1,$2,'pending',$3,$4,$5) RETURNING id", [s.id, host, cf.cfId, cf.status, cf.error]);
    try { await queue.run({ action: "add_site", user: s.account, domain: host }); }
    catch (e) { await domains.remove(cf.cfId).catch(() => {}); await db.query("DELETE FROM hosting_sites WHERE id = $1", [site.id]); throw e; }
    await db.query("UPDATE hosting_sites SET status = 'active' WHERE id = $1", [site.id]);
    return reply.code(201).send(await view(s));
  });
  app.post("/api/account/hosting/:id/sites/:siteId/check", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "hosting-check", 20))) return;
    const s = await own(req, reply, { active: false }); if (!s) return;
    const { rows: [site] } = await db.query("SELECT * FROM hosting_sites WHERE id = $1 AND service_id = $2", [req.params.siteId, s.id]).catch(() => ({ rows: [] }));
    if (!site) return bad(reply, 404, "site not found");
    if (site.cf_id) {
      const st = await domains.check(site.cf_id).catch((e) => ({ status: site.cf_status, error: e.message }));
      await db.query("UPDATE hosting_sites SET cf_status = $2, cf_error = $3 WHERE id = $1", [site.id, st.status, st.error]);
    }
    return view(s);
  });
  app.delete("/api/account/hosting/:id/sites/:siteId", { config: { customer: true } }, async (req, reply) => {
    const s = await own(req, reply); if (!s) return;
    const { rows: [site] } = await db.query("SELECT * FROM hosting_sites WHERE id = $1 AND service_id = $2", [req.params.siteId, s.id]).catch(() => ({ rows: [] }));
    if (!site) return bad(reply, 404, "site not found");
    if (site.temporary) return bad(reply, 400, "the temporary address can't be removed");
    await queue.run({ action: "remove_site", user: s.account, domain: site.domain });
    if (site.cf_id) await domains.remove(site.cf_id).catch(() => {});
    await db.query("DELETE FROM hosting_sites WHERE id = $1", [site.id]);
    return view(s);
  });

  // Backups (stage H3). Long jobs start here and finish in the background; the panel shows progress through `job`.
  const ownBackup = async (s, reply, id) => {
    const { rows: [b] } = await db.query("SELECT * FROM hosting_backups WHERE id = $1 AND service_id = $2", [id, s.id]).catch(() => ({ rows: [] }));
    return b && isBackupFile(b.file) ? b : bad(reply, 404, "backup not found");
  };
  app.post("/api/account/hosting/:id/backups", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "hosting-backup", 3))) return;
    const s = await own(req, reply); if (!s) return;
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM hosting_backups WHERE service_id = $1 AND kind = 'manual' AND created_at > now() - interval '1 day'", [s.id]);
    if (n.n >= 3) return bad(reply, 429, "you can make 3 backups a day — the nightly backups carry on as usual");
    await jobs.backup(s, "manual");
    return reply.code(202).send(await view({ ...s, job: "backup", job_error: null }));
  });
  // Paused accounts can still download their backups.
  app.get("/api/account/hosting/:id/backups/:backupId/download", { config: { customer: true } }, async (req, reply) => {
    const s = await own(req, reply, { active: false }); if (!s) return;
    const b = await ownBackup(s, reply, req.params.backupId); if (!b) return;
    const file = `${backupsDir}/${s.account}/${b.file}`;
    if (!fs.existsSync(file)) return bad(reply, 404, "this backup is no longer on the server");
    return reply.header("content-type", "application/gzip").header("content-disposition", `attachment; filename="${s.account}-${b.file}"`).send(fs.createReadStream(file));
  });
  app.post("/api/account/hosting/:id/backups/:backupId/restore", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "hosting-restore", 3))) return;
    const s = await own(req, reply); if (!s) return;
    const b = await ownBackup(s, reply, req.params.backupId); if (!b) return;
    const { what } = z.object({ what: z.enum(["files", "databases", "all"]) }).parse(req.body);
    await jobs.restore(s, b, what);
    return reply.code(202).send(await view({ ...s, job: "restore", job_error: null }));
  });

  // The end of a log (newest last): a site's visits or errors, or the account's PHP errors.
  app.get("/api/account/hosting/:id/logs", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "hosting-logs", 20))) return;
    const s = await own(req, reply, { active: false }); if (!s) return;
    const { log, site: siteId } = z.object({ log: z.enum(["access", "error", "php", "app"]), site: z.string().uuid().optional() }).parse(req.query);
    let domain;
    if (log !== "php") {
      const { rows: [site] } = await db.query("SELECT domain FROM hosting_sites WHERE id = $1 AND service_id = $2", [siteId ?? null, s.id]).catch(() => ({ rows: [] }));
      if (!site) return bad(reply, 404, "site not found");
      domain = site.domain;
    }
    return queue.run({ action: "tail_log", user: s.account, log, domain, lines: 200 });
  });

  // Deploy from GitHub (lib/hosting-git.js). Connecting checks the repo and branch can be read, then deploys at once.
  const ownSite = async (s, reply, siteId) => {
    const { rows: [site] } = await db.query("SELECT * FROM hosting_sites WHERE id = $1 AND service_id = $2", [siteId, s.id]).catch(() => ({ rows: [] }));
    return site ?? bad(reply, 404, "site not found");
  };
  const openToken = async (site) => (site.git_token_enc ? ctx.sealer.open(site.git_token_enc) : null);
  app.put("/api/account/hosting/:id/sites/:siteId/git", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "hosting-git", 10))) return;
    const s = await own(req, reply); if (!s) return;
    const site = await ownSite(s, reply, req.params.siteId); if (!site) return;
    if (site.app_status === "installed" || site.app_status === "installing") return bad(reply, 409, "this website runs WordPress — deploying from GitHub would replace it. Use another website, or delete WordPress first");
    const cmd = (what) => z.string().trim().max(500).refine(isCmd, `the ${what} command should be one line`).optional();
    const body = z.object({ repo: z.string().max(300), branch: z.string().max(120).optional(), dir: z.string().max(330).optional(), token: z.string().max(300).optional(), removeToken: z.boolean().optional(), auto: z.boolean().optional(),
      mode: z.enum(GIT_MODES).optional(), install: cmd("install"), build: cmd("build"), start: cmd("start"), previews: z.boolean().optional(), images: z.boolean().optional() }).parse(req.body);
    if (body.images != null) await db.query("UPDATE hosting_sites SET git_images = $2 WHERE id = $1", [site.id, body.images]);
    site.git_images = body.images ?? site.git_images;
    const repo = normaliseRepo(body.repo);
    if (!repo) return bad(reply, 400, "enter the repository as owner/name, e.g. ada/my-website, or paste its GitHub link");
    const branch = normaliseBranch(body.branch);
    if (!branch) return bad(reply, 400, "that branch name doesn't look right");
    const dir = normaliseDir(body.dir);
    if (dir === null) return bad(reply, 400, "the folder should be a path inside the repository, like dist or public (leave it empty for the whole repository)");
    const typed = body.token?.trim();
    if (typed && !isGitToken(typed)) return bad(reply, 400, "that doesn't look like a GitHub token — it starts with github_pat_ or ghp_");
    const token = typed || (body.removeToken ? null : await openToken(site));
    await gitHead(repo, branch, token); // a clear message now, instead of a failed deploy later
    const tokenEnc = typed ? await ctx.sealer.seal(typed) : body.removeToken ? null : site.git_token_enc;
    const { rows: [saved] } = await db.query(
      `UPDATE hosting_sites SET git_repo = $2, git_branch = $3, git_dir = $4, git_token_enc = $5, git_auto = $6, git_hook_key = COALESCE(git_hook_key, $7),
         git_mode = $8, git_install_cmd = NULLIF($9, ''), git_build_cmd = NULLIF($10, ''), git_start_cmd = NULLIF($11, ''), git_previews = $12, git_preview_key = COALESCE(git_preview_key, $13),
         git_failed_sha = NULL, git_skip_sha = NULL, git_error = NULL, git_checked_at = now() WHERE id = $1 RETURNING *`,
      [site.id, repo, branch, dir, tokenEnc, body.auto ?? true, randomToken(24), body.mode ?? site.git_mode ?? "auto", body.install ?? site.git_install_cmd ?? "",
        body.build ?? site.git_build_cmd ?? "", body.start ?? site.git_start_cmd ?? "", body.previews ?? site.git_previews ?? false, newPreviewKey()]);
    // Previews turned off, or another repo: the old preview links go.
    if (!saved.git_previews || repo !== site.git_repo) dropPreviews(s, saved);
    await jobs.deploy(s, saved, token, { trigger: site.git_repo ? "settings" : "connect" });
    return reply.code(202).send(await view({ ...s, job: "deploy", job_error: null }));
  });
  app.post("/api/account/hosting/:id/sites/:siteId/git/deploy", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "hosting-git", 10))) return;
    const s = await own(req, reply); if (!s) return;
    const site = await ownSite(s, reply, req.params.siteId); if (!site) return;
    if (!site.git_repo) return bad(reply, 400, "connect a GitHub repository first");
    await db.query("UPDATE hosting_sites SET git_skip_sha = NULL WHERE id = $1", [site.id]);
    await jobs.deploy(s, site, await openToken(site), { trigger: "manual" });
    return reply.code(202).send(await view({ ...s, job: "deploy", job_error: null }));
  });
  app.delete("/api/account/hosting/:id/sites/:siteId/git", { config: { customer: true } }, async (req, reply) => {
    const s = await own(req, reply, { active: false }); if (!s) return;
    const site = await ownSite(s, reply, req.params.siteId); if (!site) return;
    await db.query(`UPDATE hosting_sites SET git_repo = NULL, git_branch = NULL, git_dir = NULL, git_token_enc = NULL, git_hook_key = NULL, git_sha = NULL, git_message = NULL,
      git_status = NULL, git_error = NULL, git_failed_sha = NULL, git_skip_sha = NULL, git_deployed_at = NULL, git_checked_at = NULL, git_previews = false WHERE id = $1`, [site.id]);
    dropPreviews(s, site);
    return view(s); // the website stays as it is (a running app keeps running); preview links go
  });
  // Preview links that should go: removed in the background, one at a time (the account does one task at a time).
  const newPreviewKey = () => Array.from({ length: 6 }, () => "abcdefghjkmnpqrstuvwxyz23456789"[crypto.randomInt(31)]).join("");
  function dropPreviews(s, site) {
    (async () => {
      const { rows } = await db.query("SELECT * FROM hosting_previews WHERE site_id = $1", [site.id]);
      for (const pv of rows) {
        for (let i = 0; i < 150; i++) { // waits for the task running now (up to 5 minutes)
          const r = await jobs.removePreview(s, site, pv).catch(() => null);
          if (r) { await r.done; break; }
          await new Promise((res) => setTimeout(res, 2000).unref?.());
        }
      }
    })().catch((e) => app.log.warn({ err: e.message }, "removing previews failed"));
  }
  const ownDeploy = async (site, reply, id) => {
    const { rows: [d] } = await db.query("SELECT * FROM hosting_deploys WHERE id = $1 AND site_id = $2", [id, site.id]).catch(() => ({ rows: [] }));
    return d ?? bad(reply, 404, "deploy not found");
  };
  // The full log of one deploy (install, build and start output).
  app.get("/api/account/hosting/:id/sites/:siteId/git/deploys/:deployId/log", { config: { customer: true } }, async (req, reply) => {
    const s = await own(req, reply, { active: false }); if (!s) return;
    const site = await ownSite(s, reply, req.params.siteId); if (!site) return;
    const d = await ownDeploy(site, reply, req.params.deployId); if (!d) return;
    return { status: d.status, log: d.log ?? (d.status === "building" ? "Still running — the log appears when it finishes." : "") };
  });
  // One-click rollback to an earlier version the server still keeps.
  app.post("/api/account/hosting/:id/sites/:siteId/git/deploys/:deployId/rollback", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "hosting-git", 10))) return;
    const s = await own(req, reply); if (!s) return;
    const site = await ownSite(s, reply, req.params.siteId); if (!site) return;
    const d = await ownDeploy(site, reply, req.params.deployId); if (!d) return;
    if (d.kind === "preview" || d.status !== "ready" || !d.release) return bad(reply, 400, "that version can't be put back — only the newest few are kept on the server");
    if (d.release === site.git_release) return bad(reply, 400, "that version is already live");
    await jobs.rollback(s, site, d);
    return reply.code(202).send(await view({ ...s, job: "deploy", job_error: null }));
  });
  // Secret keys (environment variables) for the build and the app. Values are sealed and never shown again.
  app.put("/api/account/hosting/:id/sites/:siteId/env", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "hosting-env", 30))) return;
    const s = await own(req, reply); if (!s) return;
    const site = await ownSite(s, reply, req.params.siteId); if (!site) return;
    const body = z.object({ key: z.string().trim().max(64), value: z.string().max(8192) }).parse(req.body);
    if (!isEnvKey(body.key)) return bad(reply, 400, "use letters, numbers and _ for the name, starting with a letter (PATH, HOME, PORT and names starting APP_ are kept for the server)");
    if (!isEnvValue(body.value)) return bad(reply, 400, "the value must be one line, up to 8,000 characters (write a line break as \\n if your app expects one)");
    const { rows: [{ n }] } = await db.query("SELECT count(*)::int AS n FROM hosting_env WHERE site_id = $1 AND key <> $2", [site.id, body.key]);
    if (n >= ENV_MAX) return bad(reply, 400, `a website can have up to ${ENV_MAX} secret keys`);
    await db.query("INSERT INTO hosting_env (site_id, key, value_enc) VALUES ($1,$2,$3) ON CONFLICT (site_id, key) DO UPDATE SET value_enc = EXCLUDED.value_enc, updated_at = now()",
      [site.id, body.key, await ctx.sealer.seal(body.value)]);
    return view(s);
  });
  app.delete("/api/account/hosting/:id/sites/:siteId/env/:key", { config: { customer: true } }, async (req, reply) => {
    const s = await own(req, reply, { active: false }); if (!s) return;
    const site = await ownSite(s, reply, req.params.siteId); if (!site) return;
    await db.query("DELETE FROM hosting_env WHERE site_id = $1 AND key = $2", [site.id, String(req.params.key)]);
    return view(s);
  });

  // "Change your free address": a website's <name>.<base domain> address (e.g. ewah.royalmancloud.com). The folder moves
  // to the new name; the old address keeps working as a second name, so links already shared don't break.
  const RESERVED_NAMES = new Set(["www", "cloud", "admin", "api", "mail", "status", "app", "apps", "db", "ssh", "ftp", "smtp", "imap", "pop", "ns1", "ns2", "cdn", "static", "assets", "help", "support", "billing", "pay", "login", "account", "portal", "dashboard", "royalman", "royalmancloud"]);
  app.put("/api/account/hosting/:id/sites/:siteId/address", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "hosting-address", 5))) return;
    const s = await own(req, reply); if (!s) return;
    const site = await ownSite(s, reply, req.params.siteId); if (!site) return;
    if (!site.temporary) return bad(reply, 400, "only the free address can be changed — this website uses your own domain");
    if (s.job) return bad(reply, 409, "another task is running on this hosting — try again when it has finished");
    const { name } = z.object({ name: z.string().trim().toLowerCase().max(40) }).parse(req.body);
    if (!/^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/.test(name) || name.includes("--")) return bad(reply, 400, "use 3–30 letters, numbers or single dashes, e.g. adafabrics");
    if (RESERVED_NAMES.has(name) || /^h-h[a-z0-9]{6}$/.test(name)) return bad(reply, 400, "that name is kept for Royalman Cloud — choose another");
    const to = `${name}.${base}`;
    if (to === site.domain) return bad(reply, 400, "that's already this website's address");
    const { rows: [taken] } = await db.query(`SELECT 1 FROM hosting_sites WHERE domain = $1 OR $1 = ANY(aliases)
      UNION ALL SELECT 1 FROM apps WHERE id = $2 OR lower(domain) = $1 UNION ALL SELECT 1 FROM hosting_previews WHERE host = $1 LIMIT 1`, [to, name]).catch(() => ({ rows: [] }));
    if (taken) return bad(reply, 409, `${to} is taken — choose another name`);
    try { await queue.run({ action: "rename_site", user: s.account, from: site.domain, to }); }
    catch (e) { return bad(reply, 502, `the address couldn't be changed: ${e.message}`); }
    await db.query("UPDATE hosting_sites SET domain = $2, aliases = array_append(array_remove(aliases, $2), $3) WHERE id = $1", [site.id, to, site.domain]);
    await db.query("UPDATE doctor_sites SET domain = $2 WHERE hosting_site_id = $1 AND NOT EXISTS (SELECT 1 FROM doctor_sites x WHERE x.customer_id = doctor_sites.customer_id AND x.domain = $2)", [site.id, to]).catch(() => {});
    if (site.cdn) await cdn.sync().catch(() => {});
    return view(s);
  });

  // Light-data: "Test on 3G" weighs the home page now; "Shrink images" re-saves an SFTP website's photos smaller.
  app.post("/api/account/hosting/:id/sites/:siteId/speed", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "hosting-speed", 5))) return;
    const s = await own(req, reply); if (!s) return;
    const site = await ownSite(s, reply, req.params.siteId); if (!site) return;
    try { await jobs.measureNow(site); } catch { return bad(reply, 502, `we couldn't open https://${site.domain} just now — check it loads, then try again`); }
    return view(s);
  });
  app.post("/api/account/hosting/:id/sites/:siteId/shrink-images", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "hosting-images", 3))) return;
    const s = await own(req, reply); if (!s) return;
    const site = await ownSite(s, reply, req.params.siteId); if (!site) return;
    if (site.git_runtime === "node" || site.git_runtime === "python") return bad(reply, 400, "this website runs as an app — shrink the images in your project, or turn on Shrink images in its GitHub settings");
    await jobs.shrinkImages(s, site);
    return reply.code(202).send(await view({ ...s, job: "images", job_error: null }));
  });

  // Global CDN (lib/cdn.js): on/off and how long Cloudflare keeps the pages; "Clear cache" empties its copy.
  app.put("/api/account/hosting/:id/sites/:siteId/cdn", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "hosting-cdn", 10))) return;
    const s = await own(req, reply); if (!s) return;
    const site = await ownSite(s, reply, req.params.siteId); if (!site) return;
    if (!cdn.configured || !(await cdn.globalOn())) return bad(reply, 503, "the global CDN isn't available right now");
    const body = z.object({ on: z.boolean(), ttl: z.number().int().refine((t) => CDN_TTLS.includes(t), "choose one of the cache times").optional() }).parse(req.body);
    const ttl = body.ttl ?? site.cdn_ttl;
    await queue.run({ action: "set_site_cdn", user: s.account, domain: site.domain, ttl: body.on ? ttl : null });
    await db.query("UPDATE hosting_sites SET cdn = $2, cdn_ttl = $3, cdn_applied = $4 WHERE id = $1", [site.id, body.on, ttl, body.on ? ttl : null]);
    const synced = await cdn.sync();
    await cdn.purge([site.domain]).catch(() => {}); // the new setting applies to every page at once
    await db.query("UPDATE hosting_sites SET cdn_purged_at = now() WHERE id = $1", [site.id]);
    if (!synced.ok) app.log.warn({ err: synced.error }, "CDN rule not updated");
    return view(s);
  });
  app.post("/api/account/hosting/:id/sites/:siteId/cdn/purge", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "hosting-cdn-purge", 5))) return;
    const s = await own(req, reply); if (!s) return;
    const site = await ownSite(s, reply, req.params.siteId); if (!site) return;
    if (!cdn.configured) return bad(reply, 503, "the global CDN isn't available right now");
    try { await cdn.purge([site.domain]); } catch (e) { return bad(reply, 502, "Cloudflare didn't clear the cache just now — try again in a minute"); }
    await db.query("UPDATE hosting_sites SET cdn_purged_at = now() WHERE id = $1", [site.id]);
    return view(s);
  });

  // GitHub → Settings → Webhooks → this address: a push makes the next check happen now (within about 30 seconds).
  // The secret is in the address; nothing in the request is trusted, it only asks for a check.
  await app.register(async (hooks) => {
    hooks.addContentTypeParser("*", { parseAs: "buffer", bodyLimit: 1024 * 1024 }, (_req, body, done) => done(null, body));
    hooks.post("/api/hooks/hosting-git/:key", { config: { public: true } }, async (req, reply) => {
      if (!(await limit(req, reply, "hosting-git-hook", 60))) return;
      const key = String(req.params.key);
      if (!/^[A-Za-z0-9_-]{20,64}$/.test(key)) return bad(reply, 404, "unknown hook");
      const { rowCount } = await db.query("UPDATE hosting_sites SET git_checked_at = NULL WHERE git_hook_key = $1 AND git_repo IS NOT NULL", [key]);
      if (!rowCount) return bad(reply, 404, "unknown hook");
      return { ok: true, note: "checking for the new commit — it goes live in about a minute" };
    });
  });

  // One-click WordPress on a site whose folder is still empty. The admin password is shown once, here.
  app.post("/api/account/hosting/:id/sites/:siteId/wordpress", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "hosting-wp", 3))) return;
    const s = await own(req, reply); if (!s) return;
    const { rows: [site] } = await db.query("SELECT * FROM hosting_sites WHERE id = $1 AND service_id = $2", [req.params.siteId, s.id]).catch(() => ({ rows: [] }));
    if (!site) return bad(reply, 404, "site not found");
    if (site.app_status === "installed" || site.app_status === "installing") return bad(reply, 409, "WordPress is already on this website");
    const body = z.object({
      title: z.string().trim().min(1, "give your website a name").refine(isWpTitle, "use plain text, up to 80 characters, for the name"),
      adminUser: z.string().trim().toLowerCase().refine(isWpUser, "3–30 letters, numbers or _ (start with a letter)"),
      adminEmail: z.string().trim().default(req.customer.email).refine(isEmail, "enter a valid email address"),
    }).parse(req.body);
    const r = await jobs.installWordpress(s, site, body);
    return reply.code(202).send({ adminUser: r.adminUser, adminPassword: r.adminPassword, adminUrl: r.adminUrl });
  });
}
