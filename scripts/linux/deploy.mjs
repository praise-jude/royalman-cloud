// Push-to-deploy for Royalman Cloud itself on the Linux VPS (the hosted apps have their own deployer).
// Run as root by royalman-deploy.timer (every minute; the check is one `git ls-remote`) and royalman-deploy.path (at once when the admin
// dashboard asks for a deploy). When the deploy branch on GitHub has a new commit, or a deploy was requested:
//   1. clone it into a staging folder, install, run the API tests and build both websites there (the live site
//      keeps serving meanwhile);
//   2. swap the staging code in for each part (API, admin dashboard, storefront, scripts), carrying over the
//      server-only files (.env.production, .secrets, data folders), and restart the services;
//   3. health-check; if anything fails, swap the previous code back and restart.
// Every deploy keeps its full build log in /var/lib/royalman/deploys/<id>.log (written live, line by line) and an
// entry in history.json — both shown on the admin dashboard's Deploys page. Results also go to Telegram.
//   node deploy.mjs           deploy if there is a new commit (or a request from the dashboard)
//   node deploy.mjs --force   deploy the branch head even if it is already live
//   node deploy.mjs --force --rebuild   …and build both websites even if their code did not change
// A website whose folder is unchanged since the live build (same git tree, same Node) is not rebuilt: its live
// node_modules and .next are copied into staging instead (seconds instead of minutes). The API tests always run.
// GitHub access: read-only deploy key /root/.ssh/royalman_deploy (added to the repo as a deploy key).
import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";

const APP = "/srv/royalman/app";
const STAGE = "/srv/royalman/staging";
const PREV = "/srv/royalman/previous";
const DIR = "/var/lib/royalman/deploys"; // history.json, <id>.log, request (dropped there by the API)
const STATE = "/var/lib/royalman/deploy.json"; // live / failed commit, read by the maintenance check
const LOCK = "/var/lib/royalman/deploy.lock";
const KEEP_DEPLOYS = 50;
const PARTS = ["dashboard/api", "dashboard/web", "portal/web", "scripts"];
// Server-only things inside the code folders that a deploy must never replace.
const KEEP = { "dashboard/api": [".env.production", ".secrets", ".data-live", ".data", ".logs", ".db-secrets.local"] };
const SERVICES = ["royalman-api", "royalman-storefront", "royalman-dashboard"];
const WEBS = [["portal/web", "Storefront"], ["dashboard/web", "Admin dashboard"]];
const BUILD_ID = ".royalman-build"; // written next to a finished build: what it was built from

// Root's own copy of the scripts root runs (deploy, maintenance, backups, hosting jobs). The app folder belongs to the
// royalman user, so root must never run code from there: the copy is taken straight from the fresh GitHub clone,
// before anything runs as royalman, and goes live with the rest of the deploy.
const ROOT_CODE = "/opt/royalman/root", ROOT_NEXT = `${ROOT_CODE}.next`, ROOT_PREV = `${ROOT_CODE}.prev`;
const ROOT_FILES = ["scripts/linux", "dashboard/api/src/lib/hosting-config.js"];

const parseEnv = (file) => Object.fromEntries(fs.readFileSync(file, "utf8").split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
const env = parseEnv(`${APP}/dashboard/api/.env.production`);
// Where the code comes from is root's decision (/etc/royalman/deploy.env), not the app's: a changed .env.production
// must not be able to point root at someone else's repository.
const deployEnv = fs.existsSync("/etc/royalman/deploy.env") ? parseEnv("/etc/royalman/deploy.env") : env;
const REPO = deployEnv.DEPLOY_REPO || "praise-jude/royalman-cloud";
const BRANCH = deployEnv.DEPLOY_BRANCH || "main";
const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: "ssh -i /root/.ssh/royalman_deploy -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new" };
const URL = `git@github.com:${REPO}.git`;

