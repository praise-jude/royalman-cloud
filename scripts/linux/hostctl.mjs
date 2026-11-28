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
import { BACKUP_KINDS, BACKUP_ROOT, GIT_MAX_MB, NGINX_LIMITS, backupDir, docroot, isAccount, isGitBranch, isGitDir, isGitRepo, isGitToken, isBackupFile, isDbName, isDomain, isEmail, isStamp, isWpTitle, isWpUser, limitsFor, nginxSites, paths, phpPool, unitLimits, welcomePage } from "../../dashboard/api/src/lib/hosting-config.js";

export const JOBS_DIR = process.env.HOSTCTL_JOBS_DIR || "/var/lib/royalman/host-jobs";
const isPassword = (p) => typeof p === "string" && /^[A-Za-z0-9]{20,64}$/.test(p);
const must = (ok, what) => { if (!ok) throw new Error(`invalid ${what}`); };
const LONG = 30 * 60_000; // backups, restores and WordPress downloads
const WP_CLI = "/usr/local/bin/wp";
const WP_CLI_URL = "https://raw.githubusercontent.com/wp-cli/builds/gh-pages/phar/wp-cli.phar";

// The system, behind one small interface so tests can record instead of run.
export function realSystem() {
  return {
    run: (cmd, args, input, { timeout = 120000 } = {}) => execFileSync(cmd, args, { input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"], timeout, maxBuffer: 64 * 1048576 }).toString(),
    write: (file, text, mode = 0o644) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode }); },
    exists: (file) => fs.existsSync(file),
    read: (file) => fs.readFileSync(file, "utf8"),
    remove: (file) => fs.rmSync(file, { recursive: true, force: true }),
    mkdir: (dir, mode) => fs.mkdirSync(dir, { recursive: true, mode }),
  };
}

