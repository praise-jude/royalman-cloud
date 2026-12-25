import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTIONS, countTraffic, runJob } from "../../../scripts/linux/hostctl.mjs";
import { detect, plan as buildPlan, shellEnv, trimLog } from "../../../scripts/linux/hostbuild.mjs";
import { NGINX_LIMITS, appUnitText, isDomain, limitsFor, newAccountName, nginxSites, phpPool, unitLimits, welcomePage } from "../src/lib/hosting-config.js";

// Records commands and keeps files in memory instead of touching the system.
function fakeSystem() {
  const files = new Map(), cmds = [];
  return {
    files, cmds,
    run: (c, a, input) => { cmds.push({ c, a, input }); return c === "du" ? "123\t/srv/hosting/x\n" : ""; },
    write: (f, t) => files.set(f, t), read: (f) => files.get(f), exists: (f) => files.has(f) || [...files.keys()].some((k) => k.startsWith(f + "/")),
    remove: (f) => { for (const k of [...files.keys()]) if (k === f || k.startsWith(f + "/")) files.delete(k); }, mkdir: () => {},
  };
}
const PW = "A".repeat(10) + "b".repeat(10) + "123";
const plan = { ram_mb: 512, cpu: 0.5, storage_gb: 10, sites: 1 };

test("names and limits", () => {
  assert.match(newAccountName(), /^h[a-z0-9]{6}$/);
  assert.ok(isDomain("adasfabrics.com.ng"));
  for (const bad of ["a;rm -rf /", "x", "-a.com", "a..com", "$(id).com", "a b.com"]) assert.ok(!isDomain(bad), bad);
  assert.deepEqual(limitsFor(plan), { ramMb: 512, cpuPct: 50, workers: 5, storageGb: 10, sites: 1 });
  assert.match(unitLimits(limitsFor({ ram_mb: 2048, cpu: 2 })), /MemoryMax=2048M[\s\S]*CPUQuota=200%/);
  const pool = phpPool("habc234", limitsFor(plan));
  assert.match(pool, /user = habc234\ngroup = hostsftp/);
  assert.match(pool, /open_basedir\] = \/srv\/hosting\/habc234\//);
  assert.match(pool, /disable_functions\] = exec,passthru,shell_exec,system/);
  const ng = nginxSites("habc234", [{ domain: "adasfabrics.com.ng", aliases: ["www.adasfabrics.com.ng"] }]);
  assert.match(ng, /server_name adasfabrics\.com\.ng www\.adasfabrics\.com\.ng;/);
  assert.match(ng, /listen 127\.0\.0\.1:8200;/, "only reachable from the router");
  assert.match(ng, /fastcgi_pass unix:\/run\/php-fpm\/habc234\.sock;/);
  assert.match(nginxSites("habc234", [{ domain: "a.com.ng" }], { suspended: true }), /return 503;/);
  assert.throws(() => nginxSites("habc234", [{ domain: "a.com;}" }]));
  assert.throws(() => phpPool("root", limitsFor(plan)));
});

test("create an account: user, folders, PHP with limits, database user, first site; passwords only on stdin", () => {
  const sys = fakeSystem();
  const out = runJob(sys, { action: "create_account", user: "habc234", sftpPassword: PW, dbPassword: PW + "x", domain: "h-habc234.royalmancloud.com", plan });
  assert.equal(out.ok, true, out.error);
  const line = (c) => sys.cmds.filter((x) => x.c === c);
  assert.deepEqual(line("useradd")[0].a.slice(-1), ["habc234"]);
  assert.ok(line("useradd")[0].a.includes("/sbin/nologin"));
  assert.equal(line("chpasswd")[0].input, `habc234:${PW}\n`);
  assert.ok(!sys.cmds.some((x) => x.a.join(" ").includes(PW)), "passwords never appear in a command line");
  assert.ok(line("mysql")[0].input.includes("GRANT ALL PRIVILEGES ON `habc234\\_%`.* TO"), "grants only the account own databases");
  assert.ok(sys.files.get("/etc/php-fpm.d/accounts/habc234.conf").includes("pm.max_children = 5"));
  assert.ok(sys.files.get("/etc/systemd/system/php-fpm@habc234.service.d/limits.conf").includes("MemoryMax=512M"));
  assert.ok(sys.files.get("/etc/nginx/hosting.d/habc234.conf").includes("server_name h-habc234.royalmancloud.com;"));
  const tee = sys.cmds.find((x) => x.c === "runuser" && x.a.includes("tee"));
  assert.deepEqual(tee.a, ["-u", "habc234", "--", "tee", "/srv/hosting/habc234/sites/h-habc234.royalmancloud.com/public_html/index.html"], "the welcome page is written by the customer's own user");
  assert.match(tee.input, /being set up/);
  assert.ok(line("nginx").length && line("systemctl").some((x) => x.a.join(" ") === "reload nginx"), "config checked, then nginx reloaded");
});

test("sites, suspension, databases, deletion", () => {
  const sys = fakeSystem();
  runJob(sys, { action: "create_account", user: "habc234", sftpPassword: PW, dbPassword: PW, domain: "h-habc234.royalmancloud.com", plan });
  let r = runJob(sys, { action: "add_site", user: "habc234", domain: "adasfabrics.com.ng", aliases: ["www.adasfabrics.com.ng"] });
  assert.deepEqual(r.result.sites, ["h-habc234.royalmancloud.com", "adasfabrics.com.ng"]);
  assert.match(sys.files.get("/etc/nginx/hosting.d/habc234.conf"), /server_name adasfabrics\.com\.ng www\.adasfabrics\.com\.ng;/);

  r = runJob(sys, { action: "suspend", user: "habc234" });
  assert.equal(r.ok, true);
  assert.equal((sys.files.get("/etc/nginx/hosting.d/habc234.conf").match(/return 503;/g) || []).length, 2, "every site answers 503");
  assert.ok(sys.cmds.some((x) => x.c === "usermod" && x.a.join(" ") === "--lock habc234"));
  runJob(sys, { action: "unsuspend", user: "habc234" });
  assert.ok(!sys.files.get("/etc/nginx/hosting.d/habc234.conf").includes("return 503"));

  assert.equal(runJob(sys, { action: "create_db", user: "habc234", name: "shop" }).result.database, "habc234_shop");
  assert.equal(runJob(sys, { action: "create_db", user: "habc234", name: "x`; DROP" }).ok, false);
  assert.equal(runJob(sys, { action: "usage", user: "habc234" }).result.diskMb, 123);

  r = runJob(sys, { action: "remove_site", user: "habc234", domain: "adasfabrics.com.ng" });
  assert.deepEqual(r.result.sites, ["h-habc234.royalmancloud.com"]);
  r = runJob(sys, { action: "delete_account", user: "habc234" });
  assert.equal(r.ok, true);
  assert.ok(!sys.files.has("/etc/nginx/hosting.d/habc234.conf"));
  assert.ok(sys.cmds.some((x) => x.c === "userdel"));
});

