// Royalman Cloud live services on this Windows PC: API (admin :8080 + customer :8090), storefront (:3100),
// admin dashboard (:3000) and the Cloudflare Tunnel. Everything binds to 127.0.0.1; only the tunnel is public.
// Restarts anything that exits (with back-off), watches uptime (alerts + self-repair), runs daily backups and
// deploys new commits from GitHub (deploy.mjs). Logs: dashboard/api/.logs/
// Started at boot by the "Royalman Cloud (boot)" scheduled task (install-boot-task.ps1), at sign-in by the Startup
// shortcut (install-autostart.ps1), or by hand: node supervisor.mjs — only one copy ever runs.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { readEnvFile, sendAlert, alertChannels } from "./alerts.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const logs = path.join(root, "dashboard", "api", ".logs");
fs.mkdirSync(logs, { recursive: true });
const log = (msg) => fs.appendFileSync(path.join(logs, "supervisor.log"), `${new Date().toISOString()} ${msg}\n`);

// Our web apps have two build slots (.next and .next-b); .next-slot names the live one (deploy.mjs flips it).
const next = (dir, port) => ({ cwd: path.join(root, dir), slots: true, cmd: process.execPath, args: ["node_modules/next/dist/bin/next", "start", "-p", String(port), "-H", "127.0.0.1"] });
const activeSlot = (dir) => { try { return fs.readFileSync(path.join(dir, ".next-slot"), "utf8").trim() || ".next"; } catch { return ".next"; } };
const cloudflared = ["C:/Program Files (x86)/cloudflared/cloudflared.exe", "C:/Program Files/cloudflared/cloudflared.exe"].find((p) => fs.existsSync(p));
const tunnelConfig = path.join(os.homedir(), ".cloudflared", "royalman.yml");
const forexTunnelConfig = path.join(os.homedir(), ".cloudflared", "forex.yml");
// role.txt splits the work between two PCs: "apps-only" on the PC that hosts only the apps (e.g. Forex AI on the
// trading laptop), "server-only" on the server desktop that runs Royalman Cloud without them, "off" on a PC that only
// edits and deploys (nothing runs here; the live site is on the Linux VPS). No file = run everything.
const roleFile = path.join(path.dirname(fileURLToPath(import.meta.url)), "role.txt");
const role = fs.existsSync(roleFile) ? fs.readFileSync(roleFile, "utf8").trim() : "";
if (role === "off") { log("role.txt is \"off\": this PC does not run Royalman Cloud - not starting"); process.exit(0); }
const appsOnly = role === "apps-only";
const serverOnly = role === "server-only";

const services = appsOnly ? [] : [
  { name: "api", cwd: path.join(root, "dashboard", "api"), cmd: process.execPath, args: ["--env-file=.env.production", "src/index.js"], startDelay: 0 },
  { name: "storefront", ...next(path.join("portal", "web"), 3100), startDelay: 6000 },
  { name: "dashboard", ...next(path.join("dashboard", "web"), 3000), startDelay: 6000 },
];
// Hosted apps moved onto this PC. Each reads its own .env.production.local; trading apps start with their kill switch on.
const apps = [
  { name: "forex-ai", dir: path.join(os.homedir(), "RoyalmanApps", "forex-ai"), port: 3200, extra: ["--keepAliveTimeout", "65000"] },
];
// Forex AI's MT5 bridge (replaces MetaApi): runs only once the demo login is filled into mt5-bridge/.env.demo.
// It runs on server-only PCs too: there Forex AI is hosted by the platform (Applications) and reaches it on 127.0.0.1.
// That file is the single home of the bridge secret; Forex AI is switched to the bridge backend and given it here.
const bridgeDir = path.join(os.homedir(), "RoyalmanApps", "forex-ai", "mt5-bridge");
const bridgeEnvFile = path.join(bridgeDir, ".env.demo");
const bridgeEnv = fs.existsSync(bridgeEnvFile) ? readEnvFile(bridgeEnvFile) : {};
const bridgeReady = Boolean(bridgeEnv.MT5_LOGIN && bridgeEnv.MT5_PASSWORD && bridgeEnv.MT5_SERVER && bridgeEnv.MT5_BRIDGE_SECRET) && fs.existsSync(path.join(bridgeDir, ".venv", "Scripts", "python.exe"));
const bridgePort = bridgeEnv.PORT || "8010";
if (bridgeReady) {
  services.push({ name: "mt5-bridge-demo", cwd: bridgeDir, cmd: path.join(bridgeDir, ".venv", "Scripts", "python.exe"), args: ["-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", bridgePort], env: bridgeEnv, startDelay: 2000 });
  apps[0].env = { MARKET_BACKEND: "mt5bridge", MT5_DEMO_BRIDGE_URL: `http://127.0.0.1:${bridgePort}`, MT5_DEMO_BRIDGE_SECRET: bridgeEnv.MT5_BRIDGE_SECRET };
} else log("mt5 bridge not started - fill MT5_LOGIN/MT5_PASSWORD/MT5_SERVER in mt5-bridge/.env.demo");
const appsHere = serverOnly ? [] : apps.filter((a) => fs.existsSync(path.join(a.dir, ".next")));
for (const a of appsHere) services.push({ name: a.name, cwd: a.dir, cmd: process.execPath, args: ["node_modules/next/dist/bin/next", "start", "-p", String(a.port), "-H", "127.0.0.1", ...a.extra], env: a.env, startDelay: 7000 });
if (!appsOnly && cloudflared && fs.existsSync(tunnelConfig)) services.push({ name: "tunnel", cwd: root, cmd: cloudflared, args: ["tunnel", "--config", tunnelConfig, "run"], startDelay: 8000 });
else if (!appsOnly) log("tunnel not configured yet (no ~/.cloudflared/royalman.yml) - running locally only");
// Forex AI has its own tunnel, so it can run on a different PC from Royalman Cloud.
if (cloudflared && appsHere.some((a) => a.name === "forex-ai") && fs.existsSync(forexTunnelConfig)) services.push({ name: "tunnel-forex", cwd: root, cmd: cloudflared, args: ["tunnel", "--config", forexTunnelConfig, "run"], startDelay: 8000 });
const byName = (name) => services.find((s) => s.name === name);

