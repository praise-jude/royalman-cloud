#!/usr/bin/env node
// Web hosting root helper (docs/HOSTING.md). Runs as root from royalman-hostctl.path whenever the API (user royalman,
// no root) drops a job into /var/lib/royalman/host-jobs/queue/<id>.json. Each job is one of a fixed set of actions
// with strictly validated arguments; commands are run with execFile (never a shell) and passwords go in on stdin.
// The result is written to host-jobs/results/<id>.json for the API to pick up.
//   node hostctl.mjs            process every waiting job
//   node hostctl.mjs --dry-run  print what would run, change nothing (used by tests)
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { BACKUP_KINDS, BACKUP_ROOT, CDN_TTLS, GIT_MAX_MB, GIT_MODES, KEEP_RELEASES, NGINX_LIMITS, RELEASE_MAX_MB, RUNTIMES, SANDBOX_HIDE, appEnvText, appFiles, appUnit, appUnitText, backupDir, docroot, isAccount, isAppPort, isCmd, isEnv, isGitBranch, isGitDir, isGitRepo, isGitToken, isBackupFile, isDbName, isDomain, isEmail, isPreviewSlug, isRelease, isStamp, isWpTitle, isWpUser, limitsFor, nginxSites, paths, phpPool, previewDir, releasesDir, siteDir, unitLimits, welcomePage } from "../../dashboard/api/src/lib/hosting-config.js";
import { OUTPUT_GUESSES, detect, plan, shellEnv, trimLog } from "./hostbuild.mjs";
import { applyUpdates, backupDb, pendingUpdates } from "./forex-db.mjs";
import { OWNER_APPS, applyChanges, isOwnerApp, isReleaseName, isSecretKey, publicVars, readVars } from "../../dashboard/api/src/lib/hosting-config.js";

export const JOBS_DIR = process.env.HOSTCTL_JOBS_DIR || "/var/lib/royalman/host-jobs";
const isPassword = (p) => typeof p === "string" && /^[A-Za-z0-9]{20,64}$/.test(p);
const must = (ok, what) => { if (!ok) throw new Error(`invalid ${what}`); };
const LONG = 30 * 60_000; // backups, restores and WordPress downloads
const WP_CLI = "/usr/local/bin/wp";
const WP_CLI_URL = "https://raw.githubusercontent.com/wp-cli/builds/gh-pages/phar/wp-cli.phar";

// The system, behind one small interface so tests can record instead of run.
export function realSystem() {
  return {
    run: (cmd, args, input, { timeout = 120000 } = {}) => execFileSync(cmd, args, { cwd: "/", input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"], timeout, maxBuffer: 64 * 1048576 }).toString(),
    write: (file, text, mode = 0o644) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode }); },
    exists: (file) => fs.existsSync(file),
    read: (file) => fs.readFileSync(file, "utf8"),
    remove: (file) => fs.rmSync(file, { recursive: true, force: true }),
    mkdir: (dir, mode) => fs.mkdirSync(dir, { recursive: true, mode }),
  };
}

const sitesFile = (user) => `${paths(user).home}/.sites.json`; // root-owned record of the account's sites
const readSites = (sys, user) => (sys.exists(sitesFile(user)) ? JSON.parse(sys.read(sitesFile(user))) : []);
// Does a path exist, seen as the customer? (find reports a missing path as an error — that just means "no".)
const existsAs = (sys, user, file) => { try { return sys.run("runuser", ["-u", user, "--", "find", file, "-maxdepth", "0", "-printf", "x"]).trim() === "x"; } catch { return false; } };
const appPorts = (sys, user) => readSites(sys, user).map((s) => s.proxy).filter(isAppPort);

// Anything inside the customer's own folders (sites/, tmp/) is done AS the customer: root must never create, chown
// or write there, because the customer can plant symlinks (SFTP) that would point root at system files.
const asUser = (sys, user, args, input, opts) => sys.run("runuser", ["-u", user, "--", ...args], input, opts);
const wp = (sys, user, args, input) => asUser(sys, user, ["env", `HOME=${paths(user).tmp}`, `WP_CLI_CACHE_DIR=${paths(user).tmp}/.wp-cli`, "php", "-d", "memory_limit=512M", WP_CLI, ...args], input, { timeout: LONG });

// logs/ is written by nginx and the PHP master, both root, so the customer must not be able to swap a log file for a
// symlink: the folder is root's, the customer reads it through an ACL, and only php-error.log (written by the
// customer's own PHP) is theirs. Run on every account at set-up and daily, so older accounts are fixed too.
function secureLogs(sys, user) {
  const { logs } = paths(user);
  sys.run("install", ["-d", "-m", "750", "-o", "root", "-g", "root", logs]);
  sys.run("chown", ["root:root", logs]); sys.run("chmod", ["750", logs]);
  sys.run("find", [logs, "-mindepth", "1", "-maxdepth", "1", "!", "-type", "f", "-exec", "rm", "-rf", "--", "{}", "+"]);
  sys.run("find", [logs, "-mindepth", "1", "-maxdepth", "1", "-type", "f", "!", "-name", "php-error.log", "-exec", "chown", "root:root", "{}", "+"]);
  sys.run("touch", [`${logs}/php-error.log`]);
  sys.run("chown", [`${user}:hostsftp`, `${logs}/php-error.log`]); sys.run("chmod", ["640", `${logs}/php-error.log`]);
  sys.run("setfacl", ["-R", "-m", `u:${user}:r`, logs]); // existing files (and the folder, fixed next)
  sys.run("setfacl", ["-m", `u:${user}:rx`, logs]);
  sys.run("setfacl", ["-d", "-m", `u:${user}:r`, logs]); // new log files nginx creates
  lockGroup(sys, user);
}

// Every account's user is in the group hostsftp, so the group gets nothing on the account's own folders: only the
// customer (and nginx, through its own entry) can open them — a build or app can't read another customer's files.
// Only the top folders (root-owned home, so they can't be swapped for a symlink); what's inside can't be reached.
function lockGroup(sys, user) {
  const p = paths(user);
  for (const d of [p.sites, p.tmp, p.backups]) {
    if (!sys.exists(d)) continue;
    sys.run("setfacl", ["-m", "g::---", d]);
    sys.run("setfacl", ["-d", "-m", "g::---", d]);
  }
}

// Databases of the account (<user>_...), straight from MariaDB.
const accountDbs = (sys, user) => sys.run("mysql", ["--batch", "--skip-column-names", "-e", `SHOW DATABASES LIKE '${user}\\_%'`]).split("\n").map((s) => s.trim()).filter((s) => s && s.startsWith(`${user}_`) && /^[a-z0-9_]+$/.test(s));

// wp-cli, installed on first use and checked against its published SHA-512.
function ensureWpCli(sys) {
  if (sys.exists(WP_CLI)) return;
  const tmp = `${WP_CLI}.download`;
  sys.run("curl", ["-fsSL", "--max-time", "120", "-o", tmp, WP_CLI_URL], undefined, { timeout: 180000 });
  const want = sys.run("curl", ["-fsSL", "--max-time", "30", `${WP_CLI_URL}.sha512`]).trim().split(/\s+/)[0];
  const got = sys.run("sha512sum", [tmp]).trim().split(/\s+/)[0];
  if (!/^[0-9a-f]{128}$/.test(want) || want !== got) { sys.remove(tmp); throw new Error("wp-cli download failed its checksum"); }
  sys.run("install", ["-m", "755", "-o", "root", "-g", "root", tmp, WP_CLI]);
  sys.remove(tmp);
}

