// Royalman Cloud backup for the home (Windows) install.
//   node scripts/windows/backup.mjs            run a backup now
// 1. pg_dump of the live database (custom format)        2. bundle of the config needed to rebuild the site
// 3. both encrypted with the BACKUP key (age)            4. written to C:\RoyalmanBackups, D:\RoyalmanBackups (second
//    hard drive, when present — survives the C: drive dying) and OneDrive (cloud copy)
// 5. the new backup is restored into a scratch database and checked, then the scratch copy is dropped
// 6. keeps 7 daily + 4 weekly copies; reports to the admin dashboard (Backups screen)
// The backup key lives in dashboard/api/.secrets/backup.key — keep a copy OFF this PC, or the cloud copies can't be opened.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const api = path.join(root, "dashboard", "api");
const age = await import(pathToFileURL(path.join(api, "node_modules", "age-encryption", "dist", "index.js")).href);
const PG = "C:/Program Files/PostgreSQL/16/bin";
// role.txt = "apps-only" on a PC that hosts only the apps (e.g. Forex AI) after Royalman Cloud moved to the server desktop:
// then only the apps are backed up, into their OWN folders, so two PCs sharing one OneDrive never prune each other's sets.
const roleFile = path.join(path.dirname(fileURLToPath(import.meta.url)), "role.txt");
const appsOnly = fs.existsSync(roleFile) && fs.readFileSync(roleFile, "utf8").trim() === "apps-only";
const LOCAL = appsOnly ? "C:/RoyalmanBackups/apps" : "C:/RoyalmanBackups";
const SECOND = fs.existsSync("D:/") ? (appsOnly ? "D:/RoyalmanBackups/apps" : "D:/RoyalmanBackups") : null;
const CLOUD = path.join(process.env.OneDrive || path.join(os.homedir(), "OneDrive"), appsOnly ? "Royalman Apps Backups" : "Royalman Cloud Backups");
const DESTS = [LOCAL, SECOND, CLOUD].filter(Boolean);
const destLabel = SECOND ? "C:\\RoyalmanBackups + D:\\RoyalmanBackups + OneDrive" : "C:\\RoyalmanBackups + OneDrive";
const logFile = path.join(api, ".logs", "backup.log");
fs.mkdirSync(path.dirname(logFile), { recursive: true });
const log = (m) => { const line = `${new Date().toISOString()} ${m}`; console.log(line); fs.appendFileSync(logFile, line + "\n"); };

function readEnv(file) {
  const out = {};
  for (const l of fs.readFileSync(file, "utf8").split(/\r?\n/)) { const m = /^([A-Z0-9_]+)=(.*)$/.exec(l); if (m) out[m[1]] = m[2]; }
  return out;
}
const env = readEnv(path.join(api, ".env.production"));
const dbSecrets = readEnv(path.join(api, ".db-secrets.local"));
const db = new URL(env.DATABASE_URL);

// Hosted apps that are part of Royalman Cloud: each gets its own database dump + config bundle inside the same
// backup set (royalman-<stamp>.<app>.*), and its own restore check. An app not installed on this PC is skipped.
const APPS_DIR = path.join(os.homedir(), "RoyalmanApps");
// Each app's own Cloudflare tunnel (config + credentials) travels with the app, not with Royalman Cloud.
const cf = path.join(os.homedir(), ".cloudflared");
const tunnelFiles = (yml) => {
  const f = path.join(cf, yml);
  if (!fs.existsSync(f)) return [];
  const id = /^tunnel:\s*(\S+)/m.exec(fs.readFileSync(f, "utf8"))?.[1];
  return [`.cloudflared/${yml}`, ...(id ? [`.cloudflared/${id}.json`] : [])];
};
const hostedApps = [
  { name: "forex-ai", label: "Forex AI", dir: path.join(APPS_DIR, "forex-ai"), envFile: ".env.production.local", minTables: 10,
    files: [".env.production.local", ".trading-paused", ".trading-paused-demo", "mt5-bridge/.env.demo", "mt5-bridge/.env.live"], homeFiles: tunnelFiles("forex.yml") },
].filter((a) => fs.existsSync(path.join(a.dir, a.envFile)));
const appHomeFiles = new Set(hostedApps.flatMap((a) => a.homeFiles));

async function backupKey() {
  const f = path.join(api, ".secrets", "backup.key");
  if (!fs.existsSync(f)) {
    const id = await age.generateIdentity();
    fs.writeFileSync(f, id + "\n", { mode: 0o600 });
    log("created a new backup key: dashboard/api/.secrets/backup.key — store a copy off this PC");
  }
  const identity = fs.readFileSync(f, "utf8").trim();
  return { identity, recipient: await age.identityToRecipient(identity) };
}

