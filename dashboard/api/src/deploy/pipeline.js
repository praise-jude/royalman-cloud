// Zero-downtime deploys. Steps run in this order; a failure at any step removes the candidate
// container and leaves the old version serving. Databases and upload volumes are never touched.
//
//  1 Fetch repo  2 Install deps  3 Run tests  4 Build image  5 Start new container (alongside old)
//  6 Health check  7 Switch traffic (move the <app>-web alias on the edge network, which Caddy proxies to)
//  8 Keep previous (old image re-tagged :previous for rollback)
import fs from "node:fs";
import path from "node:path";
import { LABEL_APP, LABEL_ROLE, LABEL_SHA, webAlias } from "../docker/index.js";
import { packContext } from "./source.js";
import { resolveDockerfile } from "./dockerfiles.js";
import { assertDeployAllowed, healthTriesFor } from "../lib/always-on.js";

export const STEPS = ["Fetch repo", "Install deps", "Run tests", "Build image", "Start new container", "Health check", "Switch traffic", "Keep previous"];
export const ROLLBACK_STEPS = ["Start previous image", "Health check", "Switch traffic", "Swap tags"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (sha) => (sha || "").slice(0, 7);

export function parseLimits(text = "") {
  const cpu = /([\d.]+)\s*CPU/i.exec(text);
  const mem = /([\d.]+)\s*(GB|MB)/i.exec(text);
  return {
    NanoCpus: cpu ? Math.round(Number(cpu[1]) * 1e9) : undefined,
    Memory: mem ? Math.round(Number(mem[1]) * (mem[2].toUpperCase() === "GB" ? 2 ** 30 : 2 ** 20)) : undefined,
  };
}

export function createDeployer({ db, docker, source, cfg, envFor, log: appLog }) {
  const running = new Map(); // appId → deployment id
  const imageRepo = (appId) => `${cfg.imagePrefix}/${appId}`;
  // Private networks besides edge (e.g. the app's own network and `data` for the platform Postgres).
  // Compose files must give them fixed names (`networks: { vidora: { name: vidora } }`).
  const extraNetworks = (app) => app.stack_config?.networks ?? [];
  const workerNetwork = (app) => extraNetworks(app)[0] ?? app.id;
  const healthInterval = cfg.healthIntervalMs ?? 2000;

  async function liveWeb(appId) {
    const list = await docker.listContainers({ [LABEL_APP]: appId, [LABEL_ROLE]: "web" });
    return list.filter((c) => (c.State || "").toLowerCase() === "running" || c.State === "created");
  }

  function containerSpec(app, image, role, env, name) {
    const lim = parseLimits(role === "worker" ? app.worker_limits || app.web_limits : app.web_limits);
    return {
      Image: image,
      Env: Object.entries(env).map(([k, v]) => `${k}=${v}`),
      Labels: { [LABEL_APP]: app.id, [LABEL_ROLE]: role, [LABEL_SHA]: image.split(":").pop() },
      ...(role === "worker" && app.worker_cmd ? { Cmd: ["sh", "-c", app.worker_cmd] } : {}),
      HostConfig: {
        RestartPolicy: { Name: "unless-stopped" },
        SecurityOpt: ["no-new-privileges:true"],
        CapDrop: ["ALL"],
        ...lim,
        LogConfig: { Type: "json-file", Config: { "max-size": "20m", "max-file": "5" } },
      },
      NetworkingConfig: { EndpointsConfig: { [role === "web" ? cfg.edgeNetwork : workerNetwork(app)]: { Aliases: [name] } } },
    };
  }

  async function writeEnvFile(app, env) {
    fs.mkdirSync(cfg.appEnvDir, { recursive: true, mode: 0o700 });
    const file = path.join(cfg.appEnvDir, `${app.id}.env`);
    const body = Object.entries(env).map(([k, v]) => `${k}=${String(v).replace(/\n/g, "\\n")}`).join("\n") + "\n";
    fs.writeFileSync(file, body, { mode: 0o600 });
  }

  // Runs one pipeline, persisting progress so the UI can poll it.
  async function execute(dep, app, stepLabels, body) {
    const steps = stepLabels.map((label) => ({ label, state: "queued" }));
    let logText = "";
    const save = (extra = {}) =>
      db.query("UPDATE deployments SET steps = $2, log = $3, step = $4, sha = COALESCE($5, sha), message = COALESCE($6, message) WHERE id = $1",
        [dep.id, JSON.stringify(steps), logText, steps.findIndex((s) => s.state === "running"), extra.sha ?? null, extra.message ?? null]);
    const line = (t) => { logText += `${new Date().toISOString().slice(11, 19)}  ${t}\n`; };
    const state = { candidate: null, sha: null };

    let i = 0;
    const step = async (fn, extra) => {
      steps[i].state = "running"; steps[i].startedAt = new Date().toISOString();
      line(`[deploy] ${steps[i].label.toLowerCase()} …`); await save(extra?.());
      const note = await fn();
      steps[i].state = note === "skipped" ? "skipped" : "done"; steps[i].endedAt = new Date().toISOString();
      line(`[deploy] ${steps[i].label.toLowerCase()} ${note === "skipped" ? "— skipped" : "✓"}`);
      i++; await save(extra?.());
    };
    try {
      await body({ step, line, state });
      await db.query("UPDATE deployments SET status = 'live', finished_at = now(), steps = $2, log = $3, step = $4 WHERE id = $1", [dep.id, JSON.stringify(steps), logText, steps.length]);
      return { ok: true };
    } catch (err) {
      if (steps[i]) { steps[i].state = "failed"; steps[i].endedAt = new Date().toISOString(); }
      for (let j = i + 1; j < steps.length; j++) steps[j].state = "cancelled";
      line(`[deploy] FAILED at "${steps[i]?.label}": ${err.message}`);
      if (state.candidate) {
        await docker.remove(state.candidate).catch(() => {});
        line(`[deploy] removed candidate ${state.candidate}; previous version is still serving`);
      }
      await db.query("UPDATE deployments SET status = 'failed', error = $2, finished_at = now(), steps = $3, log = $4, step = $5 WHERE id = $1",
        [dep.id, err.message, JSON.stringify(steps), logText, i]);
      appLog?.warn({ app: app.id, err: err.message }, "deploy failed");
      return { ok: false, error: err.message };
    }
  }

  async function healthCheck(app, host, line) {
    const healthTries = healthTriesFor(app, cfg);
    for (let t = 1; t <= healthTries; t++) {
      if (await docker.probe(host, app.container_port, app.health_path)) { line(`[health] ${host}:${app.container_port}${app.health_path} → OK (try ${t})`); return; }
      if (t < healthTries) await sleep(healthInterval);
    }
    throw new Error(`health check ${app.health_path} did not pass after ${healthTries} tries`);
  }

  async function switchTraffic(app, candidate, old, line) {
    const alias = webAlias(app.id);
    await docker.disconnect(cfg.edgeNetwork, candidate);
    await docker.connect(cfg.edgeNetwork, candidate, [candidate, alias]);
    line(`[switch] ${alias} → ${candidate}`);
    for (const c of old) {
      const name = (c.Names?.[0] || c.name || "").replace(/^\//, "");
      if (name && name !== candidate) await docker.disconnect(cfg.edgeNetwork, name);
    }
  }

  async function replaceWorkers(app, image, env, sha, line) {
    if (!app.worker_cmd) return;
    const old = await docker.listContainers({ [LABEL_APP]: app.id, [LABEL_ROLE]: "worker" });
    const name = `${app.id}-worker-${short(sha)}`;
    await docker.create(name, containerSpec(app, image, "worker", env, name));
    await docker.start(name);
    line(`[worker] started ${name}`);
    for (const c of old) {
      const n = (c.Names?.[0] || c.name).replace(/^\//, "");
      if (n !== name) { await docker.stop(n).catch(() => {}); await docker.remove(n); line(`[worker] removed ${n}`); }
    }
  }

  async function begin(app, kind, user) {
    if (running.has(app.id)) { const e = new Error(`a ${kind} of ${app.id} is already running`); e.statusCode = 409; throw e; }
    // This pipeline always starts the new container next to the old one, which a single-instance app must never do.
    if (app.stack_config?.singleInstance) { const e = new Error(`${app.name} is a single-instance app — it deploys only on a server with the native app runtime (APP_RUNTIME=native)`); e.statusCode = 409; throw e; }
    assertDeployAllowed(app, `${kind}s`);
    const { rows: [dep] } = await db.query(
      "INSERT INTO deployments (app_id, kind, status, triggered_by, sha, message) VALUES ($1, $2, 'running', $3, $4, $5) RETURNING *",
      [app.id, kind, user?.name ?? "github", kind === "rollback" ? app.previous_sha : null, kind === "rollback" ? `Roll back to ${short(app.previous_sha)}` : null]);
    running.set(app.id, dep.id);
    return dep;
  }

  async function deploy(app, user) {
    const dep = await begin(app, "deploy", user);
    const run = execute(dep, app, STEPS, async ({ step, line, state }) => {
      let src, df, image;
      const env = await envFor(app);
      await step(async () => {
        src = await source.fetch(app, dep.id, line);
        state.sha = src.sha;
        line(`[git] ${short(src.sha)} ${src.message}`);
      }, () => ({ sha: state.sha, message: src?.message }));
      df = resolveDockerfile(src.dir, app);
      if (df.generated) line(`[build] no Dockerfile in repo — using generated ${app.stack} Dockerfile`);
      const ctx = docker.kind === "mock" ? Buffer.alloc(0) : await packContext(src.dir, df.generated ? { Dockerfile: df.text } : {});
      const onLine = (l) => line(`[build] ${l}`);
      await step(async () => (df.stages.deps ? docker.build(ctx, { target: "deps", onLine }) : "skipped"));
      await step(async () => (df.stages.test ? docker.build(ctx, { target: "test", onLine }) : "skipped"));
      image = `${imageRepo(app.id)}:${short(src.sha)}`;
      await step(async () => { await docker.build(ctx, { tag: image, target: df.stages.runtime ? "runtime" : undefined, onLine }); });
      src.cleanup();
      const old = await liveWeb(app.id);
      const candidate = `${app.id}-web-${short(src.sha)}`;
      await step(async () => {
        await docker.remove(candidate); // leftover from an earlier failed attempt with the same sha
        await writeEnvFile(app, env);
        await docker.create(candidate, containerSpec(app, image, "web", env, candidate));
        state.candidate = candidate;
        for (const net of extraNetworks(app)) await docker.connect(net, candidate, [candidate]);
        await docker.start(candidate);
        line(`[run] ${candidate} started next to ${old.length ? old.map((c) => (c.Names?.[0] || c.name).replace(/^\//, "")).join(", ") : "nothing (first deploy)"}`);
      });
      await step(() => healthCheck(app, candidate, line));
      await step(async () => {
        await switchTraffic(app, candidate, old, line);
        state.candidate = null; // from here on the new version is serving; never remove it on failure
        await replaceWorkers(app, image, env, src.sha, line);
      });
      await step(async () => {
        const prevImage = old[0] ? (old[0].Image || old[0].Config?.Image) : null;
        if (prevImage) await docker.tag(prevImage, imageRepo(app.id), "previous");
        await docker.tag(image, imageRepo(app.id), "current");
        for (const c of old) { const n = (c.Names?.[0] || c.name).replace(/^\//, ""); await docker.stop(n).catch(() => {}); await docker.remove(n); }
        await db.query("UPDATE apps SET previous_sha = CASE WHEN current_sha IS DISTINCT FROM $2 THEN current_sha ELSE previous_sha END, current_sha = $2, status = CASE WHEN status IN ('draft','stopped','failed') THEN 'staging' ELSE status END WHERE id = $1", [app.id, src.sha]);
        await db.query("UPDATE deployments SET status = 'kept' WHERE app_id = $1 AND status = 'live' AND id <> $2", [app.id, dep.id]);
        line(`[keep] ${prevImage ? `${prevImage} tagged :previous for rollback` : "first deploy — nothing to keep"}`);
      });
    }).finally(() => running.delete(app.id));
    return { deployment: dep, done: run };
  }

  async function rollback(app, user) {
    if (!app.previous_sha) { const e = new Error("no previous version to roll back to"); e.statusCode = 409; throw e; }
    const prev = `${imageRepo(app.id)}:previous`;
    if (!(await docker.imageExists(prev))) { const e = new Error(`${prev} not found`); e.statusCode = 409; throw e; }
    const dep = await begin(app, "rollback", user);
    const run = execute(dep, app, ROLLBACK_STEPS, async ({ step, line, state }) => {
      const env = await envFor(app);
      const old = await liveWeb(app.id);
      const candidate = `${app.id}-web-${short(app.previous_sha)}-rb`;
      await step(async () => {
        await docker.remove(candidate);
        await docker.create(candidate, containerSpec(app, prev, "web", env, candidate));
        state.candidate = candidate;
        for (const net of extraNetworks(app)) await docker.connect(net, candidate, [candidate]);
        await docker.start(candidate);
      });
      await step(() => healthCheck(app, candidate, line));
      await step(async () => { await switchTraffic(app, candidate, old, line); state.candidate = null; await replaceWorkers(app, prev, env, app.previous_sha + "rb", line); });
      await step(async () => {
        // :current ↔ :previous, so a second rollback returns to the version we just left.
        const cur = `${imageRepo(app.id)}:current`;
        const hadCur = await docker.imageExists(cur);
        if (hadCur) await docker.tag(cur, imageRepo(app.id), "swap");
        await docker.tag(prev, imageRepo(app.id), "current");
        if (hadCur) { await docker.tag(`${imageRepo(app.id)}:swap`, imageRepo(app.id), "previous"); await docker.removeImage(`${imageRepo(app.id)}:swap`); }
        for (const c of old) { const n = (c.Names?.[0] || c.name).replace(/^\//, ""); await docker.stop(n).catch(() => {}); await docker.remove(n); }
        await db.query("UPDATE apps SET current_sha = previous_sha, previous_sha = current_sha WHERE id = $1", [app.id]);
        await db.query("UPDATE deployments SET status = 'rolled_back' WHERE app_id = $1 AND status = 'live' AND id <> $2", [app.id, dep.id]);
      });
    }).finally(() => running.delete(app.id));
    return { deployment: dep, done: run };
  }

  return { deploy, rollback, isRunning: (id) => running.has(id) };
}
