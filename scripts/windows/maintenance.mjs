// Maintenance & self-repair for this Windows server PC. Shown and controlled in the dashboard (Maintenance screen).
//   node maintenance.mjs              check everything, repair what auto-fix allows, report to the dashboard
//   node maintenance.mjs --watchdog   only: start the supervisor if it is not running (scheduled task, every 5 min)
// The supervisor runs the full check every 10 minutes and when an admin presses "Run now". Repairs that fail are
// retried at most every 6 hours; ones that need administrator rights are shown as "Needs you" with the exact command.
// Restarting crashed or hung services stays the supervisor's own job; its restarts are read from supervisor.log.
// Local state (repair history, cached settings, last statuses): dashboard/api/.logs/maintenance.json
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readEnvFile, sendAlert, alertChannels } from "./alerts.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
// role.txt "off": this PC only edits and deploys, so never reinstall autostart or start the supervisor here.
const roleFile = path.join(here, "role.txt");
if (fs.existsSync(roleFile) && fs.readFileSync(roleFile, "utf8").trim() === "off") process.exit(0);
const logs = path.join(root, "dashboard", "api", ".logs");
const stateFile = path.join(logs, "maintenance.json");
const heartbeatFile = path.join(logs, "supervisor.json");
const envFile = path.join(root, "dashboard", "api", ".env.production");
const env = fs.existsSync(envFile) ? readEnvFile(envFile) : {};
const base = `http://127.0.0.1:${env.PORT || 8080}/api/internal`;
const headers = { "content-type": "application/json", "x-internal-token": env.INTERNAL_TOKEN || "" };
const user = `${process.env.USERDOMAIN}\\${process.env.USERNAME}`;
const BOOT_TASK = "Royalman Cloud (boot)", WATCHDOG_TASK = "Royalman Cloud (watchdog)";
const RETRY_MS = 6 * 3600 * 1000;
// Repairs an admin can switch off in the dashboard (same keys as REPAIRS in dashboard/api/src/routes/maintenance.js).
const REPAIR_KEYS = ["supervisor", "boot_task", "startup_shortcut", "watchdog", "database", "disk", "logs", "sleep"];

fs.mkdirSync(logs, { recursive: true });
const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fallback; } };
const state = { history: [], autoFix: {}, lastAttempt: {}, lastStatus: {}, ...readJson(stateFile, {}) };
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
const ps = (cmd, timeout = 120000) => spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", cmd], { encoding: "utf8", windowsHide: true, timeout });
const psFile = (file, args = []) => spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(here, file), ...args], { encoding: "utf8", windowsHide: true, timeout: 120000 });
const err = (r) => {
  const out = (r.stderr || r.stdout || r.error?.message || "").trim();
  return /0x80070005|Access is denied|PermissionDenied/i.test(out) ? "Access denied: needs administrator rights" : out.split(/\r?\n/).slice(-2).join(" ").slice(0, 300);
};
const ago = (ms) => (ms < 3600e3 ? `${Math.round(ms / 60e3)} min` : `${Math.round(ms / 3600e3)} h`);

