// Weekly proof that the backups work: restores the newest nightly dump into a scratch database, compares it with
// the live database (same tables; row counts of the business tables no higher than live and not empty where live
// has rows), then drops the scratch copy. Run as root by royalman-backup-verify.timer (Sundays).
// The result goes to Telegram and /var/lib/royalman/backup-verify.json (shown by the maintenance check).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const API_DIR = "/srv/royalman/app/dashboard/api";
const DIR = "/var/backups/royalman";
const STATE = "/var/lib/royalman/backup-verify.json";
const PG_BIN = fs.existsSync("/usr/pgsql-16/bin") ? "/usr/pgsql-16/bin" : "/usr/lib/postgresql/16/bin";
const SCRATCH = "royalman_restore_check";
const TABLES = ["customers", "orders", "invoices", "order_items", "customer_domains", "domain_prices", "users", "settings"];

const env = Object.fromEntries(fs.readFileSync(`${API_DIR}/.env.production`, "utf8").split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
const live = new URL(env.DATABASE_URL).pathname.slice(1);
const pg = (bin, args) => execFileSync("runuser", ["-u", "postgres", "--", path.join(PG_BIN, bin), ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30 * 60 * 1000 }).trim();
const q = (db, sql) => pg("psql", ["-d", db, "-At", "-v", "ON_ERROR_STOP=1", "-c", sql]);
const tell = (text) => env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID
  ? fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text }), signal: AbortSignal.timeout(15000) }).catch(() => {})
  : Promise.resolve();
const save = (s) => { fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify({ at: new Date().toISOString(), ...s })); };
const drop = () => { try { q("postgres", `DROP DATABASE IF EXISTS ${SCRATCH} WITH (FORCE)`); } catch {} };

const started = Date.now();
let file = null;
try {
  const dumps = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => f.endsWith(".dump")).sort() : [];
  if (!dumps.length) throw new Error("no backup file to test");
  file = dumps[dumps.length - 1];
  drop();
  q("postgres", `CREATE DATABASE ${SCRATCH}`);
  pg("pg_restore", ["-d", SCRATCH, "--no-owner", path.join(DIR, file)]);

  const tables = (db) => q(db, "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'");
  const [liveTables, backupTables] = [Number(tables(live)), Number(tables(SCRATCH))];
  if (backupTables < liveTables) throw new Error(`the backup has ${backupTables} tables, the live database ${liveTables}`);
  const counts = {};
  for (const t of TABLES) {
    const l = Number(q(live, `SELECT count(*) FROM ${t}`)), b = Number(q(SCRATCH, `SELECT count(*) FROM ${t}`));
    counts[t] = b;
    // the backup is older than live, so it may have fewer rows — but never more, and not none when live has some old ones
    if (b > l) throw new Error(`${t}: backup has ${b} rows, live only ${l}`);
    if (l > 0 && b === 0 && t !== "settings") throw new Error(`${t}: the backup is empty but live has ${l} rows`);
  }
  const secs = Math.round((Date.now() - started) / 1000);
  save({ ok: true, file, tables: backupTables, counts, seconds: secs });
  await tell(`✅ Weekly backup test passed: ${file} restored in ${secs}s — ${backupTables} tables, ${counts.customers} customers, ${counts.orders} orders, ${counts.customer_domains} domains.`);
  console.log(`ok: ${file} restored (${backupTables} tables)`);
} catch (e) {
  const msg = String(e.stderr || e.message).split("\n").filter(Boolean).slice(-3).join(" | ").slice(0, 400);
  save({ ok: false, file, error: msg });
  await tell(`🔴 Weekly backup test FAILED${file ? ` (${file})` : ""}: ${msg}. Your backups may not be restorable — check the server.`);
  console.error(msg);
  process.exitCode = 1;
} finally {
  drop();
}
