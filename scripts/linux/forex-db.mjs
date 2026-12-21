// Forex AI database updates (drizzle migrations: drizzle/meta/_journal.json + drizzle/<tag>.sql in a release).
// Shared by forex-deploy.mjs (runs the safe ones by itself during an update) and hostctl.mjs (Admin → My apps →
// Database updates, run by hand). Same rule as drizzle's own migrator: every journal entry newer than the last row in
// drizzle.__drizzle_migrations is waiting; each one runs in one transaction together with its record (all or nothing).
//
// "Safe" = only adds things, so the version before keeps working and a roll back stays possible:
//   CREATE TABLE / CREATE [UNIQUE] INDEX / CREATE TYPE … AS ENUM / CREATE SCHEMA,
//   ALTER TABLE … ADD COLUMN, ALTER TABLE … ADD CONSTRAINT … (FOREIGN KEY | UNIQUE | CHECK).
// Anything else (dropping, renaming, changing a column or type, changing data, permissions, DO blocks, CONCURRENTLY)
// is never run by itself: it waits for the admin.
import path from "node:path";
import { createHash } from "node:crypto";

const SAFE = [
  /^CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?"[^"]+"(\."[^"]+")?\s*\(/i,
  /^CREATE\s+(UNIQUE\s+)?INDEX\s+(IF\s+NOT\s+EXISTS\s+)?"[^"]+"\s+ON\s+/i,
  /^CREATE\s+TYPE\s+"[^"]+"(\."[^"]+")?\s+AS\s+ENUM\s*\(/i,
  /^CREATE\s+SCHEMA\s+(IF\s+NOT\s+EXISTS\s+)?"[^"]+"$/i,
  /^ALTER\s+TABLE\s+(ONLY\s+)?"[^"]+"(\."[^"]+")?\s+ADD\s+COLUMN\s+(IF\s+NOT\s+EXISTS\s+)?"[^"]+"/i,
  /^ALTER\s+TABLE\s+(ONLY\s+)?"[^"]+"(\."[^"]+")?\s+ADD\s+CONSTRAINT\s+"[^"]+"\s+(FOREIGN\s+KEY|UNIQUE|CHECK)\b/i,
];
// Checked across the whole file too (after taking out names, text and comments), so nothing can hide mid-line.
const RISKY = /\b(DROP|RENAME|TRUNCATE|DELETE|UPDATE|INSERT|COPY|GRANT|REVOKE|OWNER|EXECUTE|CALL|DO|CONCURRENTLY|SET\s+DATA\s+TYPE|ALTER\s+COLUMN|ALTER\s+TYPE|DISABLE|ENABLE|POLICY|FUNCTION|TRIGGER|RULE|EXTENSION|VACUUM|CLUSTER|REINDEX|LOCK|SECURITY)\b/i;

const noComments = (sql) => sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
// FK actions ("ON DELETE cascade ON UPDATE no action") are part of an added link, not a change of data.
const bare = (sql) => noComments(sql).replace(/"(?:[^"]|"")*"/g, "N").replace(/'(?:[^']|'')*'/g, "S")
  .replace(/\bON\s+(DELETE|UPDATE)\s+(CASCADE|NO\s+ACTION|RESTRICT|SET\s+NULL|SET\s+DEFAULT)\b/gi, " ");

// Is this update safe to run by itself? { safe, why } (why = the first thing that isn't).
export function classify(sql) {
  // Text values are blanked before splitting, so a ";" inside one doesn't end the statement.
  const stmts = noComments(sql).replace(/'(?:[^']|'')*'/g, "'S'").split(";").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (!stmts.length) return { safe: false, why: "it's empty" };
  const m = bare(sql).match(RISKY);
  if (m) return { safe: false, why: `it uses ${m[1].toUpperCase().replace(/\s+/g, " ")}` };
  const odd = stmts.find((s) => !SAFE.some((re) => re.test(s)));
  if (odd) return { safe: false, why: `it does more than add things: ${odd.slice(0, 80)}` };
  return { safe: true, why: null };
}

