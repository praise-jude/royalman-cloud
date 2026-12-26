// Account → AI content writer (lib/content-writer.js). Drafts only: the customer approves and copies or downloads them;
// nothing is published for them. Monthly limits per account (settings 'content_writer'): drafts (a month plan counts
// as one) and rewrites, counted in content_writer_uses so deleting a draft doesn't give it back.
import { z } from "zod";
import { KINDS, LANGUAGES, LENGTHS, REWRITES, SEO_KINDS, TONES, VERSIONABLE, draftBlocks, draftDocx, planMonth, rewriteDraft, seoCheck, writeDraft, writerSettings } from "../lib/content-writer.js";
import { reportPdf } from "../lib/report-pdf.js";

const MONTH_START = "date_trunc('month', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos'";
const PROFILE = z.object({
  business: z.string().trim().max(100).default(""), industry: z.string().trim().max(60).default(""), audience: z.string().trim().max(120).default(""),
  location: z.string().trim().max(120).default(""), contact: z.string().trim().max(200).default(""), tone: z.enum(["", ...TONES]).default(""),
  language: z.enum(["", ...LANGUAGES]).default(""), about: z.string().trim().max(1500).default(""), facts: z.string().trim().max(2000).default(""),
  avoid: z.string().trim().max(300).default(""),
});

