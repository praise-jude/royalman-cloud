// Deploy from GitHub: new commits on praise-jude/royalman-cloud `main` go live on this PC by themselves.
// The supervisor runs this every 3 minutes (it stops/starts services for the switch). By hand:
//   node scripts/windows/deploy.mjs --status    what is live, what is on GitHub, what the last deploy did
//   node scripts/windows/deploy.mjs --approve   allow the waiting update that changes the database (migrations)
// 1. fetch main with a read-only deploy key (dashboard/api/.secrets/deploy_key)
// 2. refuse (alert, change nothing) if this folder has unsaved edits or its history no longer matches GitHub
// 3. TEST in a separate copy (C:\RoyalmanDeploy\staging): npm ci, API tests, web builds. Failure = alert, live untouched.
// 4. build the new version into the spare build slot (.next / .next-b) while the live slot keeps serving
// 5. switch: point .next-slot at the new build, restart the changed services (a few seconds), health-check
// 6. health check fails = point back at the previous slot and code, restart, alert (the old build is kept)
// Updates that add or change database migrations wait for --approve: a database can't be rolled back automatically.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readEnvFile, sendAlert } from "./alerts.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const api = path.join(root, "dashboard", "api");
const logs = path.join(api, ".logs");
const GIT = ["C:/Program Files/Git/cmd/git.exe"].find((p) => fs.existsSync(p)) || "git";
const REPO = "git@github.com:praise-jude/royalman-cloud.git";
const key = path.join(api, ".secrets", "deploy_key");
const knownHosts = path.join(api, ".secrets", "known_hosts");
const STAGING = "C:/RoyalmanDeploy/staging";
const lastFile = path.join(logs, "last-deploy.json");
const approvalFile = path.join(logs, "deploy-approved.txt");
// project folder → the supervisor service that runs it
const PROJECTS = [
  { dir: "dashboard/api", service: "api" },
  { dir: "portal/web", service: "storefront", web: true },
  { dir: "dashboard/web", service: "dashboard", web: true },
];
const RESTARTS_SUPERVISOR = ["scripts/windows/supervisor.mjs", "scripts/windows/alerts.mjs"];

const say = (m) => console.log(`${new Date().toISOString()} ${m}`);
const sshCommand = `ssh -i "${key.replace(/\\/g, "/")}" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="${knownHosts.replace(/\\/g, "/")}"`;
// npm ci must install dev dependencies too (the builds need them), whatever NODE_ENV this process inherited
const { NODE_ENV: _ignored, ...baseEnv } = process.env;
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, windowsHide: true, env: baseEnv, ...opts });
  if (r.status !== 0) throw new Error(`${path.basename(cmd)} ${args.slice(0, 2).join(" ")} failed: ${(r.stderr || r.stdout || r.error?.message || "").trim().slice(-1500)}`);
  return (r.stdout || "").trim();
};
const git = (args, cwd = root) => run(GIT, args, { cwd, env: { ...baseEnv, GIT_SSH_COMMAND: sshCommand } });
const npm = (args, cwd, env = {}) => run("npm", args, { cwd, shell: true, env: { ...baseEnv, ...env } });
const readLast = () => { try { return JSON.parse(fs.readFileSync(lastFile, "utf8")); } catch { return {}; } };
const record = (o) => fs.writeFileSync(lastFile, JSON.stringify({ ...o, at: new Date().toISOString() }, null, 2));
const short = (sha) => sha.slice(0, 7);
const fetchMain = () => git(["fetch", "--quiet", REPO, "+refs/heads/main:refs/remotes/origin/main"]);

const args = process.argv.slice(2);
if (args.includes("--status") || args.includes("--approve")) {
  fetchMain();
  const live = git(["rev-parse", "HEAD"]), target = git(["rev-parse", "origin/main"]), last = readLast();
  if (args.includes("--approve")) {
    if (last.result !== "waiting-approval" || last.sha !== target) { console.log("Nothing is waiting for approval."); process.exit(0); }
    fs.writeFileSync(approvalFile, target);
    console.log(`Approved ${short(target)}. The supervisor deploys it within 3 minutes (watch dashboard/api/.logs/deploy.log).`);
    process.exit(0);
  }
  console.log(`live:      ${short(live)} ${git(["log", "-1", "--format=%s", live])}`);
  console.log(`on GitHub: ${short(target)} ${git(["log", "-1", "--format=%s", target])}${live === target ? " (same — up to date)" : ""}`);
  console.log(`last deploy: ${last.result ? `${last.result} for ${short(last.sha)} at ${last.at}${last.detail ? ` — ${last.detail}` : ""}` : "none yet"}`);
  process.exit(0);
}
if (!args.includes("--from-supervisor") || !process.send) {
  console.log("Deploys run automatically from the supervisor. Use --status or --approve by hand.");
  process.exit(0);
}
if (!fs.existsSync(key)) process.exit(0); // deploy key not installed yet: auto-deploy is off