const psqlAt = (sys, db, q) => String(sys.run("runuser", ["-u", "postgres", "--", "psql", "-X", "-At", "-d", db.name, "-c", q], undefined, { timeout: 30000 }) ?? "").trim();

// The waiting updates in a release's drizzle folder, or null if it has none.
export function pendingUpdates(sys, db, dir) {
  let journal;
  try { journal = JSON.parse(sys.read(`${dir}/meta/_journal.json`)); } catch { return null; }
  const entries = (journal.entries ?? []).filter((e) => /^\d{4}_[a-z0-9_]+$/.test(e.tag) && Number.isSafeInteger(e.when));
  const [last, count] = psqlAt(sys, db, "SELECT coalesce(max(created_at), 0), count(*) FROM drizzle.__drizzle_migrations").split("|").map(Number);
  if (!Number.isFinite(last)) throw new Error("couldn't read which database updates are done");
  const pending = entries.filter((e) => e.when > last).map((e) => {
    const sql = sys.read(`${dir}/${e.tag}.sql`);
    const hash = createHash("sha256").update(sql).digest("hex");
    // Only CREATE TABLE / CREATE INDEX, and every one of them already exists → it was applied by hand: only record it.
    const stmts = noComments(sql).split(";").map((s) => s.trim()).filter(Boolean);
    const names = stmts.map((s) => s.match(/^CREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX)\s+(?:IF\s+NOT\s+EXISTS\s+)?"([A-Za-z0-9_]+)"/i)?.[1]);
    const there = names.length > 0 && names.every(Boolean) && names.every((n) => psqlAt(sys, db, `SELECT to_regclass('public."${n}"') IS NOT NULL`) === "t");
    return { tag: e.tag, when: e.when, sql, hash, there, ...classify(sql) };
  });
  return { done: count, total: entries.length, pending };
}

// A full copy of the database before anything changes (plain SQL, root only, the last 5 kept). Returns the file name.
export function backupDb(sys, db) {
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const file = `${db.backups}/${db.name}-before-update-${stamp}.sql`;
  const dump = sys.run("runuser", ["-u", "postgres", "--", "pg_dump", "--no-owner", db.name], undefined, { timeout: 30 * 60_000 });
  if (!/PostgreSQL database dump complete/.test(String(dump ?? ""))) throw new Error("the backup didn't finish, so nothing was changed");
  sys.write(file, dump, 0o600);
  const old = String(sys.run("find", [db.backups, "-maxdepth", "1", "-name", `${db.name}-before-update-*.sql`]) ?? "").split("\n").filter(Boolean).sort();
  for (const f of old.slice(0, Math.max(0, old.length - 5))) sys.remove(f);
  return path.basename(file);
}

// Runs them oldest first, as the app's own database user. Stops at the first one that fails (it changes nothing).
export function applyUpdates(sys, db, pending, backup) {
  const applied = [];
  for (const u of pending) {
    const record = `INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('${u.hash}', ${u.when});`;
    const sql = `SET ROLE ${db.role};\nSET lock_timeout = '15s';\nSET statement_timeout = '5min';\n${u.there ? "" : `${u.sql}\n;\n`}${record}\n`;
    try {
      sys.run("runuser", ["-u", "postgres", "--", "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "--single-transaction", "-d", db.name], sql, { timeout: 6 * 60_000 });
    } catch (e) {
      const why = String(e.stderr?.toString() || e.message).replace(/\s+/g, " ").trim().slice(0, 300);
      throw new Error(`${u.tag} failed, so it wasn't changed (${why})${applied.length ? `; done before it: ${applied.map((x) => x.tag).join(", ")}` : ""}${backup ? `; backup: ${backup}` : ""}`);
    }
    applied.push({ tag: u.tag, how: u.there ? "recorded" : "ran" });
  }
  return applied;
}

// The updates of a version that's waiting for the admin are kept here (the built folder itself is removed).
export function keepWaiting(sys, from, to) {
  sys.remove(to);
  sys.run("cp", ["-a", from, to]);
}
