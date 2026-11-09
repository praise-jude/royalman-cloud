// One private PostgreSQL database per hosted app ("Add PostgreSQL", like Railway): its own login, a database it owns
// that no other login may connect to, and DATABASE_URL saved (encrypted) in the app's environment.
// Uses PROVISIONER_DATABASE_URL — a role with CREATEDB + CREATEROLE only, never the platform's own login.
// The nightly backup, the encrypted off-server copy and the weekly restore test pick these databases up by name.
import crypto from "node:crypto";
import pg from "pg";

export const dbNameFor = (appId) => `app_${String(appId).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "")}`.slice(0, 50);
const ident = (s) => `"${s.replace(/"/g, '""')}"`;
const lit = (s) => `'${s.replace(/'/g, "''")}'`;

// Returns the DATABASE_URL apps use. `client` is a connected pg client for the provisioner role.
export async function provisionDatabase(client, appId, { host = "127.0.0.1", port = 5432 } = {}) {
  const name = dbNameFor(appId);
  const password = crypto.randomBytes(24).toString("base64url");
  const { rows } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
  if (rows.length) throw Object.assign(new Error(`database ${name} already exists`), { statusCode: 409 });
  await client.query(`CREATE ROLE ${ident(name)} LOGIN PASSWORD ${lit(password)} CONNECTION LIMIT 20`);
  try {
    await client.query(`CREATE DATABASE ${ident(name)} OWNER ${ident(name)}`);
    await client.query(`REVOKE CONNECT ON DATABASE ${ident(name)} FROM PUBLIC`);
  } catch (e) {
    await client.query(`DROP ROLE IF EXISTS ${ident(name)}`).catch(() => {});
    throw e;
  }
  return { name, url: `postgres://${name}:${password}@${host}:${port}/${name}` };
}

export function createAppDatabases(cfg) {
  return {
    configured: !!cfg.provisionerUrl,
    async create(appId) {
      if (!cfg.provisionerUrl) throw Object.assign(new Error("databases can't be created on this server (PROVISIONER_DATABASE_URL is not set)"), { statusCode: 503 });
      const u = new URL(cfg.provisionerUrl);
      const client = new pg.Client({ connectionString: cfg.provisionerUrl });
      await client.connect();
      try { return await provisionDatabase(client, appId, { host: u.hostname, port: Number(u.port) || 5432 }); }
      finally { await client.end().catch(() => {}); }
    },
  };
}