test("anything else is refused", () => {
  const sys = fakeSystem();
  for (const job of [null, {}, { action: "rm" }, { action: "toString" }, { action: "__proto__" }, { action: "create_account", user: "root", sftpPassword: PW, dbPassword: PW, domain: "a.com" },
    { action: "create_account", user: "habc234", sftpPassword: "short", dbPassword: PW, domain: "a.com" }, { action: "set_sftp_password", user: "habc234", sftpPassword: "x'; DROP" },
    { action: "add_site", user: "habc234", domain: "../../etc" }]) {
    assert.equal(runJob(sys, job).ok, false, JSON.stringify(job));
  }
  assert.equal(sys.cmds.length, 0, "nothing ran");
  assert.ok(ACTIONS.create_account);
});

test("a site config nginx rejects is taken back out, so it can't block later changes", () => {
  const sys = fakeSystem();
  runJob(sys, { action: "create_account", user: "habc234", sftpPassword: PW, dbPassword: PW, domain: "h-habc234.royalmancloud.com", plan });
  const good = sys.files.get("/etc/nginx/hosting.d/habc234.conf");
  const run = sys.run;
  sys.run = (c, a, i) => { if (c === "nginx") throw new Error("nginx: [emerg] test failed"); return run(c, a, i); };
  const r = runJob(sys, { action: "add_site", user: "habc234", domain: "adasfabrics.com.ng" });
  assert.equal(r.ok, false);
  assert.equal(sys.files.get("/etc/nginx/hosting.d/habc234.conf"), good, "previous config restored");
  const fresh = fakeSystem();
  fresh.run = (c) => { if (c === "nginx") throw new Error("bad"); return ""; };
  runJob(fresh, { action: "add_site", user: "hnew123", domain: "x.com.ng" });
  assert.equal(fresh.files.has("/etc/nginx/hosting.d/hnew123.conf"), false, "a first config that fails is removed");
});

test("security: root never creates or chowns inside the customer's folders; logs/ is root's with read access for the customer", () => {
  const sys = fakeSystem();
  runJob(sys, { action: "create_account", user: "habc234", sftpPassword: PW, dbPassword: PW, domain: "h-habc234.royalmancloud.com", plan });
  runJob(sys, { action: "add_site", user: "habc234", domain: "adasfabrics.com.ng" });
  const asRoot = sys.cmds.filter((x) => x.c !== "runuser");
  // A customer could plant sites/<domain> as a symlink to /etc before adding that domain: root must not touch it.
  assert.ok(!asRoot.some((x) => x.a.some((a) => a.includes("/sites/adasfabrics.com.ng"))), "the new site's folder is made by the customer");
  assert.ok(sys.cmds.some((x) => x.c === "runuser" && x.a.join(" ") === "-u habc234 -- mkdir -p /srv/hosting/habc234/sites/adasfabrics.com.ng/public_html"));
  assert.ok(!asRoot.some((x) => x.c === "chown" && x.a.includes("-R")), "no recursive chown as root");
  const logs = "/srv/hosting/habc234/logs";
  assert.ok(sys.cmds.some((x) => x.c === "install" && x.a.join(" ") === `-d -m 750 -o root -g root ${logs}`));
  assert.ok(!sys.cmds.some((x) => x.c === "chown" && x.a[0] === "habc234:hostsftp" && x.a[1] === logs), "the customer doesn't own logs/");
  assert.ok(sys.cmds.some((x) => x.c === "find" && x.a.join(" ").startsWith(`${logs} -mindepth 1 -maxdepth 1 ! -type f -exec rm -rf`)), "planted symlinks are removed");
  assert.ok(sys.cmds.some((x) => x.c === "setfacl" && x.a.join(" ") === `-d -m u:habc234:r ${logs}`));
});

test("security: the shared group gets nothing on an account's folders; builds and apps can't see the server's own folders", () => {
  const sys = fakeSystem();
  sys.mkdir = () => {};
  for (const d of ["sites", "tmp", "backups"]) sys.files.set(`/srv/hosting/habc234/${d}/.keep`, "");
  runJob(sys, { action: "usage", user: "habc234" });
  for (const d of ["sites", "tmp", "backups"]) {
    assert.ok(sys.cmds.some((x) => x.c === "setfacl" && x.a.join(" ") === `-m g::--- /srv/hosting/habc234/${d}`), d);
    assert.ok(sys.cmds.some((x) => x.c === "setfacl" && x.a.join(" ") === `-d -m g::--- /srv/hosting/habc234/${d}`), d);
  }
  assert.match(appUnitText("habc234", { domain: "ada.com.ng", port: 21001 }, limitsFor(plan)), /InaccessiblePaths=-\/opt -\/srv\/royalman -\/var\/lib\/royalman/);
});

test("traffic: counted from the access logs, which are kept as .1 for the customer", () => {
  assert.deepEqual(countTraffic('1.2.3.4 - - [18/Nov/2026:10:00:00 +0100] "GET / HTTP/1.1" 200 5120 "-" "Mozilla"\n1.2.3.4 - - [x] "GET /a HTTP/1.1" 304 - "-" "x"\n'), { bytes: 5120, requests: 2 });
  const sys = fakeSystem();
  runJob(sys, { action: "create_account", user: "habc234", sftpPassword: PW, dbPassword: PW, domain: "h-habc234.royalmancloud.com", plan });
  const log = "/srv/hosting/habc234/logs/h-habc234.royalmancloud.com.access.log";
  sys.files.set(log, `x "GET / HTTP/1.1" 200 ${3 * 1048576} "-" "y"\n`);
  const r = runJob(sys, { action: "usage", user: "habc234" });
  assert.deepEqual(r.result, { diskMb: 123, trafficMb: 3, requests: 1 });
  assert.ok(sys.cmds.some((x) => x.c === "mv" && x.a.join(" ") === `-f ${log} ${log}.1`));
  assert.ok(sys.cmds.some((x) => x.c === "nginx" && x.a.join(" ") === "-s reopen"));
});

