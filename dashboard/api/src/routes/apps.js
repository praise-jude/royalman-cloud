import crypto from "node:crypto";
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { safeEqual } from "../lib/crypto.js";
import { LABEL_APP } from "../docker/index.js";
import { STEPS, parseLimits } from "../deploy/pipeline.js";
import { createAppDatabases, dbNameFor } from "../lib/app-databases.js";
import { parseSchedule } from "../lib/app-jobs.js";
import { PRESETS, deployBlock, describeWindow, healthTriesFor, parseDays, parseHHMM } from "../lib/always-on.js";
import { MONITOR_PRESETS, monitorConfig } from "../lib/app-monitor.js";

const APP_ID = z.string().regex(/^[a-z][a-z0-9-]{1,38}$/, "lowercase letters, digits and dashes");
const ENV_KEY = z.string().regex(/^[A-Z_][A-Z0-9_]{0,127}$/, "UPPER_SNAKE_CASE");

const STATUS_LABEL = { running: "Running", stopped: "Stopped", staging: "Staging", draft: "Draft", high_load: "High load", failed: "Failed" };

// Never echo credentials: mask passwords inside URLs; secrets show only when they were set.
export function envPreview(value, scope, at = new Date()) {
  if (scope === "secret") return `•••••••••••• (set ${at.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })})`;
  return String(value).replace(/(\/\/[^:/@]+:)[^@]+@/, "$1••••@");
}

export async function appStats(docker, appId) {
  const list = await docker.listContainers({ [LABEL_APP]: appId });
  let cpuPct = 0, memBytes = 0, memLimit = 0, running = 0;
  for (const c of list) {
    if ((c.State || "").toLowerCase() !== "running") continue;
    running++;
    const s = await docker.stats(c.Id).catch(() => null);
    if (s) { cpuPct += s.cpuPct; memBytes += s.memBytes; memLimit += s.memLimit; }
  }
  return { containers: list.length, running, cpuPct, memBytes, memLimit };
}

