// Installs Royalman Cloud (incl. hosted apps like Forex AI) on a NEW Windows PC from a move kit made by move-export.mjs.
//   node move-import.mjs <royalman-move-....age>            install everything, set up autostart, but do NOT start
//   node move-import.mjs <kit> --start                       ...and start it right away (only once the OLD PC is stopped)
//   node move-import.mjs <kit> --check                       only decrypt + unpack + restore settings, then stop (a dry run)
//   node move-import.mjs <kit> --force                       re-run over an earlier install (code refreshed; existing
//                                                            databases are renamed *_old_<time>, never deleted)
// Needs only Node.js 22+ to begin with (https://nodejs.org). PostgreSQL 16, cloudflared and Python 3.12 are installed
// with winget if missing. Asks for the password from ROYALMAN-MOVE-PASSWORD.txt (or set MOVE_PASSWORD).
// NEVER run the old and the new PC at the same time: both would serve the sites and both could trade on the same account.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const kitFile = args.find((a) => !a.startsWith("--"));
const force = args.includes("--force"), startNow = args.includes("--start"), checkOnly = args.includes("--check");
if (!kitFile || !fs.existsSync(kitFile)) { console.error("usage: node move-import.mjs <royalman-move-....age> [--start] [--force]"); process.exit(1); }
if (Number(process.versions.node.split(".")[0]) < 22) { console.error("Node.js 22 or newer is needed: https://nodejs.org"); process.exit(1); }

const home = os.homedir();
const root = path.join(home, "Desktop", "royalman_cloud_handoff");
const forexDir = path.join(home, "RoyalmanApps", "forex-ai");
const TAR = "C:/Windows/System32/tar.exe";
const PG = "C:/Program Files/PostgreSQL/16/bin";
const step = (n, m) => console.log(`\n[${n}/9] ${m}`);
const run = (cmd, argv, opts = {}) => {
  const r = spawnSync(cmd, argv, { encoding: "utf8", maxBuffer: 1 << 30, ...opts });
  if (r.status !== 0) throw new Error(`${path.basename(cmd)} ${argv.slice(0, 3).join(" ")} failed: ${(r.stderr || r.stdout || r.error?.message || "").toString().trim().slice(-800)}`);
  return (r.stdout || "").toString();
};
const ok = (cmd, argv) => spawnSync(cmd, argv, { encoding: "utf8", shell: false }).status === 0;
const npm = (dir, argv) => run(`npm ${argv.join(" ")}`, [], { cwd: dir, shell: true, stdio: "inherit", encoding: undefined });
const winget = (id, extra = []) => run("winget", ["install", "--id", id, "-e", "--silent", "--accept-package-agreements", "--accept-source-agreements", ...extra], { stdio: "inherit", encoding: undefined });
const readEnv = (file) => Object.fromEntries(fs.readFileSync(file, "utf8").split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
const notEmpty = (d) => fs.existsSync(d) && fs.readdirSync(d).length > 0;

// 1. decryption tool (the same age library the backups use), installed next to this script
step(1, "preparing the decryption tool ...");
const tools = path.join(path.dirname(fileURLToPath(import.meta.url)), ".move-tools");
if (!fs.existsSync(path.join(tools, "node_modules", "age-encryption"))) npm(path.dirname(tools), ["install", "--no-audit", "--no-fund", "--prefix", `"${tools}"`, "age-encryption@0.3.1"]);
const age = await import(pathToFileURL(path.join(tools, "node_modules", "age-encryption", "dist", "index.js")).href);

// 2. decrypt + unpack the kit
step(2, "decrypting the kit ...");
let password = process.env.MOVE_PASSWORD;
if (!password) { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); password = (await rl.question("Move password (from ROYALMAN-MOVE-PASSWORD.txt): ")).trim(); rl.close(); }
const d = new age.Decrypter(); d.addPassphrase(password);
let kit;
try { kit = Buffer.from(await d.decrypt(fs.readFileSync(kitFile))); } catch { console.error("Wrong password (or the kit file is damaged)."); process.exit(1); }
const stage = fs.mkdtempSync(path.join(os.tmpdir(), "rcimport-"));
fs.writeFileSync(path.join(stage, "kit.tar"), kit); kit = null;
run(TAR, ["-xf", path.join(stage, "kit.tar"), "-C", stage]);
const manifest = JSON.parse(fs.readFileSync(path.join(stage, "manifest.json"), "utf8"));
console.log(`  kit made on ${manifest.fromComputer} at ${manifest.createdAt}, backup ${manifest.backup}`);