// Settings come from the dashboard; if the API is down, the last ones seen are used.
const remote = await fetch(`${base}/maintenance-settings`, { headers, signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
if (remote) Object.assign(state, { autoFix: remote.autoFix, runRequestedAt: remote.runRequestedAt });
const allowed = (key) => state.autoFix?.[key] !== false;

function addRepair(what, ok, detail, by = "maintenance") {
  state.history.unshift({ at: new Date().toISOString(), what, ok, detail, by });
  state.history = state.history.slice(0, 50);
}
// Runs one repair: only if auto-fix allows it and a failed attempt is not too recent. Returns true when it worked.
// fn returns true, a string (worked, with a detail), or a spawnSync result (worked = exit code 0).
function attempt(key, what, fn) {
  if (!allowed(key)) return false;
  if (state.lastAttempt[key] && Date.now() - state.lastAttempt[key] < RETRY_MS) return false;
  let ok = false, detail = "";
  try { const r = fn(); ok = r === true || typeof r === "string" || r?.status === 0; detail = ok ? (typeof r === "string" ? r : "") : err(r || {}); } catch (e) { detail = e.message; }
  if (ok) delete state.lastAttempt[key]; else state.lastAttempt[key] = Date.now();
  addRepair(what, ok, detail || undefined);
  return ok;
}

function supervisorAlive() {
  const hb = readJson(heartbeatFile, null);
  if (!hb?.pid || Date.now() - new Date(hb.at).getTime() > 3 * 60 * 1000) return false;
  try { process.kill(hb.pid, 0); return true; } catch { return false; }
}
const startSupervisor = () => spawn("wscript.exe", [path.join(here, "start-hidden.vbs")], { cwd: here, detached: true, stdio: "ignore", windowsHide: true }).unref();

// ---------- watchdog mode ----------
if (process.argv.includes("--watchdog")) {
  // Right after power-on the boot task / Startup shortcut is already starting it; give that 3 minutes.
  if (!supervisorAlive() && os.uptime() > 180 && allowed("supervisor")) {
    startSupervisor();
    addRepair("Started the supervisor (it was not running)", true, undefined, "watchdog");
    await sendAlert("🛠 Supervisor restarted", "The watchdog found Royalman Cloud's supervisor not running and started it again.").catch(() => {});
  }
  save();
  process.exit(0);
}

// ---------- full check ----------
const checks = [];
const add = (key, title, status, detail, extra = {}) => checks.push({ key, title, status, detail, autoFix: REPAIR_KEYS.includes(key) ? allowed(key) : null, needsYou: null, ...extra });
const adminCmd = (file, args = "") => `Start-Process powershell -Verb RunAs -ArgumentList "-ExecutionPolicy Bypass -File \`"${path.join(here, file)}\`" ${args}"`;

// Supervisor (this run is normally started by it).
add("supervisor", "Supervisor", supervisorAlive() ? "ok" : "bad", supervisorAlive() ? `Running (pid ${readJson(heartbeatFile, {}).pid}). Restarts crashed or hung services by itself.` : "Not running — services are not watched or restarted.");

// Starts at power-on (scheduled task, needs admin to install or enable).
{
  const taskState = () => ps(`(Get-ScheduledTask -TaskName '${BOOT_TASK}' -ErrorAction SilentlyContinue).State`).stdout.trim();
  let s = taskState();
  if (s === "Disabled" && attempt("boot_task", "Re-enabled the power-on start task", () => ps(`Enable-ScheduledTask -TaskName '${BOOT_TASK}' -ErrorAction Stop | Out-Null`))) s = taskState();
  const fix = adminCmd("install-boot-task.ps1", `-User ${user}`);
  if (!s) add("boot_task", "Starts at power-on", "warn", "Not installed: after a power cut or Windows Update restart the server only starts once someone signs in.", { needsYou: `Run in PowerShell and accept the admin prompt:\n${fix}` });
  else if (s === "Disabled") add("boot_task", "Starts at power-on", "warn", "The power-on task is disabled, and enabling it needs administrator rights.", { needsYou: `Run in PowerShell and accept the admin prompt:\n${fix}` });
  else add("boot_task", "Starts at power-on", "ok", `Task "${BOOT_TASK}" is ${s.toLowerCase()}.`);
}

// Starts at sign-in (Startup shortcut, no admin).
{
  const lnk = path.join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "Royalman Cloud.lnk");
  if (!fs.existsSync(lnk)) attempt("startup_shortcut", "Recreated the sign-in start shortcut", () => psFile("install-autostart.ps1"));
  add("startup_shortcut", "Starts at sign-in", fs.existsSync(lnk) ? "ok" : "warn", fs.existsSync(lnk) ? "Startup shortcut present." : "Startup shortcut missing.");
}

// Watchdog task (per user, no admin).
{
  const taskState = () => ps(`(Get-ScheduledTask -TaskName '${WATCHDOG_TASK}' -ErrorAction SilentlyContinue).State`).stdout.trim();
  let s = taskState();
  if ((!s || s === "Disabled") && attempt("watchdog", "Installed the watchdog task", () => psFile("install-watchdog.ps1"))) s = taskState();
  add("watchdog", "Watchdog", s && s !== "Disabled" ? "ok" : "warn", s && s !== "Disabled" ? "Checks every 5 minutes that the supervisor is running." : "Not installed — if the supervisor stops, nothing starts it again.",
    s && s !== "Disabled" ? {} : { needsYou: `Run in PowerShell:\npowershell -ExecutionPolicy Bypass -File "${path.join(here, "install-watchdog.ps1")}"` });
}

// Database.
{
  const u = (() => { try { return new URL(env.DATABASE_URL); } catch { return null; } })();
  const port = (h, p) => new Promise((res) => { const s = net.connect({ host: h, port: p, timeout: 5000 }, () => { s.destroy(); res(true); }); s.on("error", () => res(false)); s.on("timeout", () => { s.destroy(); res(false); }); });
  if (!u) add("database", "Database", "off", "No DATABASE_URL in .env.production (demo data in memory).");
  else {
    const [h, p] = [u.hostname, Number(u.port || 5432)];
    let up = (await port(h, p)) || (await new Promise((r) => setTimeout(r, 5000)), await port(h, p));
    if (!up) {
      const svc = ps("(Get-Service postgresql* -ErrorAction SilentlyContinue | Select-Object -First 1).Name").stdout.trim();
      if (svc && attempt("database", `Started PostgreSQL (${svc})`, () => ps(`Start-Service '${svc}' -ErrorAction Stop`))) { await new Promise((r) => setTimeout(r, 8000)); up = await port(h, p); }
      add("database", "Database", up ? "ok" : "bad", up ? `PostgreSQL answering on ${h}:${p} after a restart.` : `PostgreSQL is not answering on ${h}:${p} — the API cannot work.`,
        up ? {} : { needsYou: svc ? `Start it as administrator: Services → ${svc} → Start, or in an admin PowerShell: Start-Service ${svc}` : "No PostgreSQL service found on this PC." });
    } else add("database", "Database", "ok", `PostgreSQL answering on ${h}:${p}.`);
  }
}

// Disk space.
{
  const free = () => { const s = fs.statfsSync(root); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; };
  const level = ({ free: f, total: t }) => (f < 3e9 || f / t < 0.05 ? "bad" : f < 10e9 || f / t < 0.15 ? "warn" : "ok");
  let d = free();
  if (level(d) !== "ok") {
    attempt("disk", "Freed disk space", () => {
      const before = free().free, week = Date.now() - 7 * 86400e3;
      const sweep = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); try { if (e.isDirectory()) { sweep(p); if (!fs.readdirSync(p).length) fs.rmdirSync(p); } else if (fs.statSync(p).mtimeMs < week) fs.unlinkSync(p); } catch { /* in use */ } } };
      try { sweep(os.tmpdir()); } catch { /* ignore */ }
      spawnSync("npm", ["cache", "clean", "--force"], { shell: true, windowsHide: true, timeout: 300000 });
      for (const f of fs.readdirSync(logs)) if (f.endsWith(".old")) fs.rmSync(path.join(logs, f), { force: true });
      return `${Math.max(0, Math.round((free().free - before) / 1e6))} MB freed (temp files over 7 days old, npm cache, old log copies)`;
    });
    d = free();
  }
  const gb = (b) => `${(b / 1e9).toFixed(1)} GB`;
  add("disk", "Disk space", level(d), `${gb(d.free)} free of ${gb(d.total)} (${Math.round((d.free / d.total) * 100)}%).`,
    level(d) === "bad" ? { needsYou: "The disk is still nearly full after clean-up. Move old backups off C: or remove large files." } : {});
}