export default async function appRoutes(app, { ctx }) {
  const { db, docker, deployer, sealer, cfg } = ctx;

  const getApp = async (id) => {
    const { rows: [a] } = await db.query("SELECT * FROM apps WHERE id = $1", [id]);
    if (!a) throw Object.assign(new Error(`no app ${id}`), { statusCode: 404 });
    return a;
  };
  const containersOf = (id) => docker.listContainers({ [LABEL_APP]: id });
  const alwaysOnRows = (a) => {
    const s = a.stack_config ?? {}, m = monitorConfig(a);
    return [
      ...(s.singleInstance ? [{ k: "Deploys", v: "single instance: old copy stops before the new one starts" }] : []),
      ...(s.noDeployHours?.length ? [{ k: "No deploys", v: s.noDeployHours.map(describeWindow).join("; ") }] : []),
      ...(m ? [{ k: "Monitor", v: `${m.checks.map((c) => c.path).join(", ")} every ${Math.round((cfg.appMonitorMs ?? 300_000) / 60_000)} min` }] : []),
    ];
  };
  // Deploys, rollbacks and restarts wait while the app is inside its no-deploy hours (lib/always-on.js).
  const blocked = (a, what) => { const b = deployBlock(a); return b ? `${a.name}: ${what} are paused during ${b.text} — try again after ${b.untilText}` : null; };
  const nameOf = (c) => (c.Names?.[0] || c.name || "").replace(/^\//, "");

  app.get("/api/apps", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query("SELECT * FROM apps ORDER BY created_at, id");
    return Promise.all(rows.map(async (a) => {
      const s = await appStats(docker, a.id);
      const memPct = s.memLimit ? Math.round((s.memBytes / s.memLimit) * 100) : 0;
      return { id: a.id, name: a.name, stack: a.stack, branch: a.branch, domain: a.domain, repo: a.repo, status: a.status, statusLabel: STATUS_LABEL[a.status], cpuPct: s.cpuPct, memBytes: s.memBytes, memLimit: s.memLimit, memPct };
    }));
  });

  app.get("/api/apps/:id", { config: { perm: "read" } }, async (req) => {
    const a = await getApp(req.params.id);
    const { rows: [last] } = await db.query("SELECT * FROM deployments WHERE app_id = $1 ORDER BY started_at DESC LIMIT 1", [a.id]);
    const { rows: [restarts] } = await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'app.restart' AND target = $1 AND at > now() - interval '7 days'", [a.id]);
    return {
      ...a, statusLabel: STATUS_LABEL[a.status], steps: STEPS, lastDeployment: last ?? null, deploying: deployer.isRunning(a.id),
      settings: [
        { group: "Build & run", rows: [{ k: "Build", v: a.build_cmd || (docker.kind === "native" ? "npm run build (if the repo has one)" : "(Dockerfile)") }, { k: "Start", v: a.start_cmd || (docker.kind === "native" ? "next start / npm start" : "(Dockerfile)") }, ...(a.worker_cmd ? [{ k: "Worker", v: a.worker_cmd }] : []), ...(a.test_cmd ? [{ k: "Tests", v: a.test_cmd }] : [])] },
        { group: "Resource limits", rows: [{ k: "web", v: a.web_limits }, ...(a.worker_limits ? [{ k: "worker", v: a.worker_limits }] : []), { k: "Restarts (7d)", v: String(restarts.n) }] },
        { group: "Health check", rows: [{ k: "Path", v: a.health_path }, { k: "Interval", v: `${(cfg.healthIntervalMs ?? 2000) / 1000}s · ${healthTriesFor(a, cfg)} tries` }, { k: "On fail", v: a.stack_config?.singleInstance ? "new version stopped, old one started again" : "old version keeps serving" }] },
        ...(alwaysOnRows(a).length ? [{ group: "Always on", rows: alwaysOnRows(a) }] : []),
        { group: "Storage", rows: a.storage ? Object.entries(a.storage).map(([k, v]) => ({ k, v: String(v) })) : [{ k: "Uploads", v: "none" }] },
      ],
    };
  });

  const appBody = z.object({
    id: APP_ID, name: z.string().min(2).max(60),
    repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/, "owner/repo"), branch: z.string().regex(/^[\w./-]+$/).default("main"),
    domain: z.string().regex(/^[a-z0-9.-]+$/).optional(), stack: z.string().max(80).default("Node.js"),
    container_port: z.number().int().min(1).max(65535).default(3000), health_path: z.string().startsWith("/").default("/health"),
    build_cmd: z.string().max(300).optional(), start_cmd: z.string().max(300).optional(), test_cmd: z.string().max(300).optional(), worker_cmd: z.string().max(300).optional(),
    web_limits: z.string().max(40).default("1 CPU · 1 GB"), worker_limits: z.string().max(40).optional(),
    stack_config: z.record(z.string(), z.any()).optional(),
  });

  app.post("/api/apps", { config: { perm: "app.create" } }, async (req, reply) => {
    const b = appBody.parse(req.body);
    for (const l of [b.web_limits, b.worker_limits].filter(Boolean)) {
      const p = parseLimits(l);
      if (!p.NanoCpus || !p.Memory) return reply.code(400).send({ error: `limits must look like "1 CPU · 1 GB", got "${l}"` });
    }
    await db.query(
      `INSERT INTO apps (id, name, repo, branch, domain, stack, container_port, health_path, build_cmd, start_cmd, test_cmd, worker_cmd, web_limits, worker_limits, stack_config, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'draft')`,
      [b.id, b.name, b.repo, b.branch, b.domain ?? null, b.stack, b.container_port, b.health_path, b.build_cmd ?? null, b.start_cmd ?? null, b.test_cmd ?? null, b.worker_cmd ?? null, b.web_limits, b.worker_limits ?? null, b.stack_config ? JSON.stringify(b.stack_config) : null],
    ).catch((e) => { throw e.code === "23505" ? Object.assign(new Error(`app ${b.id} already exists`), { statusCode: 409 }) : e; });
    await audit(db, req, "app.create", b.id, { repo: b.repo, stack: b.stack });
    return reply.code(201).send({ id: b.id, status: "draft" });
  });

  app.patch("/api/apps/:id", { config: { perm: "app.settings" } }, async (req) => {
    const a = await getApp(req.params.id);
    const b = appBody.omit({ id: true }).partial().parse(req.body);
    const fields = Object.entries(b);
    if (!fields.length) return a;
    const sets = fields.map(([k], i) => `${k} = $${i + 2}`).join(", ");
    await db.query(`UPDATE apps SET ${sets} WHERE id = $1`, [a.id, ...fields.map(([k, v]) => (k === "stack_config" ? JSON.stringify(v) : v))]);
    await audit(db, req, "app.settings", a.id, { fields: fields.map(([k]) => k) });
    return getApp(a.id);
  });

  // ---------- policy-gated actions (see lib/automation.js) ----------
  const { automation } = ctx;
  const gated = (r) => (r.status === "pending" ? { pending: true, approvalId: r.approvalId } : r.result);

  automation.register("app.deploy", async ({ appId }, actor) => {
    const { deployment } = await deployer.deploy(await getApp(appId), actor);
    return { deploymentId: deployment.id, auditDetail: { deployment: deployment.id } };
  });
  automation.register("app.rollback", async ({ appId }, actor) => {
    const a = await getApp(appId);
    const { deployment } = await deployer.rollback(a, actor);
    return { deploymentId: deployment.id, auditDetail: { to: a.previous_sha?.slice(0, 7) } };
  });
  automation.register("app.stop", async ({ appId }) => {
    const list = await containersOf(appId);
    for (const c of list) await docker.stop(nameOf(c));
    await db.query("UPDATE apps SET status = 'stopped' WHERE id = $1", [appId]);
    return { ok: true, stopped: list.length };
  });
  // New limits apply through a normal zero-downtime deploy.
  automation.register("app.limits", async ({ appId, webLimits, workerLimits }, actor) => {
    await db.query("UPDATE apps SET web_limits = COALESCE($2, web_limits), worker_limits = COALESCE($3, worker_limits) WHERE id = $1", [appId, webLimits ?? null, workerLimits ?? null]);
    const a = await getApp(appId);
    if (deployer.isRunning(appId) || !a.current_sha) return { ok: true, note: "applies on next deploy" };
    const { deployment } = await deployer.deploy(a, actor);
    return { ok: true, deploymentId: deployment.id };
  });

  // Proposes more memory for apps running above 85% of their limit.
  automation.addCheck(async () => {
    const { rows } = await db.query("SELECT * FROM apps WHERE status NOT IN ('stopped','draft')");
    const out = [];
    for (const a of rows) {
      const s = await appStats(docker, a.id);
      if (!s.memLimit || s.memBytes / s.memLimit <= 0.85) continue;
      const key = a.worker_limits ? "workerLimits" : "webLimits";
      const cur = parseLimits(a.worker_limits || a.web_limits);
      const nextGb = Math.ceil(((cur.Memory || s.memLimit) * 1.5) / 2 ** 30);
      const cpus = (cur.NanoCpus || 1e9) / 1e9;
      const next = `${cpus} CPU · ${nextGb} GB`;
      out.push({
        kind: "app.limits", dedupeKey: `app.limits:${a.id}`,
        title: `Raise ${a.name} ${key === "workerLimits" ? "worker" : "web"} memory to ${nextGb} GB`,
        summary: `Using ${Math.round((s.memBytes / s.memLimit) * 100)}% of its limit (${a.worker_limits || a.web_limits}). Approving sets ${next} and redeploys with zero downtime.`,
        payload: { appId: a.id, [key]: next },
      });
    }
    return out;
  });

  app.post("/api/apps/:id/deploy", { config: { perm: "app.deploy", appParam: "id" } }, async (req, reply) => {
    const a = await getApp(req.params.id);
    const why = blocked(a, "deploys");
    if (why) return reply.code(409).send({ error: why });
    const r = await automation.request({ kind: "app.deploy", title: `Deploy ${a.name} (${a.branch})`, summary: `Build ${a.repo}@${a.branch}, test, health check and switch traffic.`, payload: { appId: a.id }, dedupeKey: `app.deploy:${a.id}`, req });
    return reply.code(202).send(gated(r));
  });

  app.post("/api/apps/:id/rollback", { config: { perm: "app.rollback", appParam: "id" } }, async (req, reply) => {
    const a = await getApp(req.params.id);
    if (!a.previous_sha) return reply.code(409).send({ error: "no previous version to roll back to" });
    const why = blocked(a, "rollbacks");
    if (why) return reply.code(409).send({ error: why });
    const r = await automation.request({ kind: "app.rollback", title: `Roll back ${a.name} to ${a.previous_sha.slice(0, 7)}`, summary: "Traffic switches to the previous image. Databases and uploads are untouched.", payload: { appId: a.id }, dedupeKey: `app.rollback:${a.id}`, req });
    return reply.code(202).send(gated(r));
  });

  // Restart one container at a time so there is always something serving.
  app.post("/api/apps/:id/restart", { config: { perm: "app.restart", appParam: "id" } }, async (req, reply) => {
    const a = await getApp(req.params.id);
    const why = blocked(a, "restarts");
    if (why) return reply.code(409).send({ error: why });
    if (a.stack_config?.singleInstance && deployer.isRunning(a.id)) return reply.code(409).send({ error: `${a.name} is being deployed — wait for the deploy to finish` });
    const list = await containersOf(a.id);
    for (const c of list) await docker.restart(nameOf(c));
    await audit(db, req, "app.restart", a.id, { containers: list.length });
    return { ok: true, restarted: list.map(nameOf) };
  });

  app.post("/api/apps/:id/stop", { config: { perm: "app.stop" } }, async (req, reply) => {
    const a = await getApp(req.params.id);
    const { confirm } = z.object({ confirm: z.string() }).parse(req.body ?? {});
    if (confirm !== a.id) return reply.code(400).send({ error: `type ${a.id} to confirm` });
    const r = await automation.request({ kind: "app.stop", title: `Stop ${a.name}`, summary: `${a.domain ?? a.id} goes offline until started again. Data is not deleted.`, payload: { appId: a.id }, dedupeKey: `app.stop:${a.id}`, req });
    return reply.code(r.status === "pending" ? 202 : 200).send(gated(r));
  });

  app.post("/api/apps/:id/start", { config: { perm: "app.stop" } }, async (req) => {
    const a = await getApp(req.params.id);
    for (const c of await containersOf(a.id)) await docker.start(nameOf(c));
    await db.query("UPDATE apps SET status = 'running' WHERE id = $1", [a.id]);
    await audit(db, req, "app.start", a.id);
    return { ok: true };
  });

  app.get("/api/apps/:id/logs", { config: { perm: "read" } }, async (req) => {
    const a = await getApp(req.params.id);
    const tail = Math.min(Number(req.query.tail) || 200, 1000);
    const out = [];
    for (const c of await containersOf(a.id)) {
      const role = c.Labels?.["royalman.role"] || "app";
      for (const l of await docker.logs(nameOf(c), tail).catch(() => [])) out.push({ ...l, source: role });
    }
    return out.sort((x, y) => (x.at < y.at ? 1 : -1)).slice(0, tail);
  });

  app.get("/api/apps/:id/deployments", { config: { perm: "read" } }, async (req) => {
    await getApp(req.params.id);
    const { rows } = await db.query("SELECT id, sha, message, kind, status, error, triggered_by, started_at, finished_at FROM deployments WHERE app_id = $1 ORDER BY started_at DESC LIMIT 50", [req.params.id]);
    return rows;
  });

  app.get("/api/apps/:id/deployments/:dep", { config: { perm: "read" } }, async (req, reply) => {
    const { rows: [d] } = await db.query("SELECT * FROM deployments WHERE id = $1 AND app_id = $2", [req.params.dep, req.params.id]).catch(() => ({ rows: [] }));
    if (!d) return reply.code(404).send({ error: "not found" });
    return d;
  });

  // ---------- environment (write-only values) ----------
  app.get("/api/apps/:id/env", { config: { perm: "read" } }, async (req) => {
    await getApp(req.params.id);
    const { rows } = await db.query("SELECT key, preview, scope, updated_at, updated_by FROM env_vars WHERE app_id = $1 ORDER BY key", [req.params.id]);
    return rows;
  });

  app.put("/api/apps/:id/env", { config: { perm: "app.env.write", appParam: "id" } }, async (req) => {
    const a = await getApp(req.params.id);
    const b = z.object({ key: ENV_KEY, value: z.string().max(32768), scope: z.enum(["runtime", "secret", "build"]).default("secret") }).parse(req.body);
    await db.query(
      `INSERT INTO env_vars (app_id, key, value_enc, preview, scope, updated_by) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (app_id, key) DO UPDATE SET value_enc = EXCLUDED.value_enc, preview = EXCLUDED.preview, scope = EXCLUDED.scope, updated_at = now(), updated_by = EXCLUDED.updated_by`,
      [a.id, b.key, await sealer.seal(b.value), envPreview(b.value, b.scope), b.scope, req.user.name]);
    await audit(db, req, "app.env.set", a.id, { key: b.key, scope: b.scope });
    return { ok: true, note: "takes effect on next deploy" };
  });

  app.delete("/api/apps/:id/env/:key", { config: { perm: "app.env.write", appParam: "id" } }, async (req) => {
    const a = await getApp(req.params.id);
    await db.query("DELETE FROM env_vars WHERE app_id = $1 AND key = $2", [a.id, req.params.key]);
    await audit(db, req, "app.env.delete", a.id, { key: req.params.key });
    return { ok: true };
  });

  // ---------- who is told when the app fails to deploy or keeps crashing (lib/app-alerts.js) ----------
  app.get("/api/apps/:id/alerts", { config: { perm: "read" } }, async (req) => {
    const a = await getApp(req.params.id);
    return { email: a.stack_config?.alertEmail ?? null, staffCopy: !!ctx.cfg.mail?.staffAddress, telegram: !!ctx.cfg.telegram?.chatId };
  });

  app.put("/api/apps/:id/alerts", { config: { perm: "app.settings" } }, async (req) => {
    const a = await getApp(req.params.id);
    const { email } = z.object({ email: z.union([z.string().trim().email().max(200), z.literal("")]) }).parse(req.body);
    await db.query("UPDATE apps SET stack_config = COALESCE(stack_config, '{}'::jsonb) || jsonb_build_object('alertEmail', $2::text) WHERE id = $1", [a.id, email || null]);
    await audit(db, req, "app.alerts", a.id, { email: email || null });
    return { ok: true, email: email || null };
  });

  // ---------- always-on apps: single-instance deploys, no-deploy hours, health monitor (lib/always-on.js) ----------
  const WINDOW = z.object({
    days: z.string().trim().refine((s) => { try { parseDays(s); return true; } catch { return false; } }, "days like mon-fri, sat,sun or daily"),
    from: z.string().trim().refine((s) => { try { return parseHHMM(s) < 24 * 60; } catch { return false; } }, "UTC time like 07:00"),
    to: z.string().trim().refine((s) => { try { parseHHMM(s); return true; } catch { return false; } }, "UTC time like 11:00"),
  }).refine((w) => w.from !== w.to, "a window needs different start and end times");
  const CHECK = z.object({
    name: z.string().regex(/^[a-z0-9-]{1,30}$/), path: z.string().startsWith("/").max(200), field: z.string().max(100),
    ok: z.array(z.string().max(60)).max(10).optional(), bad: z.array(z.string().max(60)).max(10).optional(),
    alertAfterMin: z.number().int().min(0).max(1440).default(10), weekdaysOnly: z.boolean().default(false), title: z.string().max(80).optional(),
  });
  const MONITOR = z.union([
    z.object({ preset: z.enum(Object.keys(MONITOR_PRESETS)) }),
    z.object({ authEnv: ENV_KEY.optional(), webhookEnv: ENV_KEY.optional(), downAfterMin: z.number().int().min(0).max(1440).default(5), checks: z.array(CHECK).min(1).max(10) }),
  ]);
  const ALWAYS_ON = z.object({
    preset: z.enum(Object.keys(PRESETS)).optional(),
    singleInstance: z.boolean().optional(),
    healthGraceSec: z.number().int().min(10).max(1800).nullable().optional(),
    noDeployHours: z.array(WINDOW).max(6).optional(),
    monitor: MONITOR.nullable().optional(),
  });
  const alwaysOnOf = (a) => ({
    singleInstance: !!a.stack_config?.singleInstance, healthGraceSec: a.stack_config?.healthGraceSec ?? null,
    noDeployHours: a.stack_config?.noDeployHours ?? [], monitor: a.stack_config?.monitor ?? null,
    blockedNow: deployBlock(a) ? { text: deployBlock(a).text, until: deployBlock(a).until.toISOString() } : null,
    monitorState: ctx.monitor?.snapshot(a.id) ?? null, monitorAvailable: !!ctx.monitor,
  });

  app.get("/api/apps/:id/always-on", { config: { perm: "read" } }, async (req) => alwaysOnOf(await getApp(req.params.id)));

  app.put("/api/apps/:id/always-on", { config: { perm: "app.settings" } }, async (req) => {
    const a = await getApp(req.params.id);
    const { preset, ...b } = ALWAYS_ON.parse(req.body);
    const merged = { ...(preset ? PRESETS[preset] : {}), ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) };
    // null clears a setting; everything else in stack_config (jobs, alert email, …) is kept.
    const keep = Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== null));
    const drop = Object.keys(merged).filter((k) => merged[k] === null);
    await db.query("UPDATE apps SET stack_config = (COALESCE(stack_config, '{}'::jsonb) - $3::text[]) || $2::jsonb WHERE id = $1", [a.id, JSON.stringify(keep), drop]);
    await audit(db, req, "app.always-on", a.id, { preset: preset ?? null, set: Object.keys(keep), cleared: drop });
    if (merged.monitor !== undefined) ctx.monitor?.resume(a.id);
    return alwaysOnOf(await getApp(a.id));
  });

  app.post("/api/apps/:id/always-on/resume-monitor", { config: { perm: "app.settings" } }, async (req) => {
    const a = await getApp(req.params.id);
    ctx.monitor?.resume(a.id);
    await audit(db, req, "app.monitor.resume", a.id);
    return { ok: true };
  });

  // ---------- scheduled jobs (lib/app-jobs.js) ----------
  const JOB = z.object({
    id: z.string().regex(/^[a-z0-9-]{1,40}$/).optional(),
    name: z.string().trim().min(1).max(60),
    schedule: z.string().trim().max(100).refine((s) => { try { parseSchedule(s); return true; } catch { return false; } }, "invalid schedule — use 5 parts: minute hour day month weekday, e.g. 0 2 * * *"),
    command: z.string().trim().min(1).max(500),
  });
  app.get("/api/apps/:id/jobs", { config: { perm: "read" } }, async (req) => {
    const a = await getApp(req.params.id);
    const { rows: [r] } = await db.query("SELECT value->$1 AS runs FROM settings WHERE key = 'app_job_runs'", [a.id]);
    return { available: !!ctx.jobs, jobs: a.stack_config?.jobs ?? [], runs: r?.runs ?? {} };
  });

  app.put("/api/apps/:id/jobs", { config: { perm: "app.settings" } }, async (req) => {
    const a = await getApp(req.params.id);
    const { jobs } = z.object({ jobs: z.array(JOB).max(10) }).parse(req.body);
    const withIds = jobs.map((j) => ({ ...j, id: j.id ?? j.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) + "-" + crypto.randomBytes(3).toString("hex") }));
    await db.query("UPDATE apps SET stack_config = COALESCE(stack_config, '{}'::jsonb) || jsonb_build_object('jobs', $2::jsonb) WHERE id = $1", [a.id, JSON.stringify(withIds)]);
    await audit(db, req, "app.jobs", a.id, { jobs: withIds.map((j) => `${j.name} (${j.schedule})`) });
    return { ok: true, jobs: withIds };
  });

  app.post("/api/apps/:id/jobs/:jobId/run", { config: { perm: "app.settings" } }, async (req, reply) => {
    const a = await getApp(req.params.id);
    const job = (a.stack_config?.jobs ?? []).find((j) => j.id === req.params.jobId);
    if (!job) return reply.code(404).send({ error: "no such job" });
    if (!ctx.jobs) return reply.code(503).send({ error: "scheduled jobs run only on a server with the native app runtime" });
    await audit(db, req, "app.job.run", a.id, { job: job.name });
    ctx.jobs.runJob(a, job, `run now by ${req.user.name}`).catch(() => {});
    return { ok: true, started: true };
  });

  // ---------- one private PostgreSQL database per app ----------
  const appDatabases = ctx.appDatabases ?? createAppDatabases(ctx.cfg);
  app.get("/api/apps/:id/database", { config: { perm: "read" } }, async (req) => {
    const a = await getApp(req.params.id);
    const { rows: [d] } = await db.query("SELECT name, engine, backup_time FROM databases WHERE name = $1", [dbNameFor(a.id)]);
    return { available: appDatabases.configured, database: d ?? null };
  });

  app.post("/api/apps/:id/database", { config: { perm: "app.env.write", appParam: "id" } }, async (req, reply) => {
    const a = await getApp(req.params.id);
    const { rows: [has] } = await db.query("SELECT 1 FROM env_vars WHERE app_id = $1 AND key = 'DATABASE_URL'", [a.id]);
    if (has) return reply.code(409).send({ error: "this app already has a DATABASE_URL — remove it first to create a new database" });
    const { name, url } = await appDatabases.create(a.id);
    await db.query(
      `INSERT INTO env_vars (app_id, key, value_enc, preview, scope, updated_by) VALUES ($1,'DATABASE_URL',$2,$3,'secret',$4)`,
      [a.id, await sealer.seal(url), envPreview(url, "secret"), req.user.name]);
    await db.query(
      `INSERT INTO databases (name, engine, app_label, location, backup_time, note) VALUES ($1,'PostgreSQL 16',$2,'private',$3,$4)
       ON CONFLICT (name) DO NOTHING`,
      [name, a.name, "Nightly · encrypted copy off-server · weekly restore test", `Created for ${a.name}; DATABASE_URL is in the app's environment`]);
    await audit(db, req, "app.database.create", a.id, { database: name });
    return { ok: true, database: name, note: "DATABASE_URL added to the app's environment — redeploy to use it" };
  });

  // ---------- GitHub push webhook → deploy ----------
  await app.register(async (hooks) => {
    hooks.addContentTypeParser("application/json", { parseAs: "buffer" }, (req, body, done) => {
      req.rawBody = body;
      try { done(null, JSON.parse(body.toString("utf8"))); } catch (e) { e.statusCode = 400; done(e); }
    });
    hooks.post("/api/github/webhook", { config: { public: true } }, async (req, reply) => {
      const secret = cfg.github.webhookSecret;
      const sig = req.headers["x-hub-signature-256"];
      if (!secret || !sig) return reply.code(401).send({ error: "unsigned" });
      const want = "sha256=" + crypto.createHmac("sha256", secret).update(req.rawBody).digest("hex");
      if (!safeEqual(sig, want)) return reply.code(401).send({ error: "bad signature" });
      if (req.headers["x-github-event"] !== "push") return { ignored: true };
      const repo = req.body.repository?.full_name;
      const branch = String(req.body.ref || "").replace("refs/heads/", "");
      const { rows } = await db.query("SELECT * FROM apps WHERE lower(repo) = lower($1) AND branch = $2 AND status <> 'stopped'", [repo, branch]);
      const started = [];
      for (const a of rows) {
        if (deployer.isRunning(a.id)) continue;
        if (deployBlock(a)) { started.push({ app: a.id, deferred: "no-deploy hours — auto-deploy picks the commit up after the window" }); continue; }
        const pusher = { id: null, name: `github:${req.body.pusher?.name ?? "push"}` };
        const r = await automation.request({
          kind: "app.deploy", title: `Deploy ${a.name} ${String(req.body.after ?? "").slice(0, 7)} (push to ${branch})`,
          summary: req.body.head_commit?.message?.slice(0, 200) ?? "git push", payload: { appId: a.id }, dedupeKey: `app.deploy:${a.id}`,
          req: { user: pusher, ip: req.ip }, source: "automation",
        });
        started.push({ app: a.id, ...gated(r) });
      }
      return { started };
    });
  });
}
