// Push-to-deploy for Royalman Cloud itself on the Linux VPS (the hosted apps have their own deployer).
// Run as root every 5 minutes by royalman-deploy.timer. When the deploy branch on GitHub has a new commit:
//   1. clone it into a staging folder, install, run the API tests and build both websites there (the live site
//      keeps serving meanwhile);
//   2. swap the staging code in for each part (API, admin dashboard, storefront, scripts), carrying over the
//      server-only files (.env.production, .secrets, data folders), and restart the services;
//   3. health-check; if anything fails, swap the previous code back and restart.
// The result goes to Telegram and /var/lib/royalman/deploy.json (shown by the maintenance check).
//   node deploy.mjs           deploy if there is a new commit
//   node deploy.mjs --force   deploy the branch head even if it is already live
// GitHub access: read-only deploy key /root/.ssh/royalman_deploy (added to the repo as a deploy key).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const APP = "/srv/royalman/app";
const STAGE = "/srv/royalman/staging";
const PREV = "/srv/royalman/previous";
const STATE = "/var/lib/royalman/deploy.json";
const LOCK = "/var/lib/royalman/deploy.lock";
const PARTS = ["dashboard/api", "dashboard/web", "portal/web", "scripts"];
// Server-only things inside the code folders that a deploy must never replace.
const KEEP = { "dashboard/api": [".env.production", ".secrets", ".data-live", ".data", ".logs", ".db-secrets.local"] };
const SERVICES = ["royalman-api", "royalman-storefront", "royalman-dashboard"];

const env = Object.fromEntries(fs.readFileSync(`${APP}/dashboard/api/.env.production`, "utf8").split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
const REPO = env.DEPLOY_REPO || "praise-jude/royalman-cloud";
const BRANCH = env.DEPLOY_BRANCH || "main";
const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: "ssh -i /root/.ssh/royalman_deploy -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new" };
const URL = `git@github.com:${REPO}.git`;

const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26, ...opts }).trim();
// NODE_ENV is set per command: installs need the dev tools (no NODE_ENV), tests run as "test", builds as "production".
const asApp = (cmd, cwd) => sh("runuser", ["-u", "royalman", "--", "env", "HOME=/srv/royalman", "bash", "-c", cmd], { cwd, timeout: 30 * 60 * 1000 });
const readState = () => { try { return JSON.parse(fs.readFileSync(STATE, "utf8")); } catch { return {}; } };
const writeState = (s) => { fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify({ ...readState(), ...s, at: new Date().toISOString() })); };
const tell = async (text) => {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text }), signal: AbortSignal.timeout(15000) }).catch(() => {});
};
const healthy = async () => {
  const ok = async (url, accept) => { try { const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10000) }); return accept(r.status); } catch { return false; } };
  for (let i = 0; i < 40; i++) {
    const all = await Promise.all([
      ok(`http://127.0.0.1:${env.PORTAL_PORT || 8090}/api/health`, (s) => s === 200),
      ok("http://127.0.0.1:3100/", (s) => s === 200),
      ok("http://127.0.0.1:3000/", (s) => s < 500),
    ]);
    if (all.every(Boolean)) return true;
    await new Promise((r) => setTimeout(r, 3000));
  }
  return false;
};

// One deploy at a time (a stale lock from a crashed run expires after an hour).
if (fs.existsSync(LOCK) && Date.now() - fs.statSync(LOCK).mtimeMs < 3600_000) process.exit(0);
fs.mkdirSync(path.dirname(LOCK), { recursive: true });
fs.writeFileSync(LOCK, String(process.pid));
try {
  const head = sh("git", ["ls-remote", URL, `refs/heads/${BRANCH}`], { env: gitEnv, timeout: 60000 }).split(/\s+/)[0];
  if (!head) throw new Error(`branch ${BRANCH} not found on ${REPO}`);
  const state = readState();
  if (head === state.live && !process.argv.includes("--force")) process.exit(0);
  if (head === state.failed && !process.argv.includes("--force")) process.exit(0); // a broken commit waits for a fix

  // 1. stage
  fs.rmSync(STAGE, { recursive: true, force: true });
  sh("git", ["clone", "--depth", "1", "--branch", BRANCH, URL, STAGE], { env: gitEnv, timeout: 300000 });
  const message = sh("git", ["-C", STAGE, "log", "-1", "--format=%s"]);
  sh("chown", ["-R", "royalman:royalman", STAGE]);
  asApp("npm ci --no-audit --no-fund && NODE_ENV=test npm test", `${STAGE}/dashboard/api`);
  asApp("npm prune --omit=dev --no-audit --no-fund", `${STAGE}/dashboard/api`);
  for (const web of ["portal/web", "dashboard/web"]) asApp("npm ci --no-audit --no-fund && NODE_ENV=production npm run build", `${STAGE}/${web}`);

  // 2. swap, carrying the server-only files over
  fs.rmSync(PREV, { recursive: true, force: true });
  for (const part of PARTS) fs.mkdirSync(path.dirname(path.join(PREV, part)), { recursive: true });
  const swap = (from, to) => {
    for (const part of PARTS) {
      const live = path.join(APP, part), old = path.join(to, part), next = path.join(from, part);
      if (!fs.existsSync(next)) continue;
      fs.renameSync(live, old);
      fs.renameSync(next, live);
      for (const keep of KEEP[part] ?? []) if (fs.existsSync(path.join(old, keep))) fs.renameSync(path.join(old, keep), path.join(live, keep));
    }
  };
  swap(STAGE, PREV);
  sh("chown", ["-R", "royalman:royalman", APP]);
  sh("systemctl", ["restart", ...SERVICES]);

  // 3. verify, or roll back
  if (await healthy()) {
    writeState({ live: head, previous: state.live ?? null, failed: null, message, ok: true });
    await tell(`🚀 Royalman Cloud deployed ${head.slice(0, 7)}: ${message}`);
  } else {
    fs.mkdirSync(STAGE, { recursive: true });
    for (const part of PARTS) fs.mkdirSync(path.dirname(path.join(STAGE, part)), { recursive: true });
    swap(PREV, STAGE); // previous code back in, the failed code parked in staging
    sh("chown", ["-R", "royalman:royalman", APP]);
    sh("systemctl", ["restart", ...SERVICES]);
    const back = await healthy();
    writeState({ failed: head, message, ok: false, error: "health check failed after the swap" });
    await tell(`🔴 Deploy of ${head.slice(0, 7)} (${message}) failed its health check — rolled back to ${String(state.live ?? "the previous version").slice(0, 7)}${back ? "" : " (⚠ the site is still not healthy, check the server)"}.`);
  }
} catch (e) {
  // npm prints test and build failures on stdout, so keep the end of both streams
  const out = [e.stdout, e.stderr].filter(Boolean).join("\n") || e.message;
  const msg = String(out).split("\n").map((l) => l.trim()).filter((l) => l && !/^(at |npm (notice|warn))/.test(l)).slice(-6).join(" | ").slice(0, 600);
  let head = null;
  try { head = sh("git", ["-C", STAGE, "rev-parse", "HEAD"]); } catch {}
  writeState({ failed: head, ok: false, error: msg });
  await tell(`🔴 Royalman Cloud deploy${head ? ` of ${head.slice(0, 7)}` : ""} stopped before going live (the site was not touched): ${msg}`);
  process.exitCode = 1;
} finally {
  fs.rmSync(LOCK, { force: true });
}
