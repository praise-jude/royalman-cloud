import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTIONS, runJob } from "../../../scripts/linux/hostctl.mjs";
import { isDomain, limitsFor, newAccountName, nginxSites, phpPool, unitLimits } from "../src/lib/hosting-config.js";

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
  assert.match(sys.files.get("/srv/hosting/habc234/sites/h-habc234.royalmancloud.com/public_html/index.html"), /being set up/);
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
