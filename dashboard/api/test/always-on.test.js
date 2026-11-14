import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { parseDays, parseHHMM, deployBlock, healthTriesFor } from "../src/lib/always-on.js";
import { createNativeDeployer } from "../src/deploy/native-pipeline.js";
import { createNativeRuntime } from "../src/runtime/native.js";
import { createAppMonitor } from "../src/lib/app-monitor.js";
import { makeApp, login } from "./helpers.js";

// 9 Nov 2026 is a Monday, 14 Nov a Saturday. All times UTC.
const MON = (hhmm) => new Date(`2026-11-09T${hhmm}:00Z`);
const SAT = (hhmm) => new Date(`2026-11-14T${hhmm}:00Z`);
const london = { name: "Forex AI", stack_config: { noDeployHours: [{ days: "mon-fri", from: "07:00", to: "11:00" }] } };

test("no-deploy hours: weekday window, weekends free, windows across midnight", () => {
  assert.deepEqual([...parseDays("mon-fri")], [1, 2, 3, 4, 5]);
  assert.deepEqual([...parseDays("fri-mon")].sort(), [0, 1, 5, 6]);
  assert.equal(parseDays("daily").size, 7);
  for (const bad of ["weekdays", "mon-xyz", ""]) assert.throws(() => parseDays(bad), undefined, bad);
  assert.equal(parseHHMM("24:00"), 1440);
  for (const bad of ["7:00", "24:30", "12:60"]) assert.throws(() => parseHHMM(bad), undefined, bad);

  assert.equal(deployBlock(london, MON("06:59")), null);
  const b = deployBlock(london, MON("07:00"));
  assert.equal(b.untilText, "11:00 UTC");
  assert.equal(b.text, "07:00–11:00 UTC Mon-Fri");
  assert.ok(deployBlock(london, MON("10:59")));
  assert.equal(deployBlock(london, MON("11:00")), null);
  assert.equal(deployBlock(london, SAT("08:00")), null, "weekends are the safe time");

  const tokyo = { stack_config: { noDeployHours: [{ days: "sun-thu", from: "23:00", to: "04:00" }] } };
  assert.equal(deployBlock(tokyo, new Date("2026-11-08T23:30:00Z")).until.toISOString(), "2026-11-09T04:00:00.000Z", "Sunday 23:30 → Monday 04:00");
  assert.ok(deployBlock(tokyo, MON("03:00")), "the window started on Sunday");
  assert.equal(deployBlock(tokyo, SAT("02:00")), null, "Friday isn't a start day");
});

test("health grace: per-app seconds, else the platform default", () => {
  assert.equal(healthTriesFor({ stack_config: { healthGraceSec: 300 } }, { healthTries: 30, healthIntervalMs: 2000 }), 150);
  assert.equal(healthTriesFor({ stack_config: {} }, { healthTries: 30, healthIntervalMs: 2000 }), 30);
});

