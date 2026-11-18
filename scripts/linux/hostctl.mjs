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
import { docroot, isAccount, isDbName, isDomain, limitsFor, nginxSites, paths, phpPool, unitLimits, welcomePage } from "../../dashboard/api/src/lib/hosting-config.js";

export const JOBS_DIR = process.env.HOSTCTL_JOBS_DIR || "/var/lib/royalman/host-jobs";
const isPassword = (p) => typeof p === "string" && /^[A-Za-z0-9]{20,64}$/.test(p);
const must = (ok, what) => { if (!ok) throw new Error(`invalid ${what}`); };

// The system, behind one small interface so tests can record instead of run.
export function realSystem() {
  return {
    run: (cmd, args, input) => execFileSync(cmd, args, { input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"], timeout: 120000 }).toString(),
    write: (file, text, mode = 0o644) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode }); },
    exists: (file) => fs.existsSync(file),
    read: (file) => fs.readFileSync(file, "utf8"),
    remove: (file) => fs.rmSync(file, { recursive: true, force: true }),
    mkdir: (dir, mode) => fs.mkdirSync(dir, { recursive: true, mode }),
  };
}

const sitesFile = (user) => `${paths(user).home}/.sites.json`; // root-owned record of the account's sites
const readSites = (sys, user) => (sys.exists(sitesFile(user)) ? JSON.parse(sys.read(sitesFile(user))) : []);

function writeWeb(sys, user, sites, suspended) {
  // A config nginx rejects must never stay on disk (it would block every later reload): put the old one back.
  const file = paths(user).nginx;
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
    for (const d of [p.sites, p.logs, p.tmp, p.backups]) { sys.mkdir(d, 0o750); sys.run("chown", [`${j.user}:hostsftp`, d]); sys.run("chmod", ["750", d]); }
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
      sys.mkdir(root, 0o750);
      sys.write(`${root}/index.html`, welcomePage(j.domain));
      sys.run("chown", ["-R", `${j.user}:hostsftp`, path.dirname(root)]);
      sys.run("setfacl", ["-R", "-m", "u:nginx:rX", path.dirname(root)]); sys.run("setfacl", ["-R", "-d", "-m", "u:nginx:rX", path.dirname(root)]);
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

  // Disk used by the account, in MB (measured daily; ext4 here has no quotas).
  usage(sys, j) {
    must(isAccount(j.user), "account");
    const out = sys.run("du", ["-sm", paths(j.user).home]);
    return { diskMb: Number(String(out).split(/\s/)[0]) || 0 };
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
    const dbs = sys.run("mysql", ["--batch", "--skip-column-names", "-e", `SHOW DATABASES LIKE '${j.user}\\_%'`]).split("\n").map((s) => s.trim()).filter((s) => s && s.startsWith(`${j.user}_`) && /^[a-z0-9_]+$/.test(s));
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