// The supervisor answers "held" once services are stopped and "released" once they are starting again.
const ask = (cmd, services) => new Promise((resolve, reject) => {
  const want = cmd === "hold" ? "held" : "released";
  const timer = setTimeout(() => reject(new Error(`supervisor did not confirm ${cmd}`)), 120000);
  const on = (m) => { if (m?.cmd === want) { clearTimeout(timer); process.off("message", on); resolve(); } };
  process.on("message", on);
  process.send({ cmd, services });
});
const env = readEnvFile(path.join(api, ".env.production"));
async function healthy(services) {
  const urls = {
    api: [`http://127.0.0.1:${env.PORT || 8080}/api/health`, `http://127.0.0.1:${env.PORTAL_PORT || 8090}/api/health`],
    storefront: ["http://127.0.0.1:3100/"], dashboard: ["http://127.0.0.1:3000/login"],
  };
  const list = services.flatMap((s) => urls[s] || []);
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    const res = await Promise.all(list.map((u) => fetch(u, { redirect: "manual", signal: AbortSignal.timeout(5000) }).then((r) => r.status < 500, () => false)));
    if (res.every(Boolean)) return true;
    await new Promise((r) => setTimeout(r, 3000));
  }
  return false;
}
const rm = (p) => fs.rmSync(p, { recursive: true, force: true });
const slotFile = (p) => path.join(root, p.dir, ".next-slot");
const activeSlot = (p) => { try { return fs.readFileSync(slotFile(p), "utf8").trim() || ".next"; } catch { return ".next"; } };
const spareSlot = (p) => (activeSlot(p) === ".next" ? ".next-b" : ".next");

fetchMain();
const live = git(["rev-parse", "HEAD"]);
const target = git(["rev-parse", "origin/main"]);
if (live === target) process.exit(0);
const last = readLast();
const approved = fs.existsSync(approvalFile) && fs.readFileSync(approvalFile, "utf8").trim() === target;
// Already handled this commit (failed, blocked or waiting): don't retry or re-alert every 3 minutes.
if (last.sha === target && ["failed", "blocked", "rolled-back"].includes(last.result)) process.exit(0);
if (last.sha === target && last.result === "waiting-approval" && !approved) process.exit(0);
const subject = git(["log", "-1", "--format=%s", target]);
const label = `${short(target)} "${subject}"`;
say(`new commit on GitHub: ${label} (live is ${short(live)})`);

const dirty = git(["status", "--porcelain"]);
if (dirty) {
  record({ sha: target, result: "blocked", detail: "live folder has unsaved changes" });
  await sendAlert("⚠️ Deploy blocked", `Update ${label} was not deployed: files on the server were edited directly and not saved to GitHub:\n${dirty.split("\n").slice(0, 10).join("\n")}\nCommit and push them (or discard them), and the next update deploys normally.`);
  process.exit(1);
}
if (spawnSync(GIT, ["merge-base", "--is-ancestor", live, target], { cwd: root }).status !== 0) {
  record({ sha: target, result: "blocked", detail: "GitHub history no longer contains the live version" });
  await sendAlert("⚠️ Deploy blocked", `Update ${label} was not deployed: GitHub's main branch no longer contains the version running here (history was rewritten). Nothing changed.`);
  process.exit(1);
}
const changed = git(["diff", "--name-only", live, target]).split("\n").filter(Boolean);
if (changed.some((f) => f.startsWith("dashboard/api/src/migrations/")) && !approved) {
  record({ sha: target, result: "waiting-approval", detail: "changes the database" });
  await sendAlert("🟡 Update waiting for your approval", `Update ${label} changes the database, so it doesn't deploy by itself. Make sure today's backup ran, then on the server run:\n  node scripts\\windows\\deploy.mjs --approve`);
  process.exit(0);
}
const affected = PROJECTS.filter((p) => changed.some((f) => f.startsWith(`${p.dir}/`)));
const lockChanged = affected.filter((p) => changed.includes(`${p.dir}/package-lock.json`) || changed.includes(`${p.dir}/package.json`));
const services = affected.map((p) => p.service);
const supervisorChanged = changed.some((f) => RESTARTS_SUPERVISOR.includes(f));
record({ sha: target, from: live, result: "testing" });