// ---------- the native deploy pipeline with a runtime stand-in that records what happens, in order ----------
function harness({ single = true, healthy = true, candidateWontStop = false, live = true, pruneFails = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rc-always-on-"));
  const events = [];
  const old = live ? { sha: "0ld0000aaaa", dir: path.join(root, "old"), pid: 111, port: 4101 } : null;
  let launched = 0;
  const runtime = {
    releasesDir: (id) => path.join(root, id, "releases"),
    appEnv: (x) => x,
    current: () => old, previous: () => null,
    async exec() {},
    async launch(app, rel) { launched++; events.push(`launch ${rel.sha.slice(0, 3)}`); return { sha: rel.sha, dir: rel.dir, pid: 200 + launched, port: 4200 }; },
    async probe() { events.push("probe"); return healthy; },
    async stopAndWait(pid) { events.push(`stop ${pid}`); if (candidateWontStop && pid > 200) throw new Error(`the old process (pid ${pid}) did not stop`); },
    hold: () => events.push("hold"), release: () => events.push("release"), trackCandidate: (id, pid) => events.push(`track ${pid}`),
    discard: (p) => events.push(`discard ${p.pid}`),
    promote: () => events.push("promote"), prune: () => { if (pruneFails) throw new Error("disk full"); },
    async restartCurrent() { events.push("restart old"); return true; },
  };
  const source = { async fetch() { const dir = fs.mkdtempSync(path.join(root, "src-")); fs.writeFileSync(path.join(dir, "package.json"), "{}"); return { dir, sha: "new1111bbbb", message: "fix" }; } };
  const db = { async query(sql) { return /INSERT INTO deployments/.test(sql) ? { rows: [{ id: 1 }] } : { rows: [] }; } };
  const app = { id: "forex", name: "Forex AI", health_path: "/api/version", stack_config: single ? { singleInstance: true } : {} };
  const deployer = createNativeDeployer({ db, runtime, source, cfg: { healthTries: 2, healthIntervalMs: 0 }, envFor: async () => ({}) });
  return { events, app, deployer };
}
const run = async (h) => (await h.deployer.deploy(h.app)).done;

test("single instance: the new version is built while the old serves, the old stops completely before the new starts", async () => {
  const h = harness();
  assert.equal((await run(h)).ok, true);
  assert.deepEqual(h.events, ["hold", "stop 111", "hold", "launch new", "track 201", "probe", "promote"]);
});

test("normal apps keep the zero-downtime order: new starts next to the old, nothing is stopped first", async () => {
  const h = harness({ single: false });
  assert.equal((await run(h)).ok, true);
  assert.deepEqual(h.events, ["launch new", "probe", "promote"]);
});

test("single instance: a failed health check stops the new version, then starts the old one again", async () => {
  const h = harness({ healthy: false });
  const r = await run(h);
  assert.equal(r.ok, false);
  assert.match(r.error, /health check/);
  assert.deepEqual(h.events.slice(-5), ["probe", "stop 201", "release", "restart old", "release"]);
  assert.ok(h.events.indexOf("stop 201") < h.events.indexOf("restart old"), "never two copies, even when rolling back");
});

test("single instance: if the new version won't stop, the old one is NOT started (one stuck copy beats two)", async () => {
  const h = harness({ healthy: false, candidateWontStop: true });
  assert.equal((await run(h)).ok, false);
  assert.ok(!h.events.includes("restart old"));
  assert.equal(h.events.at(-1), "stop 201", "the hold stays on, so the crash watchdog can't start the old one either");
  assert.ok(!h.events.includes("release"));
});

test("single instance: a failure after the switch leaves the new version alone — the old one is not brought back", async () => {
  const h = harness({ pruneFails: true });
  assert.equal((await run(h)).ok, false);
  assert.ok(h.events.includes("promote"));
  assert.ok(!h.events.includes("restart old"));
  assert.ok(!h.events.some((e) => e === "stop 201"), "the live new version is not stopped");
});

test("deploys inside the no-deploy hours are refused before anything runs", async () => {
  const h = harness();
  h.app.stack_config.noDeployHours = [{ days: "daily", from: "00:00", to: "24:00" }];
  await assert.rejects(h.deployer.deploy(h.app), (e) => e.statusCode === 409 && /paused during/.test(e.message));
  assert.deepEqual(h.events, []);
});

// ---------- the real runtime: stopping for good, the watchdog hold, crash mid-deploy ----------
const sleeper = () => {
  const c = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: process.platform !== "win32", stdio: "ignore" });
  c.unref();
  return c.pid;
};
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
function realRuntime(state) {
  const appsDir = fs.mkdtempSync(path.join(os.tmpdir(), "rc-apps-"));
  if (state) fs.writeFileSync(path.join(appsDir, "state.json"), JSON.stringify(state));
  const asked = [];
  const db = { async query(sql, params) { asked.push(params?.[0]); return { rows: [] }; } };
  return { rt: createNativeRuntime({ appsDir, appPortRange: [4100, 4999] }, { db }), asked, appsDir };
}

test("stopAndWait returns only once the process is really gone", async () => {
  const pid = sleeper();
  const { rt } = realRuntime();
  assert.ok(isAlive(pid));
  await rt.stopAndWait(pid, { graceMs: 3000 });
  assert.equal(isAlive(pid), false);
});

test("the crash watchdog leaves a held app alone (a single-instance deploy stopped it on purpose)", async () => {
  const dead = { sha: "abc1234", dir: os.tmpdir(), pid: 2_000_000_000, port: 4100 };
  const held = realRuntime({ forex: { current: dead, previous: null, stopped: false } });
  held.rt.hold("forex");
  await held.rt.boot(); held.rt.stopAll();
  assert.equal(held.asked.includes("forex"), false, "not revived while held");

  const free = realRuntime({ forex: { current: dead, previous: null, stopped: false } });
  await free.rt.boot(); free.rt.stopAll();
  assert.ok(free.asked.includes("forex"), "an unheld dead app is revived as before");
});

test("after an API crash mid-deploy, boot stops the half-started copy before the live one comes back", async () => {
  const candidate = sleeper();
  const { rt, appsDir } = realRuntime({ forex: { current: null, previous: null, stopped: false, candidatePid: candidate } });
  await rt.boot(); rt.stopAll();
  assert.equal(isAlive(candidate), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(appsDir, "state.json"), "utf8")).forex.candidatePid, undefined);
});