// Next.js starts a child server process, so stopping a service always ends its whole process tree.
const killTree = (pid) => spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });

function run(s, attempt = 0) {
  if (s.held) return;
  const out = fs.openSync(path.join(logs, `${s.name}.log`), "a");
  const slot = s.slots ? { NEXT_DIST_DIR: activeSlot(s.cwd) } : {};
  const child = spawn(s.cmd, s.args, { cwd: s.cwd, env: { ...process.env, NODE_ENV: "production", ...s.env, ...slot }, stdio: ["ignore", out, out], windowsHide: true });
  const started = Date.now();
  s.child = child;
  log(`started ${s.name} (pid ${child.pid})`);
  child.on("exit", (code) => {
    fs.closeSync(out);
    s.child = null;
    // Held by a deploy: stay stopped until it releases the service.
    if (s.held) { log(`${s.name} stopped for deploy`); s.onStopped?.(); return; }
    // Back off if it keeps crashing quickly; reset after a minute of healthy running.
    const next = Date.now() - started > 60000 ? 0 : attempt + 1;
    const wait = Math.min(60000, 2000 * 2 ** Math.min(next, 5));
    log(`${s.name} exited with code ${code} - restarting in ${wait / 1000}s`);
    setTimeout(() => run(s, next), wait);
  });
}
const stopForDeploy = (s) => new Promise((resolve) => {
  s.held = true;
  if (!s.child) return resolve();
  s.onStopped = resolve;
  killTree(s.child.pid);
});
const release = (s) => { s.held = false; s.onStopped = null; if (!s.child) run(s); };

// Single instance: a live heartbeat from another supervisor, or the API port (or, apps-only, the first app's port)
// already taken, means another supervisor is running. The heartbeat also tells the watchdog this one is alive.
const heartbeatFile = path.join(logs, "supervisor.json");
const beat = () => fs.writeFileSync(heartbeatFile, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
try {
  const hb = JSON.parse(fs.readFileSync(heartbeatFile, "utf8"));
  if (hb.pid !== process.pid && Date.now() - new Date(hb.at).getTime() < 3 * 60 * 1000) { process.kill(hb.pid, 0); log(`already running (pid ${hb.pid}) - exiting`); process.exit(0); }
} catch { /* no heartbeat, or that process is gone */ }
const net = await import("node:net");
const guardPort = appsOnly ? apps[0].port : 8080;
const busy = await new Promise((resolve) => {
  const sock = net.connect({ host: "127.0.0.1", port: guardPort }, () => { sock.destroy(); resolve(true); });
  sock.on("error", () => resolve(false));
});
if (busy) { log(`already running (port ${guardPort} in use) - exiting`); process.exit(0); }

beat();
setInterval(beat, 60 * 1000);
log(`supervisor starting (pid ${process.pid})${appsOnly ? " - apps-only (Royalman Cloud runs on the server desktop)" : serverOnly ? " - server-only (hosted apps run on another PC)" : ""}`);
for (const s of services) setTimeout(() => run(s), s.startDelay);

// Keep-awake: a hidden PowerShell holds a "system required" power request for as long as this supervisor lives,
// so Windows never sleeps while Royalman Cloud runs, even if a Windows update resets the power plan. Screen may still turn off.
const keepAwake = `Add-Type -Namespace W -Name P -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'
[W.P]::SetThreadExecutionState([uint32]2147483649) | Out-Null # ES_CONTINUOUS | ES_SYSTEM_REQUIRED
while (Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue) { Start-Sleep -Seconds 60 }`;
spawn("powershell", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(keepAwake, "utf16le").toString("base64")], { stdio: "ignore", windowsHide: true })
  .on("error", (e) => log(`keep-awake failed to start: ${e.message}`));

