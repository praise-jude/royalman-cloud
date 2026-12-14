// Royal Office (royalmancloud.com/office): a customer's saved documents, spreadsheets and presentations.
// Files are private to their owner. Sharing gives a long random link that can only read one file.
import crypto from "node:crypto";
import { z } from "zod";

export const MAX_FILE = 3 * 1024 * 1024;
export const MAX_TOTAL = 30 * 1024 * 1024;
export const MAX_FILES = 200;

export default async function officeRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const take = async (reply, key, n) => { const r = await limiter.take(key, cfg.env === "test" ? n * 100 : n); if (!r.ok) { reply.code(429).send({ error: "too many requests — wait a minute" }); return false; } return true; };
  const one = async (sql, args) => (await db.query(sql, args)).rows[0];
  const id = z.string().regex(/^[a-z0-9]{6,40}$/);
  const own = { config: { customer: true } };

  app.get("/api/account/office", own, async (req) => {
    const { rows } = await db.query("SELECT file_id AS id, type, title, version, updated_at, share_token IS NOT NULL AS shared FROM office_files WHERE customer_id = $1 ORDER BY updated_at DESC", [req.customer.id]);
    return { customer: { id: req.customer.id, name: req.customer.name }, files: rows };
  });

  app.get("/api/account/office/:id", own, async (req, reply) => {
    const f = await one("SELECT file_id AS id, type, title, data, version FROM office_files WHERE customer_id = $1 AND file_id = $2", [req.customer.id, req.params.id]);
    return f ?? bad(reply, 404, "file not found");
  });

  // version is the copy the browser last saw (0 = new). A newer saved copy is never overwritten.
  app.put("/api/account/office/:id", { ...own, bodyLimit: MAX_FILE + 64 * 1024 }, async (req, reply) => {
    if (!(await take(reply, `office-save:${req.customer.id}`, 60))) return;
    const b = z.object({ type: z.enum(["doc", "sheet", "slides"]), title: z.string().max(120), data: z.record(z.string(), z.any()), version: z.number().int().min(0) }).safeParse(req.body ?? {});
    if (!b.success || !id.safeParse(req.params.id).success) return bad(reply, 400, "that file could not be read");
    const v = b.data, data = JSON.stringify(v.data), size = Buffer.byteLength(data);
    if (size > MAX_FILE) return bad(reply, 413, "that file is too large to save online (3 MB at most)");
    const old = await one("SELECT version, size FROM office_files WHERE customer_id = $1 AND file_id = $2", [req.customer.id, req.params.id]);
    if ((old?.version ?? 0) !== v.version) return bad(reply, 409, "a different copy of this file is saved online");
    const use = await one("SELECT count(*)::int AS files, coalesce(sum(size), 0)::bigint AS bytes FROM office_files WHERE customer_id = $1", [req.customer.id]);
    if (!old && use.files >= MAX_FILES) return bad(reply, 413, "your online storage is full (200 files)");
    if (Number(use.bytes) - (old?.size ?? 0) + size > MAX_TOTAL) return bad(reply, 413, "your online storage is full (30 MB)");
    const saved = old
      ? await one("UPDATE office_files SET title = $3, data = $4, size = $5, version = version + 1, updated_at = now() WHERE customer_id = $1 AND file_id = $2 AND version = $6 RETURNING version", [req.customer.id, req.params.id, v.title, data, size, v.version])
      : await one("INSERT INTO office_files (customer_id, file_id, type, title, data, size) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING version", [req.customer.id, req.params.id, v.type, v.title, data, size]);
    return saved ?? bad(reply, 409, "a different copy of this file is saved online");
  });

  app.delete("/api/account/office/:id", own, async (req) => {
    await db.query("DELETE FROM office_files WHERE customer_id = $1 AND file_id = $2", [req.customer.id, req.params.id]);
    return { ok: true };
  });

  app.post("/api/account/office/:id/share", own, async (req, reply) => {
    if (!(await take(reply, `office-share:${req.customer.id}`, 20))) return;
    const on = req.body?.on !== false;
    const f = await one("SELECT share_token FROM office_files WHERE customer_id = $1 AND file_id = $2", [req.customer.id, req.params.id]);
    if (!f) return bad(reply, 404, "save the file online first");
    const token = on ? f.share_token ?? crypto.randomBytes(24).toString("base64url") : null;
    await db.query("UPDATE office_files SET share_token = $3 WHERE customer_id = $1 AND file_id = $2", [req.customer.id, req.params.id, token]);
    return { token };
  });

  app.get("/api/public/office/:token", { config: { public: true } }, async (req, reply) => {
    if (!(await take(reply, `office-view:${req.ip}`, 30))) return;
    const f = await one("SELECT o.type, o.title, o.data FROM office_files o JOIN customers c ON c.id = o.customer_id WHERE o.share_token = $1 AND c.status = 'active'", [String(req.params.token)]);
    return f ?? bad(reply, 404, "this link is no longer shared");
  });
}