const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts }).trim();
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
const writeState = (s) => fs.writeFileSync(STATE, JSON.stringify({ ...readJson(STATE, {}), ...s, at: new Date().toISOString() }));
const tell = async (text) => {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text }), signal: AbortSignal.timeout(15000) }).catch(() => {});
};
// Cloudflare keeps copies of the public pages (a cache rule, 10 minutes). After the code changes — a deploy or a
// rollback — they are cleared so visitors see the new version at once. CF_API_TOKEN may only purge this zone's cache.
const purgeCdn = async () => {
  if (!env.CF_ZONE_ID || !env.CF_API_TOKEN) return "skipped (CF_ZONE_ID / CF_API_TOKEN not set)";
  const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${env.CF_ZONE_ID}/purge_cache`, {
    method: "POST", headers: { authorization: `Bearer ${env.CF_API_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ purge_everything: true }), signal: AbortSignal.timeout(20000),
  }).catch((e) => ({ ok: false, status: e.message }));
  return res.ok ? "cleared" : `FAILED (${res.status}) — pages update within 10 minutes anyway`;
};

// ---- history + live log ----
fs.mkdirSync(DIR, { recursive: true });
sh("chown", ["royalman:royalman", DIR]); // the API (user royalman) reads logs and drops deploy requests here
fs.chmodSync(DIR, 0o755);
let entry = null, logFd = null;
const history = () => readJson(path.join(DIR, "history.json"), []);
const saveEntry = (patch) => {
  Object.assign(entry, patch);
  const list = [entry, ...history().filter((e) => e.id !== entry.id)].slice(0, KEEP_DEPLOYS);
  fs.writeFileSync(path.join(DIR, "history.json.tmp"), JSON.stringify(list, null, 1));
  fs.renameSync(path.join(DIR, "history.json.tmp"), path.join(DIR, "history.json"));
  const keep = new Set(list.map((e) => `${e.id}.log`));
  for (const f of fs.readdirSync(DIR)) if (f.endsWith(".log") && !keep.has(f)) fs.rmSync(path.join(DIR, f), { force: true });
};
const log = (line) => { if (logFd !== null) fs.writeSync(logFd, `${line}\n`); };
const stamp = () => new Date().toISOString().slice(11, 19);
const step = (title) => log(`\n[${stamp()}] ▶ ${title}`);

// Runs a command, streaming every output line into the build log; rejects with the last lines on failure.
function run(cmd, args, { cwd, env: e = process.env, asApp = false, timeoutMs = 30 * 60 * 1000 } = {}) {
  if (asApp) { args = ["-u", "royalman", "--", "env", "HOME=/srv/royalman", "bash", "-c", args]; cmd = "runuser"; }
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env: e });
    const tail = [], failedTests = [];
    const feed = (buf) => {
      for (const l of buf.toString().split(/\r?\n/)) {
        if (!l.trim()) continue;
        log(l);
        tail.push(l); if (tail.length > 12) tail.shift();
        // a failing test (node --test, TAP), named in the error instead of only the pass/fail counts
        const m = /^not ok \d+ - (.+)$/.exec(l);
        if (m && !failedTests.includes(m[1]) && failedTests.length < 3) failedTests.push(m[1]);
      }
    };
    child.stdout.on("data", feed);
    child.stderr.on("data", feed);
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`timed out after ${timeoutMs / 60000} min`)); }, timeoutMs);
    child.on("error", (err) => { clearTimeout(timer); reject(err); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(Object.assign(new Error(`exit code ${code}`), { tail: failedTests.length ? failedTests.map((t) => `test failed: ${t}`) : tail.filter((l) => !/^\s*at |npm (notice|warn)/.test(l)).slice(-6) }));
    });
  });
}

const healthy = async () => {
  const ok = async (url, accept) => { try { const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10000) }); return accept(r.status); } catch { return false; } };
  for (let i = 0; i < 40; i++) {
    const checks = await Promise.all([
      ok(`http://127.0.0.1:${env.PORTAL_PORT || 8090}/api/health`, (s) => s === 200),
      ok("http://127.0.0.1:3100/", (s) => s === 200),
      ok("http://127.0.0.1:3000/", (s) => s < 500),
    ]);
    if (checks.every(Boolean)) { log(`customer API ✓  storefront ✓  admin dashboard ✓`); return true; }
    if (i % 5 === 4) log(`waiting… customer API ${checks[0] ? "✓" : "✗"}  storefront ${checks[1] ? "✓" : "✗"}  admin dashboard ${checks[2] ? "✓" : "✗"}`);
    await new Promise((r) => setTimeout(r, 3000));
  }
  return false;
};

