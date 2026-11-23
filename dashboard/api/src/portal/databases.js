// Managed PostgreSQL — customer API (lib/customer-pg.js). Every query is scoped to req.customer.id.
import { z } from "zod";
import { dbName, enforcePostgres, postgresLimits } from "../lib/customer-pg.js";

export default async function databaseRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const cpg = ctx.customerPg;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const limitBy = async (reply, key, perMin) => {
    const r = await limiter.take(key, cfg.env === "test" ? perMin * 100 : perMin);
    if (!r.ok) { reply.code(429).header("retry-after", String(r.retryAfterSec)).send({ error: "too many requests, slow down" }); return false; }
    return true;
  };
  const row = (d) => ({ id: d.id, label: d.label, name: d.name, user: d.name, host: cpg.host, port: cpg.port, status: d.status, sizeBytes: Number(d.size_bytes), sizeCheckedAt: d.size_checked_at, createdAt: d.created_at });
  const own = async (req, id) => (await db.query("SELECT * FROM customer_databases WHERE id = $1 AND customer_id = $2", [id, req.customer.id]).catch(() => ({ rows: [] }))).rows[0];

  app.get("/api/account/databases", { config: { customer: true } }, async (req) => {
    const l = await postgresLimits(db, req.customer.id);
    const { rows: plans } = await db.query("SELECT id, name, description, price_monthly, price_annual, on_sale, limits FROM dev_products WHERE id IN ('postgres_starter', 'postgres_pro') ORDER BY sort");
    const { rows: had } = await db.query("SELECT product_id FROM dev_subscriptions WHERE customer_id = $1 AND product_id LIKE 'postgres_%'", [req.customer.id]);
    const { rows } = await db.query("SELECT * FROM customer_databases WHERE customer_id = $1 ORDER BY created_at", [req.customer.id]);
    return {
      available: cpg.configured,
      limits: l,
      usedBytes: rows.reduce((s, d) => s + Number(d.size_bytes), 0),
      plans: plans.map((p) => ({ id: p.id, name: p.name, description: p.description, monthly: Number(p.price_monthly), annual: Number(p.price_annual), onSale: p.on_sale || had.some((h) => h.product_id === p.id), limits: p.limits })),
      databases: rows.map(row),
    };
  });

  app.post("/api/account/databases", { config: { customer: true } }, async (req, reply) => {
    if (!(await limitBy(reply, `pg-create:${req.customer.id}`, 5))) return;
    const { label } = z.object({ label: z.string().trim().min(2).max(30).regex(/^[A-Za-z0-9 _-]+$/, "use letters, numbers, spaces, - and _") }).parse(req.body);
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your email address first");
    if (!cpg.configured) return bad(reply, 503, "managed databases aren't available yet");
    const l = await postgresLimits(db, req.customer.id);
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n, coalesce(sum(size_bytes), 0)::bigint AS used FROM customer_databases WHERE customer_id = $1", [req.customer.id]);
    if (n.n >= l.databases) return bad(reply, 400, l.plan === "free" ? "the free plan has 1 database — upgrade for more" : `your plan has up to ${l.databases} databases`);
    if (Number(n.used) >= l.storageMb * 1024 * 1024) return bad(reply, 400, "your databases are using all of your plan's storage");
    const name = dbName(label);
    const created = await cpg.create(name, l.connections);
    const { rows: [d] } = await db.query("INSERT INTO customer_databases (customer_id, label, name) VALUES ($1,$2,$3) RETURNING *", [req.customer.id, label, name]);
    return reply.code(201).send({ ...row(d), password: created.password, url: created.url, note: "Copy the password now — it won't be shown again. You can reset it any time." });
  });

  app.post("/api/account/databases/:id/password", { config: { customer: true } }, async (req, reply) => {
    if (!(await limitBy(reply, `pg-reset:${req.customer.id}`, 5))) return;
    const d = await own(req, req.params.id);
    if (!d) return bad(reply, 404, "not found");
    const r = await cpg.resetPassword(d.name);
    return { ...row(d), password: r.password, url: r.url, note: "The old password stopped working. Update your apps with the new connection string." };
  });

  app.delete("/api/account/databases/:id", { config: { customer: true } }, async (req, reply) => {
    const d = await own(req, req.params.id);
    if (!d) return bad(reply, 404, "not found");
    const { confirm } = z.object({ confirm: z.string() }).parse(req.body ?? {});
    if (confirm !== d.label) return bad(reply, 400, `type the database name "${d.label}" to confirm — this deletes all its data`);
    await cpg.drop(d.name);
    await db.query("DELETE FROM customer_databases WHERE id = $1", [d.id]);
    await enforcePostgres(db, cpg).catch(() => {}); // a database blocked over the count may now reopen
    return { ok: true };
  });
}
