// Zero-downtime deploys for the native runtime (APP_RUNTIME=native). Same steps and records as pipeline.js,
// so the dashboard shows them the same way; "image" and "container" are a release folder and a process here.
//  1 Fetch repo (into a new release folder)  2 npm ci  3 tests (only if the app has a test command)
//  4 build  5 start the new release on a free port, next to the old one  6 health check
//  7 switch traffic (the router follows the live port)  8 keep previous (old release kept for rollback)
// A failure at any step stops the candidate and leaves the old version serving. Databases are never touched.
import fs from "node:fs";
import path from "node:path";
import { STEPS, ROLLBACK_STEPS, parseLimits } from "./pipeline.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (sha) => (sha || "").slice(0, 7);

export function createNativeDeployer({ db, runtime, source, cfg, envFor, alerts, log: appLog }) {
  const running = new Map(); // appId → deployment id
  const healthTries = cfg.healthTries ?? 30;
  const healthInterval = cfg.healthIntervalMs ?? 2000;

  async function execute(dep, app, stepLabels, body) {
    const steps = stepLabels.map((label) => ({ label, state: "queued" }));
    let logText = "";
    const save = (extra = {}) =>
      db.query("UPDATE deployments SET steps = $2, log = $3, step = $4, sha = COALESCE($5, sha), message = COALESCE($6, message) WHERE id = $1",
        [dep.id, JSON.stringify(steps), logText, steps.findIndex((s) => s.state === "running"), extra.sha ?? null, extra.message ?? null]);
    const line = (t) => { logText += `${new Date().toISOString().slice(11, 19)}  ${t}\n`; if (logText.length > 400_000) logText = logText.slice(-300_000); };
    const state = { candidate: null, release: null };

    let i = 0;
    const step = async (fn, extra) => {
      steps[i].state = "running"; steps[i].startedAt = new Date().toISOString();
      line(`[deploy] ${steps[i].label.toLowerCase()} …`); await save(extra?.());
      const note = await fn();
      steps[i].state = note === "skipped" ? "skipped" : "done"; steps[i].endedAt = new Date().toISOString();
      line(`[deploy] ${steps[i].label.toLowerCase()} ${note === "skipped" ? "— skipped" : "✓"}`);
      i++; await save(extra?.());
    };
    // Long installs/builds: save the log every few seconds so the dashboard shows progress.
    const ticker = setInterval(() => save().catch(() => {}), 4000);
    try {
      await body({ step, line, state });
      await db.query("UPDATE deployments SET status = 'live', finished_at = now(), steps = $2, log = $3, step = $4 WHERE id = $1", [dep.id, JSON.stringify(steps), logText, steps.length]);
      return { ok: true };
    } catch (err) {
      if (steps[i]) { steps[i].state = "failed"; steps[i].endedAt = new Date().toISOString(); }
      for (let j = i + 1; j < steps.length; j++) steps[j].state = "cancelled";
      line(`[deploy] FAILED at "${steps[i]?.label}": ${err.message}`);
      if (state.candidate) { runtime.discard(state.candidate); line(`[deploy] stopped the new version; the previous version is still serving`); }
      if (state.release && state.release !== runtime.current(app.id)?.dir && state.release !== runtime.previous(app.id)?.dir) fs.rmSync(state.release, { recursive: true, force: true });
      await db.query("UPDATE deployments SET status = 'failed', error = $2, finished_at = now(), steps = $3, log = $4, step = $5 WHERE id = $1",
        [dep.id, err.message.slice(0, 2000), JSON.stringify(steps), logText, i]);
      appLog?.warn({ app: app.id, err: err.message }, "deploy failed");
      // tell the app's owner (and the platform owner) so they can fix it and deploy again
      const sha = (await db.query("SELECT sha FROM deployments WHERE id = $1", [dep.id]).catch(() => ({ rows: [] }))).rows[0]?.sha;
      alerts?.deployFailed(app, { sha, step: steps[i]?.label, error: err.message }).catch(() => {});
      return { ok: false, error: err.message };
    } finally {
      clearInterval(ticker);
    }
  }

  async function healthCheck(app, proc, line) {
    for (let t = 1; t <= healthTries; t++) {
      if (await runtime.probe(proc.port, app.health_path)) { line(`[health] 127.0.0.1:${proc.port}${app.health_path} → OK (try ${t})`); return; }
      if (t < healthTries) await sleep(healthInterval);
    }
    throw new Error(`health check ${app.health_path} did not pass after ${healthTries} tries — see the app log for why it did not start`);
  }

  async function begin(app, kind, user) {
    if (running.has(app.id)) { const e = new Error(`a ${kind} of ${app.id} is already running`); e.statusCode = 409; throw e; }
    const { rows: [dep] } = await db.query(
      "INSERT INTO deployments (app_id, kind, status, triggered_by, sha, message) VALUES ($1, $2, 'running', $3, $4, $5) RETURNING *",
      [app.id, kind, user?.name ?? "github", kind === "rollback" ? app.previous_sha : null, kind === "rollback" ? `Roll back to ${short(app.previous_sha)}` : null]);
    running.set(app.id, dep.id);
    return dep;
  }
  const memLimit = (app) => parseLimits(app.web_limits).Memory;

  async function deploy(app, user) {
    const dep = await begin(app, "deploy", user);
    const run = execute(dep, app, STEPS, async ({ step, line, state }) => {
      let src, release;
      // Builds see the app's own variables (like Vercel/Railway), never the platform's.
      const env = runtime.appEnv({ NEXT_TELEMETRY_DISABLED: "1", ...(await envFor(app)) });
      const out = (l) => line(`[build] ${l}`);
      await step(async () => {
        src = await source.fetch(app, dep.id, line);
        // The checkout becomes the release folder (kept until it is two deploys old).
        release = path.join(runtime.releasesDir(app.id), `${short(src.sha)}-${Date.now().toString(36)}`);
        fs.mkdirSync(path.dirname(release), { recursive: true });
        fs.renameSync(src.dir, release);
        state.release = release;
        line(`[git] ${short(src.sha)} ${src.message}`);
      }, () => ({ sha: src?.sha, message: src?.message }));
      if (!fs.existsSync(path.join(release, "package.json"))) throw new Error("no package.json in the repo — this server runs Node.js apps (Next.js, Express, …)");
      const pkg = JSON.parse(fs.readFileSync(path.join(release, "package.json"), "utf8"));
      await step(() => runtime.exec(fs.existsSync(path.join(release, "package-lock.json")) ? "npm ci --no-audit --no-fund" : "npm install --no-audit --no-fund", { cwd: release, env: { ...env, NODE_ENV: "development" }, onLine: out }));
      await step(async () => (app.test_cmd ? runtime.exec(app.test_cmd, { cwd: release, env: { ...env, NODE_ENV: "test" }, onLine: out }) : "skipped"));
      const buildCmd = app.build_cmd || (pkg.scripts?.build ? "npm run build" : null);
      await step(async () => (buildCmd ? runtime.exec(buildCmd, { cwd: release, env, onLine: out }) : "skipped"));
      const old = runtime.current(app.id);
      let candidate;
      await step(async () => {
        candidate = await runtime.launch(app, { sha: src.sha, dir: release });
        state.candidate = candidate;
        line(`[run] ${app.id} ${short(src.sha)} started on 127.0.0.1:${candidate.port} next to ${old ? `${short(old.sha)} on :${old.port}` : "nothing (first deploy)"}`);
      });
      await step(() => healthCheck(app, candidate, line));
      await step(async () => {
        runtime.promote(app.id, candidate, { memLimit: memLimit(app) });
        state.candidate = null; // the new version is serving now; never stop it on a later failure
        line(`[switch] ${app.domain || `${app.id}.${cfg.appsBaseDomain}`} → :${candidate.port}`);
      });
      await step(async () => {
        runtime.prune(app.id);
        await db.query("UPDATE apps SET previous_sha = CASE WHEN current_sha IS DISTINCT FROM $2 THEN current_sha ELSE previous_sha END, current_sha = $2, status = 'running' WHERE id = $1", [app.id, src.sha]);
        await db.query("UPDATE deployments SET status = 'kept' WHERE app_id = $1 AND status = 'live' AND id <> $2", [app.id, dep.id]);
        line(`[keep] ${old ? `${short(old.sha)} kept for rollback` : "first deploy — nothing to keep"}`);
      });
    }).finally(() => running.delete(app.id));
    return { deployment: dep, done: run };
  }

  async function rollback(app, user) {
    const prev = runtime.previous(app.id);
    if (!app.previous_sha || !prev || !fs.existsSync(prev.dir)) { const e = new Error("no previous version to roll back to"); e.statusCode = 409; throw e; }
    const dep = await begin(app, "rollback", user);
    const run = execute(dep, app, ROLLBACK_STEPS, async ({ step, line, state }) => {
      let candidate;
      await step(async () => { candidate = await runtime.launch(app, prev); state.candidate = candidate; line(`[run] ${short(prev.sha)} started on :${candidate.port}`); });
      await step(() => healthCheck(app, candidate, line));
      await step(async () => { runtime.promote(app.id, candidate, { memLimit: memLimit(app) }); state.candidate = null; line(`[switch] traffic → ${short(prev.sha)}`); });
      await step(async () => {
        await db.query("UPDATE apps SET current_sha = previous_sha, previous_sha = current_sha, status = 'running' WHERE id = $1", [app.id]);
        await db.query("UPDATE deployments SET status = 'rolled_back' WHERE app_id = $1 AND status = 'live' AND id <> $2", [app.id, dep.id]);
      });
    }).finally(() => running.delete(app.id));
    return { deployment: dep, done: run };
  }

  return { deploy, rollback, isRunning: (id) => running.has(id) };
}
