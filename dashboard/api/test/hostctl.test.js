import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTIONS, countTraffic, runJob } from "../../../scripts/linux/hostctl.mjs";
import { NGINX_LIMITS, isDomain, limitsFor, newAccountName, nginxSites, phpPool, unitLimits, welcomePage } from "../src/lib/hosting-config.js";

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

test("deploy from GitHub: clone as the customer, token only via a credentials file, folder checked, one-move swap", () => {
  const SHA = "a".repeat(40), TOKEN = "github_pat_" + "X".repeat(30);
  const mk = (over = {}) => {
    const files = new Map([["/srv/hosting/habc234/.sites.json", JSON.stringify([{ domain: "ada.com.ng" }])]]), cmds = [];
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
        if (inner[0] === "find") return "ok";
        return "";
      },
      write: (f, t) => files.set(f, t), read: (f) => files.get(f), exists: (f) => files.has(f), remove: () => {}, mkdir: () => {} };
  };
  const sys = mk();
  const out = runJob(sys, { action: "git_deploy", user: "habc234", domain: "ada.com.ng", repo: "ada/shop", branch: "main", dir: "dist", token: TOKEN });
  assert.equal(out.ok, true, out.error);
  assert.deepEqual(out.result, { sha: SHA, message: "Fix the menu", sizeMb: 12 });
  assert.ok(sys.cmds.every((x) => x.c === "runuser" && x.a[1] === "habc234"), "everything runs as the customer, never root");
  assert.ok(!sys.cmds.some((x) => x.a.join(" ").includes(TOKEN)), "the token is never on a command line");
  assert.ok(sys.cmds.some((x) => x.a.includes("tee") && x.input.includes(TOKEN)), "it goes in on stdin");
  const clone = sys.cmds.find((x) => x.a.includes("clone")).a;
  assert.ok(clone.includes("https://github.com/ada/shop.git") && clone.includes("--depth") && clone.includes("GIT_TERMINAL_PROMPT=0"));
  const mv = sys.cmds.filter((x) => x.a.includes("mv")).map((x) => x.a.slice(-2));
  const root = "/srv/hosting/habc234/sites/ada.com.ng/public_html";
  assert.deepEqual(mv, [[`/srv/hosting/habc234/sites/ada.com.ng/.deploy/dist`, `${root}.new`], [root, `${root}.old`], [`${root}.new`, root]]);
  const last = sys.cmds.at(-1).a;
  assert.ok(last.includes("rm") && last.includes(`${root}.old`), "clean up after");
  assert.ok(sys.cmds.findIndex((x) => x.a.includes("rm") && x.a.some((s) => s.endsWith("credentials"))) < sys.cmds.findIndex((x) => x.a.includes("rev-parse")), "credentials removed straight after the clone");

  // A folder that's really a symlink out of the clone is refused, and the live site is never touched.
  const sneaky = mk({ realpath: () => "/srv/hosting/hother1/sites/x/public_html\n" });
  const bad = runJob(sneaky, { action: "git_deploy", user: "habc234", domain: "ada.com.ng", repo: "ada/shop", branch: "main", dir: "dist" });
  assert.equal(bad.ok, false); assert.match(bad.error, /no folder "dist"/);
  assert.ok(!sneaky.cmds.some((x) => x.a.includes("mv")));
  // Too big.
  assert.match(runJob(mk({ du: () => "5000\t/x\n" }), { action: "git_deploy", user: "habc234", domain: "ada.com.ng", repo: "ada/shop", branch: "main" }).error, /limit for a deploy/);
  // Validation: nothing runs for bad input.
  for (const j of [{ repo: "ada/shop;rm" }, { repo: "-x/y" }, { branch: "../etc" }, { branch: "--upload-pack=x" }, { dir: "../.." }, { dir: ".git" }, { dir: "/etc" }, { token: "has space in it 12345678901" }, { domain: "other.com" }]) {
    const s2 = mk();
    const r = runJob(s2, { action: "git_deploy", user: "habc234", domain: "ada.com.ng", repo: "ada/shop", branch: "main", ...j });
    assert.equal(r.ok, false, JSON.stringify(j));
    assert.equal(s2.cmds.length, 0, JSON.stringify(j));
  }
});
