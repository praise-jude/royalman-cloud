// Maintenance & self-repair for the Linux VPS — the counterpart of scripts/windows/maintenance.mjs.
// Run as root every 2 minutes by royalman-maintenance.timer (installed by server-setup.sh). A full check runs every
// 10 minutes, or within 2 minutes when an admin presses "Run now" in the dashboard (Maintenance screen).
// Checks the services, start-at-boot, database, website, disk, logs, backups, security updates, firewall and alerts;
// repairs what the admin allows (auto-fix) and reports to the API. Problems that appear are sent to Telegram.
import fs from "node:fs";
import os from "node:os";
import { execFileSync } from "node:child_process";

const API_DIR = "/srv/royalman/app/dashboard/api";
const STATE = "/var/lib/royalman/maintenance.json";
const FULL_EVERY_MS = 10 * 60 * 1000;
const env = Object.fromEntries(fs.readFileSync(`${API_DIR}/.env.production`, "utf8").split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
const base = `http://127.0.0.1:${env.PORT || 8080}/api/internal`;
const headers = { "content-type": "application/json", "x-internal-token": env.INTERNAL_TOKEN || "" };
const PG_SERVICE = fs.existsSync("/usr/pgsql-16/bin") ? "postgresql-16" : "postgresql";
const PG_BIN = fs.existsSync("/usr/pgsql-16/bin") ? "/usr/pgsql-16/bin" : "/usr/lib/postgresql/16/bin";
const SERVICES = ["royalman-api", "royalman-storefront", "royalman-dashboard", "royalman-tunnel"];

const sh = (cmd, args) => { try { return { ok: true, out: execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000 }).trim() }; } catch (e) { return { ok: false, out: String(e.stdout || e.stderr || e.message).trim() }; } };
const unitActive = (u) => sh("systemctl", ["is-active", u]).out === "active";
const unitEnabled = (u) => sh("systemctl", ["is-enabled", u]).out === "enabled";
const exists = (u) => sh("systemctl", ["cat", u]).ok;
const now = () => new Date().toISOString();
const readState = () => { try { return JSON.parse(fs.readFileSync(STATE, "utf8")); } catch { return {}; } };

let settings;
try { settings = await (await fetch(`${base}/maintenance-settings`, { headers, signal: AbortSignal.timeout(10000) })).json(); }
catch { settings = { autoFix: {} }; } // API down: still check and repair, just can't read the switches
const state = readState();
const requested = settings.runRequestedAt && (!state.lastFull || settings.runRequestedAt > state.lastFull);
if (!requested && state.lastFull && Date.now() - new Date(state.lastFull).getTime() < FULL_EVERY_MS) process.exit(0);

const auto = (k) => settings.autoFix?.[k] !== false; // on unless the admin switched it off
const checks = [], repairs = [];
const add = (key, title, status, detail, needsYou = null) => checks.push({ key, title, status, detail, needsYou, autoFix: key in (settings.autoFix ?? {}) ? auto(key) : null });
const repair = (key, what, fn) => {
  if (!auto(key)) return false;
  const r = fn();
  repairs.push({ at: now(), what, ok: r.ok, detail: r.ok ? undefined : r.out.slice(-300), by: "maintenance" });
  return r.ok;
};

// Services (systemd restarts crashes by itself; this catches units that were stopped or gave up)
{
  const down = SERVICES.filter((u) => exists(u) && !unitActive(u));
  for (const u of down) repair("services", `Restarted ${u}`, () => sh("systemctl", ["restart", u]));
  const still = SERVICES.filter((u) => exists(u) && !unitActive(u));
  add("services", "Royalman services", still.length ? "bad" : "ok",
    still.length ? `Not running: ${still.join(", ")}` : `Running: shop, customer API, admin dashboard, Cloudflare tunnel`,
    still.length && !auto("services") ? `On the server: systemctl restart ${still.join(" ")}` : null);
}