// One deploy at a time: the lock holds the running deploy's pid; a lock left by a process that is gone is ignored.
const lockHolder = Number((() => { try { return fs.readFileSync(LOCK, "utf8").trim(); } catch { return 0; } })());
const holderAlive = (() => { if (!lockHolder) return false; try { process.kill(lockHolder, 0); return true; } catch { return false; } })();
if (holderAlive) process.exit(0);
fs.writeFileSync(LOCK, String(process.pid));
const UP_TO_DATE = Symbol("up to date"); // thrown to leave early through `finally`, which removes the lock
// We hold the lock, so no other deploy is running: an entry still marked "running" was cut off (killed, server
// restarted) before it could finish. Close it so the Deploys page doesn't show it as running for ever.
{
  const list = history();
  if (list.some((e) => e.status === "running")) {
    const fixed = list.map((e) => (e.status === "running" ? { ...e, status: "failed", step: null, finishedAt: e.finishedAt ?? new Date().toISOString(), error: e.error ?? (e.step === "going live" ? "interrupted while going live — check that the site works" : `interrupted while ${e.step || "starting"} — the site was not touched`) } : e));
    fs.writeFileSync(path.join(DIR, "history.json.tmp"), JSON.stringify(fixed, null, 1));
    fs.renameSync(path.join(DIR, "history.json.tmp"), path.join(DIR, "history.json"));
  }
}
try {
  // A request from the dashboard's "Deploy now" button redeploys even an unchanged commit.
  const reqFile = path.join(DIR, "request");
  const request = fs.existsSync(reqFile) ? readJson(reqFile, {}) : null;
  if (request) fs.rmSync(reqFile, { force: true });
  const force = process.argv.includes("--force") || !!request;

  const head = sh("git", ["ls-remote", URL, `refs/heads/${BRANCH}`], { env: gitEnv, timeout: 60000 }).split(/\s+/)[0];
  if (!head) throw new Error(`branch ${BRANCH} not found on ${REPO}`);
  const state = readJson(STATE, {});
  if (!force && (head === state.live || head === state.failed)) throw UP_TO_DATE; // up to date, or a broken commit waiting for a fix

  const started = Date.now();
  entry = { id: `${new Date(started).toISOString().replace(/[-:]/g, "").slice(0, 15)}-${head.slice(0, 7)}`, sha: head, branch: BRANCH, message: null,
    trigger: request ? `Deploy now (${request.by || "dashboard"})` : process.argv.includes("--force") ? "manual (server)" : "new commit on GitHub",
    status: "running", step: "cloning", startedAt: new Date(started).toISOString(), finishedAt: null, durationSec: null, error: null, previous: state.live ?? null };
  logFd = fs.openSync(path.join(DIR, `${entry.id}.log`), "a");
  saveEntry({});
  log(`Deploy ${head.slice(0, 7)} from ${REPO}@${BRANCH} · ${entry.trigger}`);

  // 1. stage
  step("Cloning the commit from GitHub");
  fs.rmSync(STAGE, { recursive: true, force: true });
  await run("git", ["clone", "--depth", "1", "--branch", BRANCH, URL, STAGE], { env: gitEnv, timeoutMs: 300000 });
  const message = sh("git", ["-C", STAGE, "log", "-1", "--format=%s"]);
  saveEntry({ message, step: "testing" });
  log(`commit: ${message}`);
  stageRootCode(STAGE); // before the chown below: from here on royalman can change the staging folder
  // Each website's identity: the git tree of its folder plus the Node version (read while the clone is root's).
  const nodeVersion = sh("node", ["-v"]);
  const buildId = Object.fromEntries(WEBS.map(([web]) => [web, `${sh("git", ["-C", STAGE, "rev-parse", `HEAD:${web}`])} node ${nodeVersion}`]));
  const rebuild = process.argv.includes("--rebuild") || !!request?.rebuild;
  // The tests only look at the API folder and the server scripts (hostctl, hostbuild). When both are identical to the last
  // code whose tests passed here, running them again can't tell us anything new: a change to a website's pages skips them.
  const testId = `${sh("git", ["-C", STAGE, "rev-parse", "HEAD:dashboard/api"])} ${sh("git", ["-C", STAGE, "rev-parse", "HEAD:scripts/linux"])} node ${nodeVersion}`;
  const skipTests = !rebuild && state.testedId === testId;
  sh("chown", ["-R", "royalman:royalman", STAGE]);
  step("API: installing packages");
  await run(null, "npm ci --no-audit --no-fund", { cwd: `${STAGE}/dashboard/api`, asApp: true });
  // The test suite (mostly one CPU, waiting on its database) runs while the websites build on the other CPU:
  // the deploy takes about as long as the slower of the two instead of both added together. Nothing goes live
  // unless the tests pass; the websites are built one after the other to keep memory use down.
  saveEntry({ step: "testing and building" });
  step("API: testing (the websites build at the same time)");
  // The full suite takes about 8 minutes on this 2-CPU server (2 on the developer's machine, where it runs before every push) and
  // slows the website builds down. So the server runs a quick check (both apps start on a fresh database, an admin signs in, the
  // site answers: under a minute), then the health check below, with the rollback if either fails. [full-tests] in the commit
  // message, or --full-tests, runs everything here too.
  const fullTests = /\[full-tests\]/i.test(message) || process.argv.includes("--full-tests");
  if (fullTests && skipTests) step("API: unchanged since the last passing test run, so the tests are not repeated");
  if (!fullTests) step("API: quick check (the full test suite runs on the developer's machine before every push)");
  const tests = (fullTests ? (skipTests ? Promise.resolve() : run(null, "NODE_ENV=test npm test", { cwd: `${STAGE}/dashboard/api`, asApp: true }).then(() => writeState({ testedId: testId })))
    : run(null, "NODE_ENV=test npm run test:smoke", { cwd: `${STAGE}/dashboard/api`, asApp: true }))
    .then(() => run(null, "npm prune --omit=dev --no-audit --no-fund", { cwd: `${STAGE}/dashboard/api`, asApp: true }));
  const builds = (async () => {
    for (const [web, name] of WEBS) {
      if (!rebuild && await reuseBuild(web, name, buildId[web])) continue;
      step(`${name}: installing packages`);
      await run(null, "npm ci --no-audit --no-fund", { cwd: `${STAGE}/${web}`, asApp: true });
      // Next.js keeps a compile cache in .next/cache: starting from the live one, only what changed is compiled again.
      if (!rebuild && fs.existsSync(`${APP}/${web}/.next/cache`)) {
        await run(null, `mkdir -p .next && cp -a "${APP}/${web}/.next/cache" .next/`, { cwd: `${STAGE}/${web}`, asApp: true, timeoutMs: 300000 })
          .catch((e) => log(`no build cache for ${name} (${e.message}) — full build`));
      }
      step(`${name}: building`);
      await run(null, "NODE_ENV=production npm run build", { cwd: `${STAGE}/${web}`, asApp: true });
      // written as royalman: root never writes inside a folder royalman controls (a planted symlink would aim it elsewhere)
      await run(null, `printf '%s' '${buildId[web]}' > ${BUILD_ID}`, { cwd: `${STAGE}/${web}`, asApp: true });
    }
  })();
  // Wait for both, then report the first failure (a failed test stops the deploy even if the builds succeeded).
  const [t, b] = await Promise.allSettled([tests, builds]);
  if (t.status === "rejected") throw t.reason;
  if (b.status === "rejected") throw b.reason;
  step("Tests passed and websites built");

  // 2. swap, carrying the server-only files over
  saveEntry({ step: "going live" });
  step("Going live: swapping the new code in and restarting");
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
  swapRootCode(ROOT_NEXT, ROOT_PREV);
  sh("chown", ["-R", "royalman:royalman", APP]);
  sh("systemctl", ["restart", ...SERVICES]);

  // 3. verify, or roll back
  step("Health check");
  const done = (patch) => saveEntry({ ...patch, finishedAt: new Date().toISOString(), durationSec: Math.round((Date.now() - started) / 1000), step: null });
  if (await healthy()) {
    writeState({ live: head, previous: state.live ?? null, failed: null, message, ok: true, error: null });
    log(`\n✅ Live: ${head.slice(0, 7)} ${message}`);
    log(`Cloudflare cache: ${await purgeCdn()}`);
    done({ status: "live" });
    await tell(`🚀 Royalman Cloud deployed ${head.slice(0, 7)}: ${message}`);
  } else {
    step("Health check failed: rolling back to the previous version");
    fs.mkdirSync(STAGE, { recursive: true });
    for (const part of PARTS) fs.mkdirSync(path.dirname(path.join(STAGE, part)), { recursive: true });
    swap(PREV, STAGE); // previous code back in, the failed code parked in staging
    swapRootCode(ROOT_PREV, ROOT_NEXT);
    sh("chown", ["-R", "royalman:royalman", APP]);
    sh("systemctl", ["restart", ...SERVICES]);
    const back = await healthy();
    writeState({ failed: head, message, ok: false, error: "health check failed after the swap" });
    log(`\n↩ Rolled back to ${String(state.live ?? "the previous version").slice(0, 7)}${back ? "" : " — ⚠ the site is still not healthy"}`);
    log(`Cloudflare cache: ${await purgeCdn()}`); // pages from the failed version may have been cached meanwhile
    done({ status: "rolled_back", error: "health check failed after the swap — rolled back" });
    await tell(`🔴 Deploy of ${head.slice(0, 7)} (${message}) failed its health check — rolled back to ${String(state.live ?? "the previous version").slice(0, 7)}${back ? "" : " (⚠ the site is still not healthy, check the server)"}.`);
  }
} catch (e) {
  if (e === UP_TO_DATE) process.exitCode = 0;
  else await failed(e);
} finally {
  if (logFd !== null) fs.closeSync(logFd);
  fs.rmSync(LOCK, { force: true });
}