// 3. test in the staging copy
try {
  git(["worktree", "prune"]);
  if (!fs.existsSync(path.join(STAGING, ".git"))) {
    fs.mkdirSync(path.dirname(STAGING), { recursive: true });
    rm(STAGING);
    git(["worktree", "add", "--detach", "--force", STAGING, target]);
  } else {
    git(["checkout", "--detach", "--force", target], STAGING);
    git(["clean", "-ffdx", "-e", "node_modules"], STAGING);
  }
  for (const p of PROJECTS.filter((p) => p.dir === "dashboard/api" || affected.includes(p))) {
    say(`staging: npm ci in ${p.dir}`);
    npm(["ci", "--no-audit", "--no-fund"], path.join(STAGING, p.dir));
  }
  say("staging: API tests");
  npm(["test"], path.join(STAGING, "dashboard", "api"));
  for (const p of affected.filter((p) => p.web)) {
    say(`staging: build ${p.dir}`);
    npm(["run", "build"], path.join(STAGING, p.dir));
  }
} catch (e) {
  record({ sha: target, result: "failed", detail: "tests or build failed in staging" });
  say(`staging failed: ${e.message}`);
  await sendAlert("🔴 Update failed its tests — nothing changed", `Update ${label} did not pass tests/build, so the live version keeps serving.\n${e.message.slice(-600)}`);
  process.exit(1);
}
say("staging passed");

// 4–6. build into the spare slot, switch, health-check, roll back on failure
const webs = affected.filter((p) => p.web);
const previousSlot = Object.fromEntries(webs.map((p) => [p.dir, activeSlot(p)]));
const modulesSwapped = [];
let switched = false, held = false;
try {
  git(["merge", "--ff-only", "--quiet", target]);
  for (const p of webs.filter((p) => !lockChanged.includes(p))) {
    say(`live: build ${p.dir} into ${spareSlot(p)} (${activeSlot(p)} still serving)`);
    rm(path.join(root, p.dir, spareSlot(p)));
    npm(["run", "build"], path.join(root, p.dir), { NEXT_DIST_DIR: spareSlot(p) });
  }
  if (services.length) {
    say(`switching: stopping ${services.join(", ")}`);
    await ask("hold", services);
    held = true;
    for (const p of lockChanged) {
      // New packages can't be installed under a running app, so these are installed (and built) while it is stopped.
      say(`live: new packages for ${p.dir}`);
      const dir = path.join(root, p.dir);
      rm(path.join(dir, "node_modules.previous"));
      if (fs.existsSync(path.join(dir, "node_modules"))) fs.renameSync(path.join(dir, "node_modules"), path.join(dir, "node_modules.previous"));
      modulesSwapped.push(p);
      npm(["ci", "--no-audit", "--no-fund"], dir);
      if (p.web) { rm(path.join(dir, spareSlot(p))); npm(["run", "build"], dir, { NEXT_DIST_DIR: spareSlot(p) }); }
    }
    for (const p of webs) fs.writeFileSync(slotFile(p), spareSlot(p));
    switched = true;
    await ask("release", services);
    held = false;
    if (!(await healthy(services))) throw new Error("health check did not pass within 2 minutes after the switch");
  }
} catch (e) {
  say(`switch failed: ${e.message} — rolling back to ${short(live)}`);
  try {
    // Only stop services again if something was switched; otherwise the old version never stopped serving.
    if ((switched || modulesSwapped.length) && !held) { await ask("hold", services); held = true; }
    for (const p of webs) fs.writeFileSync(slotFile(p), previousSlot[p.dir]);
    for (const p of modulesSwapped) {
      const dir = path.join(root, p.dir);
      if (fs.existsSync(path.join(dir, "node_modules.previous"))) { rm(path.join(dir, "node_modules")); fs.renameSync(path.join(dir, "node_modules.previous"), path.join(dir, "node_modules")); }
    }
    git(["reset", "--hard", "--quiet", live]);
  } finally {
    if (held) await ask("release", services);
  }
  const back = await healthy(services);
  record({ sha: target, result: "rolled-back", detail: e.message.slice(0, 300) });
  await sendAlert(back ? "🔴 Update rolled back — previous version is serving" : "🔴 Update rolled back — but the site is still not healthy", `Update ${label}: ${e.message.slice(-500)}`);
  process.exit(1);
}

if (fs.existsSync(approvalFile)) rm(approvalFile);
record({ sha: target, from: live, result: "deployed", detail: services.length ? `restarted ${services.join(", ")}` : "no service changes" });
say(`deployed ${label}${services.length ? ` (restarted ${services.join(", ")})` : ""}`);
await sendAlert(`✅ Deployed ${label}`, `${changed.length} file${changed.length === 1 ? "" : "s"} changed${services.length ? `; restarted ${services.join(", ")}` : ""}. Previous build kept for rollback.${supervisorChanged ? "\nThe supervisor itself changed: restart the PC to load it." : ""}`);
process.exit(supervisorChanged ? 3 : 0);
