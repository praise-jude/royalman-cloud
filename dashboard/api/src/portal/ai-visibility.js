// Account → AI Visibility: the customer's websites on an AI Visibility plan (lib/ai-visibility.js) — the AI answers
// score and its problems, the questions tracked each week and what the AI assistants answered, and the fixes.
import { z } from "zod";
import { ENGINES, FIX_NAMES, KEYWORD_LIMIT, QUESTION_LIMIT, applyFix, checkSite, enginesOf, hostOf, rankings, summary, syncAiSites, targetOf } from "../lib/ai-visibility.js";

const VIA = { builder: "Your Royalman website", wordpress: "Royalman Care WordPress plugin", hosting: "Royalman hosting", manual: "Copy and paste" };

export default async function aiVisibilityRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const take = async (reply, key, n) => { const r = await limiter.take(key, cfg.env === "test" ? n * 100 : n); if (!r.ok) { reply.code(429).send({ error: "too many tries — wait a little" }); return false; } return true; };
  const mine = async (req, id) => (z.string().uuid().safeParse(id).success ? (await db.query("SELECT * FROM ai_sites WHERE id = $1 AND customer_id = $2", [id, req.customer.id])).rows[0] : null);
  const engines = async () => Object.keys(await enginesOf(ctx)).map((e) => ({ id: e, name: ENGINES[e] }));

  app.get("/api/account/ai-visibility", { config: { customer: true } }, async (req) => {
    await syncAiSites(ctx).catch(() => {});
    const { rows } = await db.query("SELECT id, url, name, plan, status, ai_score, first_ai_score, checked_at FROM ai_sites WHERE customer_id = $1 ORDER BY created_at", [req.customer.id]);
    const { rows: pk } = await db.query("SELECT id, name, tagline, description, features, price, billing, needs_domain, delivery_days, category FROM service_packages WHERE id IN ('ai-visibility', 'ai-visibility-business') AND active ORDER BY sort");
    return { sites: rows.map((s) => ({ ...s, host: hostOf(s.url) })), packages: pk.map((p) => ({ ...p, price: Number(p.price) })), engines: await engines() };
  });

  app.get("/api/account/ai-visibility/:id", { config: { customer: true } }, async (req, reply) => {
    const s = await mine(req, req.params.id);
    if (!s) return bad(reply, 404, "website not found");
    const { rows: qs } = await db.query("SELECT id, question FROM ai_questions WHERE site_id = $1 ORDER BY created_at", [s.id]);
    const { rows: checks } = await db.query(`SELECT DISTINCT ON (question_id, engine) question_id, engine, week, mentioned, cited, rank, sources, competitors, excerpt, error
      FROM ai_checks WHERE site_id = $1 ORDER BY question_id, engine, week DESC`, [s.id]);
    const { rows: fixes } = await db.query("SELECT id, kind, content, status, via, note, updated_at FROM ai_fixes WHERE site_id = $1 AND status <> 'dismissed' ORDER BY created_at", [s.id]);
    const t = await targetOf(ctx, s);
    const limit = QUESTION_LIMIT[s.plan] ?? 10;
    return {
      site: { id: s.id, url: s.url, host: hostOf(s.url), name: s.name, aliases: s.aliases, details: s.details, plan: s.plan, status: s.status, aiScore: s.ai_score, firstAiScore: s.first_ai_score, checkedAt: s.checked_at, trackedAt: s.tracked_at },
      readiness: s.readiness, questions: qs.map((q, i) => ({ ...q, tracked: i < limit, answers: checks.filter((c) => c.question_id === q.id).map(({ question_id: _q, ...c }) => ({ ...c, week: new Date(c.week).toISOString().slice(0, 10) })) })),
      limit, engines: await engines(), summary: await summary(db, s.id),
      fixes: fixes.map((f) => ({ ...f, name: FIX_NAMES[f.kind] })), applyVia: { id: t.via, name: VIA[t.via], plugin: t.wp?.report?.plugin ?? null },
      keywords: await rankings(db, s.id), keywordLimit: KEYWORD_LIMIT[s.plan] ?? 5, ranking: Boolean(ctx.rankChecker ?? ctx.rankCheckerCache), rankedAt: s.ranked_at,
    };
  });

  app.put("/api/account/ai-visibility/:id/details", { config: { customer: true } }, async (req, reply) => {
    const s = await mine(req, req.params.id);
    if (!s) return bad(reply, 404, "website not found");
    const t = (n) => z.string().trim().max(n).optional().default("");
    const b = z.object({ name: z.string().trim().min(2).max(80), aliases: z.array(z.string().trim().min(2).max(60)).max(5).default([]),
      about: t(1500), address: t(200), city: t(80), phone: z.string().trim().max(30).regex(/^[0-9+()\s-]*$/, "phone: numbers only").optional().default(""),
      email: z.union([z.literal(""), z.string().trim().email().max(120)]).optional().default(""), hours: t(200),
      socials: z.array(z.string().trim().url().max(200).refine((u) => /^https:\/\//.test(u), "links must start with https://")).max(6).default([]) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, b.error.issues[0]?.message ?? "check the details");
    const { name, aliases, ...details } = b.data;
    await db.query("UPDATE ai_sites SET name = $2, aliases = $3, details = $4 WHERE id = $1", [s.id, name, aliases, JSON.stringify(details)]);
    // Drafts not yet applied are made again from the new details.
    await db.query("DELETE FROM ai_fixes WHERE site_id = $1 AND kind IN ('schema', 'llms') AND status IN ('draft', 'manual')", [s.id]);
    return { ok: true };
  });

  app.post("/api/account/ai-visibility/:id/questions", { config: { customer: true } }, async (req, reply) => {
    const s = await mine(req, req.params.id);
    if (!s) return bad(reply, 404, "website not found");
    const b = z.object({ question: z.string().trim().min(8).max(200) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "write the question the way a customer would ask it (8–200 letters)");
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM ai_questions WHERE site_id = $1", [s.id]);
    if (n.n >= (QUESTION_LIMIT[s.plan] ?? 10)) return bad(reply, 400, `your plan checks up to ${QUESTION_LIMIT[s.plan] ?? 10} questions — remove one first${s.plan !== "business" ? ", or move to Business for 30" : ""}`);
    try {
      const { rows: [q] } = await db.query("INSERT INTO ai_questions (site_id, question) VALUES ($1,$2) RETURNING id, question", [s.id, b.data.question]);
      return reply.code(201).send(q);
    } catch (e) { if (e.code === "23505") return bad(reply, 409, "that question is already on the list"); throw e; }
  });
  app.delete("/api/account/ai-visibility/:id/questions/:qid", { config: { customer: true } }, async (req, reply) => {
    const s = await mine(req, req.params.id);
    if (!s || !z.string().uuid().safeParse(req.params.qid).success) return bad(reply, 404, "not found");
    await db.query("DELETE FROM ai_questions WHERE id = $1 AND site_id = $2", [req.params.qid, s.id]);
    return { ok: true };
  });

  // Google rankings: the keywords to follow (checked weekly on Google Nigeria).
  app.post("/api/account/ai-visibility/:id/keywords", { config: { customer: true } }, async (req, reply) => {
    const s = await mine(req, req.params.id);
    if (!s) return bad(reply, 404, "website not found");
    const b = z.object({ keyword: z.string().trim().min(3).max(100) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "write the words people type into Google (3–100 letters)");
    const limit = KEYWORD_LIMIT[s.plan] ?? 5;
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM rank_keywords WHERE site_id = $1", [s.id]);
    if (n.n >= limit) return bad(reply, 400, `your plan follows up to ${limit} keywords — remove one first`);
    try {
      const { rows: [k] } = await db.query("INSERT INTO rank_keywords (site_id, keyword) VALUES ($1, $2) RETURNING id, keyword", [s.id, b.data.keyword.replace(/\s+/g, " ")]);
      // A new keyword is checked at the next round, not in a week.
      await db.query("UPDATE ai_sites SET ranked_at = NULL WHERE id = $1", [s.id]);
      return reply.code(201).send(k);
    } catch (e) { if (e.code === "23505") return bad(reply, 409, "that keyword is already on the list"); throw e; }
  });
  app.delete("/api/account/ai-visibility/:id/keywords/:kid", { config: { customer: true } }, async (req, reply) => {
    const s = await mine(req, req.params.id);
    if (!s || !z.string().uuid().safeParse(req.params.kid).success) return bad(reply, 404, "not found");
    await db.query("DELETE FROM rank_keywords WHERE id = $1 AND site_id = $2", [req.params.kid, s.id]);
    return { ok: true };
  });

  // Check the website again now (and prepare any fixes it needs): once an hour.
  app.post("/api/account/ai-visibility/:id/check", { config: { customer: true } }, async (req, reply) => {
    const s = await mine(req, req.params.id);
    if (!s) return bad(reply, 404, "website not found");
    if (s.status !== "active") return bad(reply, 400, "this plan has ended — renew it to check again");
    if (!(await take(reply, `aicheck:${s.id}`, 1))) return;
    const fresh = await checkSite(ctx, s);
    return { aiScore: fresh.ai_score };
  });

  app.post("/api/account/ai-visibility/:id/fixes/:fid/:action", { config: { customer: true } }, async (req, reply) => {
    const s = await mine(req, req.params.id);
    const action = req.params.action;
    if (!s || !["approve", "dismiss"].includes(action) || !z.string().uuid().safeParse(req.params.fid).success) return bad(reply, 404, "not found");
    const { rows: [f] } = await db.query("SELECT * FROM ai_fixes WHERE id = $1 AND site_id = $2", [req.params.fid, s.id]);
    if (!f) return bad(reply, 404, "fix not found");
    if (action === "dismiss") {
      await db.query("UPDATE ai_fixes SET status = 'dismissed', updated_at = now() WHERE id = $1", [f.id]);
      return { ok: true };
    }
    if (s.status !== "active") return bad(reply, 400, "this plan has ended — renew it to apply fixes");
    if (!["draft", "failed", "manual"].includes(f.status)) return bad(reply, 409, "this fix is already being applied");
    const done = await applyFix(ctx, s, f);
    return { status: done.status, via: done.via, note: done.note };
  });

  // Prepare the fixes again (after changing details, or to try again).
  app.post("/api/account/ai-visibility/:id/redraft", { config: { customer: true } }, async (req, reply) => {
    const s = await mine(req, req.params.id);
    if (!s) return bad(reply, 404, "website not found");
    if (s.status !== "active") return bad(reply, 400, "this plan has ended — renew it to prepare fixes");
    if (!(await take(reply, `airedraft:${s.id}`, 3))) return;
    await db.query("DELETE FROM ai_fixes WHERE site_id = $1 AND status IN ('draft', 'manual', 'failed')", [s.id]);
    const fresh = await checkSite(ctx, s); // reads the website again, then drafts what it needs
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM ai_fixes WHERE site_id = $1 AND status <> 'dismissed'", [s.id]);
    return { aiScore: fresh.ai_score, fixes: n.n };
  });
}