const sitesFile = (user) => `${paths(user).home}/.sites.json`; // root-owned record of the account's sites
const readSites = (sys, user) => (sys.exists(sitesFile(user)) ? JSON.parse(sys.read(sitesFile(user))) : []);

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
    const sites = readSites(sys, j.user).filter((s) => s.domain !== j.domain).concat([{ domain: j.domain, aliases }]);
    sys.write(sitesFile(j.user), JSON.stringify(sites), 0o600);
    writeWeb(sys, j.user, sites, false);
    return { sites: sites.map((s) => s.domain) };
  },

  remove_site(sys, j) {
    must(isAccount(j.user), "account"); must(isDomain(j.domain), "domain");
    const sites = readSites(sys, j.user).filter((s) => s.domain !== j.domain);
    sys.write(sitesFile(j.user), JSON.stringify(sites), 0o600);
    writeWeb(sys, j.user, sites, false); // files are kept (the customer can download them) until the account is deleted
    return { sites: sites.map((s) => s.domain) };
  },

  // Unpaid or abuse: websites answer 503, PHP stops, SFTP login is locked. Nothing is deleted.
  suspend(sys, j) {
    must(isAccount(j.user), "account");
    writeWeb(sys, j.user, readSites(sys, j.user), true);
    sys.run("systemctl", ["disable", "--now", `php-fpm@${j.user}.service`]);
    sys.run("usermod", ["--lock", j.user]);
    return { suspended: true };
  },
  unsuspend(sys, j) {
    must(isAccount(j.user), "account");
    sys.run("usermod", ["--unlock", j.user]);
    sys.run("systemctl", ["enable", "--now", `php-fpm@${j.user}.service`]);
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
    must(isAccount(j.user), "account"); must(["access", "error", "php"].includes(j.log), "log");
    const p = paths(j.user);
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

  // Deploy from GitHub: a shallow clone (as the customer, next to the site) replaces public_html in one move, so
  // visitors never see a half-copied site. A private repo's token goes to git through a credentials file the
  // customer's user writes from stdin and that is removed straight after — never on a command line.
  git_deploy(sys, j) {
    must(isAccount(j.user), "account"); must(isDomain(j.domain), "domain"); must(isGitRepo(j.repo), "repository");
    must(isGitBranch(j.branch), "branch"); must(isGitDir(j.dir ?? ""), "folder"); if (j.token != null) must(isGitToken(j.token), "token");
    if (!readSites(sys, j.user).some((s) => s.domain === j.domain)) throw new Error("that website isn't on this account");
    const p = paths(j.user), root = docroot(j.user, j.domain), base = path.posix.dirname(root);
    const work = `${base}/.deploy`, fresh = `${root}.new`, old = `${root}.old`, cred = `${p.tmp}/.git-deploy-credentials`;
    const me = (args, input, opts) => asUser(sys, j.user, args, input, opts);
    const git = (args, opts) => me(["env", `HOME=${p.tmp}`, "GIT_TERMINAL_PROMPT=0", "GIT_LFS_SKIP_SMUDGE=1", "git", ...args], undefined, opts);
    me(["rm", "-rf", "--", work, fresh, old]);
    try {
      if (j.token) { me(["tee", cred], `https://x-access-token:${j.token}@github.com\n`); me(["chmod", "600", cred]); }
      try {
        git([...(j.token ? ["-c", `credential.helper=store --file=${cred}`] : []), "clone", "--depth", "1", "--single-branch", "--no-tags", "--branch", j.branch, "--", `https://github.com/${j.repo}.git`, work], { timeout: LONG });
      } catch (e) {
        const msg = String(e.stderr?.toString() || e.message);
        if (/could not read Username|Authentication failed|not found|403/i.test(msg)) throw new Error(`GitHub refused access to ${j.repo} — check the name, or add a read-only token for a private repo`);
        if (/Remote branch .* not found/i.test(msg)) throw new Error(`there's no branch "${j.branch}" in ${j.repo}`);
        throw e;
      }
    } finally { if (j.token) me(["rm", "-f", "--", cred]); }
    try {
      const sha = git(["-C", work, "rev-parse", "HEAD"]).trim();
      const message = git(["-C", work, "log", "-1", "--format=%s"]).trim().slice(0, 200);
      const sizeMb = Number(String(me(["du", "-sm", "--exclude=.git", work])).split(/\s/)[0]) || 0;
      if (sizeMb > GIT_MAX_MB) throw new Error(`the repository is ${sizeMb} MB — the limit for a deploy is ${GIT_MAX_MB} MB`);
      let src = work;
      if (j.dir) {
        // The folder must really be inside the clone (no symlink pointing elsewhere).
        src = `${work}/${j.dir}`;
        let real = "";
        try { real = me(["realpath", "-e", "--", src]).trim(); } catch { /* missing */ }
        if (real !== src || me(["find", src, "-maxdepth", "0", "-type", "d", "-printf", "ok"]) !== "ok") throw new Error(`there's no folder "${j.dir}" in ${j.repo} (${j.branch})`);
      } else {
        me(["rm", "-rf", "--", `${work}/.git`]);
      }
      me(["mv", "-T", "--", src, fresh]);
      let moved = false;
      try { me(["mv", "-T", "--", root, old]); moved = true; } catch { /* no site folder yet */ }
      try { me(["mv", "-T", "--", fresh, root]); }
      catch (e) { if (moved) me(["mv", "-T", "--", old, root]); throw e; }
      return { sha, message, sizeMb };
    } finally { me(["rm", "-rf", "--", work, fresh, old]); }
  },

  // Final: everything goes (the API only asks for this after the grace period, with a backup kept elsewhere).
  delete_account(sys, j) {
    must(isAccount(j.user), "account");
    const p = paths(j.user);
    sys.run("systemctl", ["disable", "--now", `php-fpm@${j.user}.service`]);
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
};

// Runs one job object. Never throws: returns { ok, result | error }.
export function runJob(sys, job) {
  try {
    const fn = Object.hasOwn(ACTIONS, job?.action) ? ACTIONS[job.action] : null;
    if (!fn) throw new Error(`unknown action ${String(job?.action).slice(0, 40)}`);
    return { ok: true, result: fn(sys, job) };
  } catch (e) {
    return { ok: false, error: String(e.stderr?.toString() || e.message).slice(0, 500) };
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
