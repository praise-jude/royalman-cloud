import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseSchedule, createJobRunner } from "../src/lib/app-jobs.js";
import { makeApp, login } from "./helpers.js";

const at = (iso) => new Date(iso); // local time: these dates carry no zone, so they are read as server time

test("schedules: every N minutes, daily, weekdays, lists and ranges", () => {
  assert.equal(parseSchedule("*/15 * * * *")(at("2026-11-10T10:30:00")), true);
  assert.equal(parseSchedule("*/15 * * * *")(at("2026-11-10T10:31:00")), false);
  assert.equal(parseSchedule("0 2 * * *")(at("2026-11-10T02:00:00")), true);
  assert.equal(parseSchedule("0 2 * * *")(at("2026-11-10T03:00:00")), false);
  assert.equal(parseSchedule("0 8 * * 1")(at("2026-11-09T08:00:00")), true, "9 Nov 2026 is a Monday");
  assert.equal(parseSchedule("0 8 * * 7")(at("2026-11-08T08:00:00")), true, "7 means Sunday too");
  assert.equal(parseSchedule("0 9-17/4 1,15 * *")(at("2026-11-15T13:00:00")), true);
  for (const bad of ["* * * *", "61 * * * *", "a * * * *", "0 25 * * *", "*/0 * * * *"]) assert.throws(() => parseSchedule(bad), undefined, bad);
});

// A runtime stand-in: one live release, exec records commands and fails when told to.
function fakeRuntime(dir, { fail = false } = {}) {
  const ran = [];
  return {
    ran,
    current: () => ({ sha: "abc1234", dir }),
    logFile: () => path.join(dir, "app.log"),
    appEnv: (extra) => ({ NODE_ENV: "production", ...extra }),
    async exec(cmd, { cwd, env, onLine }) { ran.push({ cmd, cwd, env }); onLine?.("working"); if (fail) throw new Error('"node x.js" exited with code 1'); },
  };
}
const fakeDb = (apps) => {
  const saved = [];
  return { saved, async query(sql, params) { if (/FROM apps/.test(sql)) return { rows: apps }; saved.push(params); return { rows: [] }; } };
};

test("runner: due jobs run once in the app's release with its environment; output goes to the app log", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rc-jobs-"));
  const app = { id: "shop", name: "Shop", stack_config: { jobs: [{ id: "clean-1", name: "Cleanup", schedule: "0 2 * * *", command: "node cleanup.js" }, { id: "rep-1", name: "Report", schedule: "0 8 * * *", command: "node report.js" }] } };
  const rt = fakeRuntime(dir), db = fakeDb([app]);
  const runner = createJobRunner({ db, runtime: rt, envFor: async () => ({ DATABASE_URL: "postgres://x" }) });
  await runner.tick(at("2026-11-10T02:00:10"));
  await runner.tick(at("2026-11-10T02:00:40")); // same minute: not again
  // The job runs in the background: wait until its log is complete (deploys run tests while builds load the CPU).
  const logFile = path.join(dir, "app.log");
  for (let i = 0; i < 100 && !(fs.existsSync(logFile) && /\[job Cleanup\] done/.test(fs.readFileSync(logFile, "utf8")) && db.saved.length); i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(rt.ran.map((r) => r.cmd), ["node cleanup.js"]);
  assert.equal(rt.ran[0].cwd, dir);
  assert.equal(rt.ran[0].env.DATABASE_URL, "postgres://x");
  assert.match(fs.readFileSync(path.join(dir, "app.log"), "utf8"), /\[job Cleanup\] start[\s\S]*\[job Cleanup\] working[\s\S]*\[job Cleanup\] done/);
  assert.equal(JSON.parse(db.saved[0][2]).ok, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("runner: a failing job is recorded and its owner alerted", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rc-jobs-"));
  const app = { id: "shop", name: "Shop", stack_config: { jobs: [{ id: "clean-1", name: "Cleanup", schedule: "* * * * *", command: "node x.js" }] } };
  const alerted = [];
  const db = fakeDb([app]);
  const runner = createJobRunner({ db, runtime: fakeRuntime(dir, { fail: true }), envFor: async () => ({}), alerts: { jobFailed: async (a, j, e) => { alerted.push([a.id, j.name, e]); } } });
  const r = await runner.runJob(app, app.stack_config.jobs[0], "test");
  assert.equal(r.ok, false);
  assert.match(r.error, /exited with code 1/);
  assert.deepEqual(alerted[0].slice(0, 2), ["shop", "Cleanup"]);
  fs.rmSync(dir, { recursive: true, force: true });
});

let server, admin;
before(async () => { ({ app: server } = await makeApp()); admin = await login(server, "praise@royalman.ng"); });
after(async () => server.close());

test("API: jobs are validated and saved per app without touching its other settings", async () => {
  const list = (await admin("GET", "/api/apps")).json();
  const appId = (list.list ?? list)[0].id;
  assert.equal((await admin("PUT", `/api/apps/${appId}/jobs`, { jobs: [{ name: "Bad", schedule: "every day", command: "x" }] })).statusCode, 400);
  const ok = await admin("PUT", `/api/apps/${appId}/jobs`, { jobs: [{ name: "Nightly cleanup", schedule: "0 2 * * *", command: "node cleanup.js" }] });
  assert.equal(ok.statusCode, 200, ok.body);
  const got = (await admin("GET", `/api/apps/${appId}/jobs`)).json();
  assert.equal(got.jobs.length, 1);
  assert.match(got.jobs[0].id, /^nightly-cleanup-[0-9a-f]{6}$/);
  await admin("PUT", `/api/apps/${appId}/alerts`, { email: "dev@acme.ng" });
  assert.equal((await admin("GET", `/api/apps/${appId}/jobs`)).json().jobs.length, 1, "setting the alert email keeps the jobs");
  assert.equal((await admin("POST", `/api/apps/${appId}/jobs/nope/run`, {})).statusCode, 404);
});
