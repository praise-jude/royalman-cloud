// Native app runtime (APP_RUNTIME=native): apps run as plain processes on this machine — no Docker.
// A release is one commit checked out in <APPS_DIR>/<app>/releases/<sha>-<n>, installed and built there.
// The live release listens on a free 127.0.0.1 port; router.js sends <app>.<APPS_BASE_DOMAIN> to it.
// Apps are started through launch.mjs, outside the API's process tree, so restarting the API never stops them.
// <APPS_DIR>/state.json remembers each app's live and previous release across restarts and reboots.
// The object returned also answers the container calls the Applications routes make (list/stats/logs/start/stop).
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { LABEL_APP, LABEL_ROLE, LABEL_SHA } from "../docker/index.js";

const LAUNCHER = path.join(path.dirname(fileURLToPath(import.meta.url)), "launch.mjs");
const short = (sha) => (sha || "").slice(0, 7);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Only these of the API's own variables reach an app: never the platform's secrets.
const WIN = process.platform === "win32";
const PASS_ENV = WIN
  ? ["SystemRoot", "SYSTEMROOT", "windir", "ComSpec", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA",
    "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "CommonProgramFiles", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "OS", "USERNAME", "COMPUTERNAME"]
  : ["HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TZ", "TMPDIR"];
const CORES = os.cpus().length || 1;

export function createNativeRuntime(cfg, { db, log }) {
  fs.mkdirSync(cfg.appsDir, { recursive: true });
  const stateFile = path.join(cfg.appsDir, "state.json");
  let state = {};
  try { state = JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch {}
  const save = () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
  const entry = (appId) => (state[appId] ??= { current: null, previous: null, stopped: false });
  let envFor = async () => ({});
  let alerts = null;

  // Git and the GitHub CLI (credential helper for private repos) may have been installed after this process started.
  const toolDirs = [path.dirname(process.execPath), ...(WIN ? ["C:/Program Files/Git/cmd", "C:/Program Files/GitHub CLI"] : [])].filter((d) => fs.existsSync(d));
  process.env.PATH = [...toolDirs, process.env.PATH].join(path.delimiter);

  const alive = (pid) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
  // Linux: apps and build commands run in their own process group (pid = group id): stop the whole group,
  // politely first, then for good after 5 seconds.
  const signalGroup = (pid, sig) => { try { process.kill(-pid, sig); } catch { try { process.kill(pid, sig); } catch {} } };
  const killTree = (pid) => {
    if (!pid) return;
    if (WIN) { spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }); return; }
    signalGroup(pid, "SIGTERM");
    setTimeout(() => { if (alive(pid)) signalGroup(pid, "SIGKILL"); }, 5000).unref();
  };
  // Linux: the whole process group, not just its leader — `sh -c` can exit before the app it started has.
  const treeAlive = (pid) => {
    if (!pid) return false;
    if (WIN) return alive(pid);
    try { process.kill(-pid, 0); return true; } catch (e) { return e.code === "EPERM" || alive(pid); }
  };
  // Stops a process tree and waits until nothing of it is left: a polite stop first (an app can close its
  // connections), for good after graceMs. Throws if it is still there, so the caller never starts a second copy.
  async function stopAndWait(pid, { graceMs = 20_000 } = {}) {
    if (!treeAlive(pid)) return;
    if (WIN) killTree(pid); else signalGroup(pid, "SIGTERM");
    const hard = Date.now() + graceMs, giveUp = hard + 10_000;
    while (treeAlive(pid)) {
      if (!WIN && Date.now() > hard) signalGroup(pid, "SIGKILL");
      if (Date.now() > giveUp) throw new Error(`the old process (pid ${pid}) did not stop — not starting a second copy`);
      await sleep(250);
    }
  }
  // Apps whose live process a single-instance deploy stopped on purpose: the watchdog must not bring it back meanwhile.
  const held = new Set();
  const logFile = (appId, sha) => path.join(cfg.appsDir, appId, "logs", `${short(sha)}.log`);
  const releasesDir = (appId) => path.join(cfg.appsDir, appId, "releases");

  function appEnv(extra = {}) {
    const base = Object.fromEntries(PASS_ENV.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
    return { ...base, PATH: process.env.PATH, NODE_ENV: "production", ...extra };
  }

  async function freePort() {
    const used = new Set(Object.values(state).flatMap((e) => [e.current?.port]).filter(Boolean));
    const [min, max] = cfg.appPortRange;
    for (let i = 0; i < 200; i++) {
      const port = min + Math.floor(Math.random() * (max - min + 1));
      if (used.has(port)) continue;
      const ok = await new Promise((res) => { const s = net.createServer().once("error", () => res(false)).once("listening", () => s.close(() => res(true))).listen(port, "127.0.0.1"); });
      if (ok) return port;
    }
    throw new Error("no free local port for the app");
  }

  async function probe(port, healthPath = "/") {
    const res = await fetch(`http://127.0.0.1:${port}${healthPath}`, { redirect: "manual", signal: AbortSignal.timeout(5000) }).catch(() => null);
    return !!res && res.status < 500; // any answer below 500 means the app is serving (401 login prompts count)
  }

  // Runs a shell command for a build step, streaming output lines; throws with the last lines on failure.
  function exec(cmd, { cwd, env, onLine, timeoutMs = 20 * 60 * 1000 }) {
    return new Promise((resolve, reject) => {
      const child = WIN
        ? spawn("cmd.exe", ["/d", "/s", "/c", `"${cmd}"`], { cwd, env, windowsHide: true, windowsVerbatimArguments: true })
        : spawn("/bin/sh", ["-c", cmd], { cwd, env, detached: true }); // own group, so a timeout stops the whole build
      const tail = [];
      const feed = (buf) => { for (const l of buf.toString().split(/\r?\n/)) if (l.trim()) { onLine?.(l); tail.push(l); if (tail.length > 30) tail.shift(); } };
      child.stdout.on("data", feed);
      child.stderr.on("data", feed);
      const timer = setTimeout(() => { killTree(child.pid); reject(new Error(`"${cmd}" timed out`)); }, timeoutMs);
      child.on("error", (e) => { clearTimeout(timer); reject(e); });
      child.on("close", (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`"${cmd}" exited with code ${code}: ${tail.slice(-8).join(" | ")}`)); });
    });
  }

  function startCommand(app, dir, port) {
    if (app.start_cmd) return app.start_cmd;
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    if (pkg.dependencies?.next) return `node node_modules/next/dist/bin/next start -H 127.0.0.1 -p ${port}`;
    return "npm start";
  }

  // Starts a release on a free port. Returns the process record; the caller decides when it goes live.
  async function launch(app, release, { port } = {}) {
    port ??= await freePort();
    const cmd = startCommand(app, release.dir, port);
    const env = appEnv({ ...(await envFor(app)), PORT: String(port), HOST: "127.0.0.1", HOSTNAME: "127.0.0.1" });
    const log = logFile(app.id, release.sha);
    const r = spawnSync(process.execPath, [LAUNCHER], { input: JSON.stringify({ cwd: release.dir, cmd, env, log }), encoding: "utf8", windowsHide: true });
    const pid = Number(r.stdout.trim());
    if (!pid) throw new Error(`could not start ${app.id}: ${(r.stderr || "").trim().slice(-300)}`);
    return { sha: release.sha, dir: release.dir, port, pid, cmd, healthPath: app.health_path, startedAt: new Date().toISOString() };
  }

  const getApp = async (id) => (await db.query("SELECT * FROM apps WHERE id = $1", [id])).rows[0];

  // Restart the live release of an app on its own port (crash, reboot, Restart button, Start button).
  async function revive(appId, why) {
    const e = entry(appId), cur = e.current, app = await getApp(appId);
    if (!cur || !app || !fs.existsSync(cur.dir)) return false;
    if (held.has(appId)) throw Object.assign(new Error(`${app.name} is being deployed — wait for the deploy to finish`), { statusCode: 409 });
    if (app.stack_config?.singleInstance) await stopAndWait(cur.pid); // never two copies, even for a moment
    else killTree(cur.pid);
    let next;
    try { next = await launch(app, cur, { port: cur.port }); } catch { next = await launch(app, cur); } // port taken meanwhile → new port
    e.current = next; e.stopped = false; save();
    log?.warn({ app: appId, why, port: next.port }, "app (re)started");
    return true;
  }

  // Bring every app back after an API restart or a reboot, then keep them alive.
  const crashes = {};
  async function watchdog() {
    for (const [appId, e] of Object.entries(state)) {
      if (e.stopped || !e.current || held.has(appId)) continue;
      if (alive(e.current.pid)) { if (crashes[appId] && Date.now() - crashes[appId].at > 10 * 60 * 1000) delete crashes[appId]; continue; }
      const c = (crashes[appId] ??= { n: 0, at: 0 });
      if (Date.now() - c.at < Math.min(10 * 60 * 1000, 5000 * 2 ** c.n)) continue; // back off when it keeps crashing
      c.n++; c.at = Date.now();
      // the 3rd restart in a row means the code needs a fix: tell the owner (at most once per 30 minutes)
      if (c.n === 3) getApp(appId).then((a) => a && alerts?.crashLoop(a, c.n)).catch(() => {});
      await revive(appId, c.n === 1 ? "process not running" : `crashed again (${c.n}×)`).catch((err) => log?.error({ app: appId, err: err.message }, "restart failed"));
    }
  }
  let timer = null;

  // ---- container-style view for the Applications routes ----
  const nameOf = (appId, sha) => `${appId}-web-${short(sha)}`;
  const appFromName = (name) => Object.keys(state).find((id) => state[id].current && nameOf(id, state[id].current.sha) === String(name).replace(/^\//, ""));
  let cpuSample = { at: 0, byPid: new Map(), tree: new Map() };
  // Every process as pid,ppid,memory bytes,CPU time in 100 ns units (Windows' unit; Linux ticks are converted).
  function listProcesses() {
    if (WIN) {
      const r = spawnSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId),$($_.ParentProcessId),$($_.WorkingSetSize),$($_.KernelModeTime + $_.UserModeTime)\" }"], { encoding: "utf8", windowsHide: true, timeout: 15000 });
      return (r.stdout || "").split(/\r?\n/).map((l) => l.split(",").map(Number));
    }
    const out = [];
    for (const d of fs.readdirSync("/proc")) {
      if (!/^\d+$/.test(d)) continue;
      try {
        const stat = fs.readFileSync(`/proc/${d}/stat`, "utf8");
        const f = stat.slice(stat.lastIndexOf(")") + 2).split(" "); // fields after "(comm)": f[0] = state (field 3)
        // ppid = field 4, utime/stime = 14/15 (clock ticks, 100/s), rss = 24 (pages)
        out.push([Number(d), Number(f[1]), Number(f[21]) * 4096, (Number(f[11]) + Number(f[12])) * 1e5]);
      } catch {} // the process ended while listing
    }
    return out;
  }
  function sampleProcesses() {
    if (Date.now() - cpuSample.at < 8000) return cpuSample;
    const byPid = new Map(), tree = new Map();
    for (const [pid, ppid, ws, cpu] of listProcesses()) {
      if (!pid) continue;
      byPid.set(pid, { ws, cpu });
      if (!tree.has(ppid)) tree.set(ppid, []);
      tree.get(ppid).push(pid);
    }
    const prev = cpuSample;
    cpuSample = { at: Date.now(), byPid, tree, prev };
    return cpuSample;
  }
  function treeUsage(rootPid) {
    const s = sampleProcesses();
    let mem = 0, cpu = 0, prevCpu = 0;
    const walk = (pid) => {
      const p = s.byPid.get(pid);
      if (p) { mem += p.ws; cpu += p.cpu; prevCpu += s.prev?.byPid.get(pid)?.cpu ?? p.cpu; }
      for (const c of s.tree.get(pid) ?? []) walk(c);
    };
    walk(rootPid);
    const wall = s.prev?.at ? (s.at - s.prev.at) * 1e4 : 0; // 100 ns units
    const cores = CORES;
    return { memBytes: mem, cpuPct: wall > 0 ? Math.min(100, ((cpu - prevCpu) / wall / cores) * 100) : 0 };
  }

  return {
    kind: "native",
    attach({ envFor: fn, alerts: a }) { envFor = fn; alerts = a ?? null; },
    launch, probe, exec, freePort, releasesDir, logFile, appEnv,
    portOf: (appId) => (state[appId] && !state[appId].stopped ? state[appId].current?.port ?? null : null),
    current: (appId) => state[appId]?.current ?? null,
    previous: (appId) => state[appId]?.previous ?? null,
    // The candidate becomes live; the old live release becomes "previous" and is stopped.
    promote(appId, proc, { memLimit } = {}) {
      const e = entry(appId), old = e.current;
      e.current = { ...proc, memLimit };
      if (old && old.dir !== proc.dir) e.previous = { sha: old.sha, dir: old.dir };
      e.stopped = false;
      delete e.candidatePid;
      held.delete(appId);
      save();
      if (old && old.pid !== proc.pid) killTree(old.pid);
      return old;
    },
    discard(proc) { if (proc) killTree(proc.pid); },
    // ---- single-instance deploys (lib/always-on.js) ----
    stopAndWait: (pid, opts) => stopAndWait(pid, opts),
    hold(appId) { held.add(appId); },
    // Remembered on disk: if the API dies mid-deploy, boot() stops this half-started copy before the watchdog
    // brings the live release back — so a crash can't leave two copies running either.
    trackCandidate(appId, pid) { entry(appId).candidatePid = pid; save(); },
    release(appId) { held.delete(appId); delete entry(appId).candidatePid; save(); },
    restartCurrent: (appId, why) => revive(appId, why),
    isHeld: (appId) => held.has(appId),
    // Keep only the live and previous release folders.
    prune(appId) {
      const e = entry(appId), keep = new Set([e.current?.dir, e.previous?.dir].filter(Boolean).map((d) => path.resolve(d)));
      const dir = releasesDir(appId);
      if (!fs.existsSync(dir)) return;
      for (const name of fs.readdirSync(dir)) {
        const full = path.resolve(dir, name);
        if (!keep.has(full)) fs.rmSync(full, { recursive: true, force: true });
      }
    },
    async boot() {
      for (const [appId, e] of Object.entries(state)) {
        if (!e.candidatePid) continue;
        await stopAndWait(e.candidatePid).catch((err) => log?.error({ app: appId, err: err.message }, "could not stop a half-started deploy"));
        delete e.candidatePid;
        save();
      }
      await watchdog().catch(() => {});
      timer = setInterval(() => watchdog().catch(() => {}), 30_000);
    },
    stopAll() { clearInterval(timer); },

    async info() { return { ServerVersion: "native (no Docker)", NCPU: CORES }; },
    async listContainers(labels = {}) {
      const ids = labels[LABEL_APP] ? [labels[LABEL_APP]] : Object.keys(state);
      if (labels[LABEL_ROLE] && labels[LABEL_ROLE] !== "web") return [];
      return ids.filter((id) => state[id]?.current).map((id) => {
        const cur = state[id].current, name = nameOf(id, cur.sha);
        return { Id: name, name, Names: ["/" + name], Image: cur.sha, Labels: { [LABEL_APP]: id, [LABEL_ROLE]: "web", [LABEL_SHA]: short(cur.sha) }, State: !state[id].stopped && alive(cur.pid) ? "running" : "exited" };
      });
    },
    async stats(name) {
      const id = appFromName(name), cur = id && state[id].current;
      if (!cur || !alive(cur.pid)) return { cpuPct: 0, memBytes: 0, memLimit: cur?.memLimit ?? 0 };
      return { ...treeUsage(cur.pid), memLimit: cur.memLimit ?? 0 };
    },
    async logs(name, tail = 200) {
      const id = appFromName(name), cur = id && state[id].current;
      if (!cur) return [];
      const file = logFile(id, cur.sha);
      if (!fs.existsSync(file)) return [];
      const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).slice(-tail);
      const end = fs.statSync(file).mtimeMs;
      // Output carries no timestamps; spread them so the newest-first ordering of the UI holds.
      return lines.map((text, i) => ({ at: new Date(end - (lines.length - i)).toISOString(), text, stream: /error|exception|failed/i.test(text) ? "stderr" : "stdout" }));
    },
    async start(name) { const id = appFromName(name); if (id) await revive(id, "started from the dashboard"); },
    async stop(name) { const id = appFromName(name); if (!id) return; killTree(state[id].current.pid); state[id].stopped = true; save(); },
    async restart(name) { const id = appFromName(name); if (id) await revive(id, "restarted from the dashboard"); },
    async remove() {},
  };
}