// Start at power-on
{
  const units = [...SERVICES, PG_SERVICE].filter(exists);
  const off = units.filter((u) => !unitEnabled(u));
  for (const u of off) repair("boot", `Re-enabled start at boot for ${u}`, () => sh("systemctl", ["enable", u]));
  const still = units.filter((u) => !unitEnabled(u));
  add("boot", "Starts at power-on", still.length ? "warn" : "ok",
    still.length ? `Won't start after a reboot: ${still.join(", ")}` : "Everything starts by itself after a reboot or power cut",
    still.length && !auto("boot") ? `On the server: systemctl enable ${still.join(" ")}` : null);
}

// Database
{
  let ready = sh(`${PG_BIN}/pg_isready`, ["-h", "127.0.0.1", "-q"]).ok;
  if (!ready && repair("database", `Restarted PostgreSQL (${PG_SERVICE})`, () => sh("systemctl", ["restart", PG_SERVICE]))) ready = sh(`${PG_BIN}/pg_isready`, ["-h", "127.0.0.1", "-q"]).ok;
  add("database", "Database", ready ? "ok" : "bad", ready ? "PostgreSQL 16 is answering" : "PostgreSQL is not answering", ready ? null : `On the server: systemctl status ${PG_SERVICE}`);
}

// Website, as visitors see it (through Cloudflare)
{
  const url = env.PORTAL_URL || "https://royalmancloud.com";
  let code = 0;
  try { code = (await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(20000) })).status; } catch {}
  add("website", "Website from the internet", code >= 200 && code < 400 ? "ok" : "bad", code ? `${url.replace("https://", "")} answers (HTTP ${code})` : `${url.replace("https://", "")} is not reachable`);
}

// Disk
{
  const pct = () => Number(sh("df", ["--output=pcent", "/"]).out.split("\n").pop().replace(/\D/g, ""));
  let p = pct();
  if (p >= 85) {
    repair("disk", "Freed disk space (system log, package cache)", () => {
      sh("journalctl", ["--vacuum-size=200M"]);
      return fs.existsSync("/usr/bin/dnf") ? sh("dnf", ["clean", "all"]) : sh("apt-get", ["clean"]);
    });
    p = pct();
  }
  const free = sh("df", ["-h", "--output=avail", "/"]).out.split("\n").pop().trim();
  add("disk", "Disk space", p >= 95 ? "bad" : p >= 85 ? "warn" : "ok", `${p}% used, ${free} free`);
}

// System log size
{
  const usage = sh("journalctl", ["--disk-usage"]).out;
  const mb = (() => { const m = /([\d.]+)([KMGT])/.exec(usage); if (!m) return 0; return Number(m[1]) * { K: 1 / 1024, M: 1, G: 1024, T: 1048576 }[m[2]]; })();
  if (mb > 500) repair("logs", `Shrank the system log from ${Math.round(mb)} MB`, () => sh("journalctl", ["--vacuum-size=200M"]));
  add("logs", "System logs", mb > 1000 ? "warn" : "ok", `${Math.round(mb)} MB`);
}

// Backups (written daily by /etc/cron.daily/royalman-db-backup, kept 14 days)
{
  const dir = "/var/backups/royalman";
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".dump")).map((f) => fs.statSync(`${dir}/${f}`)) : [];
  const newest = files.length ? Math.max(...files.map((s) => s.mtimeMs)) : 0;
  const hours = newest ? (Date.now() - newest) / 3600000 : null;
  add("backups", "Daily database backup", hours === null ? "warn" : hours > 50 ? "bad" : hours > 26 ? "warn" : "ok",
    hours === null ? "No backup yet — the first one runs overnight" : `Last backup ${hours < 1 ? "under an hour" : `${Math.round(hours)} h`} ago · ${files.length} kept on the server`,
    hours !== null && hours > 26 ? "On the server: /etc/cron.daily/royalman-db-backup" : null);
  // Off-server copy (scripts/linux/backup-offsite.mjs → Telegram, encrypted)
  let off = null;
  try { off = JSON.parse(fs.readFileSync("/var/lib/royalman/offsite.json", "utf8")); } catch {}
  const offHours = off ? (Date.now() - new Date(off.at).getTime()) / 3600000 : null;
  // Weekly restore test (scripts/linux/backup-verify.mjs)
  let ver = null;
  try { ver = JSON.parse(fs.readFileSync("/var/lib/royalman/backup-verify.json", "utf8")); } catch {}
  const verDays = ver ? (Date.now() - new Date(ver.at).getTime()) / 86400000 : null;
  add("restore", "Backup restore test", !ver ? "warn" : !ver.ok ? "bad" : verDays > 9 ? "warn" : "ok",
    !ver ? "Not run yet — runs every Sunday" : ver.ok ? `Last backup restored fine ${verDays < 1 ? "today" : `${Math.round(verDays)} days ago`} (${ver.tables} tables, ${ver.counts?.orders ?? 0} orders)` : `Restore failed: ${ver.error}`,
    ver && !ver.ok ? "On the server: node /srv/royalman/app/scripts/linux/backup-verify.mjs" : null);
  add("offsite", "Off-server backup copy", !off ? "warn" : !off.ok ? "bad" : offHours > 50 ? "warn" : "ok",
    !off ? "Not sent yet — sent after each nightly backup" : off.ok ? `Encrypted copy sent to Telegram ${offHours < 1 ? "under an hour" : `${Math.round(offHours)} h`} ago` : `Last attempt failed: ${off.error}`,
    off && !off.ok ? "On the server: node /srv/royalman/app/scripts/linux/backup-offsite.mjs" : null);
}

