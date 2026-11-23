// Managed PostgreSQL for customers (migration 025). Talks to the separate customer instance with the provisioner
// login (CREATEDB + CREATEROLE only, CUSTOMER_PG_PROVISIONER_URL) — never the platform's own database.
// Each customer database has its own login of the same name that owns it; no other login may connect to it.
import crypto from "node:crypto";
import pg from "pg";
import { activePlan } from "./dev-plans.js";

export const FREE_POSTGRES = { databases: 1, storageMb: 100, connections: 5 };
const ident = (s) => `"${s.replace(/"/g, '""')}"`;
const lit = (s) => `'${s.replace(/'/g, "''")}'`;
const bad = (msg, code = 400) => Object.assign(new Error(msg), { statusCode: code });

export async function postgresLimits(db, customerId) {
  const pro = await activePlan(db, customerId, "postgres_pro");
  if (pro) return { plan: "postgres_pro", paidUntil: pro.paidUntil, ...pro.limits };
  const st = await activePlan(db, customerId, "postgres_starter");
  if (st) return { plan: "postgres_starter", paidUntil: st.paidUntil, ...st.limits };
  return { plan: "free", paidUntil: null, ...FREE_POSTGRES };
}

export const dbName = (label) => `c_${crypto.randomBytes(4).toString("hex")}_${String(label).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30) || "db"}`;
const newPassword = () => crypto.randomBytes(24).toString("base64url");

// `connect` returns a connected pg client for the provisioner (tests pass a fake).
export function createCustomerPg(cfg, { connect } = {}) {
  const url = cfg.customerPgUrl;
  const publicHost = cfg.customerPgHost || "db.royalmancloud.com";
  const publicPort = Number(cfg.customerPgPort) || 5433;
  async function withClient(fn) {
    if (!url && !connect) throw bad("managed databases aren't available on this server yet", 503);
    let client;
    if (connect) client = await connect();
    else {
      // Local connection to our own self-signed instance: encrypted, certificate not checked (it's 127.0.0.1).
      const u = new URL(url); u.searchParams.delete("sslmode");
      client = new pg.Client({ connectionString: u.toString(), ssl: { rejectUnauthorized: false } });
      await client.connect();
    }
    try { return await fn(client); } finally { await client.end?.().catch?.(() => {}); }
  }
  const connUrl = (name, password) => `postgres://${name}:${encodeURIComponent(password)}@${publicHost}:${publicPort}/${name}?sslmode=require`;

  return {
    configured: !!url || !!connect,
    host: publicHost, port: publicPort,
    async create(name, connections) {
      const password = newPassword();
      await withClient(async (c) => {
        await c.query(`CREATE ROLE ${ident(name)} LOGIN PASSWORD ${lit(password)} CONNECTION LIMIT ${Number(connections)} NOSUPERUSER NOCREATEDB NOCREATEROLE`);
        try {
          // PostgreSQL 16: making a database owned by another login needs SET on that login (never INHERIT: the
          // provisioner must not gain the customer's privileges).
          await c.query(`GRANT ${ident(name)} TO CURRENT_USER WITH SET TRUE, INHERIT FALSE`);
          await c.query(`CREATE DATABASE ${ident(name)} OWNER ${ident(name)}`);
          await c.query(`REVOKE CONNECT, TEMPORARY ON DATABASE ${ident(name)} FROM PUBLIC`);
        } catch (e) { await c.query(`DROP ROLE IF EXISTS ${ident(name)}`).catch(() => {}); throw e; }
      });
      return { password, url: connUrl(name, password) };
    },
    async resetPassword(name) {
      const password = newPassword();
      await withClient((c) => c.query(`ALTER ROLE ${ident(name)} PASSWORD ${lit(password)}`));
      return { password, url: connUrl(name, password) };
    },
    // Connection limit: the plan's number while within size; 0 (no new connections) when over the limit.
    async setConnectionLimit(name, n) { await withClient((c) => c.query(`ALTER ROLE ${ident(name)} CONNECTION LIMIT ${Number(n)}`)); },
    async drop(name) {
      await withClient(async (c) => {
        await c.query(`ALTER ROLE ${ident(name)} CONNECTION LIMIT 0`).catch(() => {});
        // Only the owner may drop a database (and end its sessions): act as that login just for this, then back.
        await c.query(`SET ROLE ${ident(name)}`);
        try {
          await c.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()", [name]).catch(() => {});
          await c.query(`DROP DATABASE IF EXISTS ${ident(name)} WITH (FORCE)`);
        } finally { await c.query("RESET ROLE"); }
        await c.query(`DROP ROLE IF EXISTS ${ident(name)}`);
      });
    },
    async sizes(names) {
      if (!names.length) return {};
      return withClient(async (c) => {
        const { rows } = await c.query("SELECT datname, pg_database_size(datname)::bigint AS size FROM pg_database WHERE datname = ANY($1)", [names]);
        return Object.fromEntries(rows.map((r) => [r.datname, Number(r.size)]));
      });
    },
  };
}

// Sizes, quota and plan changes for every customer database. Run by the admin worker every 15 minutes.
export async function enforcePostgres(db, cpg, { notify, portalUrl = "", log } = {}) {
  const { rows } = await db.query("SELECT d.*, c.status AS customer_status FROM customer_databases d JOIN customers c ON c.id = d.customer_id ORDER BY d.customer_id, d.created_at");
  if (!rows.length || !cpg.configured) return;
  const sizes = await cpg.sizes(rows.map((r) => r.name));
  const byCustomer = new Map();
  for (const r of rows) byCustomer.set(r.customer_id, [...(byCustomer.get(r.customer_id) ?? []), r]);
  for (const [customerId, dbs] of byCustomer) {
    const l = await postgresLimits(db, customerId);
    let used = 0;
    for (const [i, d] of dbs.entries()) {
      const size = sizes[d.name] ?? Number(d.size_bytes);
      used += size;
      // Over the number of databases (a plan ended) or over the total size, or the account closed: no new connections.
      const status = dbs[0].customer_status === "closed" ? "blocked" : i >= l.databases ? "blocked" : used > l.storageMb * 1024 * 1024 ? "over_limit" : "active";
      if (status !== d.status) {
        await cpg.setConnectionLimit(d.name, status === "active" ? l.connections : 0).catch((e) => log?.warn({ err: e.message, db: d.name }, "connection limit change failed"));
        if (status === "over_limit") await notify?.(customerId, "pg_over_limit", `Database ${d.label} is over your plan's size`,
          `Your databases now use ${(used / 1048576).toFixed(0)} MB of the ${l.storageMb} MB in your plan, so ${d.label} accepts no new connections. Delete data (or another database), or upgrade your plan, and it reopens within 15 minutes: ${portalUrl}/account/databases`,
          `pg_over_limit:${d.id}:${new Date().toISOString().slice(0, 10)}`);
      } else if (status === "active" && d.status === "active") {
        await cpg.setConnectionLimit(d.name, l.connections).catch(() => {}); // follows plan upgrades/downgrades
      }
      await db.query("UPDATE customer_databases SET status = $2, size_bytes = $3, size_checked_at = now() WHERE id = $1", [d.id, status, size]);
    }
  }
}