// Daily backup: run whenever the last good backup is over 24h old (so a PC that was off at night catches up),
// preferring 02:00–05:00 when it's due anyway. Checked every 15 minutes; never two at once.
const lastBackupFile = path.join(logs, "last-backup.json");
let backingUp = false;
function backupDue() {
  try { return Date.now() - new Date(JSON.parse(fs.readFileSync(lastBackupFile, "utf8")).at).getTime() > 24 * 3600 * 1000; } catch { return true; }
}
setInterval(() => {
  if (backingUp || deploying || !backupDue()) return;
  backingUp = true;
  log("starting daily backup");
  const out = fs.openSync(path.join(logs, "backup-run.log"), "a");
  const child = spawn(process.execPath, [path.join(root, "scripts", "windows", "backup.mjs")], { cwd: root, stdio: ["ignore", out, out], windowsHide: true });
  child.on("exit", (code) => { fs.closeSync(out); backingUp = false; log(`backup finished with code ${code}`); });
}, 15 * 60 * 1000);

// Deploy from GitHub: every 3 minutes deploy.mjs checks for new commits (and does nothing if there are none).
// It asks this process over IPC to stop services just before the switch and to start them again right after.
let deploying = false;
function startDeploy() {
  if (deploying || backingUp || appsOnly) return;
  deploying = true;
  const out = fs.openSync(path.join(logs, "deploy.log"), "a");
  const child = spawn(process.execPath, [path.join(root, "scripts", "windows", "deploy.mjs"), "--from-supervisor"], { cwd: root, stdio: ["ignore", out, out, "ipc"], windowsHide: true });
  child.on("message", async (m) => {
    const list = (m.services || []).map(byName).filter(Boolean);
    if (m.cmd === "hold") { await Promise.all(list.map(stopForDeploy)); child.send({ cmd: "held" }); }
    if (m.cmd === "release") { list.forEach(release); child.send({ cmd: "released" }); }
  });
  child.on("exit", (code) => {
    fs.closeSync(out);
    deploying = false;
    // Never leave anything stopped, whatever happened inside the deploy.
    for (const s of services) if (s.held) release(s);
    if (code === 3) log("deploy changed supervisor.mjs - restart the PC (or the scheduled task) to load the new supervisor");
  });
}
setTimeout(() => { startDeploy(); setInterval(startDeploy, 3 * 60 * 1000); }, 3 * 60 * 1000);

