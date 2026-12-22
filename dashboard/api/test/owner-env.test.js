import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ACTIONS, runJob } from "../../../scripts/linux/hostctl.mjs";
import { applyChanges, publicVars, readVars } from "../src/lib/hosting-config.js";
import { makeApp, login } from "./helpers.js";

const FILE = "/srv/forex-ai/.env.base";
const TEXT = "# Forex AI\nMAX_CONSECUTIVE_LOSSES=100\nMAX_CONCURRENT_POSITIONS=20\nMAX_DAILY_LOSS_PCT=5\nOPENAI_API_KEY=sk-secret-value\nAPP_BASE_URL=https://forex.royalmancloud.com\nPORT=3400\n";

function fakeSystem(files = new Map([[FILE, TEXT]])) {
  const cmds = [];
  return {
    files, cmds,
    run: (c, a) => {
      cmds.push([c, ...a].join(" "));
      if (c === "stat") return "forexai:forexai\n";
      if (c === "mv") { files.set(a[2], files.get(a[1])); files.delete(a[1]); }
      if (c === "find") return [...files.keys()].filter((k) => k.startsWith(`${FILE}.bak-vars-`)).join("\n");
      if (c === "systemctl" && a[0] === "is-active") return "active\n";
      return "";
    },
    write: (f, t) => files.set(f, t), read: (f) => files.get(f), exists: (f) => files.has(f), remove: (f) => files.delete(f), mkdir: () => {},
  };
}

