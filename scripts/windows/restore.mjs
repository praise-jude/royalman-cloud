// Restore a Royalman Cloud backup. Never overwrites the live database.
//   node scripts/windows/restore.mjs                       list available backups
//   node scripts/windows/restore.mjs <backup-name>         restore that backup into a NEW database royalman_restore_<date>
//   node scripts/windows/restore.mjs <backup-name> --config  also write the saved config files into ./restored-config/
// After checking the restored database, switch to it by changing DATABASE_URL in .env.production (or rename databases).
// Needs the backup key: dashboard/api/.secrets/backup.key (on a new PC, put your saved copy back there first).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const api = path.join(root, "dashboard", "api");
const age = await import(pathToFileURL(path.join(api, "node_modules", "age-encryption", "dist", "index.js")).href);
const PG = "C:/Program Files/PostgreSQL/16/bin";
const places = ["C:/RoyalmanBackups", path.join(process.env.OneDrive || path.join(os.homedir(), "OneDrive"), "Royalman Cloud Backups")];

const all = [];
for (const base of places) for (const kind of ["daily", "weekly"]) {
  const dir = path.join(base, kind);
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) if (f.endsWith(".database.age")) all.push({ name: f.replace(".database.age", ""), dir });
}
const [, , want, flag] = process.argv;
if (!want) {
  const names = [...new Set(all.map((b) => b.name))].sort().reverse();
  console.log(names.length ? "Available backups (newest first):\n  " + names.join("\n  ") : "No backups found.");
  process.exit(0);
}
const pick = all.find((b) => b.name === want);
if (!pick) { console.error(`backup ${want} not found`); process.exit(1); }

const keyFile = path.join(api, ".secrets", "backup.key");
if (!fs.existsSync(keyFile)) { console.error(`missing ${keyFile} — put your saved backup key there first`); process.exit(1); }
const d = new age.Decrypter(); d.addIdentity(fs.readFileSync(keyFile, "utf8").trim());
const dump = Buffer.from(await d.decrypt(fs.readFileSync(path.join(pick.dir, `${want}.database.age`))));

if (flag === "--config") {
  const d2 = new age.Decrypter(); d2.addIdentity(fs.readFileSync(keyFile, "utf8").trim());
  const bundle = JSON.parse(Buffer.from(await d2.decrypt(fs.readFileSync(path.join(pick.dir, `${want}.config.age`)))).toString());
  const out = path.join(root, "restored-config");
  for (const [rel, b64] of Object.entries(bundle)) { const p = path.join(out, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.from(b64, "base64")); }
  console.log(`config files written to ${out} — copy them back into place by hand`);
}

const secrets = Object.fromEntries(fs.readFileSync(path.join(api, ".db-secrets.local"), "utf8").split(/\r?\n/).map((l) => l.split("=")).filter((x) => x.length >= 2).map(([k, ...v]) => [k, v.join("=")]));
const su = { ...process.env, PGPASSWORD: secrets.PG_SUPERUSER_PASSWORD };
const target = `royalman_restore_${want.replace(/^royalman-/, "").replace("-", "_")}`;
const tmp = path.join(os.tmpdir(), `${target}.dump`);
fs.writeFileSync(tmp, dump);
const run = (exe, args) => { const r = spawnSync(path.join(PG, exe), args, { env: su, encoding: "utf8" }); if (r.status !== 0) { console.error(r.stderr); process.exit(1); } };
run("createdb.exe", ["-h", "127.0.0.1", "-U", "postgres", "-O", "royalman", target]);
run("pg_restore.exe", ["-h", "127.0.0.1", "-U", "postgres", "-d", target, "--no-owner", "--role=royalman", tmp]);
fs.rmSync(tmp);
console.log(`Restored ${want} into the NEW database "${target}". The live database "royalman" was not touched.`);
console.log(`To switch: set DATABASE_URL in dashboard/api/.env.production to .../${target} and restart (or ask Claude to swap them).`);