// Security updates and firewall
{
  const updates = ["dnf-automatic.timer", "unattended-upgrades"].find((u) => exists(u) && unitActive(u));
  add("updates", "Security updates", updates ? "ok" : "warn", updates ? "Installed automatically" : "Automatic security updates are off");
  const fw = ["firewalld", "ufw"].find((u) => exists(u) && unitActive(u));
  add("firewall", "Firewall", fw ? "ok" : "bad", fw ? "On — only SSH is open; the site is reached through the Cloudflare tunnel" : "Firewall is off");
}

// Alerts
{
  const tg = env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID;
  const mail = env.RESEND_API_KEY && env.STAFF_EMAIL && env.MAIL_FROM;
  add("alerts", "Alert messages", tg || mail ? "ok" : "warn", [tg && "Telegram", mail && "email"].filter(Boolean).join(" and ") || "No channel set up",
    tg || mail ? null : "Add TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID to dashboard/api/.env.production");
}

// Push-to-deploy (scripts/linux/deploy.mjs, royalman-deploy.timer)
{
  let d = null;
  try { d = JSON.parse(fs.readFileSync("/var/lib/royalman/deploy.json", "utf8")); } catch {}
  const on = exists("royalman-deploy.timer") && unitActive("royalman-deploy.timer");
  if (!on) add("deploys", "Updates to the site", "off", "Automatic deploys are off — updates are installed from the laptop with the setup kit");
  else if (!d) add("deploys", "Updates to the site", "ok", `Watching GitHub (${env.DEPLOY_BRANCH || "main"}) every 5 minutes — nothing deployed yet`);
  else if (d.ok === false) add("deploys", "Updates to the site", "warn", `Last deploy${d.failed ? ` of ${String(d.failed).slice(0, 7)}` : ""} failed (the site kept the previous version): ${d.error}`, "Push a fix, or on the server: node /srv/royalman/app/scripts/linux/deploy.mjs --force");
  else add("deploys", "Updates to the site", "ok", `Live: ${String(d.live).slice(0, 7)} ${d.message ?? ""} — new commits on ${env.DEPLOY_BRANCH || "main"} deploy by themselves`);
}

// Report, and tell the owner about anything that newly went wrong
try {
  await fetch(`${base}/maintenance-report`, { method: "POST", headers, body: JSON.stringify({ checks, repairs, host: os.hostname() }), signal: AbortSignal.timeout(10000) });
} catch {}
const bad = checks.filter((c) => c.status === "bad").map((c) => c.key);
const fresh = bad.filter((k) => !(state.bad ?? []).includes(k));
if (fresh.length && env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
  const lines = checks.filter((c) => fresh.includes(c.key)).map((c) => `• ${c.title}: ${c.detail}`);
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(10000),
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: `🔴 Royalman server problem\n${lines.join("\n")}` }),
  }).catch(() => {});
}
fs.mkdirSync("/var/lib/royalman", { recursive: true });
fs.writeFileSync(STATE, JSON.stringify({ lastFull: now(), bad }));