test("backups: files + every database in one archive outside the account, old ones pruned; restore takes a safety copy first", () => {
  const sys = fakeSystem();
  const dir = "/srv/hosting-backups/habc234";
  ["20261101-020000-daily.tar.gz", "20261102-020000-daily.tar.gz", "20261103-020000-daily.tar.gz", "20261025-020000-weekly.tar.gz"].forEach((f) => sys.files.set(`${dir}/${f}`, "x"));
  const run = sys.run;
  sys.run = (c, a, i) => {
    if (c === "mysql" && a.includes("-e")) return a.at(-1).startsWith("SHOW DATABASES") ? "habc234_shop\nhabc234_wp\nother_db\n" : "";
    if (c === "find" && a[0] === dir) return [...sys.files.keys()].filter((k) => k.startsWith(dir + "/")).map((k) => k.slice(dir.length + 1)).join("\n");
    if (c === "install" && a[0] === "-m" && a[1] === "640") sys.files.set(a.at(-1), "archive");
    if (c === "stat") return `${5 * 1048576}\n`;
    if (c === "find" && a[0].endsWith("/db/databases")) return "habc234_shop.sql\nother_db.sql\n../evil.sql\n";
    return run(c, a, i);
  };
  const b = runJob(sys, { action: "backup", user: "habc234", stamp: "20261118-020000", kind: "daily", keep: { daily: 2, weekly: 4 } });
  assert.equal(b.ok, true, b.error);
  assert.equal(b.result.file, "20261118-020000-daily.tar.gz");
  assert.deepEqual(b.result.databases, ["habc234_shop", "habc234_wp"], "only the account's own databases");
  assert.equal(b.result.sizeMb, 5);
  assert.deepEqual(b.result.removed.sort(), ["20261101-020000-daily.tar.gz", "20261102-020000-daily.tar.gz"], "keeps the newest 2 daily");
  assert.ok(sys.files.has(`${dir}/20261025-020000-weekly.tar.gz`), "weekly kept");
  const tar = sys.cmds.find((x) => x.c === "tar");
  assert.deepEqual(tar.a.slice(-5), ["/srv/hosting/habc234", "sites", "-C", "/srv/hosting-backups/.work-habc234-20261118-020000-daily", "databases"]);
  assert.ok(sys.cmds.some((x) => x.c === "install" && x.a.join(" ") === `-d -m 750 -o root -g royalman ${dir}`), "the API can read backups for downloads; customers can't touch them");

  sys.files.set("/srv/hosting-backups/.restore-habc234-20261118-030000/db/databases/habc234_shop.sql", "INSERT ...;");
  const realRemove = sys.remove;
  sys.remove = (f) => { if (!f.includes(".restore-")) realRemove(f); }; // keep the unpacked dump visible to the fake mysql
  const r = runJob(sys, { action: "restore", user: "habc234", file: "20261118-020000-daily.tar.gz", what: "all", stamp: "20261118-030000", keep: { daily: 2 } });
  sys.remove = realRemove;
  assert.equal(r.ok, true, r.error);
  assert.equal(r.result.safety, "20261118-030000-safety.tar.gz");
  assert.deepEqual(r.result.databases, ["habc234_shop"], "a dump for another account's database is ignored");
  const asCustomer = sys.cmds.filter((x) => x.c === "runuser").map((x) => x.a.join(" "));
  assert.ok(asCustomer.includes("-u habc234 -- find /srv/hosting/habc234/sites -mindepth 1 -delete"));
  assert.ok(asCustomer.some((a) => a.startsWith("-u habc234 -- tar -xzf /srv/hosting-backups/.restore-habc234-20261118-030000/backup.tar.gz -C /srv/hosting/habc234")), "files are unpacked by the customer's own user");
  assert.ok(sys.cmds.some((x) => x.c === "mysql" && x.a.join(" ") === "--batch habc234_shop" && x.input === "INSERT ...;"));

  for (const bad of [{ file: "../../etc/shadow", what: "all" }, { file: "20261118-020000-daily.tar.gz", what: "everything" }, { file: "20261117-020000-daily.tar.gz", what: "files" }])
    assert.equal(runJob(sys, { action: "restore", user: "habc234", stamp: "20261118-040000", ...bad }).ok, false, JSON.stringify(bad));
});

test("WordPress: own database user, wp-cli as the customer, passwords on stdin; refuses a folder with files", () => {
  const sys = fakeSystem();
  runJob(sys, { action: "create_account", user: "habc234", sftpPassword: PW, dbPassword: PW, domain: "h-habc234.royalmancloud.com", plan });
  sys.files.set("/usr/local/bin/wp", "phar");
  const run = sys.run;
  let folder = "index.html\n";
  sys.run = (c, a, i) => {
    if (c === "runuser" && a.includes("find")) return folder;
    if (c === "runuser" && a.includes("cat")) return welcomePage("h-habc234.royalmancloud.com");
    return run(c, a, i);
  };
  const job = { action: "install_wordpress", user: "habc234", domain: "h-habc234.royalmancloud.com", dbName: "wp", dbPassword: PW, adminPassword: PW + "z", adminUser: "ada", adminEmail: "ada@example.com", title: "Ada's Kitchen" };
  const r = runJob(sys, job);
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.result, { url: "https://h-habc234.royalmancloud.com", adminUrl: "https://h-habc234.royalmancloud.com/wp-admin/", database: "habc234_wp" });
  const wpCalls = sys.cmds.filter((x) => x.c === "runuser" && x.a.includes("/usr/local/bin/wp"));
  assert.equal(wpCalls.length, 3);
  assert.ok(wpCalls.every((x) => x.a.slice(0, 3).join(" ") === "-u habc234 --"), "wp-cli runs as the customer");
  assert.equal(wpCalls[1].input, `${PW}\n`); assert.equal(wpCalls[2].input, `${PW}z\n`);
  assert.ok(!sys.cmds.some((x) => x.a.join(" ").includes(PW)), "no password on a command line");
  assert.ok(wpCalls[2].a.includes("--title=Ada's Kitchen"));
  assert.ok(sys.cmds.some((x) => x.c === "mysql" && x.input?.includes("GRANT ALL PRIVILEGES ON `habc234_wp`.* TO 'habc234_wp'@'localhost'")));

  folder = "index.html\nmy-shop.php\n";
  assert.match(runJob(sys, job).error, /isn't empty/);
  folder = "";
  for (const bad of [{ title: "--exec=evil" }, { adminEmail: "not-an-email" }, { adminUser: "Admin;" }, { domain: "someone-else.com" }, { dbName: "x`y" }])
    assert.equal(runJob(sys, { ...job, ...bad }).ok, false, JSON.stringify(bad));
});

