// Packs the whole Royalman Cloud install (incl. hosted apps like Forex AI) into ONE encrypted file for moving to a new PC.
//   node scripts/windows/move-export.mjs               Royalman Cloud only (hosted apps such as Forex AI stay on this PC)
//   node scripts/windows/move-export.mjs --with-apps   ...plus the hosted apps (their code, databases and settings)
// 1. runs a fresh backup (databases + config, restore-checked)    2. archives the code (no node_modules / builds / logs)
// 3. bundles both + the backup key into one file, encrypted with a NEW random password
// 4. writes it to C:\RoyalmanBackups\move\ next to move-import.mjs (the desktop-side installer, not secret)
// The password is saved to ROYALMAN-MOVE-PASSWORD.txt on this PC's desktop — never next to the file. Type it on the new PC.
// For a real move, stop this PC's services FIRST (so no new orders/trades land here after the snapshot), then export.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const api = path.join(root, "dashboard", "api");
const age = await import(pathToFileURL(path.join(api, "node_modules", "age-encryption", "dist", "index.js")).href);
const TAR = "C:/Windows/System32/tar.exe";
const OUT = "C:/RoyalmanBackups/move";
const forexDir = path.join(os.homedir(), "RoyalmanApps", "forex-ai");
const withApps = process.argv.includes("--with-apps") && fs.existsSync(forexDir);

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 30, ...opts });
  if (r.status !== 0) throw new Error(`${path.basename(cmd)} failed: ${(r.stderr || r.stdout || r.error?.message || "").trim().slice(-600)}`);
  return r.stdout;
};

// 1. fresh, verified backup — the import restores from exactly this set
console.log("1/4 backing up databases + config ...");
run(process.execPath, [path.join(root, "scripts", "windows", "backup.mjs")], { cwd: root, stdio: "inherit", encoding: undefined });
const last = JSON.parse(fs.readFileSync(path.join(api, ".logs", "last-backup.json"), "utf8"));
if (!last.ok) throw new Error("backup did not complete");
// the backup set holds each app as royalman-<stamp>.<app>.*; leave those out unless the apps move too
const backupFiles = fs.readdirSync("C:/RoyalmanBackups/daily").filter((f) => f.startsWith(last.name + ".") && (withApps || /^[^.]+\.(database|config)\.age$/.test(f)));

const stage = fs.mkdtempSync(path.join(os.tmpdir(), "rcmove-"));
try {
  // 2. code — everything needed to rebuild; dependencies and build output are recreated on the new PC
  console.log("2/4 archiving code ...");
  // builds are recreated on the new PC (always into .next), so the deploy slots and slot marker stay behind too
  const common = ["--exclude=node_modules", "--exclude=node_modules.previous", "--exclude=.next", "--exclude=.next-b", "--exclude=.next-slot", "--exclude=.venv", "--exclude=__pycache__"];
  // .data-live holds the native runtime's release builds, build work dirs and live (locked) app logs: the new PC redeploys
  // platform-hosted apps from GitHub instead (Applications → Deploy), so none of it is carried over
  run(TAR, ["-cf", path.join(stage, "royalman_cloud_handoff.tar"), ...common, "--exclude=./dashboard/api/.logs", "--exclude=./dashboard/api/.data-live", "--exclude=./restored-config", "-C", root, "."]);
  if (withApps) run(TAR, ["-cf", path.join(stage, "forex-ai.tar"), ...common, "-C", forexDir, "."]);
  fs.mkdirSync(path.join(stage, "backup"));
  for (const f of backupFiles) fs.copyFileSync(path.join("C:/RoyalmanBackups/daily", f), path.join(stage, "backup", f));
  fs.copyFileSync(path.join(api, ".secrets", "backup.key"), path.join(stage, "backup.key"));
  fs.writeFileSync(path.join(stage, "manifest.json"), JSON.stringify({ createdAt: new Date().toISOString(), fromComputer: os.hostname(), backup: last.name, node: process.version, apps: withApps ? ["forex-ai"] : [] }, null, 2));

  // 3. one file, password-encrypted (age scrypt)
  console.log("3/4 encrypting ...");
  const kitTar = path.join(stage, "..", `${path.basename(stage)}.tar`);
  run(TAR, ["-cf", kitTar, "-C", stage, "."]);
  const words = Array.from({ length: 6 }, () => crypto.randomBytes(3).toString("hex"));
  const password = words.join("-");
  const e = new age.Encrypter();
  e.setPassphrase(password);
  const sealed = Buffer.from(await e.encrypt(fs.readFileSync(kitTar)));
  fs.rmSync(kitTar);

  // 4. write the kit + the (non-secret) installer beside it; password goes to this PC's desktop only
  fs.mkdirSync(OUT, { recursive: true });
  const stamp = last.name.replace(/^royalman-/, "");
  const kitFile = path.join(OUT, `royalman-move-${stamp}.age`);
  fs.writeFileSync(kitFile, sealed);
  fs.copyFileSync(path.join(root, "scripts", "windows", "move-import.mjs"), path.join(OUT, "move-import.mjs"));
  const pwFile = path.join(os.homedir(), "Desktop", "ROYALMAN-MOVE-PASSWORD.txt");
  fs.writeFileSync(pwFile, `Royalman Cloud move password for ${path.basename(kitFile)}\r\n\r\n${password}\r\n\r\nType this on the new PC when move-import.mjs asks. Do not copy this file onto the same USB stick as the kit. Delete it after the move.\r\n`);
  console.log(`4/4 done\n  kit:       ${kitFile} (${(sealed.length / 1024 / 1024).toFixed(0)} MB)\n  installer: ${path.join(OUT, "move-import.mjs")}\n  password:  saved to ${pwFile} (not shown here)`);
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