// Sum of bytes sent and requests in an nginx access log ("... "GET / HTTP/1.1" 200 5120 ...").
export function countTraffic(text) {
  let bytes = 0, requests = 0;
  for (const m of String(text).matchAll(/" \d{3} (\d+|-) /g)) { requests++; if (m[1] !== "-") bytes += Number(m[1]); }
  return { bytes, requests };
}

// Keeps the newest N backups of each kind.
function prune(sys, user, keep) {
  const dir = backupDir(user);
  const files = sys.run("find", [dir, "-maxdepth", "1", "-type", "f", "-name", "*.tar.gz", "-printf", "%f\n"]).split("\n").filter(isBackupFile).sort().reverse();
  const removed = [];
  for (const kind of BACKUP_KINDS) {
    const n = Math.max(0, Math.min(60, Number.isInteger(keep?.[kind]) ? keep[kind] : 3));
    for (const f of files.filter((x) => x.endsWith(`-${kind}.tar.gz`)).slice(n)) { sys.remove(`${dir}/${f}`); removed.push(f); }
  }
  return removed;
}

function writeWeb(sys, user, sites, suspended) {
  // A config nginx rejects must never stay on disk (it would block every later reload): put the old one back.
  const file = paths(user).nginx;
  if (!sys.exists(NGINX_LIMITS.file) || sys.read(NGINX_LIMITS.file) !== NGINX_LIMITS.text) sys.write(NGINX_LIMITS.file, NGINX_LIMITS.text);
  const before = sys.exists(file) ? sys.read(file) : null;
  sys.write(file, nginxSites(user, sites, { suspended }));
  try { sys.run("nginx", ["-t", "-q"]); }
  catch (e) { if (before === null) sys.remove(file); else sys.write(file, before); throw e; }
  sys.run("systemctl", ["reload", "nginx"]);
}

// --- Deploy from GitHub: builds, releases and apps ---
const shq = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
const duMb = (me, dir) => Number(String(me(["du", "-sm", "--", dir])).split(/\s/)[0]) || 0;
// One build at a time (jobs run in turn), so the websites on the server keep their share of it.
export const BUILD = { memory: "1536M", memoryText: "1.5 GB", cpu: "100%", tasks: "1024", seconds: 900 };

// The install + build commands, as the customer, in a throw-away systemd sandbox. The customer's secret keys reach the
// commands through a file their own user writes (mode 600) and the shell reads and deletes first — never on a
// command line, where every user could see them. Returns the output (stdout and stderr together).
function sandboxBuild(sys, user, dir, cmd, env) {
  const p = paths(user), envFile = `${p.tmp}/.royalman-build-env`;
  asUser(sys, user, ["tee", envFile], shellEnv(env));
  asUser(sys, user, ["chmod", "600", envFile]);
  const script = 'cd -- "$1" || exit 1; set -a; . "$2"; set +a; rm -f -- "$2"; exec 2>&1; eval "$3"';
  try {
    return sys.run("systemd-run", ["--quiet", "--wait", "--pipe", "--collect", `--uid=${user}`, "--gid=hostsftp", "--nice=10",
      "-p", `MemoryMax=${BUILD.memory}`, "-p", `CPUQuota=${BUILD.cpu}`, "-p", `TasksMax=${BUILD.tasks}`, "-p", `RuntimeMaxSec=${BUILD.seconds}`,
      "-p", "NoNewPrivileges=yes", "-p", "PrivateTmp=yes", "-p", "ProtectSystem=full", "-p", "ProtectHome=yes", "-p", `InaccessiblePaths=${SANDBOX_HIDE}`,
      `--setenv=HOME=${p.tmp}`, `--setenv=PATH=${dir}/node_modules/.bin:/usr/local/bin:/usr/bin:/bin`, "--setenv=CI=1",
      "--setenv=NEXT_TELEMETRY_DISABLED=1", "--setenv=npm_config_update_notifier=false", "--setenv=PIP_DISABLE_PIP_VERSION_CHECK=1",
      "--", "/bin/sh", "-c", script, "build", dir, envFile, cmd], undefined, { timeout: (BUILD.seconds + 120) * 1000 });
  } catch (e) {
    const out = String(e.stdout ?? "");
    const killed = e.status === 137 || e.status === 143 || e.signal;
    const why = e.code === "ETIMEDOUT" || e.status === 124 ? `the build took longer than ${BUILD.seconds / 60} minutes`
      : killed ? `the build was stopped — it may have run out of memory (builds get ${BUILD.memoryText}) or time (${BUILD.seconds / 60} minutes)`
        : `the build stopped with an error${e.status != null ? ` (exit code ${e.status})` : ""} — the log shows what went wrong`;
    throw Object.assign(new Error(why), { log: out });
  } finally { try { asUser(sys, user, ["rm", "-f", "--", envFile]); } catch { /* gone already */ } }
}

// Light-data websites: photos re-saved smaller (JPG at quality 82, PNG with fewer colours, only when that's smaller),
// as the customer in the build sandbox. Files under 40 KB and node_modules are left alone. Returns a log line.
const SHRINK = "find . -type f \\( -iname '*.jpg' -o -iname '*.jpeg' \\) -size +40k -not -path './node_modules/*' -exec jpegoptim --max=82 --strip-all --preserve --quiet {} + ; "
  + "find . -type f -iname '*.png' -size +40k -not -path './node_modules/*' -exec pngquant --skip-if-larger --force --ext .png --quality=65-90 --strip {} + ; true";
const bytesOf = (sys, user, dir) => Number(String(asUser(sys, user, ["du", "-sb", "--", dir])).split(/\s/)[0]) || 0;
function shrinkImages(sys, user, dir) {
  const before = bytesOf(sys, user, dir);
  try { sandboxBuild(sys, user, dir, SHRINK, {}); } catch (e) { return { line: `▸ Images left as they were (${e.message})`, before, after: before }; }
  const after = bytesOf(sys, user, dir);
  const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
  return { line: after < before ? `▸ Shrank images: ${mb(before)} → ${mb(after)} for visitors on mobile data` : "▸ Images already small", before, after };
}

// Waits up to a minute for the app to answer on its port (any HTTP answer counts — a 404 still means it's running).
function waitForApp(sys, port) {
  for (let i = 0; i < 30; i++) {
    try { const code = sys.run("curl", ["-s", "-o", "/dev/null", "-w", "%{http_code}", "--max-time", "3", `http://127.0.0.1:${port}/`]).trim(); if (code && code !== "000") return true; } catch { /* not yet */ }
    sys.run("sleep", ["2"]);
  }
  return false;
}
const journal = (sys, unit, lines) => { try { return sys.run("journalctl", ["-u", `${unit}.service`, "-n", String(lines), "--no-pager", "-o", "cat"]); } catch { return ""; } };

// The app's service and files go (the site went back to static files, or was removed).
function stopApp(sys, user, port) {
  const unit = appUnit(user, port), f = appFiles(unit);
  try { sys.run("systemctl", ["disable", "--now", `${unit}.service`]); } catch { /* not there */ }
  sys.remove(f.unit); sys.remove(f.env);
  sys.run("systemctl", ["daemon-reload"]);
}

// Makes a kept release live. Static: copied (as the customer) into public_html in one move. App: its service points at
// the release and restarts; nginx only switches to it once it answers. Returns log lines.
function activate(sys, user, domain, release, s) {
  const rel = `${releasesDir(user, domain)}/${release}`, root = docroot(user, domain);
  const me = (args, input, opts) => asUser(sys, user, args, input, opts);
  const lines = [];
  let sites = readSites(sys, user);
  const before = sites.find((x) => x.domain === domain);
  if (s.runtime === "static") {
    const fresh = `${root}.new`, old = `${root}.old`;
    me(["rm", "-rf", "--", fresh, old]);
    me(["cp", "-a", "--", rel, fresh], undefined, { timeout: LONG });
    let moved = false;
    try { me(["mv", "-T", "--", root, old]); moved = true; } catch { /* no site folder yet */ }
    try { me(["mv", "-T", "--", fresh, root]); } catch (e) { if (moved) me(["mv", "-T", "--", old, root]); throw e; }
    me(["rm", "-rf", "--", old]);
    sites = sites.map((x) => { if (x.domain !== domain) return x; const { proxy, ...rest } = x; return { ...rest, spa: !!s.spa }; });
  } else {
    const unit = appUnit(user, s.port), f = appFiles(unit);
    sys.run("install", ["-d", "-m", "700", "-o", "root", "-g", "root", path.posix.dirname(f.env)]);
    sys.write(f.env, appEnvText(user, { dir: rel, start: s.start, port: s.port, runtime: s.runtime }, s.env), 0o600);
    sys.write(f.unit, appUnitText(user, { domain, port: s.port }, limitsFor(s.plan ?? {})));
    sys.run("systemctl", ["daemon-reload"]);
    sys.run("systemctl", ["enable", `${unit}.service`]);
    sys.run("systemctl", ["restart", `${unit}.service`]);
    lines.push(`▸ Starting the app: ${s.start}`);
    if (!waitForApp(sys, s.port)) {
      const tail = journal(sys, unit, 80);
      try { sys.run("systemctl", ["stop", `${unit}.service`]); } catch { /* already stopped */ }
      throw Object.assign(new Error(`the app didn't answer on its port within a minute — it must listen on the port in the PORT setting (${s.port})`), { log: `${lines.join("\n")}\n▸ The app's own output:\n${tail}` });
    }
    lines.push("▸ The app is answering");
    sites = sites.map((x) => (x.domain === domain ? { ...x, proxy: s.port, spa: false } : x));
  }
  sys.write(sitesFile(user), JSON.stringify(sites), 0o600);
  writeWeb(sys, user, sites, false);
  if (s.runtime === "static" && before?.proxy != null) stopApp(sys, user, before.proxy); // after nginx stopped using it
  return lines;
}

// Keeps the newest few releases (and any the API still needs); returns the ones removed.
function pruneReleases(sys, user, domain, keep = []) {
  const dir = releasesDir(user, domain);
  const all = asUser(sys, user, ["find", dir, "-mindepth", "1", "-maxdepth", "1", "-type", "d", "-printf", "%f\n"]).split("\n").filter(isRelease).sort().reverse();
  const stay = new Set([...all.slice(0, KEEP_RELEASES), ...keep]);
  const removed = all.filter((r) => !stay.has(r));
  for (const r of removed) asUser(sys, user, ["rm", "-rf", "--", `${dir}/${r}`], undefined, { timeout: LONG });
  return removed;
}

export const ACTIONS = {
  // New account: Linux user (SFTP only, chrooted), folders, PHP with plan limits, MariaDB user, first site.
  create_account(sys, j) {
    must(isAccount(j.user), "account"); must(isPassword(j.sftpPassword), "password"); must(isPassword(j.dbPassword), "password"); must(isDomain(j.domain), "domain");
    const p = paths(j.user), L = limitsFor(j.plan ?? {});
    if (!sys.exists(p.home)) sys.run("useradd", ["--no-create-home", "--home-dir", p.home, "--shell", "/sbin/nologin", "--gid", "hostsftp", "--comment", "Royalman hosting", j.user]);
    sys.mkdir(p.home, 0o755); sys.run("chown", ["root:root", p.home]); sys.run("chmod", ["755", p.home]); // chroot needs root-owned
    for (const d of [p.sites, p.tmp, p.backups]) { sys.mkdir(d, 0o750); sys.run("chown", [`${j.user}:hostsftp`, d]); sys.run("chmod", ["750", d]); }
    secureLogs(sys, j.user);
    // nginx may read the sites (and only the sites); new files inherit that.
    sys.run("setfacl", ["-R", "-m", "u:nginx:rX", p.sites]); sys.run("setfacl", ["-R", "-d", "-m", "u:nginx:rX", p.sites]);
    sys.run("setfacl", ["-m", "u:nginx:x", p.home]);
    sys.run("chpasswd", [], `${j.user}:${j.sftpPassword}\n`);
    sys.write(p.pool, phpPool(j.user, L));
    sys.write(p.unitDrop, unitLimits(L));
    sys.run("systemctl", ["daemon-reload"]);
    sys.run("systemctl", ["enable", "--now", `php-fpm@${j.user}.service`]);
    sys.run("mysql", ["--batch"], `CREATE USER IF NOT EXISTS '${j.user}'@'localhost' IDENTIFIED BY '${j.dbPassword}';\nALTER USER '${j.user}'@'localhost' IDENTIFIED BY '${j.dbPassword}';\nGRANT ALL PRIVILEGES ON \`${j.user}\\_%\`.* TO '${j.user}'@'localhost';\nFLUSH PRIVILEGES;\n`);
    return ACTIONS.add_site(sys, { user: j.user, domain: j.domain, aliases: j.aliases });
  },

  add_site(sys, j) {
    must(isAccount(j.user), "account"); must(isDomain(j.domain), "domain");
    const aliases = (j.aliases ?? []).filter((a) => a !== j.domain);
    aliases.forEach((a) => must(isDomain(a), "domain"));
    const root = docroot(j.user, j.domain);
    if (!sys.exists(root)) {
      // As the customer (see asUser); nginx can read it through the default ACL on sites/.
      asUser(sys, j.user, ["mkdir", "-p", root]);
      asUser(sys, j.user, ["tee", `${root}/index.html`], welcomePage(j.domain));
    }
    const all = readSites(sys, j.user), had = all.find((s) => s.domain === j.domain);
    const sites = all.filter((s) => s.domain !== j.domain).concat([{ ...had, domain: j.domain, aliases }]);
    sys.write(sitesFile(j.user), JSON.stringify(sites), 0o600);
    writeWeb(sys, j.user, sites, false);
    return { sites: sites.map((s) => s.domain) };
  },

  remove_site(sys, j) {
    must(isAccount(j.user), "account"); must(isDomain(j.domain), "domain");
    const gone = readSites(sys, j.user).find((s) => s.domain === j.domain);
    const sites = readSites(sys, j.user).filter((s) => s.domain !== j.domain);
    sys.write(sitesFile(j.user), JSON.stringify(sites), 0o600);
    writeWeb(sys, j.user, sites, false);
    if (gone?.proxy != null) stopApp(sys, j.user, gone.proxy); // files are kept (the customer can download them) until the account is deleted
    return { sites: sites.map((s) => s.domain) };
  },

  // Unpaid or abuse: websites answer 503, PHP stops, SFTP login is locked. Nothing is deleted.
  suspend(sys, j) {
    must(isAccount(j.user), "account");
    writeWeb(sys, j.user, readSites(sys, j.user), true);
    sys.run("systemctl", ["disable", "--now", `php-fpm@${j.user}.service`]);
    for (const port of appPorts(sys, j.user)) sys.run("systemctl", ["disable", "--now", `${appUnit(j.user, port)}.service`]);
    sys.run("usermod", ["--lock", j.user]);
    return { suspended: true };
  },
  unsuspend(sys, j) {
    must(isAccount(j.user), "account");
    sys.run("usermod", ["--unlock", j.user]);
    sys.run("systemctl", ["enable", "--now", `php-fpm@${j.user}.service`]);
    for (const port of appPorts(sys, j.user)) sys.run("systemctl", ["enable", "--now", `${appUnit(j.user, port)}.service`]);
    writeWeb(sys, j.user, readSites(sys, j.user), false);
    return { suspended: false };
  },

  set_sftp_password(sys, j) {
    must(isAccount(j.user), "account"); must(isPassword(j.sftpPassword), "password");
    sys.run("chpasswd", [], `${j.user}:${j.sftpPassword}\n`);
    return { ok: true };
  },

  // New password for the account's database user (shown to the customer once).
  set_db_password(sys, j) {
    must(isAccount(j.user), "account"); must(isPassword(j.dbPassword), "password");
    sys.run("mysql", ["--batch"], `ALTER USER '${j.user}'@'localhost' IDENTIFIED BY '${j.dbPassword}';
FLUSH PRIVILEGES;
`);
    return { ok: true };
  },

  create_db(sys, j) {
    must(isAccount(j.user), "account"); must(isDbName(j.name), "database name");
    const db = `${j.user}_${j.name}`;
    sys.run("mysql", ["--batch"], `CREATE DATABASE IF NOT EXISTS \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;\n`);
    return { database: db };
  },

  // Plan change: new PHP limits.
  set_limits(sys, j) {
    must(isAccount(j.user), "account");
    const L = limitsFor(j.plan ?? {});
    sys.write(paths(j.user).pool, phpPool(j.user, L));
    sys.write(paths(j.user).unitDrop, unitLimits(L));
    sys.run("systemctl", ["daemon-reload"]);
    sys.run("systemctl", ["try-restart", `php-fpm@${j.user}.service`]);
    for (const site of readSites(sys, j.user).filter((x) => x.proxy != null)) {
      const unit = appUnit(j.user, site.proxy);
      if (!sys.exists(appFiles(unit).unit)) continue;
      sys.write(appFiles(unit).unit, appUnitText(j.user, { domain: site.domain, port: site.proxy }, L));
      sys.run("systemctl", ["daemon-reload"]);
      sys.run("systemctl", ["try-restart", `${unit}.service`]);
    }
    return { limits: L };
  },

  // Daily: disk used in MB (ext4 here has no quotas) and traffic since the last check (each site's access log is
  // counted, kept as <log>.1 for the customer, and nginx starts a fresh one). Also re-applies the logs/ lock-down.
  usage(sys, j) {
    must(isAccount(j.user), "account");
    const p = paths(j.user);
    secureLogs(sys, j.user);
    // Older accounts pick up newer site settings (e.g. the login limits); only active accounts get here.
    const sites = readSites(sys, j.user);
    if (sites.length && sys.exists(p.nginx) && sys.read(p.nginx) !== nginxSites(j.user, sites)) writeWeb(sys, j.user, sites, false);
    const out = sys.run("du", ["-sm", p.home]);
    let bytes = 0, requests = 0, rotated = false;
    for (const s of readSites(sys, j.user)) {
      const log = `${p.logs}/${s.domain}.access.log`;
      if (!sys.exists(log)) continue;
      const t = countTraffic(sys.read(log));
      bytes += t.bytes; requests += t.requests;
      sys.run("mv", ["-f", log, `${log}.1`]); rotated = true;
    }
    if (rotated) sys.run("nginx", ["-s", "reopen"]);
    return { diskMb: Number(String(out).split(/\s/)[0]) || 0, trafficMb: Math.round((bytes / 1048576) * 10) / 10, requests };
  },

  // The end of a log for the customer's panel: a site's visits or errors, or the account's PHP errors.
  tail_log(sys, j) {
    must(isAccount(j.user), "account"); must(["access", "error", "php", "app"].includes(j.log), "log");
    const p = paths(j.user);
    if (j.log === "app") {
      must(isDomain(j.domain), "domain");
      const site = readSites(sys, j.user).find((s) => s.domain === j.domain);
      if (!isAppPort(site?.proxy)) return { lines: [] };
      const n = Math.max(10, Math.min(500, Number.isInteger(j.lines) ? j.lines : 200));
      return { lines: journal(sys, appUnit(j.user, site.proxy), n).split("\n").filter(Boolean).map((l) => l.slice(0, 2000)) };
    }
    secureLogs(sys, j.user); // root reads here: no planted symlinks, even on an account not yet fixed by the daily check
    let file = `${p.logs}/php-error.log`;
    if (j.log !== "php") {
      must(isDomain(j.domain), "domain");
      if (!readSites(sys, j.user).some((s) => s.domain === j.domain)) throw new Error("that website isn't on this account");
      file = `${p.logs}/${j.domain}.${j.log}.log`;
    }
    if (!sys.exists(file)) return { lines: [] };
    const lines = Math.max(10, Math.min(500, Number.isInteger(j.lines) ? j.lines : 200));
    return { lines: sys.run("tail", ["-n", String(lines), "--", file]).split("\n").filter(Boolean).map((l) => l.slice(0, 2000)) };
  },

  // Full backup: every site's files + a dump of every database, as one archive outside the account. Old ones pruned.
  backup(sys, j) {
    must(isAccount(j.user), "account"); must(isStamp(j.stamp), "time"); must(BACKUP_KINDS.includes(j.kind), "backup kind");
    const p = paths(j.user), dir = backupDir(j.user), file = `${j.stamp}-${j.kind}.tar.gz`;
    const work = `${BACKUP_ROOT}/.work-${j.user}-${j.stamp}-${j.kind}`;
    sys.run("install", ["-d", "-m", "711", "-o", "root", "-g", "root", BACKUP_ROOT]);
    sys.run("install", ["-d", "-m", "750", "-o", "root", "-g", "royalman", dir]); // the API (group royalman) serves downloads
    sys.remove(work); sys.mkdir(`${work}/databases`, 0o700);
    try {
      const dbs = accountDbs(sys, j.user);
      for (const db of dbs) sys.run("mysqldump", ["--single-transaction", "--quick", "--skip-lock-tables", "--no-tablespaces", `--result-file=${work}/databases/${db}.sql`, db], undefined, { timeout: LONG });
      // tar stores symlinks as symlinks (never follows them). Exit 1 = a file changed while being read: still a backup.
      try { sys.run("tar", ["-czf", `${work}/out.tar.gz`, "--one-file-system", "-C", p.home, "sites", "-C", work, "databases"], undefined, { timeout: LONG }); }
      catch (e) { if (e.status !== 1 || !sys.exists(`${work}/out.tar.gz`)) throw e; }
      sys.run("install", ["-m", "640", "-o", "root", "-g", "royalman", `${work}/out.tar.gz`, `${dir}/${file}`]);
      const size = Number(sys.run("stat", ["-c", "%s", `${dir}/${file}`]).trim()) || 0;
      return { file, sizeMb: Math.round((size / 1048576) * 10) / 10, databases: dbs, removed: prune(sys, j.user, j.keep) };
    } finally { sys.remove(work); }
  },

  // Put a backup back: the files (the sites/ folder is replaced, as the customer), the databases, or both.
  // A "safety" backup of how things are now is taken first, so a restore can itself be undone.
  restore(sys, j) {
    must(isAccount(j.user), "account"); must(isBackupFile(j.file), "backup"); must(isStamp(j.stamp), "time");
    must(["files", "databases", "all"].includes(j.what), "what to restore");
    const p = paths(j.user), src = `${backupDir(j.user)}/${j.file}`;
    if (!sys.exists(src)) throw new Error("backup not found");
    const safety = ACTIONS.backup(sys, { user: j.user, stamp: j.stamp, kind: "safety", keep: { ...j.keep, safety: 2 } });
    const work = `${BACKUP_ROOT}/.restore-${j.user}-${j.stamp}`;
    sys.remove(work); sys.run("install", ["-d", "-m", "711", "-o", "root", "-g", "root", work]);
    let databases = [];
    try {
      if (j.what !== "databases") {
        // The customer's own copy (only they can read it), unpacked by the customer into their own folder.
        sys.run("install", ["-m", "400", "-o", j.user, "-g", "root", src, `${work}/backup.tar.gz`]);
        asUser(sys, j.user, ["find", p.sites, "-mindepth", "1", "-delete"], undefined, { timeout: LONG });
        asUser(sys, j.user, ["tar", "-xzf", `${work}/backup.tar.gz`, "-C", p.home, "--no-same-owner", "--no-same-permissions", "sites"], undefined, { timeout: LONG });
      }
      if (j.what !== "files") {
        sys.mkdir(`${work}/db`, 0o700);
        sys.run("tar", ["-xzf", src, "-C", `${work}/db`, "databases"], undefined, { timeout: LONG });
        databases = sys.run("find", [`${work}/db/databases`, "-maxdepth", "1", "-type", "f", "-name", "*.sql", "-printf", "%f\n"]).split("\n")
          .map((f) => f.replace(/\.sql$/, "")).filter((d) => d.startsWith(`${j.user}_`) && /^[a-z0-9_]+$/.test(d));
        for (const db of databases) {
          sys.run("mysql", ["--batch"], `CREATE DATABASE IF NOT EXISTS \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;\n`);
          sys.run("mysql", ["--batch", db], sys.read(`${work}/db/databases/${db}.sql`), { timeout: LONG });
        }
      }
    } finally { sys.remove(work); }
    return { restored: j.what, safety: safety.file, safetyMb: safety.sizeMb, safetyDatabases: safety.databases, removed: safety.removed, databases };
  },

  // One-click WordPress into an empty site: its own database and database user, then wp-cli (as the customer)
  // downloads WordPress (checksums verified), writes wp-config.php and creates the admin. Passwords go in on stdin.
  install_wordpress(sys, j) {
    must(isAccount(j.user), "account"); must(isDomain(j.domain), "domain"); must(isDbName(j.dbName), "database name");
    must(isPassword(j.dbPassword), "password"); must(isPassword(j.adminPassword), "password");
    must(isWpUser(j.adminUser), "admin user name"); must(isEmail(j.adminEmail), "email"); must(isWpTitle(j.title), "site title");
    if (!readSites(sys, j.user).some((s) => s.domain === j.domain)) throw new Error("that website isn't on this account");
    const root = docroot(j.user, j.domain);
    const present = asUser(sys, j.user, ["find", root, "-mindepth", "1", "-maxdepth", "1", "-printf", "%f\n"]).split("\n").filter(Boolean);
    const onlyWelcome = present.every((f) => f === "index.html") && (!present.length || asUser(sys, j.user, ["cat", `${root}/index.html`]) === welcomePage(j.domain));
    if (!onlyWelcome) throw new Error("the website folder isn't empty — delete its files first (or use another website)");
    ensureWpCli(sys);
    const db = `${j.user}_${j.dbName}`;
    sys.run("mysql", ["--batch"], `CREATE DATABASE IF NOT EXISTS \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '${db}'@'localhost' IDENTIFIED BY '${j.dbPassword}';
ALTER USER '${db}'@'localhost' IDENTIFIED BY '${j.dbPassword}';
GRANT ALL PRIVILEGES ON \`${db}\`.* TO '${db}'@'localhost';
FLUSH PRIVILEGES;
`);
    asUser(sys, j.user, ["rm", "-f", `${root}/index.html`]);
    wp(sys, j.user, ["core", "download", `--path=${root}`, "--locale=en_US", "--quiet"]);
    wp(sys, j.user, ["config", "create", `--path=${root}`, `--dbname=${db}`, `--dbuser=${db}`, "--dbhost=localhost", "--prompt=dbpass", "--quiet"], `${j.dbPassword}\n`);
    wp(sys, j.user, ["core", "install", `--path=${root}`, `--url=https://${j.domain}`, `--title=${j.title}`, `--admin_user=${j.adminUser}`, `--admin_email=${j.adminEmail}`, "--skip-email", "--prompt=admin_password", "--quiet"], `${j.adminPassword}\n`);
    asUser(sys, j.user, ["chmod", "640", `${root}/wp-config.php`]);
    return { url: `https://${j.domain}`, adminUrl: `https://${j.domain}/wp-admin/`, database: db };
  },

  // Deploy from GitHub (docs/HOSTING.md). As the customer, next to the site: a shallow clone, then the install and
  // build in a sandbox (systemd-run: the customer's user, capped memory/CPU/time, no new privileges, system files
  // read-only). The result is kept as a release (.releases/<stamp>-<sha>, the newest few, for rollback) and made live:
  // a static site is copied into public_html in one move; an app (Node/Python) runs as its own service behind nginx.
  // A private repo's token goes to git through a file the customer's user writes from stdin, removed straight after.
  // j.preview: a branch's preview link instead (static only), at its own address, nothing else touched.
  git_deploy(sys, j) {
    must(isAccount(j.user), "account"); must(isDomain(j.domain), "domain"); must(isGitRepo(j.repo), "repository");
    must(isGitBranch(j.branch), "branch"); must(isGitDir(j.dir ?? ""), "folder"); if (j.token != null) must(isGitToken(j.token), "token");
    must(GIT_MODES.includes(j.mode ?? "auto"), "mode"); for (const c of ["install", "build", "start"]) must(isCmd(j[c] ?? ""), `${c} command`);
    must(isEnv(j.env ?? {}), "settings"); must(isStamp(j.stamp), "time"); must(j.images == null || typeof j.images === "boolean", "images"); must(j.port == null || isAppPort(j.port), "port");
    must(j.live == null || isRelease(j.live), "release");
    must(j.liveSettings == null || (RUNTIMES.includes(j.liveSettings.runtime) && isCmd(j.liveSettings.start ?? "")), "live settings");
    if (j.preview) { must(isPreviewSlug(j.preview.slug), "preview"); must(isDomain(j.preview.host), "preview address"); }
    const site = readSites(sys, j.user).find((s) => s.domain === j.domain);
    if (!site) throw new Error("that website isn't on this account");
    const p = paths(j.user), base = siteDir(j.user, j.domain);
    const work = `${base}/.deploy`, cred = `${p.tmp}/.git-deploy-credentials`;
    const me = (args, input, opts) => asUser(sys, j.user, args, input, opts);
    const git = (args, opts) => me(["env", `HOME=${p.tmp}`, "GIT_TERMINAL_PROMPT=0", "GIT_LFS_SKIP_SMUDGE=1", "git", ...args], undefined, opts);
    const log = [];
    const say = (line) => log.push(`▸ ${line}`);
    try {
      me(["rm", "-rf", "--", work]);
      say(`Cloning ${j.repo} (${j.branch})`);
      try {
        if (j.token) { me(["tee", cred], `https://x-access-token:${j.token}@github.com\n`); me(["chmod", "600", cred]); }
        git([...(j.token ? ["-c", `credential.helper=store --file=${cred}`] : []), "clone", "--depth", "1", "--single-branch", "--no-tags", "--branch", j.branch, "--", `https://github.com/${j.repo}.git`, work], { timeout: LONG });
      } catch (e) {
        const msg = String(e.stderr?.toString() || e.message);
        if (/could not read Username|Authentication failed|not found|403/i.test(msg)) throw new Error(`GitHub refused access to ${j.repo} — check the name, or add a read-only token for a private repo`);
        if (/Remote branch .* not found/i.test(msg)) throw new Error(`there's no branch "${j.branch}" in ${j.repo}`);
        throw e;
      } finally { if (j.token) me(["rm", "-f", "--", cred]); }
      const sha = git(["-C", work, "rev-parse", "HEAD"]).trim();
      const message = git(["-C", work, "log", "-1", "--format=%s"]).trim().slice(0, 200);
      say(`Commit ${sha.slice(0, 7)}: ${message}`);
      me(["rm", "-rf", "--", `${work}/.git`]);
      const cloneMb = duMb(me, work);
      if (cloneMb > GIT_MAX_MB) throw new Error(`the repository is ${cloneMb} MB — the limit for a deploy is ${GIT_MAX_MB} MB`);

      // What to run: detected from the files, the panel's settings win.
      const files = new Set(me(["find", work, "-mindepth", "1", "-maxdepth", "1", "-printf", "%f\n"]).split("\n").filter(Boolean));
      const text = (name) => (files.has(name) ? me(["head", "-c", "1048576", "--", `${work}/${name}`]) : null);
      let pkg = null;
      if (files.has("package.json")) { try { pkg = JSON.parse(text("package.json")); } catch { throw new Error("package.json isn't valid JSON — fix it and push again"); } }
      const nextConfig = ["next.config.js", "next.config.mjs", "next.config.ts", "next.config.cjs"].map(text).filter(Boolean).join("\n");
      const found = detect(files, pkg, { procfile: text("Procfile"), nextConfig, requirements: text("requirements.txt") });
      const run = plan(found, { mode: j.mode ?? "auto", install: j.install, build: j.build, start: j.start, dir: j.dir });
      say(`Detected ${found.framework}${run.runtime === "static" ? "" : ` — runs as a ${run.runtime === "python" ? "Python" : "Node.js"} app`}`);
      if (j.preview && run.runtime !== "static") throw new Error("preview links are for websites that build to static files — this one runs as an app, so it has no preview");
      if (run.runtime !== "static" && !run.start) throw new Error("we couldn't tell how to start your app — enter a start command in the settings (e.g. npm start)");
      if (run.runtime !== "static" && j.port == null) throw new Error("this website has no app port yet — try again");

      if (run.install || run.build) {
        const steps = [run.install, run.build].filter(Boolean);
        say(steps.map((c) => `$ ${c}`).join("  →  "));
        log.push(sandboxBuild(sys, j.user, work, steps.map((c) => `printf '%s\\n' ${shq(`$ ${c}`)} && ${c}`).join(" && "), j.env ?? {}));
      }

      // The folder that goes live.
      let src = work, spa = false;
      if (run.runtime === "static" && run.out !== "") {
        const isDir = (d) => { let real = ""; try { real = me(["realpath", "-e", "--", d]).trim(); } catch { /* missing */ } return real === d && me(["find", d, "-maxdepth", "0", "-type", "d", "-printf", "ok"]) === "ok"; };
        if (run.out) {
          src = `${work}/${run.out}`;
          if (!isDir(src)) throw new Error(run.build ? `the build finished, but there's no folder "${run.out}" — check the Folder setting` : `there's no folder "${run.out}" in ${j.repo} (${j.branch})`);
        } else {
          const guess = OUTPUT_GUESSES.find((g) => isDir(`${work}/${g}`) && me(["find", `${work}/${g}`, "-maxdepth", "1", "-name", "index.html", "-type", "f", "-printf", "y"]) === "y");
          const deep = guess ? null : me(["find", work, "-mindepth", "2", "-maxdepth", "4", "-path", `${work}/node_modules`, "-prune", "-o", "-name", "index.html", "-type", "f", "-printf", "%h\n"]).split("\n").filter((d) => d && d.startsWith(`${work}/dist`)).sort((a, b) => a.length - b.length)[0];
          if (!guess && !deep) throw new Error("the build finished, but we couldn't find the folder with your website's index.html — enter it in the Folder setting (e.g. dist), or if this is an app, choose \"An app that runs\" in Build settings");
          src = guess ? `${work}/${guess}` : deep;
          if (!isDir(src)) throw new Error("the build's output folder isn't a plain folder");
        }
        spa = !!run.build;
        say(`Publishing the folder ${src.slice(work.length + 1)}`);
      }
      if (run.runtime === "static" && j.images !== false) log.push(shrinkImages(sys, j.user, src).line);
      const sizeMb = duMb(me, src);
      if (sizeMb > RELEASE_MAX_MB) throw new Error(`the built website is ${sizeMb} MB — the limit is ${RELEASE_MAX_MB} MB`);

      if (j.preview) {
        const dest = previewDir(j.user, j.domain, j.preview.slug);
        me(["mkdir", "-p", "--", path.posix.dirname(dest)]);
        me(["rm", "-rf", "--", `${dest}.old`]);
        me(["mv", "-T", "--", src, `${dest}.new`]);
        try { me(["mv", "-T", "--", dest, `${dest}.old`]); } catch { /* first preview */ }
        me(["mv", "-T", "--", `${dest}.new`, dest]);
        me(["rm", "-rf", "--", `${dest}.old`]);
        const sites = readSites(sys, j.user).map((s) => (s.domain === j.domain ? { ...s, previews: [...(s.previews ?? []).filter((v) => v.slug !== j.preview.slug), { slug: j.preview.slug, host: j.preview.host }] } : s));
        sys.write(sitesFile(j.user), JSON.stringify(sites), 0o600);
        writeWeb(sys, j.user, sites, false);
        say(`Preview ready at https://${j.preview.host} (${sizeMb} MB)`);
        return { sha, message, sizeMb, runtime: "static", framework: found.framework, spa, log: trimLog(log.join("\n"), [j.token]) };
      }

      const release = `${j.stamp}-${sha.slice(0, 7)}`;
      const rel = `${releasesDir(j.user, j.domain)}/${release}`;
      me(["mkdir", "-p", "--", releasesDir(j.user, j.domain)]);
      me(["rm", "-rf", "--", rel]);
      me(["mv", "-T", "--", src, rel]);
      const settings = { runtime: run.runtime, start: run.start, spa, port: j.port, env: j.env ?? {}, plan: j.plan };
      try { log.push(...activate(sys, j.user, j.domain, release, settings)); }
      catch (e) {
        // A new app version that doesn't start: the one before it keeps running.
        if (run.runtime !== "static" && j.live && j.live !== release && j.liveSettings) {
          try { activate(sys, j.user, j.domain, j.live, { ...j.liveSettings, port: j.port, env: j.env ?? {}, plan: j.plan }); say(`Kept the previous version (${j.live}) running`); } catch { /* reported below */ }
        }
        throw e;
      }
      say(`Live (${sizeMb} MB)`);
      return { sha, message, sizeMb, release, runtime: run.runtime, framework: found.framework, spa, start: run.start, removed: pruneReleases(sys, j.user, j.domain, [release, j.live].filter(Boolean)), log: trimLog(log.join("\n"), [j.token]) };
    } catch (e) {
      const err = String(e.stderr?.toString() || e.message).trim();
      throw Object.assign(new Error(err.split("\n").filter(Boolean).at(-1)?.slice(0, 300) || "deploy failed"), { log: trimLog(`${log.join("\n")}\n${e.log ? `${e.log}\n` : ""}✖ ${err}`, [j.token]) });
    } finally { me(["rm", "-rf", "--", work]); }
  },

  // One-click rollback: a kept release goes live again (an app restarts on it).
  git_activate(sys, j) {
    must(isAccount(j.user), "account"); must(isDomain(j.domain), "domain"); must(isRelease(j.release), "release");
    must(RUNTIMES.includes(j.runtime), "runtime"); must(isCmd(j.start ?? ""), "start command"); must(isEnv(j.env ?? {}), "settings");
    must(j.port == null || isAppPort(j.port), "port");
    if (!readSites(sys, j.user).some((s) => s.domain === j.domain)) throw new Error("that website isn't on this account");
    const rel = `${releasesDir(j.user, j.domain)}/${j.release}`;
    if (asUser(sys, j.user, ["find", rel, "-maxdepth", "0", "-type", "d", "-printf", "ok"]) !== "ok") throw new Error("that version is no longer kept on the server");
    try {
      const log = activate(sys, j.user, j.domain, j.release, { runtime: j.runtime, start: j.start, spa: !!j.spa, port: j.port, env: j.env ?? {}, plan: j.plan });
      return { release: j.release, log: log.join("\n") };
    } catch (e) {
      // An app version that won't start again: the one that was live goes back.
      if (j.runtime !== "static" && isRelease(j.live) && j.live !== j.release && j.liveSettings && RUNTIMES.includes(j.liveSettings.runtime) && isCmd(j.liveSettings.start ?? "")) {
        try { activate(sys, j.user, j.domain, j.live, { ...j.liveSettings, port: j.port, env: j.env ?? {}, plan: j.plan }); e.log = `${e.log ?? ""}\n▸ Kept the version that was live (${j.live})`; } catch { /* reported below */ }
      }
      throw e;
    }
  },

  // Global CDN on (a cache time in seconds) or off (null) for one site: nginx marks its plain pages for Cloudflare.
  set_site_cdn(sys, j) {
    must(isAccount(j.user), "account"); must(isDomain(j.domain), "domain"); must(j.ttl === null || CDN_TTLS.includes(j.ttl), "cache time");
    const all = readSites(sys, j.user);
    if (!all.some((s) => s.domain === j.domain)) throw new Error("that website isn't on this account");
    const sites = all.map((s) => { if (s.domain !== j.domain) return s; const { cdn, ...rest } = s; return j.ttl === null ? rest : { ...rest, cdn: j.ttl }; });
    sys.write(sitesFile(j.user), JSON.stringify(sites), 0o600);
    writeWeb(sys, j.user, sites, false);
    return { cdn: j.ttl };
  },

  // "Shrink images" for a website uploaded by SFTP: its public_html, as the customer, in the sandbox.
  shrink_images(sys, j) {
    must(isAccount(j.user), "account"); must(isDomain(j.domain), "domain");
    if (!readSites(sys, j.user).some((s) => s.domain === j.domain)) throw new Error("that website isn't on this account");
    const r = shrinkImages(sys, j.user, docroot(j.user, j.domain));
    return { before: r.before, after: r.after, log: r.line };
  },

  // From WhatsApp "restart": the account's PHP and every app it runs.
  restart_apps(sys, j) {
    must(isAccount(j.user), "account");
    const restarted = [];
    sys.run("systemctl", ["try-restart", `php-fpm@${j.user}.service`]); restarted.push("PHP");
    for (const site of readSites(sys, j.user).filter((s) => isAppPort(s.proxy))) {
      const unit = appUnit(j.user, site.proxy);
      try { sys.run("systemctl", ["reset-failed", `${unit}.service`]); } catch { /* fine */ }
      sys.run("systemctl", ["restart", `${unit}.service`]); restarted.push(site.domain);
    }
    return { restarted };
  },

  // SSL certificate (lib/ssl-orders.js): the certificate authority's proof file, put in the website as the customer.
  place_dcv_file(sys, j) {
    must(isAccount(j.user), "account"); must(isDomain(j.domain), "domain");
    must(typeof j.path === "string" && /^\/\.well-known\/pki-validation\/[A-Za-z0-9._-]{1,100}$/.test(j.path) && !j.path.includes(".."), "file");
    must(typeof j.content === "string" && j.content.length > 0 && j.content.length <= 4000 && !j.content.includes(String.fromCharCode(0)), "content");
    const site = readSites(sys, j.user).find((s) => s.domain === j.domain || (s.aliases ?? []).includes(j.domain) || s.domain === `www.${j.domain}`);
    if (!site) throw new Error("that website isn't on this account");
    const root = docroot(j.user, site.domain), dir = `${root}/.well-known/pki-validation`;
    asUser(sys, j.user, ["mkdir", "-p", "--", dir]);
    asUser(sys, j.user, ["tee", `${root}${j.path}`], j.content);
    return { placed: j.path };
  },

  // ---- AI Website Doctor (lib/doctor): what only the server can see, and the allow-listed repairs ----
  // Facts for one website: server errors since the last log rotation, PHP fatal errors, its app's state and crash count,
  // files anyone could change. Read-only. Logs are locked down first (as tail_log does), so nothing planted is read.
  doctor_inspect(sys, j) {
    must(isAccount(j.user), "account"); must(isDomain(j.domain), "domain");
    const site = readSites(sys, j.user).find((s) => s.domain === j.domain);
    if (!site) throw new Error("that website isn't on this account");
    const p = paths(j.user);
    secureLogs(sys, j.user);
    const access = `${p.logs}/${j.domain}.access.log`, errLog = `${p.logs}/${j.domain}.error.log`, php = `${p.logs}/php-error.log`;
    const errors5xx = sys.exists(access) ? (String(sys.read(access)).match(/" 5\d\d /g) ?? []).length : 0;
    const phpTail = sys.exists(php) ? sys.run("tail", ["-n", "300", "--", php]) : "";
    const phpLines = phpTail.split("\n").filter((l) => /PHP (Fatal|Parse) error/.test(l));
    const errTail = sys.exists(errLog) ? sys.run("tail", ["-n", "100", "--", errLog]).split("\n").filter((l) => / \[(error|crit|alert|emerg)\] /.test(l)) : [];
    let app = null;
    if (isAppPort(site.proxy)) {
      const unit = appUnit(j.user, site.proxy);
      const show = sys.run("systemctl", ["show", `${unit}.service`, "-p", "ActiveState", "-p", "NRestarts"]);
      app = { active: /ActiveState=active/.test(show), restarts: Number(/NRestarts=(\d+)/.exec(show)?.[1] ?? 0), lastLines: journal(sys, unit, 8).split("\n").filter(Boolean).map((l) => l.slice(0, 300)) };
    }
    const ww = asUser(sys, j.user, ["find", siteDir(j.user, j.domain), "-xdev", "-perm", "-0002", "!", "-type", "l", "-printf", "x"], undefined, { timeout: LONG });
    const diskMb = Number(String(sys.run("du", ["-sm", p.home])).split(/\s/)[0]) || 0;
    return { errors5xx, phpFatal: phpLines.length, errorSamples: [...phpLines.slice(-3), ...errTail.slice(-3)].map((l) => l.slice(0, 300)), app, worldWritable: ww.length, diskMb };
  },

  // Site options the Doctor can switch (and switch back): security headers, blocking private files by name.
  doctor_site_option(sys, j) {
    must(isAccount(j.user), "account"); must(isDomain(j.domain), "domain");
    must(["headers", "blockSensitive"].includes(j.option), "option"); must(typeof j.on === "boolean", "value");
    const all = readSites(sys, j.user);
    if (!all.some((s) => s.domain === j.domain)) throw new Error("that website isn't on this account");
    const sites = all.map((s) => { if (s.domain !== j.domain) return s; const { [j.option]: _, ...rest } = s; return j.on ? { ...rest, [j.option]: true } : rest; });
    sys.write(sitesFile(j.user), JSON.stringify(sites), 0o600);
    writeWeb(sys, j.user, sites, false);
    return { [j.option]: j.on };
  },

  // robots.txt / sitemap.xml made by the Doctor — never over an existing file; removable again (only if unchanged).
  doctor_write_file(sys, j) {
    must(isAccount(j.user), "account"); must(isDomain(j.domain), "domain"); must(["robots.txt", "sitemap.xml"].includes(j.name), "file");
    must(typeof j.content === "string" && j.content.length > 0 && j.content.length <= 500_000 && !j.content.includes(String.fromCharCode(0)), "content");
    if (!readSites(sys, j.user).some((s) => s.domain === j.domain)) throw new Error("that website isn't on this account");
    const file = `${docroot(j.user, j.domain)}/${j.name}`;
    if (existsAs(sys, j.user, file)) throw new Error(`${j.name} already exists — the Doctor never replaces your files`);
    asUser(sys, j.user, ["tee", file], j.content);
    return { written: j.name };
  },
  doctor_remove_file(sys, j) {
    must(isAccount(j.user), "account"); must(isDomain(j.domain), "domain"); must(["robots.txt", "sitemap.xml"].includes(j.name), "file");
    must(typeof j.content === "string", "content");
    const file = `${docroot(j.user, j.domain)}/${j.name}`;
    let now = null; try { now = asUser(sys, j.user, ["cat", "--", file]); } catch { return { removed: false }; }
    if (now !== j.content) throw new Error(`${j.name} was changed since the Doctor made it, so it's left as it is`);
    asUser(sys, j.user, ["rm", "-f", "--", file]);
    return { removed: true };
  },

  // Files and folders anyone on the server could change (777) lose that write bit — as the customer, inside their site.
  doctor_fix_perms(sys, j) {
    must(isAccount(j.user), "account"); must(isDomain(j.domain), "domain");
    if (!readSites(sys, j.user).some((s) => s.domain === j.domain)) throw new Error("that website isn't on this account");
    const dir = siteDir(j.user, j.domain);
    const list = asUser(sys, j.user, ["find", dir, "-xdev", "-perm", "-0002", "!", "-type", "l", "-printf", "%P\n"], undefined, { timeout: LONG }).split("\n").filter(Boolean);
    if (list.length) asUser(sys, j.user, ["find", dir, "-xdev", "-perm", "-0002", "!", "-type", "l", "-exec", "chmod", "o-w", "{}", "+"], undefined, { timeout: LONG });
    return { fixed: list.length, files: list.slice(0, 200) };
  },

  // A new free address for a website (e.g. h-hbh86cv.royalmancloud.com → ewah.royalmancloud.com). The website's folder
  // moves to the new name (as the customer); the old name stays as a second address, so no link anywhere breaks.
  rename_site(sys, j) {
    must(isAccount(j.user), "account"); must(isDomain(j.from), "domain"); must(isDomain(j.to), "domain"); must(j.from !== j.to, "new name");
    const all = readSites(sys, j.user);
    const site = all.find((s) => s.domain === j.from);
    if (!site) throw new Error("that website isn't on this account");
    if (all.some((s) => s.domain === j.to || (s.aliases ?? []).includes(j.to))) throw new Error("that address is already used by this account");
    const oldDir = siteDir(j.user, j.from), newDir = siteDir(j.user, j.to);
    if (existsAs(sys, j.user, newDir)) throw new Error("a folder with the new name already exists");
    asUser(sys, j.user, ["mv", "-T", "--", oldDir, newDir]);
    const renamed = { ...site, domain: j.to, aliases: [...new Set([...(site.aliases ?? []).filter((a) => a !== j.to), j.from])] };
    const sites = all.map((s) => (s.domain === j.from ? renamed : s));
    try {
      sys.write(sitesFile(j.user), JSON.stringify(sites), 0o600);
      writeWeb(sys, j.user, sites, false);
    } catch (e) {
      asUser(sys, j.user, ["mv", "-T", "--", newDir, oldDir]);
      sys.write(sitesFile(j.user), JSON.stringify(all), 0o600);
      throw e;
    }
    // An app runs from the website's folder: its settings point at the new path, and it restarts there.
    if (isAppPort(site.proxy)) {
      const unit = appUnit(j.user, site.proxy), f = appFiles(unit);
      if (sys.exists(f.env)) {
        sys.write(f.env, sys.read(f.env).split(`${oldDir}/`).join(`${newDir}/`), 0o600);
        sys.run("systemctl", ["try-restart", `${unit}.service`]);
      }
    }
    return { domain: j.to, aliases: renamed.aliases };
  },

  // A branch that is gone: its preview link goes too.
  preview_remove(sys, j) {
    must(isAccount(j.user), "account"); must(isDomain(j.domain), "domain"); must(isPreviewSlug(j.slug), "preview");
    const sites = readSites(sys, j.user).map((s) => (s.domain === j.domain ? { ...s, previews: (s.previews ?? []).filter((v) => v.slug !== j.slug) } : s));
    sys.write(sitesFile(j.user), JSON.stringify(sites), 0o600);
    writeWeb(sys, j.user, sites, false); // nginx stops serving it first, then its files go
    asUser(sys, j.user, ["rm", "-rf", "--", previewDir(j.user, j.domain, j.slug)]);
    return { removed: j.slug };
  },

  // Final: everything goes (the API only asks for this after the grace period, with a backup kept elsewhere).
  delete_account(sys, j) {
    must(isAccount(j.user), "account");
    const p = paths(j.user);
    sys.run("systemctl", ["disable", "--now", `php-fpm@${j.user}.service`]);
    for (const port of appPorts(sys, j.user)) stopApp(sys, j.user, port);
    for (const f of [p.nginx, p.pool, path.dirname(p.unitDrop)]) sys.remove(f);
    sys.run("nginx", ["-t", "-q"]); sys.run("systemctl", ["reload", "nginx"]);
    sys.run("systemctl", ["daemon-reload"]);
    sys.run("mysql", ["--batch"], `DROP USER IF EXISTS '${j.user}'@'localhost';\n`);
    // WordPress installs have their own database user, named after their database.
    const dbUsers = sys.run("mysql", ["--batch", "--skip-column-names", "-e", `SELECT User FROM mysql.user WHERE User LIKE '${j.user}\\_%'`]).split("\n").map((s) => s.trim()).filter((s) => s.startsWith(`${j.user}_`) && /^[a-z0-9_]+$/.test(s));
    for (const u of dbUsers) sys.run("mysql", ["--batch"], `DROP USER IF EXISTS '${u}'@'localhost';\n`);
    const dbs = accountDbs(sys, j.user);
    for (const db of dbs) sys.run("mysql", ["--batch"], `DROP DATABASE IF EXISTS \`${db}\`;\n`);
    sys.run("userdel", [j.user]);
    sys.remove(p.home);
    return { deleted: true, databases: dbs };
  },

  // Admin → Variables (lib/owner-env.js): the settings file of one of the owner's own apps. Secret values stay here.
  owner_env_get(sys, j) {
    must(isOwnerApp(j.app), "app");
    const a = OWNER_APPS[j.app];
    must(sys.exists(a.file), "settings file");
    return { vars: publicVars(sys.read(a.file)), active: unitActive(sys, a.unit) };
  },

  // Changes some settings (a copy of the old file is kept, the last 5), then restarts the app if asked.
  owner_env_set(sys, j) {
    must(isOwnerApp(j.app), "app");
    const a = OWNER_APPS[j.app];
    must(sys.exists(a.file), "settings file");
    const old = sys.read(a.file);
    const { text, changed } = applyChanges(old, j.changes ?? {});
    if (changed.length) {
      const owner = String(sys.run("stat", ["-c", "%U:%G", a.file]) ?? "").trim();
      const own = (f) => { if (/^[a-z_][a-z0-9_-]*:[a-z_][a-z0-9_-]*$/.test(owner)) sys.run("chown", [owner, f]); };
      const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
      sys.write(`${a.file}.bak-vars-${stamp}`, old, 0o600); own(`${a.file}.bak-vars-${stamp}`);
      sys.write(`${a.file}.tmp-vars`, text, 0o600); own(`${a.file}.tmp-vars`);
      sys.run("chmod", ["600", `${a.file}.tmp-vars`]);
      sys.run("mv", ["-f", `${a.file}.tmp-vars`, a.file]); // all at once: the app never reads a half-written file
      const dir = path.dirname(a.file), base = path.basename(a.file);
      const copies = String(sys.run("find", [dir, "-maxdepth", "1", "-name", `${base}.bak-vars-*`]) ?? "").split("\n").filter(Boolean).sort();
      for (const f of copies.slice(0, Math.max(0, copies.length - 5))) sys.remove(f);
    }
    let restarted = false;
    if (j.restart) { sys.run("systemctl", ["restart", a.unit], undefined, { timeout: 120000 }); sys.run("sleep", ["5"]); restarted = true; }
    return { changed, restarted, active: unitActive(sys, a.unit) };
  },

  // Admin → My apps → Logs: the app's latest output. Secret values from its settings are blanked out of every line.
  owner_logs(sys, j) {
    must(isOwnerApp(j.app), "app");
    const a = OWNER_APPS[j.app];
    const n = Number.isInteger(j.lines) && j.lines > 0 && j.lines <= 2000 ? j.lines : 300;
    let text = String(sys.run("journalctl", ["-u", a.unit, "-n", String(n), "--no-pager", "-o", "short-iso"], undefined, { timeout: 30000 }) ?? "");
    const secrets = sys.exists(a.file) ? readVars(sys.read(a.file)).filter((v) => isSecretKey(v.key) && v.value.length >= 8).map((v) => v.value) : [];
    for (const s of secrets) text = text.split(s).join("••••••");
    return { lines: text.split("\n").filter((l) => l && !l.startsWith("-- ")).slice(-n) };
  },

  // Admin → My apps → Deployments: versions kept on the server, recent commits, what's live, history.
  owner_deploys(sys, j) {
    const a = deployable(j), d = a.deploy, st = readState(sys, d.state);
    const live = path.basename(String(sys.run("readlink", ["-f", d.current]) ?? "").trim());
    const releases = String(sys.run("find", [d.releases, "-mindepth", "1", "-maxdepth", "1", "-type", "d", "-printf", "%f\n"]) ?? "")
      .split("\n").filter(isReleaseName).sort().reverse().map((name) => ({ name, sha: name.slice(15), live: name === live }));
    let commits = [];
    try {
      commits = String(sys.run("git", ["--git-dir", d.repo, "log", "-12", "--format=%H%x09%ct%x09%s", d.branch]) ?? "").split("\n").filter(Boolean)
        .map((l) => { const [sha, t, ...m] = l.split("\t"); return { sha, at: new Date(Number(t) * 1000).toISOString(), message: m.join(" ").slice(0, 200) }; });
    } catch { /* no clone yet */ }
    return { releases, commits, updating: unitBusy(sys, d.unit), forced: sys.exists(d.force),
      state: { live: st.live ?? null, liveAt: st.liveAt ?? null, message: st.message ?? null, failed: st.failed ?? null, failedAt: st.failedAt ?? null,
        error: st.error ?? null, paused: !!st.paused, hold: st.hold ?? null, history: Array.isArray(st.history) ? st.history.slice(0, 20) : [] } };
  },

  // Build and install the newest commit again now (forex-deploy.mjs picks up the flag file and runs as --force).
  owner_redeploy(sys, j) {
    const d = deployable(j).deploy;
    if (unitBusy(sys, d.unit)) throw new Error("an update is being installed right now — try again in a few minutes");
    sys.write(d.force, new Date().toISOString(), 0o600);
    sys.run("systemctl", ["start", "--no-block", d.unit]);
    return { started: true };
  },

  // Switch back to a version kept on the server. If it doesn't answer within a minute, the current one comes back.
  // Auto-deploy then leaves the newest commit alone until a newer one arrives (state.hold).
  owner_rollback(sys, j) {
    const a = deployable(j), d = a.deploy;
    must(isReleaseName(j.release), "version");
    if (unitBusy(sys, d.unit)) throw new Error("an update is being installed right now — try again in a few minutes");
    const dir = `${d.releases}/${j.release}`, live = String(sys.run("readlink", ["-f", d.current]) ?? "").trim();
    if (!sys.exists(`${dir}/.next/BUILD_ID`)) throw new Error("that version isn't on the server any more");
    if (dir === live) throw new Error("that version is already live");
    // The trading-pause switches set in the app live in the working folder: take them along.
    for (const f of String(sys.run("find", [live, "-maxdepth", "1", "-name", ".trading-paused*"]) ?? "").split("\n").filter(Boolean)) sys.run("cp", ["-p", f, `${dir}/`]);
    const point = (to) => { sys.run("ln", ["-sfn", to, `${d.current}.next`]); sys.run("mv", ["-Tf", `${d.current}.next`, d.current]); };
    point(dir);
    sys.run("systemctl", ["restart", a.unit], undefined, { timeout: 120000 });
    if (!waitHealthy(sys, a.health)) {
      point(live);
      sys.run("systemctl", ["restart", a.unit], undefined, { timeout: 120000 });
      throw new Error(`that version didn't start, so the one before is running again`);
    }
    const st = readState(sys, d.state), git = (args) => { try { return String(sys.run("git", ["--git-dir", d.repo, ...args]) ?? "").trim(); } catch { return ""; } };
    const sha = git(["rev-parse", j.release.slice(15)]) || j.release.slice(15), head = git(["rev-parse", d.branch]) || null;
    const message = git(["log", "-1", "--format=%s", sha]).slice(0, 200);
    const at = new Date().toISOString();
    writeState(sys, d.state, { ...st, live: sha, liveAt: at, message, previous: st.live ?? null, hold: head && head !== sha ? head : null,
      history: [{ at, sha, message, ok: true, kind: "rollback", by: "admin" }, ...(st.history ?? [])].slice(0, 20) });
    return { live: j.release, active: unitActive(sys, a.unit) };
  },

  // Auto-deploy from GitHub on or off.
  owner_autodeploy(sys, j) {
    const d = deployable(j).deploy;
    must(typeof j.on === "boolean", "switch");
    const st = readState(sys, d.state);
    writeState(sys, d.state, { ...st, paused: !j.on });
    return { paused: !j.on };
  },

  owner_perf(sys, j) {
    const { a, db } = dbApp(j);
    const out = String(sys.run("runuser", ["-u", "postgres", "--", "psql", "-X", "-q", "-At", "-d", db.name,
      "-c", "SET default_transaction_read_only = on", "-c", PERF_SQL], undefined, { timeout: 30000 }) ?? "").trim();
    // The whole output is the one JSON value (json_agg puts line breaks between rows).
    const data = JSON.parse(out.slice(out.indexOf("{")));
    const vars = sys.exists(a.file) ? readVars(sys.read(a.file)) : [];
    const limits = Object.fromEntries(PERF_LIMITS.map((k) => [k, vars.find((v) => v.key === k)?.value ?? null]));
    return { ...data, limits, at: new Date().toISOString() };
  },

  // Admin → My apps → Database updates (scripts/linux/forex-db.mjs). Usually they run by themselves during an update;
  // this shows what's waiting: an update the server held back because it does more than add things (its version is
  // then waiting too), or ones in the live version that were never recorded.
  owner_db_status(sys, j) {
    const { a, db } = dbApp(j);
    const src = dbSource(sys, a, db);
    const p = pendingUpdates(sys, db, src.dir);
    if (!p) throw new Error("the live version has no database update list");
    return { done: p.done, total: p.total, waitingFor: src.waitingFor,
      pending: p.pending.map(({ tag, when, sql, there, safe, why }) => ({ tag, at: new Date(when).toISOString(), sql: sql.slice(0, 6000), there, safe, why })) };
  },

  // Runs them, oldest first, after a fresh backup; j.tags must be exactly the list the admin was shown. If they were
  // holding back a new version, that version is then built and installed (like Redeploy).
  owner_db_update(sys, j) {
    const { a, db } = dbApp(j);
    if (unitBusy(sys, a.deploy.unit)) throw new Error("an update is being installed right now — try again in a few minutes");
    const src = dbSource(sys, a, db);
    const p = pendingUpdates(sys, db, src.dir);
    if (!p) throw new Error("the live version has no database update list");
    if (!p.pending.length && !src.waitingFor) throw new Error("the database is already up to date");
    must(Array.isArray(j.tags) && j.tags.join() === p.pending.map((u) => u.tag).join(), "list — the waiting updates changed, reload the page");
    let applied = [], backup = null;
    if (p.pending.length) { backup = backupDb(sys, db); applied = applyUpdates(sys, db, p.pending, backup); }
    let deploying = false;
    if (src.waitingFor) {
      const st = readState(sys, a.deploy.state);
      writeState(sys, a.deploy.state, { ...st, dbWaiting: null });
      sys.write(a.deploy.force, new Date().toISOString(), 0o600);
      sys.run("systemctl", ["start", "--no-block", a.deploy.unit]);
      deploying = true;
    }
    return { applied, backup, deploying };
  },
};

// Admin → My apps → Performance: Forex AI's closed trades (journal_entries), read-only, per account (live / demo).
const PERF_SQL = `SELECT json_build_object(
 'summary', (SELECT coalesce(json_agg(s), '[]') FROM (SELECT account, count(*) AS trades, round(sum(profit)::numeric, 2) AS net,
   count(*) FILTER (WHERE profit > 0) AS wins, count(*) FILTER (WHERE profit < 0) AS losses,
   round(avg(profit) FILTER (WHERE profit > 0)::numeric, 2) AS avg_win, round(avg(profit) FILTER (WHERE profit < 0)::numeric, 2) AS avg_loss,
   round(coalesce(sum(profit) FILTER (WHERE profit > 0), 0)::numeric, 2) AS gross_win, round(coalesce(-sum(profit) FILTER (WHERE profit < 0), 0)::numeric, 2) AS gross_loss,
   min(closed_at) AS first, max(closed_at) AS last FROM journal_entries GROUP BY account) s),
 'months', (SELECT coalesce(json_agg(m ORDER BY m.account, m.month), '[]') FROM (SELECT account, to_char(date_trunc('month', closed_at AT TIME ZONE 'Africa/Lagos'), 'YYYY-MM') AS month,
   count(*) AS trades, count(*) FILTER (WHERE profit > 0) AS wins, round(sum(profit)::numeric, 2) AS net FROM journal_entries GROUP BY 1, 2) m),
 'pairs', (SELECT coalesce(json_agg(p ORDER BY p.account, p.net), '[]') FROM (SELECT account, pair, count(*) AS trades, count(*) FILTER (WHERE profit > 0) AS wins,
   round(sum(profit)::numeric, 2) AS net, round(avg(r_multiple)::numeric, 2) AS avg_r FROM journal_entries GROUP BY 1, 2) p),
 'reasons', (SELECT coalesce(json_agg(r ORDER BY r.account, r.trades DESC), '[]') FROM (SELECT account, reason, count(*) AS trades, round(sum(profit)::numeric, 2) AS net FROM journal_entries GROUP BY 1, 2) r),
 'curve', (SELECT coalesce(json_agg(c ORDER BY c.account, c.t), '[]') FROM (SELECT account, round(extract(epoch FROM closed_at) * 1000) AS t, pair, round(profit::numeric, 2) AS p,
   round(sum(profit) OVER (PARTITION BY account ORDER BY closed_at, id)::numeric, 2) AS cum FROM journal_entries) c),
 'lastTrade', (SELECT coalesce(json_object_agg(account, at), '{}') FROM (SELECT account, max(attempted_at) AS at FROM executed_trades WHERE status = 'filled' GROUP BY account) x)
)`;
const PERF_LIMITS = ["MAX_CONSECUTIVE_LOSSES", "MAX_CONCURRENT_POSITIONS", "MAX_DAILY_LOSS_PCT"];

function dbApp(j) {
  must(isOwnerApp(j.app) && OWNER_APPS[j.app].db && OWNER_APPS[j.app].deploy, "app");
  return { a: OWNER_APPS[j.app], db: OWNER_APPS[j.app].db };
}
// Where the waiting updates come from: the held-back version's (while it's still the one that wasn't installed), else the live one.
function dbSource(sys, a, db) {
  const st = readState(sys, a.deploy.state), w = st.dbWaiting;
  if (w && w.sha && w.sha === st.failed && sys.exists(`${db.waiting}/meta/_journal.json`))
    return { dir: db.waiting, waitingFor: { sha: w.sha, message: w.message ?? null, at: w.at ?? null } };
  return { dir: `${a.deploy.current}/${db.dir}`, waitingFor: null };
}

function unitActive(sys, unit) {
  try { return String(sys.run("systemctl", ["is-active", unit]) ?? "").trim() === "active"; } catch { return false; }
}
// An update is running (a oneshot is "activating" while it works).
function unitBusy(sys, unit) {
  try { return /^(activating|active|reloading)$/.test(String(sys.run("systemctl", ["is-active", unit]) ?? "").trim()); } catch { return false; }
}
function deployable(j) {
  must(isOwnerApp(j.app) && OWNER_APPS[j.app].deploy, "app");
  return OWNER_APPS[j.app];
}
function readState(sys, file) { try { return JSON.parse(sys.read(file)) ?? {}; } catch { return {}; } }
function writeState(sys, file, st) { sys.write(`${file}.tmp`, JSON.stringify(st, null, 1), 0o644); sys.run("mv", ["-f", `${file}.tmp`, file]); }
function waitHealthy(sys, url, tries = 12) {
  for (let i = 0; i < tries; i++) {
    sys.run("sleep", ["5"]);
    try { if (/^[1-4]\d\d$/.test(String(sys.run("curl", ["-s", "-o", "/dev/null", "-w", "%{http_code}", "--max-time", "8", url]) ?? "").trim())) return true; } catch { /* not up yet */ }
  }
  return false;
}

// Runs one job object. Never throws: returns { ok, result | error }.
export function runJob(sys, job) {
  try {
    const fn = Object.hasOwn(ACTIONS, job?.action) ? ACTIONS[job.action] : null;
    if (!fn) throw new Error(`unknown action ${String(job?.action).slice(0, 40)}`);
    return { ok: true, result: fn(sys, job) };
  } catch (e) {
    return { ok: false, error: String(e.stderr?.toString() || e.message).slice(0, 500), ...(e.log ? { log: String(e.log).slice(-60_000) } : {}) };
  }
}

function main() {
  const dry = process.argv.includes("--dry-run");
  const sys = dry ? { run: (c, a) => (console.log("run", c, a.join(" ")), ""), write: (f) => console.log("write", f), exists: () => false, remove: (f) => console.log("remove", f), mkdir: (d) => console.log("mkdir", d) } : realSystem();
  // Jobs in queue/, results in results/ (separate, so writing a result never re-triggers the path unit).
  const queue = path.join(JOBS_DIR, "queue"), results = path.join(JOBS_DIR, "results");
  for (const name of fs.readdirSync(queue).filter((n) => /^[0-9a-f-]{36}\.json$/.test(n)).sort()) {
    const file = path.join(queue, name);
    let job;
    try { job = JSON.parse(fs.readFileSync(file, "utf8")); } catch { job = null; }
    const out = runJob(sys, job);
    const target = path.join(results, name);
    if (!dry) { fs.writeFileSync(target, JSON.stringify({ ...out, at: new Date().toISOString() }), { mode: 0o640 }); fs.chownSync(target, fs.statSync(JOBS_DIR).uid, fs.statSync(JOBS_DIR).gid); fs.rmSync(file); }
    console.log(`${name}: ${out.ok ? "ok" : `FAILED ${out.error}`}`);
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
