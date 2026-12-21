// Forex AI auto-updates (run as root every 5 minutes by forex-deploy.timer). When praise-jude/forex-ai `main` has a
// new commit: build it in a new release folder (in a Node 22 container — this server's glibc is too old for Next's
// native builder), carry over the trading-pause files, switch to it, and keep it only if the app answers within a
// minute; otherwise switch back. Telegram is told either way. A commit that failed isn't tried again until a newer one.
//   node forex-deploy.mjs            check and deploy
//   node forex-deploy.mjs --force    rebuild the newest commit even if it's live (or failed before)
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = "/srv/forex-ai", REPO = `${ROOT}/repo.git`, REL = `${ROOT}/releases`, CURRENT = `${ROOT}/current`;
const STATE = "/var/lib/royalman/forex-deploy.json";
const URL = "git@github.com:praise-jude/forex-ai.git", BRANCH = "main";
const KEEP = 3;
// Admin → My apps → Redeploy drops this file and starts the service (hostctl owner_redeploy): same as --force.
const FORCE_FILE = "/var/lib/royalman/forex-deploy.force";
const force = process.argv.includes("--force") || fs.existsSync(FORCE_FILE);
const by = fs.existsSync(FORCE_FILE) ? "admin" : process.argv.includes("--force") ? "server" : "auto";
fs.rmSync(FORCE_FILE, { force: true });
const env = { ...process.env, GIT_SSH_COMMAND: "ssh -i /root/.forex-deploy/id_ed25519 -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new" };
const run = (cmd, args, o = {}) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30 * 60_000, env, ...o }).trim();
const tail = (e) => String(e.stderr || e.stdout || e.message).trim().split("\n").slice(-8).join("\n").slice(-900);
const read = () => { try { return JSON.parse(fs.readFileSync(STATE, "utf8")); } catch { return {}; } };
const save = (s) => { fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(s, null, 1)); };
const api = Object.fromEntries(fs.readFileSync("/srv/royalman/app/dashboard/api/.env.production", "utf8").split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
const telegram = (text) => api.TELEGRAM_BOT_TOKEN && api.TELEGRAM_CHAT_ID
  ? fetch(`https://api.telegram.org/bot${api.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: api.TELEGRAM_CHAT_ID, text }) }).catch(() => {})
  : Promise.resolve();
const answers = async () => { try { return (await fetch("http://127.0.0.1:3400/", { redirect: "manual", signal: AbortSignal.timeout(8000) })).status < 500; } catch { return false; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const state = read();
if (!fs.existsSync(REPO)) run("git", ["clone", "--quiet", "--bare", URL, REPO]);
run("git", ["--git-dir", REPO, "fetch", "--quiet", "origin", `+refs/heads/${BRANCH}:refs/heads/${BRANCH}`]);
const sha = run("git", ["--git-dir", REPO, "rev-parse", BRANCH]);
const msg = run("git", ["--git-dir", REPO, "log", "-1", "--format=%s", sha]).slice(0, 120);
if (!force && (sha === state.live || sha === state.failed)) process.exit(0);
// Auto-deploy switched off in the admin, or this commit was rolled back from there: wait for a newer one / a Redeploy.
if (!force && (state.paused || sha === state.hold)) process.exit(0);
const history = (entry) => [{ at: new Date().toISOString(), sha, message: msg, by, ...entry }, ...(Array.isArray(read().history) ? read().history : [])].slice(0, 20);
// First run after the move from Railway: the live code is the commit copied over by hand — just remember it.
if (!state.live && !force) { save({ ...read(), live: sha, liveAt: new Date().toISOString(), message: msg }); process.exit(0); }

const short = sha.slice(0, 7);
const dir = `${REL}/${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}-${short}`;
const previous = fs.realpathSync(CURRENT);
const fail = async (why, detail) => {
  save({ ...read(), failed: sha, failedAt: new Date().toISOString(), error: `${why}: ${detail}`.slice(0, 1000), history: history({ ok: false, kind: "deploy", error: why }) });
  await telegram(`🔴 Forex AI update ${short} not installed — ${why}. The previous version keeps running.\n${msg}\n\n${String(detail).slice(-500)}`);
  process.exit(1);
};
try {
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("sh", ["-c", `git --git-dir ${REPO} archive ${sha} | tar -x -C ${dir}`], { env });
  run("chown", ["-R", "forexai:forexai", dir]);
  run("runuser", ["-u", "forexai", "--", "env", `HOME=${ROOT}/home`, "npm", "ci", "--no-audit", "--no-fund", "--loglevel=error"], { cwd: dir });
  run("podman", ["run", "--rm", "--network", "host", "-v", `${dir}:/app:Z`, "-w", "/app", "--env-file", `${ROOT}/.env.base`,
    "-e", "NODE_OPTIONS=--max-old-space-size=2048", "-e", "NEXT_TELEMETRY_DISABLED=1", "docker.io/library/node:22-bookworm-slim", "npx", "next", "build"]);
  run("chown", ["-R", "forexai:forexai", dir]);
  if (!fs.existsSync(`${dir}/.next/BUILD_ID`)) throw new Error("the build made no .next/BUILD_ID");
} catch (e) { fs.rmSync(dir, { recursive: true, force: true }); await fail("the build failed", tail(e)); }

// Trading-pause switches the owner set in the app live in the working folder: keep them.
for (const f of fs.readdirSync(previous).filter((n) => n.startsWith(".trading-paused"))) fs.copyFileSync(`${previous}/${f}`, `${dir}/${f}`);
run("chown", ["-R", "forexai:forexai", dir]);

const point = (to) => { fs.rmSync(`${CURRENT}.next`, { force: true }); fs.symlinkSync(to, `${CURRENT}.next`); fs.renameSync(`${CURRENT}.next`, CURRENT); };
point(dir);
run("systemctl", ["restart", "forex-ai"]);
let up = false;
for (let i = 0; i < 12 && !up; i++) { await sleep(5000); up = await answers(); }
if (!up) {
  point(previous);
  run("systemctl", ["restart", "forex-ai"]);
  await fail("the new version didn't start", run("journalctl", ["-u", "forex-ai", "-n", "15", "--no-pager"]).split("\n").filter((l) => !/key|token|secret|password/i.test(l)).join("\n"));
}
save({ ...read(), live: sha, liveAt: new Date().toISOString(), message: msg, previous: state.live ?? null, failed: null, failedAt: null, error: null, hold: null, history: history({ ok: true, kind: "deploy" }) });
await telegram(`✅ Forex AI updated to ${short}: ${msg}`);
// Keep the newest few releases (never the live one).
const live = fs.realpathSync(CURRENT);
for (const old of fs.readdirSync(REL).map((n) => `${REL}/${n}`).filter((p) => p !== live).sort().slice(0, -KEEP + 1)) fs.rmSync(old, { recursive: true, force: true });