test("settings file: read, hide secrets, change in place", () => {
  assert.equal(readVars('A=1\nexport B="x \\"y\\""\n# C=3\nA=2').find((v) => v.key === "A").value, "2", "the last copy counts");
  assert.equal(readVars('B="x \\"y\\""').at(0).value, 'x "y"');
  const pub = publicVars(TEXT);
  assert.deepEqual(pub.find((v) => v.key === "OPENAI_API_KEY"), { key: "OPENAI_API_KEY", secret: true, set: true, locked: false });
  assert.ok(!JSON.stringify(pub).includes("sk-secret-value"), "secret values never leave");
  assert.equal(pub.find((v) => v.key === "PORT").locked, true);

  const r = applyChanges(TEXT, { MAX_CONSECUTIVE_LOSSES: "5", MAX_CONCURRENT_POSITIONS: "6", MAX_DAILY_LOSS_PCT: "2", NEW_NOTE: "hello world", APP_BASE_URL: null });
  assert.deepEqual(r.changed.sort(), ["APP_BASE_URL", "MAX_CONCURRENT_POSITIONS", "MAX_CONSECUTIVE_LOSSES", "MAX_DAILY_LOSS_PCT", "NEW_NOTE"]);
  assert.equal(r.text, "# Forex AI\nMAX_CONSECUTIVE_LOSSES=5\nMAX_CONCURRENT_POSITIONS=6\nMAX_DAILY_LOSS_PCT=2\nOPENAI_API_KEY=sk-secret-value\nPORT=3400\nNEW_NOTE=\"hello world\"\n");
  assert.deepEqual(applyChanges(TEXT, { MAX_DAILY_LOSS_PCT: "5" }).changed, [], "same value: nothing changes");
  assert.throws(() => applyChanges(TEXT, { PORT: "80" }), /set by the server/);
  assert.throws(() => applyChanges(TEXT, { "BAD NAME": "1" }), /can't be used/);
  assert.throws(() => applyChanges(TEXT, { LD_PRELOAD: "/x.so" }), /can't be used/);
  assert.throws(() => applyChanges(TEXT, { A: "line\nbreak" }), /line break/);
});

test("root helper: only the owner's apps, a copy is kept, file swapped whole, then restart", () => {
  const sys = fakeSystem();
  assert.equal(runJob(sys, { action: "owner_env_get", app: "../../etc" }).ok, false);
  assert.equal(runJob(sys, { action: "owner_env_get", app: "toString" }).ok, false);
  const got = ACTIONS.owner_env_get(sys, { app: "forex-ai" });
  assert.equal(got.active, true);
  assert.equal(got.vars.find((v) => v.key === "MAX_DAILY_LOSS_PCT").value, "5");

  const r = ACTIONS.owner_env_set(sys, { app: "forex-ai", changes: { MAX_DAILY_LOSS_PCT: "2" }, restart: true });
  assert.deepEqual(r, { changed: ["MAX_DAILY_LOSS_PCT"], restarted: true, active: true });
  assert.match(sys.files.get(FILE), /^MAX_DAILY_LOSS_PCT=2$/m);
  const copy = [...sys.files.keys()].find((k) => k.startsWith(`${FILE}.bak-vars-`));
  assert.equal(sys.files.get(copy), TEXT, "the old file is kept");
  assert.ok(sys.cmds.includes(`chown forexai:forexai ${FILE}.tmp-vars`), "keeps the app's owner");
  assert.ok(sys.cmds.includes(`mv -f ${FILE}.tmp-vars ${FILE}`));
  assert.ok(sys.cmds.includes("systemctl restart forex-ai"));

  // Only 5 copies are kept.
  for (let i = 0; i < 7; i++) sys.files.set(`${FILE}.bak-vars-2026010100000${i}`, "old");
  ACTIONS.owner_env_set(sys, { app: "forex-ai", changes: { MAX_DAILY_LOSS_PCT: "3" } });
  assert.equal([...sys.files.keys()].filter((k) => k.startsWith(`${FILE}.bak-vars-`)).length, 5);

  // Nothing changed and no restart: the file isn't touched.
  const before = sys.cmds.length;
  assert.deepEqual(ACTIONS.owner_env_set(sys, { app: "forex-ai", changes: { MAX_DAILY_LOSS_PCT: "3" } }), { changed: [], restarted: false, active: true });
  assert.ok(!sys.cmds.slice(before).some((c) => c.startsWith("mv")));
});

let app, admin, readonly;
const jobs = [];
before(async () => {
  ({ app } = await makeApp());
  const sys = fakeSystem();
  app.ctx.hostQueue = { enabled: true, run: async (job) => { jobs.push(job); const out = runJob(sys, job); if (!out.ok) throw new Error(out.error); return out.result; } };
  admin = await login(app, "praise@royalman.ng");
  readonly = await login(app, "ada@royalman.ng");
});
after(async () => { await app.close(); });

test("admin API: list, change and restart; secrets stay on the server; audited without values", async () => {
  const list = await admin("GET", "/api/owner-apps");
  assert.equal(list.statusCode, 200, list.body);
  assert.deepEqual(list.json().apps.map((a) => a.id), ["forex-ai", "wealthora", "royal-chat"]);

  const got = await admin("GET", "/api/owner-apps/forex-ai/variables");
  assert.equal(got.statusCode, 200, got.body);
  assert.ok(!got.body.includes("sk-secret-value"));
  assert.equal(got.json().vars.find((v) => v.key === "MAX_CONSECUTIVE_LOSSES").value, "100");

  assert.equal((await admin("GET", "/api/owner-apps/nope/variables")).statusCode, 404);
  assert.equal((await admin("PUT", "/api/owner-apps/forex-ai/variables", { changes: { PORT: "1" } })).statusCode, 400);
  assert.equal((await admin("PUT", "/api/owner-apps/forex-ai/variables", { changes: {} })).statusCode, 400);

  const put = await admin("PUT", "/api/owner-apps/forex-ai/variables", { changes: { MAX_CONSECUTIVE_LOSSES: "5", MAX_CONCURRENT_POSITIONS: "6", MAX_DAILY_LOSS_PCT: "2", OPENAI_API_KEY: "sk-new-secret" }, restart: true });
  assert.equal(put.statusCode, 200, put.body);
  assert.equal(put.json().restarted, true);
  assert.equal(jobs.at(-1).action, "owner_env_set");
  const { rows: [a] } = await app.ctx.db.query("SELECT action, target, detail FROM audit_log WHERE action = 'owner_env.set' ORDER BY id DESC LIMIT 1");
  assert.equal(a.target, "forex-ai");
  assert.ok(!JSON.stringify(a.detail).includes("sk-new-secret"), "values are never audited");

  assert.equal((await readonly("GET", "/api/owner-apps/forex-ai/variables")).statusCode, 403);
});

// A pretend server for Forex AI's deployments: three versions, the newest live, a bare git clone.
function deploySystem({ healthy = true } = {}) {
  const REL = "/srv/forex-ai/releases", STATE = "/var/lib/royalman/forex-deploy.json";
  const files = new Map([[FILE, TEXT], [STATE, JSON.stringify({ live: "c".repeat(40), previous: "b".repeat(40) })]]);
  for (const r of ["20261221142909-aaaaaaa", "20261221144910-bbbbbbb", "20261221145910-ccccccc"]) files.set(`${REL}/${r}/.next/BUILD_ID`, "x");
  files.set(`${REL}/20261221145910-ccccccc/.trading-paused-live`, "1");
  let current = `${REL}/20261221145910-ccccccc`, deploying = false;
  const cmds = [];
  const sys = {
    files, cmds, setDeploying: (v) => { deploying = v; },
    run: (c, a) => {
      cmds.push([c, ...a].join(" "));
      if (c === "readlink") return current + "\n";
      if (c === "ln") current = a[1];
      if (c === "find" && a.includes("-type")) return ["20261221142909-aaaaaaa", "20261221144910-bbbbbbb", "20261221145910-ccccccc", "junk"].join("\n");
      if (c === "find") return [...files.keys()].filter((k) => k.startsWith(`${a[0]}/.trading-paused`)).join("\n");
      if (c === "git" && a[2] === "log" && a[3] === "-12") return `${"d".repeat(40)}\t1766300000\tNewest commit\n${"c".repeat(40)}\t1766290000\tLive commit\n`;
      if (c === "git" && a[2] === "rev-parse") return (a[3] === "main" ? "d".repeat(40) : a[3].padEnd(40, a[3][0])) + "\n";
      if (c === "git" && a[2] === "log") return "Old commit\n";
      if (c === "systemctl" && a[0] === "is-active") { if (a[1] === "forex-deploy.service" && !deploying) throw new Error("inactive"); return a[1] === "forex-deploy.service" ? "activating\n" : "active\n"; }
      if (c === "curl") { if (!healthy && current.endsWith("aaaaaaa")) throw new Error("refused"); return "200"; }
      if (c === "journalctl") return `2026-12-21T20:00:00+0100 host next[1]: started\n2026-12-21T20:00:01+0100 host next[1]: calling with sk-secret-value now\n`;
      if (c === "mv") { files.set(a.at(-1), files.get(a.at(-2))); files.delete(a.at(-2)); }
      return "";
    },
    write: (f, t) => files.set(f, t), read: (f) => { if (!files.has(f)) throw new Error("ENOENT"); return files.get(f); },
    exists: (f) => files.has(f) || [...files.keys()].some((k) => k.startsWith(f + "/")), remove: (f) => files.delete(f), mkdir: () => {},
  };
  return { sys, STATE, current: () => current };
}

test("logs: newest lines, secret values blanked", () => {
  const { sys } = deploySystem();
  const r = ACTIONS.owner_logs(sys, { app: "forex-ai", lines: 100 });
  assert.equal(r.lines.length, 2);
  assert.ok(!r.lines.join("\n").includes("sk-secret-value"));
  assert.match(r.lines[1], /calling with •••••• now/);
  assert.ok(sys.cmds.includes("journalctl -u forex-ai -n 100 --no-pager -o short-iso"));
  assert.equal(runJob(sys, { action: "owner_deploys", app: "wealthora" }).ok, false, "Wealthora isn't deployed from here");
});

test("deployments: list, roll back (trading pauses carried over, hold set), failed roll back comes back, pause, redeploy", () => {
  const { sys, STATE, current } = deploySystem();
  const d = ACTIONS.owner_deploys(sys, { app: "forex-ai" });
  assert.deepEqual(d.releases.map((r) => [r.sha, r.live]), [["ccccccc", true], ["bbbbbbb", false], ["aaaaaaa", false]]);
  assert.equal(d.commits[0].message, "Newest commit");
  assert.equal(d.updating, false);

  assert.equal(runJob(sys, { action: "owner_rollback", app: "forex-ai", release: "../../etc" }).ok, false);
  assert.match(runJob(sys, { action: "owner_rollback", app: "forex-ai", release: "20261221145910-ccccccc" }).error, /already live/);
  const r = ACTIONS.owner_rollback(sys, { app: "forex-ai", release: "20261221144910-bbbbbbb" });
  assert.equal(r.live, "20261221144910-bbbbbbb");
  assert.ok(current().endsWith("bbbbbbb"));
  assert.ok(sys.cmds.some((c) => c.startsWith("cp -p /srv/forex-ai/releases/20261221145910-ccccccc/.trading-paused-live")), "pause switch carried over");
  const st = JSON.parse(sys.files.get(STATE));
  assert.equal(st.live, "b".repeat(40));
  assert.equal(st.hold, "d".repeat(40), "auto-deploy leaves the newest commit alone");
  assert.equal(st.history[0].kind, "rollback");

  // An update is running: no roll back, no redeploy.
  sys.setDeploying(true);
  assert.match(runJob(sys, { action: "owner_rollback", app: "forex-ai", release: "20261221142909-aaaaaaa" }).error, /being installed/);
  assert.match(runJob(sys, { action: "owner_redeploy", app: "forex-ai" }).error, /being installed/);
  sys.setDeploying(false);

  assert.deepEqual(ACTIONS.owner_autodeploy(sys, { app: "forex-ai", on: false }), { paused: true });
  assert.equal(JSON.parse(sys.files.get(STATE)).paused, true);
  assert.equal(JSON.parse(sys.files.get(STATE)).hold, "d".repeat(40), "the rest of the state is kept");

  ACTIONS.owner_redeploy(sys, { app: "forex-ai" });
  assert.ok(sys.files.has("/var/lib/royalman/forex-deploy.force"));
  assert.ok(sys.cmds.includes("systemctl start --no-block forex-deploy.service"));
});

test("a version that doesn't start: the live one comes back", () => {
  const { sys, current } = deploySystem({ healthy: false });
  const r = runJob(sys, { action: "owner_rollback", app: "forex-ai", release: "20261221142909-aaaaaaa" });
  assert.equal(r.ok, false);
  assert.match(r.error, /didn't start/);
  assert.ok(current().endsWith("ccccccc"));
});

test("metrics: CPU from the cgroup between readings, memory, restarts, 24 hours kept", async () => {
  const { sampleApps } = await import("../../../scripts/linux/app-metrics.mjs");
  const store = new Map();
  let ns = 1e9;
  const fsys = {
    readFileSync: (f) => { if (f.endsWith("cpuacct.usage")) return String(ns); if (store.has(f)) return store.get(f); throw new Error("ENOENT"); },
    writeFileSync: (f, t) => store.set(f, t), renameSync: (a, b) => { store.set(b, store.get(a)); store.delete(a); },
  };
  const show = (unit) => ({ ActiveState: unit === "royal-chat" ? "inactive" : "active", MemoryCurrent: "314572800", NRestarts: "1", ActiveEnterTimestamp: "Mon 2026-12-21 16:03:38 WAT" });
  const t = Date.UTC(2026, 11, 21, 20);
  sampleApps({ now: t - 25 * 3600_000, file: "/m.json", fsys, show });
  sampleApps({ now: t - 120_000, file: "/m.json", fsys, show });
  ns += 12e9; // 12 s of CPU in 120 s = 10 %
  const data = sampleApps({ now: t, file: "/m.json", fsys, show });
  const f = data["forex-ai"].points;
  assert.equal(f.length, 2, "readings older than 24 hours are dropped");
  assert.equal(f.at(-1).cpu, 10);
  assert.equal(f.at(-1).mem, 314572800);
  assert.equal(data["royal-chat"].points.at(-1).up, false);
  assert.equal(data["royal-chat"].points.at(-1).mem, null);
});

test("admin API: logs, deployments, roll back, auto-deploy, metrics", async () => {
  const { sys } = deploySystem();
  app.ctx.hostQueue = { enabled: true, run: async (job) => { const out = runJob(sys, job); if (!out.ok) throw new Error(out.error); return out.result; } };
  const fs = await import("node:fs"), os = await import("node:os"), path = await import("node:path");
  app.ctx.appMetricsFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rc-m-")), "m.json");
  fs.writeFileSync(app.ctx.appMetricsFile, JSON.stringify({ "forex-ai": { points: [{ t: 1, up: true, cpu: 2, mem: 3, restarts: 0 }], since: "x" } }));

  assert.equal((await admin("GET", "/api/owner-apps")).json().apps.find((a) => a.id === "forex-ai").deploys, true);
  const logs = await admin("GET", "/api/owner-apps/forex-ai/logs?lines=100");
  assert.equal(logs.statusCode, 200, logs.body);
  assert.ok(!logs.body.includes("sk-secret-value"));
  assert.equal((await admin("GET", "/api/owner-apps/forex-ai/deploys")).json().releases.length, 3);
  assert.equal((await admin("GET", "/api/owner-apps/wealthora/deploys")).statusCode, 404);
  assert.equal((await admin("POST", "/api/owner-apps/forex-ai/rollback", { release: "nope" })).statusCode, 400);
  const rb = await admin("POST", "/api/owner-apps/forex-ai/rollback", { release: "20261221144910-bbbbbbb" });
  assert.equal(rb.statusCode, 200, rb.body);
  assert.equal((await admin("POST", "/api/owner-apps/forex-ai/autodeploy", { on: false })).json().paused, true);
  assert.equal((await admin("GET", "/api/owner-apps/forex-ai/metrics")).json().points[0].cpu, 2);
  assert.equal((await readonly("POST", "/api/owner-apps/forex-ai/redeploy")).statusCode, 403);
  const { rows } = await app.ctx.db.query("SELECT action FROM audit_log WHERE action LIKE 'owner_app.%' ORDER BY id");
  assert.deepEqual(rows.map((r) => r.action), ["owner_app.rollback", "owner_app.autodeploy_off"]);
});

test("database updates: waiting list, already-there ones only recorded, backup first, a failure stops the rest", () => {
  const DIR = "/srv/forex-ai/current/drizzle";
  const files = new Map([
    [`${DIR}/meta/_journal.json`, JSON.stringify({ entries: [{ tag: "0012_old", when: 100 }, { tag: "0013_by_hand", when: 200 }, { tag: "0014_new", when: 300 }, { tag: "0015_bad", when: 400 }] })],
    [`${DIR}/0013_by_hand.sql`, 'CREATE TABLE "made_by_hand" (\n\t"id" text PRIMARY KEY NOT NULL\n);\n'],
    [`${DIR}/0014_new.sql`, 'ALTER TABLE "x" ADD COLUMN "y" text;'],
    [`${DIR}/0015_bad.sql`, 'ALTER TABLE "nope" ADD COLUMN "z" text;'],
  ]);
  const psqlIn = [], cmds = [];
  let deploying = false;
  const sys = {
    run: (c, a, input) => {
      cmds.push([c, ...a].join(" "));
      if (c === "systemctl") { if (!deploying) throw new Error("inactive"); return "activating\n"; }
      if (c === "runuser" && a.includes("pg_dump")) return "-- dump\n-- PostgreSQL database dump complete\n";
      if (c === "runuser" && a.includes("-c")) {
        const q = a.at(-1);
        if (q.includes("__drizzle_migrations")) return "100|13\n";
        if (q.includes("made_by_hand")) return "t\n";
        return "f\n";
      }
      if (c === "runuser" && a.includes("psql")) { psqlIn.push(input); if (input.includes('"nope"')) { const e = new Error("x"); e.stderr = Buffer.from('ERROR:  relation "nope" does not exist'); throw e; } return ""; }
      if (c === "find") return "";
      return "";
    },
    write: (f, t) => files.set(f, t), read: (f) => { if (!files.has(f)) throw new Error("ENOENT"); return files.get(f); },
    exists: (f) => files.has(f), remove: (f) => files.delete(f), mkdir: () => {},
  };
  const st = ACTIONS.owner_db_status(sys, { app: "forex-ai" });
  assert.deepEqual(st.pending.map((u) => [u.tag, u.there]), [["0013_by_hand", true], ["0014_new", false], ["0015_bad", false]]);
  assert.equal(st.done, 13);
  assert.equal(runJob(sys, { action: "owner_db_status", app: "wealthora" }).ok, false);

  // Only exactly the list that was shown runs.
  assert.match(runJob(sys, { action: "owner_db_update", app: "forex-ai", tags: ["0014_new"] }).error, /reload/);
  deploying = true;
  assert.match(runJob(sys, { action: "owner_db_update", app: "forex-ai", tags: st.pending.map((u) => u.tag) }).error, /being installed/);
  deploying = false;

  const r = runJob(sys, { action: "owner_db_update", app: "forex-ai", tags: st.pending.map((u) => u.tag) });
  assert.equal(r.ok, false);
  assert.match(r.error, /0015_bad failed, so it wasn't changed .*relation "nope".*done before it: 0013_by_hand, 0014_new; backup: app_forexai-before-update-/);
  assert.ok(cmds.findIndex((c) => c.includes("pg_dump")) < cmds.findIndex((c) => c.includes("--single-transaction")), "backup before any change");
  assert.ok([...files.keys()].some((f) => /^\/var\/backups\/forex-ai\/app_forexai-before-update-\d{14}\.sql$/.test(f)));
  // 0013 was only recorded (its table is already there); 0014 ran with its record, as the app's own role.
  assert.ok(!psqlIn[0].includes("CREATE TABLE") && psqlIn[0].includes("INSERT INTO drizzle.__drizzle_migrations") && psqlIn[0].includes(", 200);"));
  assert.ok(psqlIn[1].includes('ALTER TABLE "x"') && psqlIn[1].includes(", 300);") && psqlIn[1].startsWith("SET ROLE forexai;"));
  const hash = createHash("sha256").update(files.get(`${DIR}/0014_new.sql`)).digest("hex");
  assert.ok(psqlIn[1].includes(`'${hash}'`), "same record drizzle itself writes");

  // A backup that didn't finish stops everything.
  const bad = { ...sys, run: (c, a, i) => (c === "runuser" && a.includes("pg_dump") ? "-- half" : sys.run(c, a, i)) };
  psqlIn.length = 0;
  assert.match(runJob(bad, { action: "owner_db_update", app: "forex-ai", tags: st.pending.map((u) => u.tag) }).error, /backup didn't finish/);
  assert.equal(psqlIn.length, 0);
});

test("database updates: which ones are safe to run by themselves", async () => {
  const { classify } = await import("../../../scripts/linux/forex-db.mjs");
  const safe = [
    'CREATE TABLE "auto_execution_attempt_log" (\n\t"id" text PRIMARY KEY NOT NULL,\n\t"deleted_at" timestamp with time zone,\n\t"note" text DEFAULT \'DROP TABLE x; UPDATE y\'\n);\n',
    'ALTER TABLE "trade" ADD CONSTRAINT "trade_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;',
    'CREATE INDEX "trade_user_idx" ON "trade" USING btree ("user_id");--> statement-breakpoint\nALTER TABLE "trade" ADD COLUMN "tier" text DEFAULT \'a\' NOT NULL;',
    'CREATE TYPE "public"."side" AS ENUM(\'buy\', \'sell\');',
  ];
  for (const s of safe) assert.equal(classify(s).safe, true, s);
  const risky = [
    'DROP TABLE "old";', 'ALTER TABLE "a" RENAME COLUMN "b" TO "c";', 'ALTER TABLE "a" ALTER COLUMN "b" SET DATA TYPE integer;',
    'UPDATE "a" SET "b" = 1;', 'DELETE FROM "a";', 'ALTER TABLE "a" DROP COLUMN "b";',
    'ALTER TABLE "a" ADD COLUMN "b" text; DROP TABLE "c";', // hidden on one line
    'DO $$ BEGIN ALTER TABLE "a" ADD CONSTRAINT "f" FOREIGN KEY ("b") REFERENCES "c"("id"); EXCEPTION WHEN duplicate_object THEN null; END $$;',
    'CREATE INDEX CONCURRENTLY "i" ON "a" ("b");', 'GRANT ALL ON "a" TO public;', '', '-- nothing\n',
  ];
  for (const s of risky) assert.equal(classify(s).safe, false, s);
  assert.match(classify('DROP TABLE "old";').why, /DROP/);
});

test("database updates: a version held back for one is installed after the admin runs it", () => {
  const W = "/var/lib/royalman/forex-db-waiting", STATE = "/var/lib/royalman/forex-deploy.json", sha = "e".repeat(40);
  const files = new Map([
    [STATE, JSON.stringify({ live: "c".repeat(40), failed: sha, dbWaiting: { sha, message: "Drop old table", at: "2026-12-22T00:00:00Z" }, history: [] })],
    [`${W}/meta/_journal.json`, JSON.stringify({ entries: [{ tag: "0013_old", when: 100 }, { tag: "0014_drop", when: 200 }] })],
    [`${W}/0014_drop.sql`, 'DROP TABLE "old";'],
    ["/srv/forex-ai/current/drizzle/meta/_journal.json", JSON.stringify({ entries: [{ tag: "0013_old", when: 100 }] })],
  ]);
  const cmds = [], psqlIn = [];
  const sys = {
    run: (c, a, input) => {
      cmds.push([c, ...a].join(" "));
      if (c === "systemctl" && a[0] === "is-active") throw new Error("inactive");
      if (c === "runuser" && a.includes("pg_dump")) return "-- PostgreSQL database dump complete\n";
      if (c === "runuser" && a.includes("-c")) return a.at(-1).includes("__drizzle_migrations") ? "100|14\n" : "f\n";
      if (c === "runuser" && a.includes("psql")) psqlIn.push(input);
      if (c === "mv") { files.set(a.at(-1), files.get(a.at(-2))); files.delete(a.at(-2)); }
      return "";
    },
    write: (f, t) => files.set(f, t), read: (f) => { if (!files.has(f)) throw new Error("ENOENT"); return files.get(f); },
    exists: (f) => files.has(f), remove: (f) => files.delete(f), mkdir: () => {},
  };
  const st = ACTIONS.owner_db_status(sys, { app: "forex-ai" });
  assert.equal(st.waitingFor.sha, sha);
  assert.deepEqual(st.pending.map((u) => [u.tag, u.safe]), [["0014_drop", false]]);
  assert.match(st.pending[0].why, /DROP/);
  const r = ACTIONS.owner_db_update(sys, { app: "forex-ai", tags: ["0014_drop"] });
  assert.deepEqual(r.applied, [{ tag: "0014_drop", how: "ran" }]);
  assert.equal(r.deploying, true);
  assert.ok(psqlIn[0].includes('DROP TABLE "old"'));
  assert.ok(files.has("/var/lib/royalman/forex-deploy.force"), "the held-back version is installed next");
  assert.ok(cmds.includes("systemctl start --no-block forex-deploy.service"));
  assert.equal(JSON.parse(files.get(STATE)).dbWaiting, null);
  // Back to the live version's list now: nothing waiting.
  assert.match(runJob(sys, { action: "owner_db_update", app: "forex-ai", tags: [] }).error, /already up to date/);
});

test("performance: read-only query of the closed trades, plus the safety limits (no secrets)", () => {
  const cmds = [];
  const sys = {
    run: (c, a) => { cmds.push([c, ...a]); return '{"summary":[{"account":"live","trades":2,"net":-3.5}, \n {"account":"demo","trades":1,"net":2}],"months":[],"pairs":[],"reasons":[],"curve":[],"lastTrade":{}}\n'; },
    read: () => TEXT, exists: () => true, write: () => {}, remove: () => {},
  };
  const r = ACTIONS.owner_perf(sys, { app: "forex-ai" });
  assert.equal(r.summary[0].net, -3.5);
  assert.deepEqual(r.limits, { MAX_CONSECUTIVE_LOSSES: "100", MAX_CONCURRENT_POSITIONS: "20", MAX_DAILY_LOSS_PCT: "5" });
  assert.ok(!JSON.stringify(r).includes("sk-secret-value"));
  const args = cmds[0];
  assert.ok(args.includes("SET default_transaction_read_only = on"), "read-only session");
  assert.ok(args.at(-1).startsWith("SELECT json_build_object("));
  assert.equal(runJob(sys, { action: "owner_perf", app: "royal-chat" }).ok, false);
});