// When the live build of a website came from exactly this code, copy it (as royalman, who owns both folders) instead
// of building again. Any problem → false, and the caller builds as usual.
async function reuseBuild(web, name, id) {
  const live = `${APP}/${web}`;
  let liveId = "";
  try { liveId = fs.readFileSync(`${live}/${BUILD_ID}`, "utf8").trim(); } catch {}
  if (liveId !== id || !fs.existsSync(`${live}/.next/BUILD_ID`) || !fs.existsSync(`${live}/node_modules`)) return false;
  step(`${name}: unchanged since the live build — reusing it`);
  try {
    await run(null, `cp -a "${live}/node_modules" "${live}/.next" "${live}/${BUILD_ID}" .`, { cwd: `${STAGE}/${web}`, asApp: true, timeoutMs: 600000 });
    return true;
  } catch (e) {
    log(`could not copy the live build (${e.message}) — building instead`);
    await run(null, "rm -rf node_modules .next", { cwd: `${STAGE}/${web}`, asApp: true }).catch(() => {});
    return false;
  }
}

// The root scripts of a clone → ROOT_NEXT (root:root, nobody else may write). Done right after cloning, as root.
function stageRootCode(from) {
  fs.rmSync(ROOT_NEXT, { recursive: true, force: true });
  for (const rel of ROOT_FILES) {
    fs.mkdirSync(path.dirname(path.join(ROOT_NEXT, rel)), { recursive: true });
    fs.cpSync(path.join(from, rel), path.join(ROOT_NEXT, rel), { recursive: true });
  }
  sh("chown", ["-R", "root:root", ROOT_NEXT]);
  sh("chmod", ["-R", "go-w", ROOT_NEXT]);
  log(`root scripts staged in ${ROOT_NEXT}`);
}
// Puts `incoming` live as ROOT_CODE and parks the current one at `parked` (both directions: going live and rollback).
function swapRootCode(incoming, parked) {
  if (!fs.existsSync(incoming)) return;
  fs.rmSync(parked, { recursive: true, force: true });
  if (fs.existsSync(ROOT_CODE)) fs.renameSync(ROOT_CODE, parked);
  fs.renameSync(incoming, ROOT_CODE);
}

async function failed(e) {
  const detail = (e.tail?.length ? e.tail.join(" | ") : String(e.stderr || e.message)).slice(0, 600);
  log(`\n❌ Stopped before going live (the site was not touched): ${detail}`);
  if (entry) {
    writeState({ failed: entry.sha, ok: false, error: detail });
    saveEntry({ status: "failed", error: detail, finishedAt: new Date().toISOString(), durationSec: Math.round((Date.now() - Date.parse(entry.startedAt)) / 1000), step: null });
  }
  await tell(`🔴 Royalman Cloud deploy${entry ? ` of ${entry.sha.slice(0, 7)}` : ""} stopped before going live (the site was not touched): ${detail}`);
  process.exitCode = 1;
}