export default async function contentWriterRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const ai = () => ctx.writerAI ?? ctx.supportAi;
  const usedOf = async (id) => {
    const { rows: [u] } = await db.query(`SELECT count(*) FILTER (WHERE kind IN ('draft', 'plan'))::int AS drafts, count(*) FILTER (WHERE kind = 'rewrite')::int AS rewrites
      FROM content_writer_uses WHERE customer_id = $1 AND created_at >= ${MONTH_START}`, [id]);
    return u;
  };
  const profileOf = async (id) => (await db.query("SELECT profile FROM writer_profiles WHERE customer_id = $1", [id])).rows[0]?.profile ?? {};
  const target = (d) => (KINDS[d.kind] ? Math.round(KINDS[d.kind][1] * (LENGTHS[d.brief?.length] ?? 1)) : 0);
  const view = (d) => ({ id: d.id, kind: d.kind, brief: d.brief, title: d.title, body: d.body, status: d.status, at: d.updated_at, approvedAt: d.approved_at,
    extras: d.extras ?? {}, seoCheck: SEO_KINDS.has(d.kind) ? seoCheck(d, d.brief?.keywords ?? [], target(d)) : null });
  const planView = (p) => ({ id: p.id, goal: p.goal, month: p.month, items: p.items, at: p.created_at });
  // Takes one use of the month's allowance, or returns null when it's used up. Inserted first, so many clicks at once can't pass the limit.
  const take = async (customerId, kind, limit) => (await db.query(`INSERT INTO content_writer_uses (customer_id, kind) SELECT $1, $2
    WHERE (SELECT count(*) FROM content_writer_uses WHERE customer_id = $1 AND kind = ANY($3) AND created_at >= ${MONTH_START}) < $4 RETURNING id`,
    [customerId, kind, kind === "rewrite" ? ["rewrite"] : ["draft", "plan"], Number(limit)])).rows[0]?.id ?? null;
  const giveBack = (useId) => db.query("DELETE FROM content_writer_uses WHERE id = $1", [useId]).catch(() => {}); // a failed call doesn't count
  // Common checks before any AI call; returns an error reply or null.
  const gate = async (req, reply) => {
    const r = await limiter.take(`writer:${req.customer.id}`, cfg.env === "test" ? 1000 : 6);
    if (!r.ok) return bad(reply, 429, "one moment — wait a minute before the next one");
    const s = await writerSettings(db);
    if (!s.on_sale) return bad(reply, 503, "the content writer isn't open yet");
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your account email first");
    if (!ai()?.configured) return bad(reply, 503, "the writer is resting — try again later");
    req.writer = s;
    return null;
  };
  const failed = (req, reply, e) => {
    req.log.warn({ err: e.message }, "content writer failed");
    return bad(reply, e.statusCode ?? 502, e.statusCode ? e.message : "the writer couldn't finish this — please try again");
  };
  const mine = async (req) => /^[0-9a-f-]{36}$/.test(req.params.id)
    ? (await db.query("SELECT * FROM content_drafts WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id])).rows[0] ?? null : null;

  app.get("/api/public/content-writer", { config: { public: true } }, async () => ({ onSale: !!(await writerSettings(db)).on_sale }));
  app.get("/api/account/writer", { config: { customer: true } }, async (req) => {
    const s = await writerSettings(db);
    const { rows } = await db.query("SELECT * FROM content_drafts WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 60", [req.customer.id]);
    const { rows: plans } = await db.query("SELECT * FROM content_plans WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 6", [req.customer.id]);
    const u = await usedOf(req.customer.id);
    return { onSale: !!s.on_sale, ready: !!ai()?.configured, monthly: Number(s.monthly), used: u.drafts, rewrites: Number(s.rewrites), rewritesUsed: u.rewrites,
      emailVerified: !!req.customer.email_verified_at, profile: await profileOf(req.customer.id),
      kinds: Object.entries(KINDS).map(([id, [name]]) => ({ id, name, versions: VERSIONABLE.has(id), seo: SEO_KINDS.has(id) })),
      tones: TONES, lengths: Object.keys(LENGTHS), languages: LANGUAGES, drafts: rows.map(view), plans: plans.map(planView) };
  });

  app.put("/api/account/writer/profile", { config: { customer: true } }, async (req, reply) => {
    const b = PROFILE.safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "check the profile: some fields are too long");
    await db.query(`INSERT INTO writer_profiles (customer_id, profile) VALUES ($1, $2)
      ON CONFLICT (customer_id) DO UPDATE SET profile = EXCLUDED.profile, updated_at = now()`, [req.customer.id, JSON.stringify(b.data)]);
    return { profile: b.data };
  });

  app.post("/api/account/writer", { config: { customer: true } }, async (req, reply) => {
    const stop = await gate(req, reply);
    if (stop) return stop;
    const b = z.object({
      kind: z.enum(Object.keys(KINDS)), topic: z.string().trim().min(5).max(300), business: z.string().trim().max(100).default(""),
      industry: z.string().trim().max(60).default(""), audience: z.string().trim().max(120).default(""), tone: z.enum(["", ...TONES]).default(""),
      length: z.enum(Object.keys(LENGTHS)).default("medium"), language: z.enum(["", ...LANGUAGES]).default(""),
      keywords: z.array(z.string().trim().min(1).max(40)).max(8).default([]), facts: z.string().trim().max(2000).default(""),
      versions: z.union([z.literal(1), z.literal(3)]).default(1),
      plan: z.object({ id: z.string().uuid(), index: z.number().int().min(0).max(40) }).optional(),
    }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "say what to write about (5 to 300 characters) and pick the kind of content");
    const profile = await profileOf(req.customer.id);
    const { plan, ...rest } = b.data;
    // Tone and language left empty come from the profile; the saved brief has the ones used.
    const data = { ...rest, tone: rest.tone || profile.tone || "friendly", language: rest.language || profile.language || "English", versions: VERSIONABLE.has(rest.kind) ? rest.versions : 1 };
    const use = await take(req.customer.id, "draft", req.writer.monthly);
    if (!use) return bad(reply, 402, `you've used this month's ${req.writer.monthly} drafts — more next month`);
    try {
      const out = await writeDraft(ai(), data, profile);
      const { rows: [saved] } = await db.query("INSERT INTO content_drafts (customer_id, kind, brief, title, body, extras) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *",
        [req.customer.id, data.kind, JSON.stringify(data), out.title, out.body, JSON.stringify(out.extras)]);
      if (plan) await db.query(`UPDATE content_plans SET items = jsonb_set(items, ARRAY[$3::text, 'draftId'], to_jsonb($4::text))
        WHERE id = $1 AND customer_id = $2 AND jsonb_array_length(items) > $5::int`, [plan.id, req.customer.id, String(plan.index), saved.id, plan.index]);
      return view(saved);
    } catch (e) { await giveBack(use); return failed(req, reply, e); }
  });

  // Rewrite buttons: improve, shorter, longer, tone, translate, or the owner's own instruction. The text before is kept for Undo.
  app.post("/api/account/writer/:id/rewrite", { config: { customer: true } }, async (req, reply) => {
    const d = await mine(req);
    if (!d) return bad(reply, 404, "draft not found");
    const b = z.object({ action: z.enum(Object.keys(REWRITES)), tone: z.enum(TONES).optional(), language: z.enum(LANGUAGES).optional(),
      instruction: z.string().trim().min(3).max(500).optional(), title: z.string().trim().max(200).optional(), body: z.string().trim().min(1).max(30000).optional() })
      .refine((x) => (x.action !== "tone" || x.tone) && (x.action !== "translate" || x.language) && (x.action !== "custom" || x.instruction))
      .safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "say how to change it");
    const stop = await gate(req, reply);
    if (stop) return stop;
    const use = await take(req.customer.id, "rewrite", req.writer.rewrites);
    if (!use) return bad(reply, 402, `you've used this month's ${req.writer.rewrites} rewrites — more next month`);
    // Unsaved edits on screen are what gets rewritten.
    const current = { kind: d.kind, title: b.data.title ?? d.title, body: b.data.body ?? d.body };
    try {
      const out = await rewriteDraft(ai(), current, b.data, await profileOf(req.customer.id));
      const extras = { ...(d.extras ?? {}), previous: { title: current.title, body: current.body } };
      delete extras.versions; // the versions were of the old text
      const brief = b.data.action === "translate" ? { ...d.brief, language: b.data.language } : b.data.action === "tone" ? { ...d.brief, tone: b.data.tone } : d.brief;
      const { rows: [saved] } = await db.query(`UPDATE content_drafts SET title = $2, body = $3, extras = $4, brief = $5, status = 'draft', approved_at = NULL, updated_at = now()
        WHERE id = $1 RETURNING *`, [d.id, out.title, out.body, JSON.stringify(extras), JSON.stringify(brief)]);
      return view(saved);
    } catch (e) { await giveBack(use); return failed(req, reply, e); }
  });

  // Undo the last rewrite (free).
  app.post("/api/account/writer/:id/undo", { config: { customer: true } }, async (req, reply) => {
    const d = await mine(req);
    if (!d?.extras?.previous) return bad(reply, 404, "nothing to undo");
    const { previous, ...extras } = d.extras;
    const { rows: [saved] } = await db.query("UPDATE content_drafts SET title = $2, body = $3, extras = $4, status = 'draft', approved_at = NULL, updated_at = now() WHERE id = $1 RETURNING *",
      [d.id, previous.title, previous.body, JSON.stringify(extras)]);
    return view(saved);
  });

  // A month's content plan from one goal; counts as one draft.
  app.post("/api/account/writer/plan", { config: { customer: true } }, async (req, reply) => {
    const b = z.object({ goal: z.string().trim().min(5).max(300), month: z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/), count: z.number().int().min(3).max(30).default(12),
      kinds: z.array(z.enum(Object.keys(KINDS))).min(1).max(8).default(["social", "whatsapp", "blog"]) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "say what you want this month (5 to 300 characters) and pick the month");
    const stop = await gate(req, reply);
    if (stop) return stop;
    const use = await take(req.customer.id, "plan", req.writer.monthly);
    if (!use) return bad(reply, 402, `you've used this month's ${req.writer.monthly} drafts — more next month`);
    try {
      const items = await planMonth(ai(), b.data, await profileOf(req.customer.id));
      const { rows: [p] } = await db.query("INSERT INTO content_plans (customer_id, goal, month, items) VALUES ($1, $2, $3, $4) RETURNING *",
        [req.customer.id, b.data.goal, b.data.month, JSON.stringify(items)]);
      return planView(p);
    } catch (e) { await giveBack(use); return failed(req, reply, e); }
  });
  app.delete("/api/account/writer/plan/:id", { config: { customer: true } }, async (req, reply) => {
    if (!/^[0-9a-f-]{36}$/.test(req.params.id)) return bad(reply, 404, "plan not found");
    const { rowCount } = await db.query("DELETE FROM content_plans WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]);
    return rowCount ? { ok: true } : bad(reply, 404, "plan not found");
  });

  // Edit, choose a version, approve. Approving only marks it ready for the customer to copy and publish themselves.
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

  // Download as Word or PDF.
  app.get("/api/account/writer/:id/download", { config: { customer: true } }, async (req, reply) => {
    const d = await mine(req);
    if (!d) return bad(reply, 404, "draft not found");
    const name = (String(d.title || "draft").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "draft");
    if (req.query?.format === "docx") {
      return reply.header("content-type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
        .header("content-disposition", `attachment; filename="${name}.docx"`).send(draftDocx(d));
    }
    return reply.header("content-type", "application/pdf").header("content-disposition", `attachment; filename="${name}.pdf"`)
      .send(reportPdf({ blocks: draftBlocks(d), footer: "Draft written with the AI content writer - check it before you publish" }));
  });
}