// Uptime monitor: every minute, each service is checked here on the PC and every public site through Cloudflare.
// Down = 3 failed checks in a row (alerted once); back up = alerted once with how long it was down.
// Self-repair: public site down while it answers on this PC → the tunnel is the problem, so the tunnel is restarted.
// A local service whose process is running but has stopped answering for 5 minutes is restarted the same way.
// Each self-repair runs at most every 10 minutes. Status file: .logs/uptime.json
const env = fs.existsSync(path.join(root, "dashboard", "api", ".env.production")) ? readEnvFile(path.join(root, "dashboard", "api", ".env.production")) : {};
const portOwner = { 3100: "storefront", 3000: "dashboard", ...Object.fromEntries(appsHere.map((a) => [a.port, a.name])) };
const checks = appsOnly ? [] : [
  { name: "API", url: `http://127.0.0.1:${env.PORT || 8080}/api/health`, service: "api" },
  { name: "Customer API", url: `http://127.0.0.1:${env.PORTAL_PORT || 8090}/api/health`, service: "api" },
  { name: "Storefront", url: "http://127.0.0.1:3100/", service: "storefront" },
  { name: "Admin dashboard", url: "http://127.0.0.1:3000/login", service: "dashboard" },
];
for (const a of appsHere) checks.push({ name: a.name, url: `http://127.0.0.1:${a.port}/`, service: a.name });
// Public hostnames come from the tunnel config, each paired with the local service behind it.
if (byName("tunnel")) {
  const lines = fs.readFileSync(tunnelConfig, "utf8").split(/\r?\n/);
  lines.forEach((l, i) => {
    const host = l.match(/^\s*-\s*hostname:\s*(\S+)/)?.[1];
    const port = lines[i + 1]?.match(/service:\s*http:\/\/127\.0\.0\.1:(\d+)/)?.[1];
    if (host && port && byName(portOwner[port])) checks.push({ name: host, url: `https://${host}/`, public: true, behind: portOwner[port] });
  });
}
for (const c of checks) Object.assign(c, { fails: 0, down: false, since: null, error: null });
const lastRepair = {};
async function probe(url) {
  // Any HTTP answer below 500 means the app is answering (Forex AI's 401 login prompt counts as up).
  const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15000) }).catch((e) => ({ status: 0, error: e.cause?.code || e.message }));
  return res.status > 0 && res.status < 500 ? null : (res.error || `HTTP ${res.status}`);
}
function repair(s, why) {
  if (!s?.child || Date.now() - (lastRepair[s.name] || 0) < 10 * 60 * 1000) return;
  lastRepair[s.name] = Date.now();
  log(`self-repair: restarting ${s.name} (${why})`);
  sendAlert(`🛠 Restarted ${s.name}`, why).catch(() => {});
  killTree(s.child.pid);
}
let announcedStart = false;
async function monitorRound() {
  if (services.some((s) => s.held)) return; // a deploy is switching versions
  const internet = (await probe("https://1.1.1.1/cdn-cgi/trace")) === null;
  for (const c of checks) {
    if (c.public && !internet) continue; // this PC is offline: nothing to learn about the public sites
    const error = await probe(c.url);
    if (!error) {
      if (c.down) {
        const mins = Math.round((Date.now() - c.since) / 60000);
        log(`uptime: ${c.name} back up after ${mins} min`);
        await sendAlert(`✅ ${c.name} is back up`, `It was down for about ${mins} minute${mins === 1 ? "" : "s"}.`);
      }
      Object.assign(c, { fails: 0, down: false, since: null, error: null });
      continue;
    }
    c.fails++;
    c.error = error;
    if (c.fails === 1) c.since = Date.now();
    if (c.fails === 3 && !c.down) {
      c.down = true;
      log(`uptime: ${c.name} DOWN (${error})`);
      await sendAlert(`🔴 ${c.name} is DOWN`, `${c.url} — ${error}. Checked 3 times over 3 minutes.`);
    }
    if (c.public && c.fails >= 3 && !checks.find((l) => !l.public && l.service === c.behind)?.fails) repair(byName("tunnel"), `${c.name} unreachable from the internet (${error}) while it answers on this PC`);
    if (!c.public && c.fails >= 5) repair(byName(c.service), `${c.name} running but not answering for 5 minutes (${error})`);
  }
  fs.writeFileSync(path.join(logs, "uptime.json"), JSON.stringify({ at: new Date().toISOString(), internet, alertChannels: alertChannels(),
    checks: checks.map(({ name, url, down, fails, since, error }) => ({ name, url, up: !fails, down, failingSince: since && new Date(since).toISOString(), error })) }, null, 2));
  if (!announcedStart && internet) {
    announcedStart = true;
    const bad = checks.filter((c) => c.fails).map((c) => c.name);
    await sendAlert("🟢 Royalman Cloud started", `The server was off or restarted (power cut, Windows update or restart) and is running again.${bad.length ? ` Still starting: ${bad.join(", ")}.` : " Every check passed."}`);
  }
}
let monitoring = false;
setTimeout(() => setInterval(async () => {
  if (monitoring) return;
  monitoring = true;
  await monitorRound().catch((e) => log(`uptime monitor error: ${e.message}`));
  monitoring = false;
}, 60 * 1000), 90 * 1000);

// Maintenance (maintenance.mjs): checks and repairs the PC every 10 minutes, and within a minute of an admin
// pressing "Run now" on the dashboard's Maintenance screen. Output: .logs/maintenance.log
let maintaining = false, lastMaintenance = 0;
function startMaintenance() {
  if (maintaining || appsOnly) return;
  maintaining = true;
  lastMaintenance = Date.now();
  const out = fs.openSync(path.join(logs, "maintenance.log"), "a");
  const child = spawn(process.execPath, [path.join(root, "scripts", "windows", "maintenance.mjs")], { cwd: root, stdio: ["ignore", out, out], windowsHide: true });
  child.on("exit", (code) => { fs.closeSync(out); maintaining = false; if (code) log(`maintenance exited with code ${code}`); });
}
// First run a minute after start, then every 10 minutes (or sooner when asked).
setInterval(async () => {
  if (Date.now() - lastMaintenance > 10 * 60 * 1000) return startMaintenance();
  const s = await fetch(`http://127.0.0.1:${env.PORT || 8080}/api/internal/maintenance-settings`, { headers: { "x-internal-token": env.INTERNAL_TOKEN || "" }, signal: AbortSignal.timeout(5000) })
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (s?.runRequestedAt && new Date(s.runRequestedAt).getTime() > lastMaintenance) startMaintenance();
}, 60 * 1000);