// Log sizes: copy to <name>.old, then empty the live file (works while services keep writing to it).
{
  const big = fs.readdirSync(logs).filter((f) => f.endsWith(".log") && fs.statSync(path.join(logs, f)).size > 25e6);
  for (const f of big) attempt("logs", `Trimmed ${f}`, () => { const p = path.join(logs, f); fs.copyFileSync(p, `${p}.old`); fs.truncateSync(p, 0); return true; });
  const still = fs.readdirSync(logs).filter((f) => f.endsWith(".log") && fs.statSync(path.join(logs, f)).size > 25e6);
  add("logs", "Log files", still.length ? "warn" : "ok", still.length ? `Over 25 MB: ${still.join(", ")}` : "All logs under 25 MB.");
}

// Sleep on mains power.
{
  const ac = () => { const m = ps("powercfg /query SCHEME_CURRENT 238c9fa8-0aad-41ed-83f4-97be242c8f20 29f6c1db-86da-48c5-9fdb-f2b67b1f44da").stdout.match(/AC Power Setting Index:\s*0x([0-9a-f]+)/i); return m ? parseInt(m[1], 16) : null; };
  let v = ac();
  if (v) attempt("sleep", "Turned sleep off on mains power", () => ps("powercfg /change standby-timeout-ac 0; powercfg /change hibernate-timeout-ac 0")) && (v = ac());
  add("sleep", "Never sleeps on mains", v === 0 ? "ok" : v === null ? "off" : "warn", v === 0 ? "Sleep is off while plugged in (the screen may still turn off)." : v === null ? "Could not read the power plan." : `The PC sleeps after ${Math.round(v / 60)} min — the sites go offline when it does.`);
}