// ---------- the health monitor ----------
function monitorHarness({ responses, env = { DASHBOARD_ACCESS_PASSWORD: "pw", ALERT_WEBHOOK_URL: "https://api.telegram.org/botX/sendMessage?chat_id=1" } }) {
  const sent = [], fetched = [];
  const app = { id: "forex", name: "Forex AI", status: "running", stack_config: { monitor: { preset: "forex-ai" } } };
  const fetchImpl = async (url, init) => {
    const p = new URL(url).pathname;
    fetched.push({ p, auth: init.headers.authorization });
    const r = typeof responses === "function" ? responses(p) : responses[p];
    if (r instanceof Error) throw r;
    return { status: r.status ?? 200, json: async () => r.body };
  };
  const alerts = {
    monitorProblem: async (a, key, d, o) => sent.push({ kind: "problem", key, ...d, webhookUrl: o.webhookUrl }),
    monitorRecovered: async (a, key, title) => sent.push({ kind: "ok", key, title }),
  };
  const mon = createAppMonitor({ db: { query: async () => ({ rows: [app] }) }, runtime: { portOf: () => 4100 }, deployer: { isRunning: () => false }, envFor: async () => env, alerts, cfg: {}, fetchImpl });
  return { mon, sent, fetched };
}
const healthy = { "/api/connection-status": { body: { status: "live", source: "live" } }, "/api/engine-mode": { body: { mode: "live" } }, "/api/system-alerts": { body: { highestSeverity: null, alerts: [] } } };

test("monitor: a broker disconnect alerts after 10 minutes on a weekday, then says when it's fixed", async () => {
  let conn = { status: "reconnecting", source: "live" };
  const h = monitorHarness({ responses: (p) => (p === "/api/connection-status" ? { body: conn } : healthy[p]) });
  await h.mon.tick(MON("08:00"));
  await h.mon.tick(MON("08:05"));
  assert.equal(h.sent.length, 0, "a short blip is not an alert");
  await h.mon.tick(MON("08:10"));
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].title, "broker disconnected");
  assert.match(h.sent[0].text, /"reconnecting"/);
  assert.match(h.sent[0].webhookUrl, /api\.telegram\.org/, "also goes to the app's own ALERT_WEBHOOK_URL");
  await h.mon.tick(MON("08:15"));
  assert.equal(h.sent.length, 1, "one alert per episode");
  conn = { status: "live", source: "live" };
  await h.mon.tick(MON("08:20"));
  assert.deepEqual(h.sent.at(-1), { kind: "ok", key: "broker", title: "broker disconnected — resolved" });
  assert.ok(h.fetched.every((f) => f.auth === `Basic ${Buffer.from("royalman-monitor:pw").toString("base64")}`));
});

test("monitor: the market is closed at the weekend, so a disconnect or ANALYSIS mode is not an alert", async () => {
  const h = monitorHarness({ responses: { ...healthy, "/api/connection-status": { body: { status: "disconnected" } }, "/api/engine-mode": { body: { mode: "analysis" } } } });
  for (const t of ["08:00", "09:00", "10:00"]) await h.mon.tick(SAT(t));
  assert.equal(h.sent.length, 0);
});

test("monitor: stuck in ANALYSIS for 15 weekday minutes alerts; a critical system alert alerts at once with its detail", async () => {
  const h = monitorHarness({ responses: { ...healthy, "/api/engine-mode": { body: { mode: "analysis" } }, "/api/system-alerts": { body: { highestSeverity: "critical", alerts: [{ severity: "critical", title: "Daily loss limit hit", detail: "Trading halted" }] } } } });
  await h.mon.tick(MON("12:00"));
  assert.deepEqual(h.sent.map((s) => s.key), ["alerts"]);
  assert.match(h.sent[0].text, /Daily loss limit hit: Trading halted/);
  await h.mon.tick(MON("12:15"));
  assert.deepEqual(h.sent.map((s) => s.key), ["alerts", "mode"]);
});

test("monitor: an app that doesn't answer alerts once it has been down 5 minutes", async () => {
  const h = monitorHarness({ responses: () => new Error("connect ECONNREFUSED") });
  await h.mon.tick(MON("08:00"));
  assert.equal(h.sent.length, 0);
  await h.mon.tick(MON("08:05"));
  assert.deepEqual(h.sent.map((s) => [s.key, s.title]), [["down", "not answering"]]);
});