async function seal(buf, recipient) { const e = new age.Encrypter(); e.addRecipient(recipient); return Buffer.from(await e.encrypt(buf)); }
async function open(buf, identity) { const d = new age.Decrypter(); d.addIdentity(identity); return Buffer.from(await d.decrypt(buf)); }
const run = (exe, args, extraEnv = {}) => {
  const r = spawnSync(path.join(PG, exe), args, { env: { ...process.env, ...extraEnv }, encoding: "utf8", maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`${exe} failed: ${(r.stderr || r.error?.message || "").trim().slice(0, 400)}`);
  return r.stdout;
};

async function report(runs, restore) {
  const h = { "content-type": "application/json", "x-internal-token": env.INTERNAL_TOKEN };
  const base = `http://127.0.0.1:${env.PORT || 8080}/api/internal`;
  await fetch(`${base}/backup-runs`, { method: "POST", headers: h, body: JSON.stringify(runs) }).catch(() => {});
  if (restore) await fetch(`${base}/restore-test`, { method: "POST", headers: h, body: JSON.stringify(restore) }).catch(() => {});
}

function prune(dir, keep) {
  if (!fs.existsSync(dir)) return;
  const sets = [...new Set(fs.readdirSync(dir).filter((f) => f.endsWith(".age")).map((f) => f.split(".")[0]))].sort().reverse();
  for (const s of sets.slice(keep)) for (const f of fs.readdirSync(dir)) if (f.startsWith(s + ".")) fs.rmSync(path.join(dir, f));
}

const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "").replace(/^(\d{8})(\d{4})$/, "$1-$2"); // 20261021-1430
const name = `royalman-${stamp}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rcb-"));
let ok = false;
try {
  const { identity, recipient } = await backupKey();
  const pgEnv = { PGPASSWORD: decodeURIComponent(db.password) };

  // 1. database (skipped on an apps-only PC: Royalman Cloud's live database is on the server desktop)
  const dumpFile = path.join(tmp, "db.dump");
  if (!appsOnly) run("pg_dump.exe", ["-h", db.hostname, "-p", db.port || "5432", "-U", decodeURIComponent(db.username), "-Fc", "-f", dumpFile, db.pathname.slice(1)], pgEnv);
  const dump = appsOnly ? null : fs.readFileSync(dumpFile);

  // 2. config needed to rebuild (secrets included — that's why everything is encrypted)
  const files = { "dashboard/api/.env.production": path.join(api, ".env.production"), "dashboard/api/.db-secrets.local": path.join(api, ".db-secrets.local"),
    "dashboard/api/.secrets/age.key": path.join(api, ".secrets", "age.key"), ".cloudflared/royalman.yml": path.join(cf, "royalman.yml") };
  for (const f of fs.existsSync(cf) ? fs.readdirSync(cf).filter((f) => f.endsWith(".json") && !appHomeFiles.has(`.cloudflared/${f}`)) : []) files[`.cloudflared/${f}`] = path.join(cf, f);
  const bundle = Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(files).filter(([, p]) => fs.existsSync(p)).map(([k, p]) => [k, fs.readFileSync(p).toString("base64")]))));

  // 2b. hosted apps: their own database (with their own login) + the files needed to bring them back
  const appSets = [];
  for (const a of hostedApps) {
    const appDb = new URL(readEnv(path.join(a.dir, a.envFile)).DATABASE_URL);
    const appDump = path.join(tmp, `${a.name}.dump`);
    run("pg_dump.exe", ["-h", appDb.hostname, "-p", appDb.port || "5432", "-U", decodeURIComponent(appDb.username), "-Fc", "-f", appDump, appDb.pathname.slice(1)], { PGPASSWORD: decodeURIComponent(appDb.password) });
    const appFiles = Object.fromEntries([...a.files.map((f) => [f, path.join(a.dir, f)]), ...a.homeFiles.map((f) => [f, path.join(os.homedir(), f)])].filter(([, p]) => fs.existsSync(p)).map(([k, p]) => [k, fs.readFileSync(p).toString("base64")]));
    appSets.push({ ...a, encDb: await seal(fs.readFileSync(appDump), recipient), encCfg: await seal(Buffer.from(JSON.stringify(appFiles)), recipient) });
  }

  // 3–4. encrypt, write both copies
  const encDb = appsOnly ? null : await seal(dump, recipient), encCfg = appsOnly ? null : await seal(bundle, recipient);
  if (appsOnly && appSets.length === 0) throw new Error("apps-only PC but no hosted app is installed here");
  const weekly = new Date().getDay() === 0;
  for (const base of DESTS) {
    for (const kind of weekly ? ["daily", "weekly"] : ["daily"]) {
      const dir = path.join(base, kind);
      fs.mkdirSync(dir, { recursive: true });
      if (!appsOnly) {
        fs.writeFileSync(path.join(dir, `${name}.database.age`), encDb);
        fs.writeFileSync(path.join(dir, `${name}.config.age`), encCfg);
      }
      for (const a of appSets) {
        fs.writeFileSync(path.join(dir, `${name}.${a.name}.database.age`), a.encDb);
        fs.writeFileSync(path.join(dir, `${name}.${a.name}.config.age`), a.encCfg);
      }
    }
    prune(path.join(base, "daily"), 7);
    prune(path.join(base, "weekly"), 4);
  }
  const size = `${((encDb ?? appSets[0].encDb).length / 1024 / 1024).toFixed(1)} MB`;
  log(`backup ${name} written (${size}) to ${DESTS.join(", ")}`);

  // 5. restore test from the encrypted LOCAL copy into a scratch database
  const scratch = "royalman_restore_check";
  const su = { PGPASSWORD: dbSecrets.PG_SUPERUSER_PASSWORD };
  const runs = [];
  let tables = 0;
  if (!appsOnly) {
    const back = await open(fs.readFileSync(path.join(LOCAL, "daily", `${name}.database.age`)), identity);
    const restoreFile = path.join(tmp, "restore.dump");
    fs.writeFileSync(restoreFile, back);
    run("dropdb.exe", ["-h", db.hostname, "-U", "postgres", "--if-exists", scratch], su);
    run("createdb.exe", ["-h", db.hostname, "-U", "postgres", scratch], su);
    run("pg_restore.exe", ["-h", db.hostname, "-U", "postgres", "-d", scratch, "--no-owner", "--no-privileges", restoreFile], su);
    tables = Number(run("psql.exe", ["-h", db.hostname, "-U", "postgres", "-d", scratch, "-At", "-c", "select count(*) from information_schema.tables where table_schema='public'"], su).trim());
    const users = run("psql.exe", ["-h", db.hostname, "-U", "postgres", "-d", scratch, "-At", "-c", "select count(*) from users"], su).trim();
    run("dropdb.exe", ["-h", db.hostname, "-U", "postgres", "--if-exists", scratch], su);
    if (!(tables > 10)) throw new Error(`restore check found only ${tables} tables`);
    log(`restore check passed: ${tables} tables, ${users} admin user(s)`);
    runs.push({ what: "Database + config", dest: destLabel, size, status: "Verified", ok: true });
  }

  // 5b. same restore check for each hosted app, from its encrypted LOCAL copy
  for (const a of appSets) {
    const appScratch = `${a.name.replace(/\W/g, "_")}_restore_check`;
    const appRestore = path.join(tmp, `${a.name}.restore.dump`);
    fs.writeFileSync(appRestore, await open(fs.readFileSync(path.join(LOCAL, "daily", `${name}.${a.name}.database.age`)), identity));
    run("dropdb.exe", ["-h", db.hostname, "-U", "postgres", "--if-exists", appScratch], su);
    run("createdb.exe", ["-h", db.hostname, "-U", "postgres", appScratch], su);
    run("pg_restore.exe", ["-h", db.hostname, "-U", "postgres", "-d", appScratch, "--no-owner", "--no-privileges", appRestore], su);
    const appTables = Number(run("psql.exe", ["-h", db.hostname, "-U", "postgres", "-d", appScratch, "-At", "-c", "select count(*) from information_schema.tables where table_schema='public'"], su).trim());
    run("dropdb.exe", ["-h", db.hostname, "-U", "postgres", "--if-exists", appScratch], su);
    if (!(appTables >= a.minTables)) throw new Error(`${a.label} restore check found only ${appTables} tables`);
    log(`${a.label} restore check passed: ${appTables} tables`);
    runs.push({ what: `${a.label} database + config`, dest: destLabel, size: `${(a.encDb.length / 1024 / 1024).toFixed(1)} MB`, status: "Verified", ok: true });
  }
  await report(runs, { ok: true, detail: `restored ${name} into scratch databases: ${tables} tables${appSets.map((a) => `, ${a.label} ok`).join("")}` });
  fs.writeFileSync(path.join(api, ".logs", "last-backup.json"), JSON.stringify({ at: new Date().toISOString(), name, ok: true }));
  ok = true;
} catch (e) {
  log(`BACKUP FAILED: ${e.message}`);
  await report([{ what: "Database + config", dest: destLabel, status: `FAILED: ${e.message.slice(0, 120)}`, ok: false }]);
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
if (ok) log("backup complete");
