import { test, before, after } from "node:test";
import assert from "node:assert/strict";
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