try {
  // 3. code into the same places as on the old PC
  step(3, "unpacking code ...");
  for (const [tarName, dest] of [["royalman_cloud_handoff.tar", root], ["forex-ai.tar", forexDir]]) {
    if (!fs.existsSync(path.join(stage, tarName))) continue;
    if (notEmpty(dest) && !force) throw new Error(`${dest} already exists. Re-run with --force to refresh it (databases are kept as *_old copies).`);
    fs.mkdirSync(dest, { recursive: true });
    run(TAR, ["-xf", path.join(stage, tarName), "-C", dest]);
    console.log(`  ${dest}`);
  }

  // 4. backup key + backup set + the config they hold (env files, DB passwords, Cloudflare tunnel credentials)
  step(4, "restoring settings + tunnel credentials ...");
  const keyDir = path.join(root, "dashboard", "api", ".secrets");
  fs.mkdirSync(keyDir, { recursive: true });
  fs.copyFileSync(path.join(stage, "backup.key"), path.join(keyDir, "backup.key"));
  fs.mkdirSync("C:/RoyalmanBackups/daily", { recursive: true });
  for (const f of fs.readdirSync(path.join(stage, "backup"))) fs.copyFileSync(path.join(stage, "backup", f), path.join("C:/RoyalmanBackups/daily", f));
  const identity = fs.readFileSync(path.join(keyDir, "backup.key"), "utf8").trim();
  const openAge = async (file) => { const dd = new age.Decrypter(); dd.addIdentity(identity); return Buffer.from(await dd.decrypt(fs.readFileSync(path.join(stage, "backup", file)))); };
  const writeBundle = (bundle, baseFor) => {
    for (const [rel, b64] of Object.entries(bundle)) {
      const [base, sub] = baseFor(rel);
      const p = path.join(base, sub);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      let content = Buffer.from(b64, "base64");
      // the tunnel config names its credentials file by absolute path — point it at this PC's home folder
      if (rel === ".cloudflared/royalman.yml") content = Buffer.from(content.toString().replace(/^credentials-file: .*[\\/](\S+\.json)\s*$/m, (_, f) => `credentials-file: ${path.join(home, ".cloudflared", f).replace(/\\/g, "/")}`));
      fs.writeFileSync(p, content);
    }
  };
  writeBundle(JSON.parse((await openAge(`${manifest.backup}.config.age`)).toString()), (rel) => rel.startsWith(".cloudflared/") ? [home, rel] : [root, rel]);
  for (const app of manifest.apps) {
    const dir = app === "forex-ai" ? forexDir : path.join(home, "RoyalmanApps", app);
    writeBundle(JSON.parse((await openAge(`${manifest.backup}.${app}.config.age`)).toString()), (rel) => [dir, rel]);
  }
  const dbSecrets = readEnv(path.join(root, "dashboard", "api", ".db-secrets.local"));
  if (checkOnly) {
    console.log(`
Check passed: the kit opens, code and settings unpacked into ${root}${manifest.apps.length ? ` and ${forexDir}` : ""}. Nothing installed or started.`);
    fs.rmSync(stage, { recursive: true, force: true });
    process.exit(0);
  }

  // 5. prerequisites (PostgreSQL gets the SAME superuser password as the old PC, so every saved setting still works)
  step(5, "checking PostgreSQL 16, cloudflared, Python 3.12 ...");
  if (!fs.existsSync(path.join(PG, "psql.exe"))) {
    console.log("  installing PostgreSQL 16 ...");
    winget("PostgreSQL.PostgreSQL.16", ["--override", `--mode unattended --unattendedmodeui none --superpassword "${dbSecrets.PG_SUPERUSER_PASSWORD}" --serverport 5432`]);
  }
  if (!["C:/Program Files (x86)/cloudflared/cloudflared.exe", "C:/Program Files/cloudflared/cloudflared.exe"].some((p) => fs.existsSync(p))) { console.log("  installing cloudflared ..."); winget("Cloudflare.cloudflared"); }
  if (manifest.apps.includes("forex-ai") && !ok("py", ["-3.12", "--version"])) { console.log("  installing Python 3.12 ..."); winget("Python.Python.3.12"); }

  // 6. databases: same roles/passwords as the old PC; an existing database is renamed, never dropped
  step(6, "restoring databases ...");
  const su = { env: { ...process.env, PGPASSWORD: dbSecrets.PG_SUPERUSER_PASSWORD } };
  const sql = (q, db = "postgres") => run(path.join(PG, "psql.exe"), ["-h", "127.0.0.1", "-U", "postgres", "-d", db, "-At", "-v", "ON_ERROR_STOP=1", "-c", q], su).trim();
  const lit = (s) => `'${s.replace(/'/g, "''")}'`, ident = (s) => `"${s.replace(/"/g, '""')}"`;
  const restoreDb = async (urlString, dumpName, label) => {
    const u = new URL(urlString), name = u.pathname.slice(1), role = decodeURIComponent(u.username), pw = decodeURIComponent(u.password);
    sql(`DO $$BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = ${lit(role)}) THEN CREATE ROLE ${ident(role)} LOGIN; END IF; END$$`);
    sql(`ALTER ROLE ${ident(role)} LOGIN PASSWORD ${lit(pw)}`);
    if (sql(`SELECT 1 FROM pg_database WHERE datname = ${lit(name)}`) === "1") {
      if (!force) throw new Error(`database ${name} already exists on this PC. Re-run with --force (it will be renamed, not deleted).`);
      const old = `${name}_old_${new Date().toISOString().slice(0, 16).replace(/\D/g, "")}`;
      sql(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = ${lit(name)}`);
      sql(`ALTER DATABASE ${ident(name)} RENAME TO ${ident(old)}`);
      console.log(`  kept the previous ${name} as ${old}`);
    }
    sql(`CREATE DATABASE ${ident(name)} OWNER ${ident(role)}`);
    const dumpFile = path.join(stage, `${dumpName}.dump`);
    fs.writeFileSync(dumpFile, await openAge(dumpName));
    run(path.join(PG, "pg_restore.exe"), ["-h", "127.0.0.1", "-U", "postgres", "-d", name, "--no-owner", `--role=${role}`, dumpFile], su);
    console.log(`  ${label}: ${sql("SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'", name)} tables restored into ${name}`);
  };
  await restoreDb(readEnv(path.join(root, "dashboard", "api", ".env.production")).DATABASE_URL, `${manifest.backup}.database.age`, "Royalman Cloud");
  if (manifest.apps.includes("forex-ai")) await restoreDb(readEnv(path.join(forexDir, ".env.production.local")).DATABASE_URL, `${manifest.backup}.forex-ai.database.age`, "Forex AI");

  // 7. dependencies + production builds
  step(7, "installing packages and building (this is the slow part) ...");
  npm(path.join(root, "dashboard", "api"), ["ci", "--no-audit", "--no-fund"]);
  for (const web of [path.join(root, "dashboard", "web"), path.join(root, "portal", "web"), ...(manifest.apps.includes("forex-ai") ? [forexDir] : [])]) {
    npm(web, ["ci", "--no-audit", "--no-fund"]);
    npm(web, ["run", "build"]);
  }

  // 8. Forex AI's MT5 bridge
  step(8, "setting up the MT5 bridge ...");
  if (manifest.apps.includes("forex-ai")) {
    const bridge = path.join(forexDir, "mt5-bridge");
    if (!fs.existsSync(path.join(bridge, ".venv"))) run("py", ["-3.12", "-m", "venv", path.join(bridge, ".venv")]);
    run(path.join(bridge, ".venv", "Scripts", "python.exe"), ["-m", "pip", "install", "--quiet", "--disable-pip-version-check", "-r", path.join(bridge, "requirements.txt")]);
    const mt5 = ["C:/Program Files/MetaTrader 5", "C:/Program Files/MetaTrader 5 Terminal", "C:/Program Files/EBC Financial Group MT5 Terminal"].some((p) => fs.existsSync(path.join(p, "terminal64.exe")));
    console.log(mt5 ? "  MetaTrader 5 found." : "  !! MetaTrader 5 is not installed yet: install EBC's MT5, log into your account once, then restart Royalman Cloud.");
  }

  // 9. autostart at sign-in (same Startup-folder shortcut as the old PC)
  step(9, "setting up autostart ...");
  run("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "scripts", "windows", "install-autostart.ps1")], { stdio: "inherit", encoding: undefined });
  if (startNow) {
    spawnSync("wscript.exe", [path.join(root, "scripts", "windows", "start-hidden.vbs")], { detached: true, stdio: "ignore" });
    console.log("\nStarted. Give it a minute, then open https://royalmancloud.com");
  } else {
    console.log("\nInstalled, NOT started. When the OLD PC is stopped, start it with:\n  wscript \"" + path.join(root, "scripts", "windows", "start-hidden.vbs") + "\"\n(or just sign out and back in).");
  }
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
