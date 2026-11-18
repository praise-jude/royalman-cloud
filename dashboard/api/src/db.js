// Thin database layer: `query(sql, params)` → { rows }, `tx(fn)` for transactions.
// Production uses node-postgres; local dev and tests use PGlite (real Postgres in WASM).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MIGRATIONS = path.join(path.dirname(fileURLToPath(import.meta.url)), "migrations");

export async function createDb(cfg) {
  if (cfg.databaseUrl) {
    const { default: pg } = await import("pg");
    const pool = new pg.Pool({ connectionString: cfg.databaseUrl, max: 10 });
    return {
      kind: "postgres",
      query: (text, params) => pool.query(text, params),
      async tx(fn) {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const out = await fn({ query: (t, p) => client.query(t, p) });
          await client.query("COMMIT");
          return out;
        } catch (e) {
          await client.query("ROLLBACK").catch(() => {});
          throw e;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
  }
  const { PGlite } = await import("@electric-sql/pglite");
  if (cfg.pgliteDir) fs.mkdirSync(cfg.pgliteDir, { recursive: true });
  const snapshot = !cfg.pgliteDir && (cfg.env === "test" || process.env.NODE_TEST_CONTEXT) ? await testSnapshot(PGlite) : null;
  const lite = snapshot ? new PGlite({ loadDataDir: snapshot }) : new PGlite(cfg.pgliteDir || undefined);
  await lite.waitReady;
  return {
    kind: "pglite",
    query: (text, params) => lite.query(text, params),
    tx: (fn) => lite.transaction((t) => fn({ query: (q, p) => t.query(q, p) })),
    close: () => lite.close(),
  };
}

// Tests only: starting an empty in-memory PGlite takes 5–10 s (it runs initdb), once per test file. Instead the
// first file saves an already-migrated database to ~/.cache/royalman-test and every later one loads it in about a
// second. The file name carries a hash of the migrations and the PGlite version, so a new migration makes a new one.
async function testSnapshot(PGlite) {
  const { createHash } = await import("node:crypto");
  const os = await import("node:os");
  const h = createHash("sha256");
  for (const f of fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) h.update(f).update(fs.readFileSync(path.join(MIGRATIONS, f)));
  try { h.update(fs.readFileSync(path.join(path.dirname(MIGRATIONS), "..", "node_modules", "@electric-sql", "pglite", "package.json"))); } catch {}
  const dir = path.join(os.homedir(), ".cache", "royalman-test");
  const file = path.join(dir, `pglite-${h.digest("hex").slice(0, 16)}.tar`);
  try { return new Blob([fs.readFileSync(file)]); } catch {}
  const lite = new PGlite();
  await lite.waitReady;
  await migrate({ query: (q, p) => lite.query(q, p), tx: (fn) => lite.transaction((t) => fn({ query: (q, p) => t.query(q, p) })) });
  const blob = await lite.dumpDataDir("none");
  await lite.close();
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const old of fs.readdirSync(dir)) if (old.startsWith("pglite-") && old !== path.basename(file)) fs.rmSync(path.join(dir, old), { force: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, Buffer.from(await blob.arrayBuffer()));
    fs.renameSync(tmp, file); // atomic: a file running alongside never reads half a snapshot
  } catch {}
  return blob;
}

export async function migrate(db) {
  await db.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  const done = new Set((await db.query("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
  const files = fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS, f), "utf8");
    await db.tx(async (t) => {
      // Split on statement-terminating semicolons at line end (migrations avoid $$ bodies).
      for (const stmt of sql.split(/;\s*$/m).map((s) => s.trim()).filter(Boolean)) await t.query(stmt);
      await t.query("INSERT INTO schema_migrations (name) VALUES ($1)", [f]);
    });
  }
}