test("WordPress logins are rate-limited per visitor; older accounts get new site settings at the daily check", () => {
  const ng = nginxSites("habc234", [{ domain: "a.com.ng" }]);
  assert.match(ng, /location ~ \^\/\(wp-login\|xmlrpc\)\\\.php\$ \{\n    limit_req zone=royalman_login burst=5 nodelay;/);
  assert.ok(ng.indexOf("wp-login") < ng.indexOf("location ~ \\.php$"), "the limited location comes before the general PHP one");
  const sys = fakeSystem();
  runJob(sys, { action: "create_account", user: "habc234", sftpPassword: PW, dbPassword: PW, domain: "h-habc234.royalmancloud.com", plan });
  assert.equal(sys.files.get(NGINX_LIMITS.file), NGINX_LIMITS.text);
  assert.match(NGINX_LIMITS.text, /limit_req_zone \$binary_remote_addr zone=royalman_login:10m rate=10r\/m;/);
  sys.files.set("/etc/nginx/hosting.d/habc234.conf", "# old config without limits");
  runJob(sys, { action: "usage", user: "habc234" });
  assert.match(sys.files.get("/etc/nginx/hosting.d/habc234.conf"), /royalman_login/, "rewritten by the daily check");
  const reloads = sys.cmds.filter((x) => x.c === "systemctl" && x.a.join(" ") === "reload nginx").length;
  runJob(sys, { action: "usage", user: "habc234" });
  assert.equal(sys.cmds.filter((x) => x.c === "systemctl" && x.a.join(" ") === "reload nginx").length, reloads, "no reload when nothing changed");
});

test("logs: the end of a site's log or the PHP errors, after locking the folder down; only the account's own sites", () => {
  const sys = fakeSystem();
  runJob(sys, { action: "create_account", user: "habc234", sftpPassword: PW, dbPassword: PW, domain: "h-habc234.royalmancloud.com", plan });
  const log = "/srv/hosting/habc234/logs/h-habc234.royalmancloud.com.error.log";
  sys.files.set(log, "x");
  const run = sys.run;
  sys.run = (c, a, i) => { if (c !== "tail") return run(c, a, i); sys.cmds.push({ c, a, input: i }); return "line 1\nline 2\n"; };
  sys.cmds.length = 0;
  const r = runJob(sys, { action: "tail_log", user: "habc234", log: "error", domain: "h-habc234.royalmancloud.com" });
  assert.deepEqual(r.result, { lines: ["line 1", "line 2"] });
  const firstTail = sys.cmds.findIndex((x) => x.c === "tail");
  assert.ok(sys.cmds.findIndex((x) => x.c === "chown" && x.a.join(" ") === "root:root /srv/hosting/habc234/logs") < firstTail, "locked down before root reads");
  assert.deepEqual(sys.cmds[firstTail].a, ["-n", "200", "--", log]);
  assert.equal(runJob(sys, { action: "tail_log", user: "habc234", log: "php" }).ok, true);
  for (const bad of [{ log: "error", domain: "someone-else.com" }, { log: "../../etc/shadow" }, { log: "access", domain: "../x" }])
    assert.equal(runJob(sys, { action: "tail_log", user: "habc234", ...bad }).ok, false, JSON.stringify(bad));
});

// A fake server for deploys: the repo's top-level files, file contents, kept releases and what the build prints.
const ACCT = "habc234", DOM = "ada.com.ng", SITE = `/srv/hosting/${ACCT}/sites/${DOM}`, ROOT = `${SITE}/public_html`, WORK = `${SITE}/.deploy`;
const SHA = "a".repeat(40), TOKEN = "github_pat_" + "X".repeat(30), STAMP = "20261129-101500", REL = `${STAMP}-aaaaaaa`;
function deployFake({ top = [], texts = {}, releases = [], sites = [{ domain: DOM }], answer = "200", noIndex = false, over = {} } = {}) {
  const files = new Map([[`/srv/hosting/${ACCT}/.sites.json`, JSON.stringify(sites)]]), cmds = [];
  return { files, cmds,
    run: (c, a, input) => {
      cmds.push({ c, a, input });
      const inner = c === "runuser" ? a.slice(3) : [c, ...a];
      const git = inner.indexOf("git"), sub = git >= 0 ? inner.slice(git + 1) : [];
      if (over[inner[0]]) return over[inner[0]](inner, sub);
      if (sub.includes("rev-parse")) return SHA + "\n";
      if (sub.includes("log")) return "Fix the menu\n";
      if (inner[0] === "du") return "12\t/x\n";
      if (inner[0] === "realpath") return inner.at(-1) + "\n";
      if (inner[0] === "head") return texts[inner.at(-1).split("/").pop()] ?? "";
      if (inner[0] === "curl") return typeof answer === "function" ? answer() : answer;
      if (inner[0] === "systemd-run") return "built ok\n";
      if (inner[0] === "find") {
        const where = inner[1];
        if (inner.includes("%f\n") && where === WORK) return top.join("\n");
        if (inner.includes("%f\n") && where.endsWith("/.releases")) return releases.join("\n");
        if (inner.includes("index.html")) return noIndex ? "" : "y";
        if (inner.includes("%h\n")) return "";
        return "ok";
      }
      return "";
    },
    write: (f, t) => files.set(f, t), read: (f) => files.get(f), exists: (f) => files.has(f), remove: (f) => files.delete(f), mkdir: () => {} };
}
const job = (j = {}) => ({ action: "git_deploy", user: ACCT, domain: DOM, repo: "ada/shop", branch: "main", stamp: STAMP, port: 21001, plan, ...j });
const asCustomer = (sys) => sys.cmds.filter((x) => x.c === "runuser");
const rootCmds = (sys) => sys.cmds.filter((x) => x.c !== "runuser").map((x) => x.c);

test("deploy from GitHub: clone as the customer, token only via a credentials file, folder checked, kept as a release, one-move swap", () => {
  const sys = deployFake();
  const out = runJob(sys, job({ dir: "dist", token: TOKEN }));
  assert.equal(out.ok, true, out.error);
  assert.equal(out.result.sha, SHA); assert.equal(out.result.release, REL); assert.equal(out.result.runtime, "static"); assert.equal(out.result.spa, false);
  assert.match(out.result.log, /Cloning ada\/shop \(main\)[\s\S]*Commit aaaaaaa: Fix the menu[\s\S]*Live/);
  assert.ok(asCustomer(sys).every((x) => x.a[1] === ACCT), "the customer's files are only touched as the customer");
  assert.deepEqual([...new Set(rootCmds(sys))].sort(), ["nginx", "systemctl", "systemd-run"], "root only checks and reloads nginx, and starts the sandbox");
  assert.ok(sys.cmds.filter((x) => x.c === "systemd-run").every((x) => x.a.includes(`--uid=${ACCT}`)), "the sandbox runs as the customer");
  assert.match(out.result.log, /Images already small|Shrank images/);
  assert.ok(!sys.cmds.some((x) => x.a.join(" ").includes(TOKEN)), "the token is never on a command line");
  assert.ok(!out.result.log.includes(TOKEN));
  assert.ok(sys.cmds.some((x) => x.a.includes("tee") && x.input?.includes(TOKEN)), "it goes in on stdin");
  const clone = sys.cmds.find((x) => x.a.includes("clone")).a;
  assert.ok(clone.includes("https://github.com/ada/shop.git") && clone.includes("--depth") && clone.includes("GIT_TERMINAL_PROMPT=0"));
  const mv = sys.cmds.filter((x) => x.a.includes("mv")).map((x) => x.a.slice(-2));
  assert.deepEqual(mv, [[`${WORK}/dist`, `${SITE}/.releases/${REL}`], [ROOT, `${ROOT}.old`], [`${ROOT}.new`, ROOT]]);
  assert.ok(sys.cmds.some((x) => x.a.includes("cp") && x.a.includes(`${SITE}/.releases/${REL}`) && x.a.includes(`${ROOT}.new`)), "the live copy is made from the release");
  assert.ok(sys.cmds.findIndex((x) => x.a.includes("rm") && x.a.some((s) => s.endsWith("credentials"))) < sys.cmds.findIndex((x) => x.a.includes("rev-parse")), "credentials removed straight after the clone");
  assert.ok(sys.cmds.at(-1).a.includes("rm") && sys.cmds.at(-1).a.includes(WORK), "clean up after");

  // A folder that's really a symlink out of the clone is refused, and the live site is never touched.
  const sneaky = deployFake({ over: { realpath: () => "/srv/hosting/hother1/sites/x/public_html\n" } });
  const bad = runJob(sneaky, job({ dir: "dist" }));
  assert.equal(bad.ok, false); assert.match(bad.error, /no folder "dist"/); assert.match(bad.log, /✖/);
  assert.ok(!sneaky.cmds.some((x) => x.a.includes("mv")));
  assert.match(runJob(deployFake({ over: { du: () => "5000\t/x\n" } }), job()).error, /limit for a deploy/);
  // Validation: nothing runs for bad input.
  for (const j of [{ repo: "ada/shop;rm" }, { repo: "-x/y" }, { branch: "../etc" }, { branch: "--upload-pack=x" }, { dir: "../.." }, { dir: ".git" }, { dir: "/etc" }, { token: "has space in it 12345678901" }, { domain: "other.com" },
    { stamp: "now" }, { mode: "root" }, { start: "npm start\nrm -rf ~" }, { env: { "BAD KEY": "x" } }, { env: { PATH: "/tmp" } }, { env: { LD_PRELOAD: "x" } }, { env: { A: "two\nlines" } }, { port: 80 }, { preview: { slug: "../x", host: "x.example.com" } }]) {
    const s2 = deployFake();
    const r = runJob(s2, job(j));
    assert.equal(r.ok, false, JSON.stringify(j));
    assert.equal(s2.cmds.length, 0, JSON.stringify(j));
  }
});

test("deploy from GitHub: a Vite site is built in a sandbox as the customer, secret keys never on a command line, its dist goes live with index.html fallback", () => {
  const pkg = JSON.stringify({ scripts: { build: "vite build" }, devDependencies: { vite: "^5" } });
  const sys = deployFake({ top: ["package.json", "package-lock.json", "src", "index.html"], texts: { "package.json": pkg } });
  const out = runJob(sys, job({ env: { VITE_API_KEY: "s3cret-value'quote" } }));
  assert.equal(out.ok, true, out.error);
  assert.equal(out.result.framework, "Vite"); assert.equal(out.result.spa, true);
  const b = sys.cmds.find((x) => x.c === "systemd-run").a;
  assert.ok(b.some((x) => x.startsWith("InaccessiblePaths=-/opt ")), "the server's own folders are hidden from the build");
  assert.ok(b.includes(`--uid=${ACCT}`) && b.includes("MemoryMax=1536M") && b.includes("RuntimeMaxSec=900") && b.includes("NoNewPrivileges=yes") && b.includes("ProtectSystem=full"));
  assert.match(b.at(-1), /npm ci --no-audit --no-fund && .*npm run build/);
  assert.ok(!sys.cmds.some((x) => x.a.join(" ").includes("s3cret")), "the secret is never on a command line");
  const envWrite = sys.cmds.find((x) => x.a.includes("tee") && x.a.includes(`/srv/hosting/${ACCT}/tmp/.royalman-build-env`));
  assert.equal(envWrite.input, "export VITE_API_KEY='s3cret-value'\\''quote'\n");
  assert.ok(sys.cmds.findIndex((x) => x.a.includes("rm") && x.a.includes(`/srv/hosting/${ACCT}/tmp/.royalman-build-env`)) > sys.cmds.findIndex((x) => x.c === "systemd-run"));
  assert.ok(sys.cmds.some((x) => x.a.includes("mv") && x.a.includes(`${WORK}/dist`)), "the built folder is published, not the source");
  assert.match(out.result.log, /Detected Vite[\s\S]*npm run build[\s\S]*built ok[\s\S]*Publishing the folder dist/);
  assert.match(sys.files.get(`/etc/nginx/hosting.d/${ACCT}.conf`), /try_files \$uri \$uri\.html \$uri\/ \/index\.html =404;/);
  assert.match(sys.files.get(`/etc/nginx/hosting.d/${ACCT}.conf`), /immutable/, "hashed files are kept long at the edge");

  // A failing build: the log comes back (without the token), nothing goes live.
  const fails = deployFake({ top: ["package.json"], texts: { "package.json": pkg }, over: { "systemd-run": () => { throw Object.assign(new Error("Command failed"), { status: 1, stdout: Buffer.from(`error TS2304: Cannot find name 'x'. ${TOKEN}\n`) }); } } });
  const r = runJob(fails, job({ token: TOKEN }));
  assert.equal(r.ok, false); assert.match(r.error, /build stopped with an error \(exit code 1\)/);
  assert.match(r.log, /Cannot find name 'x'/); assert.ok(!r.log.includes(TOKEN));
  assert.ok(!fails.cmds.some((x) => x.a.includes("cp")), "the live site isn't touched");
  // A build with no output folder to find.
  assert.match(runJob(deployFake({ top: ["package.json"], texts: { "package.json": JSON.stringify({ scripts: { build: "ng build" }, dependencies: { "@angular/core": "19" } }) }, noIndex: true }), job()).error, /couldn't find the folder/);
});

test("deploy from GitHub: a Next.js app runs as its own service (the customer's user, plan limits), nginx proxies once it answers; if it never answers the old version stays", () => {
  const pkg = JSON.stringify({ scripts: { build: "next build", start: "next start" }, dependencies: { next: "16", react: "19" } });
  const sys = deployFake({ top: ["package.json", "package-lock.json", "app"], texts: { "package.json": pkg }, releases: ["20261101-000000-1111111", "20261102-000000-2222222", "20261103-000000-3333333", "20261104-000000-4444444", REL] });
  const out = runJob(sys, job({ env: { DATABASE_URL: "postgres://u:p@h/db" }, live: "20261101-000000-1111111" }));
  assert.equal(out.ok, true, out.error);
  assert.equal(out.result.runtime, "node"); assert.equal(out.result.framework, "Next.js"); assert.equal(out.result.start, "npm run start");
  const unit = sys.files.get(`/etc/systemd/system/hostapp-${ACCT}-21001.service`);
  assert.match(unit, /User=habc234\nGroup=hostsftp/); assert.match(unit, /MemoryMax=512M/); assert.match(unit, /CPUQuota=50%/); assert.match(unit, /NoNewPrivileges=true/);
  const env = sys.files.get(`/etc/royalman/hostapps/hostapp-${ACCT}-21001.env`);
  assert.match(env, /DATABASE_URL="postgres:\/\/u:p@h\/db"/); assert.match(env, /PORT="21001"/); assert.match(env, new RegExp(`APP_DIR="${SITE}/.releases/${REL}"`));
  assert.ok(!sys.cmds.some((x) => x.a.join(" ").includes("postgres://")), "settings never on a command line");
  assert.ok(sys.cmds.some((x) => x.c === "systemctl" && x.a.join(" ") === `restart hostapp-${ACCT}-21001.service`));
  assert.match(sys.files.get(`/etc/nginx/hosting.d/${ACCT}.conf`), /proxy_pass http:\/\/127\.0\.0\.1:21001;/);
  assert.equal(JSON.parse(sys.files.get(`/srv/hosting/${ACCT}/.sites.json`))[0].proxy, 21001);
  assert.deepEqual(out.result.removed, ["20261102-000000-2222222"], "keeps the newest 3 and the one the API still points at");

  // A version that never answers: the one before it is started again, the error says why, with the app's output.
  const dead = deployFake({ top: ["package.json"], texts: { "package.json": pkg }, answer: (() => { let n = 0; return () => (++n > 30 ? "200" : "000"); })(), over: { journalctl: () => "Error: Cannot find module 'next'\n" } });
  const r = runJob(dead, job({ live: "20261101-000000-1111111", liveSettings: { runtime: "node", start: "npm start" } }));
  assert.equal(r.ok, false); assert.match(r.error, /didn't answer on its port/); assert.match(r.log, /Cannot find module 'next'/); assert.match(r.log, /Kept the previous version/);
  assert.match(dead.files.get(`/etc/royalman/hostapps/hostapp-${ACCT}-21001.env`), /APP_DIR=".*20261101-000000-1111111"/);
  // A preview can't be an app.
  assert.match(runJob(deployFake({ top: ["package.json"], texts: { "package.json": pkg } }), job({ preview: { slug: "dev", host: "dev--k3y9.royalmancloud.com" } })).error, /preview links are for websites that build to static files/);
});

test("deploy from GitHub: rollback puts a kept release back; a branch preview gets its own address; going back to static stops the app", () => {
  const sys = deployFake({ sites: [{ domain: DOM, proxy: 21001 }] });
  const back = runJob(sys, { action: "git_activate", user: ACCT, domain: DOM, release: "20261101-000000-1111111", runtime: "static", spa: true, plan });
  assert.equal(back.ok, true, back.error);
  assert.ok(sys.cmds.some((x) => x.a.includes("cp") && x.a.includes(`${SITE}/.releases/20261101-000000-1111111`)));
  assert.ok(sys.cmds.some((x) => x.c === "systemctl" && x.a.join(" ") === `disable --now hostapp-${ACCT}-21001.service`), "the old app stops");
  assert.equal(JSON.parse(sys.files.get(`/srv/hosting/${ACCT}/.sites.json`))[0].proxy, undefined);
  assert.equal(runJob(deployFake({ over: { find: () => "" } }), { action: "git_activate", user: ACCT, domain: DOM, release: "20261101-000000-1111111", runtime: "static" }).ok, false);
  assert.equal(runJob(deployFake(), { action: "git_activate", user: ACCT, domain: DOM, release: "../../etc", runtime: "static" }).ok, false);

  const pv = deployFake();
  const out = runJob(pv, job({ branch: "feature/menu", preview: { slug: "feature-menu", host: "feature-menu--k3y9.royalmancloud.com" } }));
  assert.equal(out.ok, true, out.error);
  assert.ok(pv.cmds.some((x) => x.a.includes("mv") && x.a.includes(`${SITE}/.previews/feature-menu.new`)));
  assert.ok(!pv.cmds.some((x) => x.a.includes(ROOT) || x.a.includes(`${ROOT}.new`)), "the live website isn't touched");
  const conf = pv.files.get(`/etc/nginx/hosting.d/${ACCT}.conf`);
  assert.match(conf, /server_name feature-menu--k3y9\.royalmancloud\.com;\n  root \/srv\/hosting\/habc234\/sites\/ada\.com\.ng\/\.previews\/feature-menu;/);
  assert.match(conf, /X-Robots-Tag "noindex, nofollow"/); assert.match(conf, /location ~ \\\.php\$ \{ return 404; \}/);
  const gone = runJob(pv, { action: "preview_remove", user: ACCT, domain: DOM, slug: "feature-menu" });
  assert.equal(gone.ok, true, gone.error);
  assert.doesNotMatch(pv.files.get(`/etc/nginx/hosting.d/${ACCT}.conf`), /feature-menu--k3y9/);
});

test("deploy from GitHub: what a repository needs is worked out from its files", () => {
  const d = (top, pkg, extra) => detect(new Set(top), pkg, extra);
  assert.deepEqual(d(["index.html"], null), { runtime: "static", framework: "Static site", install: "", build: "", start: "", out: "" });
  assert.equal(d(["index.php"], null).framework, "PHP");
  assert.equal(d(["package.json", "yarn.lock"], { scripts: { build: "react-scripts build" }, dependencies: { "react-scripts": "5" } }).install, "npx --yes yarn@1 install --frozen-lockfile --non-interactive");
  assert.equal(d(["package.json"], { scripts: { build: "react-scripts build" }, dependencies: { "react-scripts": "5" } }).out, "build");
  assert.equal(d(["package.json"], { scripts: { build: "next build" }, dependencies: { next: "16" } }, { nextConfig: "export default { output: 'export' }" }).out, "out");
  assert.equal(d(["package.json"], { scripts: { build: "nuxt build" }, dependencies: { nuxt: "3" } }).start, "node .output/server/index.mjs");
  assert.equal(d(["package.json", "server.js"], { dependencies: { express: "4" } }).start, "node server.js");
  assert.equal(d(["package.json"], { scripts: { start: "node a.js" } }, { procfile: "web: node web.js\nworker: node w.js" }).start, "node web.js");
  const flask = d(["requirements.txt", "app.py"], null, { requirements: "Flask==3.0\ngunicorn" });
  assert.equal(flask.runtime, "python"); assert.equal(flask.start, "gunicorn -b 127.0.0.1:$PORT app:app"); assert.match(flask.install, /^python3\.12 -m venv \.venv && \.venv\/bin\/pip install/);
  assert.equal(d(["requirements.txt", "main.py"], null, { requirements: "fastapi\nuvicorn" }).start, "uvicorn main:app --host 127.0.0.1 --port $PORT");
  assert.equal(d(["manage.py", "requirements.txt"], null).framework, "Django");
  // The panel's settings win.
  const vite = d(["package.json"], { scripts: { build: "vite build" }, devDependencies: { vite: "5" } });
  assert.deepEqual(buildPlan(vite, { dir: "site" }).out, "site");
  assert.equal(buildPlan(vite, { mode: "app", start: "node serve.js" }).runtime, "node");
  assert.equal(buildPlan(d(["package.json"], { scripts: { start: "node s.js" }, dependencies: { express: "4" } }), { mode: "static" }).runtime, "static");
  assert.equal(shellEnv({ A: "it's" }), "export A='it'\\''s'\n");
  assert.equal(trimLog(`ok \x1b[32mgreen\x1b[0m ${TOKEN}`, [TOKEN]), "ok green ••••");
});

test("nginx: a location regex with { } is quoted (nginx reads a bare { as the start of the block)", () => {
  const conf = nginxSites("habc234", [{ domain: "a.com.ng", spa: true, previews: [{ slug: "dev", host: "dev--k3y9ab.royalmancloud.com" }] }, { domain: "b.com.ng", proxy: 21001 }]);
  for (const line of conf.split("\n").filter((l) => /^\s*location ~/.test(l))) {
    const pattern = line.replace(/^\s*location ~\*?\s+/, "").replace(/\s*\{.*$/, "");
    if (/[{}]/.test(line.slice(0, line.indexOf(pattern) + pattern.length + 1).replace(/^\s*location/, ""))) assert.match(line, /location ~\*? "[^"]+" \{/, line);
  }
  assert.match(conf, /location ~\* "\[\.-\]/);
});

test("detect: a build with a static-file start script (sirv, serve) is a website; a start script alone or a server framework is an app", () => {
  const d = (pkg, top = ["package.json"]) => detect(new Set(top), pkg);
  assert.equal(d({ scripts: { build: "rollup -c", start: "sirv public --no-clear" }, devDependencies: { rollup: "3", svelte: "3" } }).runtime, "static");
  assert.equal(d({ scripts: { start: "node bot.js" } }).runtime, "node");
  assert.equal(d({ scripts: { build: "tsc", start: "node dist/server.js" }, dependencies: { express: "4" } }).runtime, "node");
});

test("global CDN: the switch marks only the site's plain pages for Cloudflare (never PHP), and can be turned off", () => {
  const sys = deployFake();
  assert.equal(runJob(sys, { action: "set_site_cdn", user: ACCT, domain: DOM, ttl: 3600 }).ok, true);
  const conf = sys.files.get(`/etc/nginx/hosting.d/${ACCT}.conf`);
  assert.match(conf, /location \/ \{ try_files \$uri \$uri\/ \/index\.php\?\$args; add_header Cloudflare-CDN-Cache-Control "max-age=3600"; \}/);
  assert.equal(conf.match(/Cloudflare-CDN-Cache-Control/g).length, 1, "not in the PHP locations");
  assert.equal(runJob(sys, { action: "set_site_cdn", user: ACCT, domain: DOM, ttl: 99 }).ok, false);
  assert.equal(runJob(sys, { action: "set_site_cdn", user: ACCT, domain: "other.com", ttl: 60 }).ok, false);
  assert.equal(runJob(sys, { action: "set_site_cdn", user: ACCT, domain: DOM, ttl: null }).ok, true);
  assert.doesNotMatch(sys.files.get(`/etc/nginx/hosting.d/${ACCT}.conf`), /Cloudflare-CDN-Cache-Control/);
});

test("light-data: images are shrunk as the customer in the sandbox (deploys, unless turned off, and the Shrink button); every site answers the uptime check itself", () => {
  let n = 0;
  const sys = deployFake({ over: { du: (inner) => (inner[1] === "-sb" ? `${n++ === 0 ? 5_000_000 : 1_000_000}\t/x\n` : "12\t/x\n") } });
  const r = runJob(sys, { action: "shrink_images", user: ACCT, domain: DOM });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual([r.result.before, r.result.after], [5_000_000, 1_000_000]); assert.match(r.result.log, /4\.8 MB → 1\.0 MB/);
  const b = sys.cmds.find((x) => x.c === "systemd-run").a;
  assert.ok(b.includes(`--uid=${ACCT}`)); assert.match(b.at(-1), /jpegoptim --max=82/); assert.match(b.at(-1), /pngquant --skip-if-larger/);
  assert.ok(b.includes(ROOT), "in the website's own folder");
  const off = deployFake();
  assert.equal(runJob(off, job({ images: false })).ok, true);
  assert.ok(!off.cmds.some((x) => x.c === "systemd-run"), "turned off: images left alone");
  assert.match(nginxSites(ACCT, [{ domain: DOM }]), /location = \/__royalman_up \{ access_log off; return 204; \}/);
});

test("SSL proof file: put in the website as the customer; only a pki-validation file name; apps still serve it", () => {
  const sys = deployFake();
  const ok = runJob(sys, { action: "place_dcv_file", user: ACCT, domain: DOM, path: "/.well-known/pki-validation/ABC123.txt", content: "hash\ncomodoca.com" });
  assert.equal(ok.ok, true, ok.error);
  const tee = sys.cmds.find((x) => x.a.includes("tee"));
  assert.equal(tee.c, "runuser"); assert.equal(tee.a.at(-1), `${ROOT}/.well-known/pki-validation/ABC123.txt`); assert.equal(tee.input, "hash\ncomodoca.com");
  for (const path of ["/.well-known/pki-validation/../../x", "/etc/passwd", "/.well-known/pki-validation/a/b"]) assert.equal(runJob(deployFake(), { action: "place_dcv_file", user: ACCT, domain: DOM, path, content: "x" }).ok, false, path);
  assert.match(nginxSites(ACCT, [{ domain: DOM, proxy: 21001 }]), /location \^~ \/\.well-known\/pki-validation\/ \{ root \/srv\/hosting\/habc234\/sites\/ada\.com\.ng\/public_html;/);
});

test("Website Doctor on the server: inspect reads (logs locked first); switches add/remove headers and private-file blocking; files never overwritten, removed only if unchanged; permissions fixed as the customer", () => {
  const sys = deployFake({ sites: [{ domain: DOM, proxy: 21001 }], over: { systemctl: (inner) => (inner[1] === "show" ? "ActiveState=failed\nNRestarts=12\n" : ""), journalctl: () => "Error: Cannot find module 'x'\n", find: (inner) => (inner.includes("-perm") ? (inner.includes("%P\n") ? "uploads\nuploads/a.php\n" : "xx") : inner.includes("-maxdepth") && inner.includes("x") ? "" : "ok") } });
  sys.files.set(`/srv/hosting/${ACCT}/logs/${DOM}.access.log`, '1.1.1.1 - - [x] "GET / HTTP/1.1" 502 10 "-"\n1.1.1.1 - - [x] "GET /a HTTP/1.1" 200 10 "-"\n1.1.1.1 - - [x] "GET / HTTP/1.1" 500 10 "-"\n');
  const r = runJob(sys, { action: "doctor_inspect", user: ACCT, domain: DOM });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.result.errors5xx, 2); assert.deepEqual([r.result.app.active, r.result.app.restarts], [false, 12]); assert.match(r.result.app.lastLines[0], /Cannot find module/); assert.equal(r.result.worldWritable, 2);
  assert.ok(sys.cmds.findIndex((x) => x.c === "setfacl") < sys.cmds.findIndex((x) => x.c === "systemctl" && x.a[0] === "show"), "logs locked down before reading");

  const on = deployFake();
  assert.equal(runJob(on, { action: "doctor_site_option", user: ACCT, domain: DOM, option: "headers", on: true }).ok, true);
  assert.equal(runJob(on, { action: "doctor_site_option", user: ACCT, domain: DOM, option: "blockSensitive", on: true }).ok, true);
  let conf = on.files.get(`/etc/nginx/hosting.d/${ACCT}.conf`);
  assert.match(conf, /X-Frame-Options "SAMEORIGIN"/); assert.match(conf, /\(env\|sql\|bak/);
  assert.equal(runJob(on, { action: "doctor_site_option", user: ACCT, domain: DOM, option: "rm -rf", on: true }).ok, false);
  runJob(on, { action: "doctor_site_option", user: ACCT, domain: DOM, option: "headers", on: false });
  conf = on.files.get(`/etc/nginx/hosting.d/${ACCT}.conf`);
  assert.doesNotMatch(conf, /X-Frame-Options/); assert.match(conf, /\(env\|sql\|bak/, "the other switch stays");

  const w = deployFake({ over: { find: () => "" } });
  assert.equal(runJob(w, { action: "doctor_write_file", user: ACCT, domain: DOM, name: "robots.txt", content: "User-agent: *\nAllow: /\n" }).ok, true);
  const tee = w.cmds.find((x) => x.a.includes("tee"));
  assert.equal(tee.c, "runuser"); assert.equal(tee.a.at(-1), `${ROOT}/robots.txt`);
  assert.match(runJob(deployFake({ over: { find: () => "x" } }), { action: "doctor_write_file", user: ACCT, domain: DOM, name: "robots.txt", content: "a" }).error, /never replaces/);
  assert.equal(runJob(deployFake(), { action: "doctor_write_file", user: ACCT, domain: DOM, name: "../../etc/passwd", content: "a" }).ok, false);
  assert.match(runJob(deployFake({ over: { cat: () => "changed by the customer" } }), { action: "doctor_remove_file", user: ACCT, domain: DOM, name: "robots.txt", content: "original" }).error, /left as it is/);
  const rm = deployFake({ over: { cat: () => "original" } });
  assert.equal(runJob(rm, { action: "doctor_remove_file", user: ACCT, domain: DOM, name: "robots.txt", content: "original" }).result.removed, true);

  const fp = deployFake({ over: { find: (inner) => (inner.includes("%P\n") ? "uploads\n" : "") } });
  const f = runJob(fp, { action: "doctor_fix_perms", user: ACCT, domain: DOM });
  assert.equal(f.result.fixed, 1);
  assert.ok(fp.cmds.filter((x) => x.a.includes("chmod")).every((x) => x.c === "runuser" && x.a.includes("o-w")), "only the 'others may write' bit, as the customer");
});

test("change free address: the folder moves as the customer, the old name stays as a second address, an app is pointed at the new path", () => {
  const sys = deployFake({ sites: [{ domain: "h-habc234.royalmancloud.com", aliases: [] }], over: { find: () => "" } });
  const r = runJob(sys, { action: "rename_site", user: ACCT, from: "h-habc234.royalmancloud.com", to: "ewah.royalmancloud.com" });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.result, { domain: "ewah.royalmancloud.com", aliases: ["h-habc234.royalmancloud.com"] });
  const mv = sys.cmds.find((x) => x.a.includes("mv"));
  assert.equal(mv.c, "runuser"); assert.deepEqual(mv.a.slice(-2), [`/srv/hosting/${ACCT}/sites/h-habc234.royalmancloud.com`, `/srv/hosting/${ACCT}/sites/ewah.royalmancloud.com`]);
  const conf = sys.files.get(`/etc/nginx/hosting.d/${ACCT}.conf`);
  assert.match(conf, /server_name ewah\.royalmancloud\.com;/); assert.match(conf, /sites\/ewah\.royalmancloud\.com\/public_html/);
  assert.match(conf, /server_name h-habc234\.royalmancloud\.com;\n  access_log off;\n  return 301 https:\/\/ewah\.royalmancloud\.com\$request_uri;/, "the old address redirects: one copy for Google");
  // WordPress sends visitors to its own address, so there the old name keeps serving the site (no redirect loop).
  const wp = deployFake({ sites: [{ domain: "h-habc234.royalmancloud.com", aliases: [] }], over: { find: (inner) => (inner[1].endsWith("wp-config.php") ? "x" : "") } });
  assert.equal(runJob(wp, { action: "rename_site", user: ACCT, from: "h-habc234.royalmancloud.com", to: "ewah.royalmancloud.com" }).ok, true);
  const wpConf = wp.files.get(`/etc/nginx/hosting.d/${ACCT}.conf`);
  assert.match(wpConf, /server_name ewah\.royalmancloud\.com h-habc234\.royalmancloud\.com;/); assert.doesNotMatch(wpConf, /return 301/);
  assert.equal(runJob(deployFake({ over: { find: () => "x" } }), { action: "rename_site", user: ACCT, from: DOM, to: "ewah.royalmancloud.com" }).ok, false, "never over an existing folder");
  assert.equal(runJob(deployFake(), { action: "rename_site", user: ACCT, from: DOM, to: "../etc" }).ok, false);
  const app = deployFake({ sites: [{ domain: DOM, proxy: 21001 }], over: { find: () => "" } });
  app.files.set(`/etc/royalman/hostapps/hostapp-${ACCT}-21001.env`, `APP_DIR="${SITE}/.releases/r1"\n`);
  assert.equal(runJob(app, { action: "rename_site", user: ACCT, from: DOM, to: "new.royalmancloud.com" }).ok, true);
  assert.match(app.files.get(`/etc/royalman/hostapps/hostapp-${ACCT}-21001.env`), /sites\/new\.royalmancloud\.com\/\.releases\/r1/);
  assert.ok(app.cmds.some((x) => x.c === "systemctl" && x.a.join(" ") === `try-restart hostapp-${ACCT}-21001.service`));
});

test("a missing path is just 'not there' (find reports it as an error on the real server)", () => {
  const missing = () => { throw Object.assign(new Error("Command failed"), { status: 1, stderr: Buffer.from("find: No such file or directory") }); };
  const sys = deployFake({ sites: [{ domain: "h-habc234.royalmancloud.com" }], over: { find: missing } });
  assert.equal(runJob(sys, { action: "rename_site", user: ACCT, from: "h-habc234.royalmancloud.com", to: "ewah.royalmancloud.com" }).ok, true);
  assert.equal(runJob(deployFake({ over: { find: missing } }), { action: "doctor_write_file", user: ACCT, domain: DOM, name: "robots.txt", content: "User-agent: *" }).ok, true);
});