test("monitor: a refused password pauses it after one alert — it never keeps setting off the app's failed-login alerts", async () => {
  const h = monitorHarness({ responses: { "/api/connection-status": { status: 401 } } });
  await h.mon.tick(MON("08:00"));
  await h.mon.tick(MON("08:05"));
  assert.equal(h.fetched.length, 1, "one refused request, then no more");
  assert.deepEqual(h.sent.map((s) => s.key), ["auth"]);
  assert.match(h.mon.snapshot("forex").paused, /refused/);
  h.mon.resume("forex");
  await h.mon.tick(MON("08:10"));
  assert.equal(h.fetched.length, 2, "Resume tries again");
});

test("monitor: without the app's password set it doesn't call the protected endpoints at all", async () => {
  const h = monitorHarness({ responses: healthy, env: {} });
  await h.mon.tick(MON("08:00"));
  assert.equal(h.fetched.length, 0);
  assert.match(h.mon.snapshot("forex").paused, /DASHBOARD_ACCESS_PASSWORD is not set/);
});

// ---------- dashboard API ----------
let server, admin, ro, appId;
before(async () => {
  ({ app: server } = await makeApp());
  admin = await login(server, "praise@royalman.ng");
  ro = await login(server, "ada@royalman.ng");
  const list = (await admin("GET", "/api/apps")).json();
  appId = (list.list ?? list)[0].id;
});
after(async () => server.close());

test("always-on settings: the forex-ai preset in one call, other app settings kept, validated, admin only", async () => {
  await admin("PUT", `/api/apps/${appId}/alerts`, { email: "dev@acme.ng" });
  assert.equal((await ro("PUT", `/api/apps/${appId}/always-on`, { preset: "forex-ai" })).statusCode, 403);
  assert.equal((await admin("PUT", `/api/apps/${appId}/always-on`, { noDeployHours: [{ days: "weekdays", from: "07:00", to: "11:00" }] })).statusCode, 400);
  assert.equal((await admin("PUT", `/api/apps/${appId}/always-on`, { noDeployHours: [{ days: "mon-fri", from: "7am", to: "11:00" }] })).statusCode, 400);

  const r = await admin("PUT", `/api/apps/${appId}/always-on`, { preset: "forex-ai" });
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().singleInstance, true);
  assert.equal(r.json().healthGraceSec, 300);
  assert.deepEqual(r.json().noDeployHours, [{ days: "mon-fri", from: "07:00", to: "11:00" }]);
  assert.deepEqual(r.json().monitor, { preset: "forex-ai" });
  assert.equal((await ro("GET", `/api/apps/${appId}/alerts`)).json().email, "dev@acme.ng", "alert email untouched");

  const detail = (await admin("GET", `/api/apps/${appId}`)).json();
  const group = detail.settings.find((g) => g.group === "Always on");
  assert.ok(group.rows.some((row) => /single instance/.test(row.v)));
  assert.ok(group.rows.some((row) => /07:00–11:00 UTC Mon-Fri/.test(row.v)));

  const cleared = (await admin("PUT", `/api/apps/${appId}/always-on`, { singleInstance: false, monitor: null, healthGraceSec: null, noDeployHours: [] })).json();
  assert.equal(cleared.singleInstance, false);
  assert.equal(cleared.monitor, null);
  assert.equal(cleared.healthGraceSec, null);
});

test("deploys, rollbacks and restarts are refused inside the no-deploy hours", async () => {
  await admin("PUT", `/api/apps/${appId}/always-on`, { noDeployHours: [{ days: "daily", from: "00:00", to: "24:00" }] });
  for (const p of ["deploy", "restart"]) {
    const r = await admin("POST", `/api/apps/${appId}/${p}`);
    assert.equal(r.statusCode, 409, p);
    assert.match(r.json().error, /paused during 00:00–24:00 UTC daily/);
  }
  assert.ok((await admin("GET", `/api/apps/${appId}/always-on`)).json().blockedNow);
  await admin("PUT", `/api/apps/${appId}/always-on`, { noDeployHours: [] });
  assert.equal((await admin("POST", `/api/apps/${appId}/restart`)).statusCode, 200);
});

test("the Docker pipeline refuses single-instance apps: it would start the new copy next to the old one", async () => {
  const { rows: [a] } = await server.ctx.db.query("SELECT * FROM apps WHERE id = $1", [appId]);
  await assert.rejects(server.ctx.deployer.deploy({ ...a, stack_config: { singleInstance: true } }), (e) => e.statusCode === 409 && /native app runtime/.test(e.message));
});