// Services (the supervisor's uptime monitor).
{
  const u = readJson(path.join(logs, "uptime.json"), null);
  const age = u ? Date.now() - new Date(u.at).getTime() : Infinity;
  const down = (u?.checks || []).filter((c) => !c.up);
  if (age > 5 * 60e3) add("services", "Services & sites", "warn", u ? `Uptime monitor last ran ${ago(age)} ago.` : "No uptime data yet.");
  else add("services", "Services & sites", down.some((c) => c.down) ? "bad" : down.length ? "warn" : "ok",
    down.length ? `Failing: ${down.map((c) => `${c.name} (${c.error})`).join(", ")}. The supervisor restarts them by itself.` : `All ${u.checks.length} checks pass (API, storefront, dashboard, public sites).`);
}

// Backups.
{
  const b = readJson(path.join(logs, "last-backup.json"), null);
  const age = b ? Date.now() - new Date(b.at).getTime() : Infinity;
  add("backups", "Backups", !b ? "warn" : age > 48 * 3600e3 ? "bad" : age > 36 * 3600e3 ? "warn" : "ok", b ? `Last good backup ${ago(age)} ago (${b.name}).` : "No backup has run yet.");
}

// Deploys from GitHub.
{
  const d = readJson(path.join(logs, "last-deploy.json"), null);
  const fix = { blocked: d?.detail?.includes("unsaved") ? "Commit or discard the edits in the live folder (git status) — deploys wait until it is clean." : "The live version is not on GitHub's main branch. Push it to main (a fast-forward), then deploys resume.",
    "waiting-approval": "This update changes the database. Approve it: node scripts/windows/deploy.mjs --approve", failed: "Tests or the build failed in staging. Push a fix.", "rolled-back": "The new version failed its health check and was rolled back. Push a fix." };
  if (!d) add("deploy", "Deploys from GitHub", "off", "No deploy has run yet.");
  else add("deploy", "Deploys from GitHub", ["deployed", "testing"].includes(d.result) ? "ok" : "warn", `${d.result}${d.detail ? `: ${d.detail}` : ""} · ${d.sha?.slice(0, 7)} · ${ago(Date.now() - new Date(d.at).getTime())} ago.`, fix[d.result] ? { needsYou: fix[d.result] } : {});
}

// Alerts.
{
  const ch = alertChannels();
  add("alerts", "Alert messages", ch.length ? "ok" : "warn", ch.length ? `Sent by ${ch.join(" and ")}.` : "No channel set up: problems and repairs are only logged, nobody is told.",
    ch.length ? {} : { needsYou: "Add TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID (or RESEND_API_KEY + STAFF_EMAIL + MAIL_FROM) to dashboard/api/.env.production." });
}

// The supervisor's own restarts in the last 24 hours, from its log.
const since = Date.now() - 86400e3;
const supRepairs = fs.existsSync(path.join(logs, "supervisor.log")) ? fs.readFileSync(path.join(logs, "supervisor.log"), "utf8").split(/\r?\n/).slice(-2000).flatMap((l) => {
  const m = l.match(/^(\S+Z) (?:self-repair: (restarting \S+) \((.*)\)|(\S+) exited with code (\S+) - restarting)/);
  if (!m || new Date(m[1]).getTime() < since) return [];
  return [m[2] ? { at: m[1], what: m[2].replace("restarting", "Restarted"), ok: true, detail: m[3].slice(0, 300), by: "supervisor" } : { at: m[1], what: `Restarted ${m[4]} after it crashed`, ok: true, detail: `exit code ${m[5]}`, by: "supervisor" }];
}) : [];

// Tell the owner about anything that newly went bad.
for (const c of checks) {
  if (c.status === "bad" && state.lastStatus[c.key] !== "bad") await sendAlert(`🔴 Maintenance: ${c.title}`, `${c.detail}${c.needsYou ? `\n${c.needsYou}` : ""}`).catch(() => {});
  state.lastStatus[c.key] = c.status;
}
state.lastRun = new Date().toISOString();
save();

const repairs = [...state.history, ...supRepairs].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100);
const res = await fetch(`${base}/maintenance-report`, { method: "POST", headers, body: JSON.stringify({ checks, repairs, host: os.hostname() }), signal: AbortSignal.timeout(10000) }).catch((e) => ({ ok: false, status: e.message }));
console.log(`${new Date().toISOString()} ${checks.map((c) => `${c.key}=${c.status}`).join(" ")} · report ${res.ok ? "sent" : `failed (${res.status})`}`);
