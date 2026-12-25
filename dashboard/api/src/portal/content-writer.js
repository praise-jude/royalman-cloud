// Account → AI content writer (lib/content-writer.js). Drafts only: the customer approves and copies them; nothing is
// published for them. A monthly limit per account (settings 'content_writer').
import { z } from "zod";
import { KINDS, LANGUAGES, LENGTHS, TONES, writeDraft, writerSettings } from "../lib/content-writer.js";

export default async function contentWriterRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const ai = () => ctx.writerAI ?? ctx.supportAi;
  const used = async (id) => (await db.query("SELECT count(*)::int AS n FROM content_drafts WHERE customer_id = $1 AND created_at >= date_trunc('month', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos'", [id])).rows[0].n;
  const view = (d) => ({ id: d.id, kind: d.kind, brief: d.brief, title: d.title, body: d.body, status: d.status, at: d.updated_at, approvedAt: d.approved_at });

  app.get("/api/public/content-writer", { config: { public: true } }, async () => ({ onSale: !!(await writerSettings(db)).on_sale }));
  app.get("/api/account/writer", { config: { customer: true } }, async (req) => {
    const s = await writerSettings(db);
    const { rows } = await db.query("SELECT * FROM content_drafts WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 50", [req.customer.id]);
    return { onSale: !!s.on_sale, ready: !!ai()?.configured, monthly: Number(s.monthly), used: await used(req.customer.id), emailVerified: !!req.customer.email_verified_at,
      kinds: Object.entries(KINDS).map(([id, [name]]) => ({ id, name })), tones: TONES, lengths: Object.keys(LENGTHS), languages: LANGUAGES, drafts: rows.map(view) };
  });

  app.post("/api/account/writer", { config: { customer: true } }, async (req, reply) => {
    const r = await limiter.take(`writer:${req.customer.id}`, cfg.env === "test" ? 1000 : 5);
    if (!r.ok) return bad(reply, 429, "one moment — wait a minute before the next draft");
    const s = await writerSettings(db);
    if (!s.on_sale) return bad(reply, 503, "the content writer isn't open yet");
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your account email first");
    if (!ai()?.configured) return bad(reply, 503, "the writer is resting — try again later");
    const b = z.object({
      kind: z.enum(Object.keys(KINDS)), topic: z.string().trim().min(5).max(300), business: z.string().trim().max(100).default(""),
      industry: z.string().trim().max(60).default(""), audience: z.string().trim().max(120).default(""), tone: z.enum(TONES).default("friendly"),
      length: z.enum(Object.keys(LENGTHS)).default("medium"), language: z.enum(LANGUAGES).default("English"),
      keywords: z.array(z.string().trim().min(1).max(40)).max(8).default([]), facts: z.string().trim().max(2000).default(""),
    }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "say what to write about (5 to 300 characters) and pick the kind of content");
    // The month's count goes up first (the draft row), so many clicks at once can't pass the limit.
    const { rows: [d] } = await db.query(`INSERT INTO content_drafts (customer_id, kind, brief) SELECT $1, $2, $3
      WHERE (SELECT count(*) FROM content_drafts WHERE customer_id = $1 AND created_at >= date_trunc('month', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos') < $4 RETURNING *`,
      [req.customer.id, b.data.kind, JSON.stringify(b.data), Number(s.monthly)]);
    if (!d) return bad(reply, 402, `you've used this month's ${s.monthly} drafts — more next month`);
    try {
      const out = await writeDraft(ai(), b.data);
      const { rows: [saved] } = await db.query("UPDATE content_drafts SET title = $2, body = $3, updated_at = now() WHERE id = $1 RETURNING *", [d.id, out.title, out.body]);
      return view(saved);
    } catch (e) {
      await db.query("DELETE FROM content_drafts WHERE id = $1", [d.id]); // a failed draft doesn't count
      req.log.warn({ err: e.message }, "content writer failed");
      return bad(reply, e.statusCode ?? 502, e.statusCode ? e.message : "the writer couldn't finish this draft — please try again");
    }
  });

  // Edit and approve. Approving only marks it ready for the customer to copy and publish themselves.
  app.put("/api/account/writer/:id", { config: { customer: true } }, async (req, reply) => {
    if (!/^[0-9a-f-]{36}$/.test(req.params.id)) return bad(reply, 404, "draft not found");
    const b = z.object({ title: z.string().trim().max(200), body: z.string().trim().min(1).max(30000), approved: z.boolean().default(false) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "the draft can't be empty");
    const { rows: [d] } = await db.query(`UPDATE content_drafts SET title = $3, body = $4, updated_at = now(), status = CASE WHEN $5 THEN 'approved' ELSE 'draft' END,
      approved_at = CASE WHEN $5 THEN COALESCE(approved_at, now()) ELSE NULL END WHERE id = $1 AND customer_id = $2 RETURNING *`, [req.params.id, req.customer.id, b.data.title, b.data.body, b.data.approved]);
    if (!d) return bad(reply, 404, "draft not found");
    return view(d);
  });
  app.delete("/api/account/writer/:id", { config: { customer: true } }, async (req, reply) => {
    if (!/^[0-9a-f-]{36}$/.test(req.params.id)) return bad(reply, 404, "draft not found");
    const { rowCount } = await db.query("DELETE FROM content_drafts WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]);
    return rowCount ? { ok: true } : bad(reply, 404, "draft not found");
  });
}
