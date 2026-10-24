// Royalman Cloud live services on this Windows PC: API (admin :8080 + customer :8090), storefront (:3100),
// admin dashboard (:3000) and the Cloudflare Tunnel. Everything binds to 127.0.0.1; only the tunnel is public.
// Restarts anything that exits (with back-off). Logs: dashboard/api/.logs/
// Started at sign-in by the "Royalman Cloud" scheduled task (install-autostart.ps1), or by hand: node supervisor.mjs
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const logs = path.join(root, "dashboard", "api", ".logs");
fs.mkdirSync(logs, { recursive: true });
const log = (msg) => fs.appendFileSync(path.join(logs, "supervisor.log"), `${new Date().toISOString()} ${msg}\n`);

const next = (dir, port) => ({ cwd: path.join(root, dir), cmd: process.execPath, args: ["node_modules/next/dist/bin/next", "start", "-p", String(port), "-H", "127.0.0.1"] });
const cloudflared = ["C:/Program Files (x86)/cloudflared/cloudflared.exe", "C:/Program Files/cloudflared/cloudflared.exe"].find((p) => fs.existsSync(p));
const tunnelConfig = path.join(os.homedir(), ".cloudflared", "royalman.yml");
const forexTunnelConfig = path.join(os.homedir(), ".cloudflared", "forex.yml");
// role.txt = "apps-only" on a PC that hosts only the apps (e.g. Forex AI) after Royalman Cloud itself moved to the server desktop.
const roleFile = path.join(path.dirname(fileURLToPath(import.meta.url)), "role.txt");
const appsOnly = fs.existsSync(roleFile) && fs.readFileSync(roleFile, "utf8").trim() === "apps-only";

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
// That file is the single home of the bridge secret; Forex AI is switched to the bridge backend and given it here.
const readEnvFile = (file) => Object.fromEntries(fs.readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].trim()]));
const bridgeDir = path.join(os.homedir(), "RoyalmanApps", "forex-ai", "mt5-bridge");
const bridgeEnvFile = path.join(bridgeDir, ".env.demo");
const bridgeEnv = fs.existsSync(bridgeEnvFile) ? readEnvFile(bridgeEnvFile) : {};
const bridgeReady = Boolean(bridgeEnv.MT5_LOGIN && bridgeEnv.MT5_PASSWORD && bridgeEnv.MT5_SERVER && bridgeEnv.MT5_BRIDGE_SECRET) && fs.existsSync(path.join(bridgeDir, ".venv", "Scripts", "python.exe"));
const bridgePort = bridgeEnv.PORT || "8010";
if (bridgeReady) {
  services.push({ name: "mt5-bridge-demo", cwd: bridgeDir, cmd: path.join(bridgeDir, ".venv", "Scripts", "python.exe"), args: ["-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", bridgePort], env: bridgeEnv, startDelay: 2000 });
  apps[0].env = { MARKET_BACKEND: "mt5bridge", MT5_DEMO_BRIDGE_URL: `http://127.0.0.1:${bridgePort}`, MT5_DEMO_BRIDGE_SECRET: bridgeEnv.MT5_BRIDGE_SECRET };
} else log("mt5 bridge not started - fill MT5_LOGIN/MT5_PASSWORD/MT5_SERVER in mt5-bridge/.env.demo");
const appsHere = apps.filter((a) => fs.existsSync(path.join(a.dir, ".next")));
for (const a of appsHere) services.push({ name: a.name, cwd: a.dir, cmd: process.execPath, args: ["node_modules/next/dist/bin/next", "start", "-p", String(a.port), "-H", "127.0.0.1", ...a.extra], env: a.env, startDelay: 7000 });
if (!appsOnly && cloudflared && fs.existsSync(tunnelConfig)) services.push({ name: "tunnel", cwd: root, cmd: cloudflared, args: ["tunnel", "--config", tunnelConfig, "run"], startDelay: 8000 });
else if (!appsOnly) log("tunnel not configured yet (no ~/.cloudflared/royalman.yml) - running locally only");
// Forex AI has its own tunnel, so it can run on a different PC from Royalman Cloud.
if (cloudflared && appsHere.some((a) => a.name === "forex-ai") && fs.existsSync(forexTunnelConfig)) services.push({ name: "tunnel-forex", cwd: root, cmd: cloudflared, args: ["tunnel", "--config", forexTunnelConfig, "run"], startDelay: 8000 });

function run(s, attempt = 0) {
  const out = fs.openSync(path.join(logs, `${s.name}.log`), "a");
  const child = spawn(s.cmd, s.args, { cwd: s.cwd, env: { ...process.env, NODE_ENV: "production", ...s.env }, stdio: ["ignore", out, out], windowsHide: true });
  const started = Date.now();
  log(`started ${s.name} (pid ${child.pid})`);
  child.on("exit", (code) => {
    fs.closeSync(out);
    // Back off if it keeps crashing quickly; reset after a minute of healthy running.
    const next = Date.now() - started > 60000 ? 0 : attempt + 1;
    const wait = Math.min(60000, 2000 * 2 ** Math.min(next, 5));
    log(`${s.name} exited with code ${code} - restarting in ${wait / 1000}s`);
    setTimeout(() => run(s, next), wait);
  });
}

// Single instance: if the API port (or, apps-only, the first app's port) is already taken, another supervisor is running.
const net = await import("node:net");
const guardPort = appsOnly ? apps[0].port : 8080;
const busy = await new Promise((resolve) => {
  const sock = net.connect({ host: "127.0.0.1", port: guardPort }, () => { sock.destroy(); resolve(true); });
  sock.on("error", () => resolve(false));
});
if (busy) { log(`already running (port ${guardPort} in use) - exiting`); process.exit(0); }

log(`supervisor starting (pid ${process.pid})${appsOnly ? " - apps-only (Royalman Cloud runs on the server desktop)" : ""}`);
for (const s of services) setTimeout(() => run(s), s.startDelay);

// Daily backup: run whenever the last good backup is over 24h old (so a PC that was off at night catches up),
// preferring 02:00–05:00 when it's due anyway. Checked every 15 minutes; never two at once.
const lastBackupFile = path.join(logs, "last-backup.json");
let backingUp = false;
function backupDue() {
  try { return Date.now() - new Date(JSON.parse(fs.readFileSync(lastBackupFile, "utf8")).at).getTime() > 24 * 3600 * 1000; } catch { return true; }
}
setInterval(() => {
  if (backingUp || !backupDue()) return;
  backingUp = true;
  log("starting daily backup");
  const out = fs.openSync(path.join(logs, "backup-run.log"), "a");
  const child = spawn(process.execPath, [path.join(root, "scripts", "windows", "backup.mjs")], { cwd: root, stdio: ["ignore", out, out], windowsHide: true });
  child.on("exit", (code) => { fs.closeSync(out); backingUp = false; log(`backup finished with code ${code}`); });
}, 15 * 60 * 1000);
