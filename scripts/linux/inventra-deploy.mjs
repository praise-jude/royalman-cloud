// Royal Inventra auto-updates (run as root every 5 minutes by inventra-deploy.timer). Inventra moved from Vercel to
// this server on 2026-12-06 (/opt/inventra, inventra.service on :3500). When praise-jude/Inventra `main` has a new
// commit: pack it as /opt/inventra/releases/<sha>.tgz and hand it to /opt/inventra/deploy.sh, which builds beside the
// live app, swaps, and switches back by itself if /login doesn't answer. Telegram is told either way. A commit that
// failed isn't tried again until a newer one. One deploy at a time (flock), manual runs included if they use the lock:
//   flock /run/inventra-deploy.lock /opt/inventra/deploy.sh /opt/inventra/releases/<sha>.tgz
//   node inventra-deploy.mjs            check and deploy
//   node inventra-deploy.mjs --force    rebuild the newest commit even if it's live (or failed before)
//   node inventra-deploy.mjs --purge    only clear Cloudflare's copies of the public pages (to test the token)
// Server setup (once): read-only deploy key in /root/.inventra-deploy (added to the repo's Deploy keys).
// After a successful update, Cloudflare's saved copies of the public pages are cleared, because the Cloudflare cache
// rule "Public pages near visitors" keeps them for 2 hours whatever the app says. Needs, in
// /root/.inventra-deploy/cloudflare.env (root only, chmod 600): CF_PURGE_TOKEN=<token with Zone · Cache Purge · Purge
// on royalinventra.com.ng only> and CF_ZONE_ID=<the zone's ID from its Cloudflare overview page>. Without it the
// update still goes ahead, and Telegram says the pages weren't cleared.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = "/opt/inventra", REPO = `${ROOT}/repo.git`, REL = `${ROOT}/releases`, LOG = `${ROOT}/deploy.log`;
const STATE = "/var/lib/royalman/inventra-deploy.json", LOCK = "/run/inventra-deploy.lock";
const URL = "git@github.com:praise-jude/Inventra.git", BRANCH = "main";
const KEEP = 5;
const force = process.argv.includes("--force");
// The pages the cache rule keeps, on both addresses (the bare domain only redirects, but costs nothing to clear).
const CACHED_PAGES = ["/", "/privacy", "/terms", "/download", "/api-docs"];
const CACHED_HOSTS = ["www.royalinventra.com.ng", "royalinventra.com.ng"];
const CF_FILE = "/root/.inventra-deploy/cloudflare.env";
const env = { ...process.env, GIT_SSH_COMMAND: "ssh -i /root/.inventra-deploy/id_ed25519 -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new" };
const run = (cmd, args, o = {}) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 45 * 60_000, env, ...o }).trim();
const read = () => { try { return JSON.parse(fs.readFileSync(STATE, "utf8")); } catch { return {}; } };
const save = (s) => { fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(s, null, 1)); };
const api = Object.fromEntries(fs.readFileSync("/srv/royalman/app/dashboard/api/.env.production", "utf8").split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
const telegram = (text) => api.TELEGRAM_BOT_TOKEN && api.TELEGRAM_CHAT_ID
  ? fetch(`https://api.telegram.org/bot${api.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: api.TELEGRAM_CHAT_ID, text }) }).catch(() => {})
  : Promise.resolve();

// Clears Cloudflare's saved copies of the public pages. Returns a short line for Telegram; never throws, never shows the token.
async function purgeCache() {
  let cf;
  try { cf = Object.fromEntries(fs.readFileSync(CF_FILE, "utf8").split(/\r?\n/).map((l) => /^([A-Z_]+)=(.*)$/.exec(l.trim())).filter(Boolean).map((m) => [m[1], m[2].trim().replace(/^["']|["']$/g, "")])); }
  catch { return `⚠️ Cloudflare pages not cleared: ${CF_FILE} is missing, so visitors may see the old pages for up to 2 hours.`; }
  if (!cf.CF_PURGE_TOKEN || !/^[a-f0-9]{32}$/.test(cf.CF_ZONE_ID ?? "")) return `⚠️ Cloudflare pages not cleared: ${CF_FILE} needs CF_PURGE_TOKEN and CF_ZONE_ID.`;
  const files = CACHED_HOSTS.flatMap((h) => CACHED_PAGES.map((p) => `https://${h}${p}`));
  try {
    const r = await fetch(`https://api.cloudflare.com/client/v4/zones/${cf.CF_ZONE_ID}/purge_cache`, { method: "POST", headers: { authorization: `Bearer ${cf.CF_PURGE_TOKEN}`, "content-type": "application/json" }, body: JSON.stringify({ files }), signal: AbortSignal.timeout(30_000) });
    const j = await r.json().catch(() => ({}));
    if (j.success) return `🧹 Cloudflare copies of ${CACHED_PAGES.length} public pages cleared.`;
    return `⚠️ Cloudflare pages not cleared (${r.status}: ${(j.errors ?? []).map((e) => `${e.code} ${e.message}`).join("; ").slice(0, 200) || "no reason given"}).`;
  } catch (e) { return `⚠️ Cloudflare pages not cleared (${e.name === "TimeoutError" ? "Cloudflare didn't answer" : e.message}).`; }
}

if (process.argv.includes("--purge")) { console.log(await purgeCache()); process.exit(0); }

const state = read();
if (!fs.existsSync(REPO)) run("git", ["clone", "--quiet", "--bare", URL, REPO]);
run("git", ["--git-dir", REPO, "fetch", "--quiet", "origin", `+refs/heads/${BRANCH}:refs/heads/${BRANCH}`]);
const sha = run("git", ["--git-dir", REPO, "rev-parse", BRANCH]);
const short = sha.slice(0, 7);
const msg = run("git", ["--git-dir", REPO, "log", "-1", "--format=%s", sha]).slice(0, 120);
if (!force && (sha === state.live || sha === state.failed)) process.exit(0);

const tgz = `${REL}/${short}.tgz`;
fs.mkdirSync(REL, { recursive: true });
execFileSync("sh", ["-c", `git --git-dir ${REPO} archive --format=tar.gz -o ${tgz} ${sha}`], { env });
run("chown", ["inventra:inventra", tgz]);

let out, ok = true;
try { out = run("flock", ["-n", LOCK, `${ROOT}/deploy.sh`, tgz]); }
catch (e) { ok = false; out = String(e.stdout || "") + String(e.stderr || e.message); }
fs.appendFileSync(LOG, `\n=== ${new Date().toISOString()} auto-deploy ${short}: ${msg}\n${out}\n`);
const last = out.trim().split("\n").filter((l) => !/key|token|secret|password/i.test(l)).slice(-8).join("\n").slice(-600);

if (ok && /DEPLOYED/.test(out)) {
  save({ live: sha, liveAt: new Date().toISOString(), message: msg, previous: state.live ?? null });
  const purged = await purgeCache();
  fs.appendFileSync(LOG, `${purged}\n`);
  await telegram(`✅ Royal Inventra updated to ${short}: ${msg}\n${purged}`);
} else if (!ok && lockBusy(out)) {
  process.exit(0); // another deploy is running; try again on the next tick
} else {
  save({ ...state, failed: sha, failedAt: new Date().toISOString(), error: last });
  await telegram(`🔴 Royal Inventra update ${short} not installed — the previous version keeps running.\n${msg}\n\n${last}`);
  process.exit(1);
}
// Keep the newest few tarballs.
const tars = fs.readdirSync(REL).filter((n) => n.endsWith(".tgz")).map((n) => `${REL}/${n}`).sort((a, b) => fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs);
for (const old of tars.slice(0, -KEEP)) fs.rmSync(old, { force: true });

function lockBusy(text) { return !text.trim() || /Resource temporarily unavailable|would block/i.test(text); }
