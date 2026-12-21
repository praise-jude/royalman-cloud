// Royal Office now has its own private repo (github.com/praise-jude/royal-office). This copy still serves /office until hosting moves; keep both the same.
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
    const { rows } = await db.query("SELECT file_id AS id, type, title, version, updated_at, share_token IS NOT NULL AS shared, edit_token IS NOT NULL AS live, data->>'_folder' AS folder, data->>'_trash' AS trash FROM office_files WHERE customer_id = $1 ORDER BY updated_at DESC", [req.customer.id]);
    return { customer: { id: req.customer.id, name: req.customer.name }, files: rows };
  });

  app.get("/api/account/office/:id", own, async (req, reply) => {
    const f = await one("SELECT file_id AS id, type, title, data, version FROM office_files WHERE customer_id = $1 AND file_id = $2", [req.customer.id, req.params.id]);
    if (!f) return bad(reply, 404, "file not found");
    return f.version === Number(req.query.since) ? { version: f.version, same: true } : f;
  });

  // Editing together: the owner makes an edit link; signed-in customers who hold it can read and save that one file.
  app.post("/api/account/office/:id/together", own, async (req, reply) => {
    if (!(await take(reply, `office-share:${req.customer.id}`, 20))) return;
    const on = req.body?.on !== false;
    const f = await one("SELECT edit_token FROM office_files WHERE customer_id = $1 AND file_id = $2", [req.customer.id, req.params.id]);
    if (!f) return bad(reply, 404, "save the file online first");
    const token = on ? f.edit_token ?? crypto.randomBytes(24).toString("base64url") : null;
    await db.query("UPDATE office_files SET edit_token = $3 WHERE customer_id = $1 AND file_id = $2", [req.customer.id, req.params.id, token]);
    return { token };
  });

  // a file in its owner's recycle bin, or of a suspended account, cannot be opened through a link
  const invited = (token) => one("SELECT o.customer_id, o.file_id, o.type, o.title, o.data, o.version, o.size FROM office_files o JOIN customers c ON c.id = o.customer_id WHERE o.edit_token = $1 AND c.status = 'active' AND o.data->>'_trash' IS NULL", [String(token)]);
  const gone = "this editing link has been switched off";

  app.get("/api/account/office-together/:token", own, async (req, reply) => {
    if (!(await take(reply, `office-join:${req.customer.id}`, 120))) return;
    const f = await invited(req.params.token);
    if (!f) return bad(reply, 404, gone);
    if (f.version === Number(req.query.since)) return { version: f.version, same: true };
    const { _folder, _trash, ...data } = f.data;
    return { type: f.type, title: f.title, data, version: f.version };
  });

  app.put("/api/account/office-together/:token", { ...own, bodyLimit: MAX_FILE + 64 * 1024 }, async (req, reply) => {
    if (!(await take(reply, `office-save:${req.customer.id}`, 120))) return;
    const b = z.object({ title: z.string().max(120), data: z.record(z.string(), z.any()), version: z.number().int().min(1) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "that file could not be read");
    const f = await invited(req.params.token);
    if (!f) return bad(reply, 404, gone);
    const v = b.data, { _folder, _trash, ...mine } = v.data;
    if (f.data._folder !== undefined) mine._folder = f.data._folder; // only the owner files it away
    const data = JSON.stringify(mine), size = Buffer.byteLength(data);
    if (size > MAX_FILE) return bad(reply, 413, "that file is too large to save online (3 MB at most)");
    const use = await one("SELECT coalesce(sum(size), 0)::bigint AS bytes FROM office_files WHERE customer_id = $1", [f.customer_id]);
    if (Number(use.bytes) - f.size + size > MAX_TOTAL) return bad(reply, 413, "the owner's online storage is full");
    const saved = await one("UPDATE office_files SET title = $3, data = $4, size = $5, version = version + 1, updated_at = now() WHERE customer_id = $1 AND file_id = $2 AND version = $6 RETURNING version", [f.customer_id, f.file_id, v.title, data, size, v.version]);
    return saved ?? bad(reply, 409, "a different copy of this file is saved online");
  });

  // version is the copy the browser last saw (0 = new). A newer saved copy is never overwritten.
  app.put("/api/account/office/:id", { ...own, bodyLimit: MAX_FILE + 64 * 1024 }, async (req, reply) => {
    if (!(await take(reply, `office-save:${req.customer.id}`, 120))) return;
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
    const f = await one("SELECT o.type, o.title, o.data FROM office_files o JOIN customers c ON c.id = o.customer_id WHERE o.share_token = $1 AND c.status = 'active' AND o.data->>'_trash' IS NULL", [String(req.params.token)]);
    if (!f) return bad(reply, 404, "this link is no longer shared");
    const { _folder, _trash, ...data } = f.data;
    return { ...f, data };
  });
}
