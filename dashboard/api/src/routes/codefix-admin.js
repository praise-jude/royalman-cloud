// Admin → CodeFix: the control centre. How much CodeFix is used (repairs and AI tokens, by day and by door), who uses
// it most, what the AI costs against what plans bring in, and per-customer controls: extra tokens, Unlimited, or
// CodeFix switched off for one account. Plan prices are in Pricing; free allowances in API services; the AI
// spending cap and its alerts in AI services (all linked from the page). Every change is in the audit log.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { aiCaps } from "../lib/ai-usage.js";
import Anthropic from "@anthropic-ai/sdk";
import { AI_LEVELS, AI_PLANS, codefixAI, codefixPlan, codefixSettings, forgetCodefixKeys } from "../lib/codefix.js";
import { startCodefixReport } from "../lib/codefix-report.js";

// Lagos has no summer time: days and months start at midnight there.
const DAY = "date_trunc('day', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos'";
const MONTH = "date_trunc('month', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos'";
const num = (x) => Number(x ?? 0);

export default async function codefixAdminRoutes(app, { ctx }) {
  const { db, cfg } = ctx;
  // Every Monday from 8 am Lagos time: last week's CodeFix numbers to the team by email and Telegram.
  if (cfg.env !== "test") startCodefixReport(ctx);

  app.get("/api/codefix-admin", { config: { perm: "billing.manage" } }, async (req) => {
    const days = Math.max(7, Math.min(90, Number(req.query?.days) || 30));
    const s = await codefixSettings(db);
    const sum = async (since) => (await db.query(`SELECT count(*) FILTER (WHERE repair)::int AS repairs, coalesce(sum(tokens), 0)::bigint AS tokens,
      count(DISTINCT customer_id)::int AS people FROM codefix_uses WHERE created_at >= ${since}`)).rows[0];
    const [today, month] = [await sum(DAY), await sum(MONTH)];
    const { rows: byDay } = await db.query(`SELECT to_char(created_at AT TIME ZONE 'Africa/Lagos', 'YYYY-MM-DD') AS day, count(*) FILTER (WHERE repair)::int AS repairs,
        coalesce(sum(tokens), 0)::bigint AS tokens, count(DISTINCT customer_id)::int AS people
      FROM codefix_uses WHERE created_at >= ${DAY} - make_interval(days => $1) GROUP BY 1 ORDER BY 1`, [days - 1]);
    const { rows: doors } = await db.query(`SELECT source, count(*)::int AS chats FROM codefix_chats WHERE updated_at >= ${MONTH} GROUP BY source ORDER BY 2 DESC`);
    const { rows: top } = await db.query(`SELECT c.id, c.email, c.name, c.unlimited, c.codefix_blocked AS blocked, c.codefix_bonus AS bonus,
        count(*) FILTER (WHERE u.repair)::int AS repairs, coalesce(sum(u.tokens), 0)::bigint AS tokens, max(u.created_at) AS last,
        (SELECT p.name FROM dev_subscriptions d JOIN dev_products p ON p.id = d.product_id WHERE d.customer_id = c.id AND d.product_id IN ('codefix_pro', 'codefix_student') AND d.paid_until > now() ORDER BY d.product_id LIMIT 1) AS paid
      FROM codefix_uses u JOIN customers c ON c.id = u.customer_id WHERE u.created_at >= ${MONTH}
      GROUP BY c.id ORDER BY sum(u.tokens) DESC NULLS LAST, count(*) DESC LIMIT 20`);
    const { rows: subs } = await db.query(`SELECT p.id, p.name, p.price_monthly, p.price_annual, p.limits, p.on_sale,
        (SELECT count(*)::int FROM dev_subscriptions d WHERE d.product_id = p.id AND d.paid_until > now()) AS active
      FROM dev_products p WHERE p.id IN ('codefix_student', 'codefix_pro') ORDER BY p.sort`);
    const { rows: [inc] } = await db.query(`SELECT coalesce(sum(oi.amount), 0)::bigint AS kobo, count(*)::int AS sales FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE oi.kind = 'dev_plan' AND oi.ref->>'productId' IN ('codefix_student', 'codefix_pro') AND oi.status = 'done' AND o.paid_at >= ${MONTH}`);
    const { rows: [cost] } = await db.query(`SELECT coalesce(sum(cost_usd), 0)::float AS usd, coalesce(sum(calls), 0)::int AS calls, bool_or(cost_usd IS NULL) AS unknown
      FROM ai_usage WHERE feature = 'codefix' AND day >= (${MONTH})::date`);
    const fx = Number(cfg.pricing?.fx) || 0;
    const { caps } = await aiCaps(db);
    const has = (await codefixAI(ctx).catch(() => null))?.has ?? null;
    return {
      settings: s,
      ai: { choice: s.ai, has, claudeKey: cfg.supportAi?.apiKey ? "server" : s.claudeKeySaved ? "saved" : null },
      today: { repairs: today.repairs, tokens: num(today.tokens), people: today.people },
      month: { repairs: month.repairs, tokens: num(month.tokens), people: month.people },
      byDay: byDay.map((r) => ({ day: r.day, repairs: r.repairs, tokens: num(r.tokens), people: r.people })),
      doors: doors.map((r) => ({ source: r.source, chats: r.chats })),
      top: top.map((r) => ({ id: r.id, email: r.email, name: r.name, plan: r.unlimited ? "Unlimited" : r.paid ?? "Free", blocked: r.blocked, bonus: r.bonus == null ? null : num(r.bonus),
        repairs: r.repairs, tokens: num(r.tokens), last: r.last })),
      plans: subs.map((p) => ({ id: p.id, name: p.name, monthly: num(p.price_monthly), annual: num(p.price_annual), limits: p.limits, onSale: p.on_sale, active: p.active })),
      money: { incomeKobo: num(inc.kobo), sales: inc.sales, aiUsd: cost.usd, aiNgn: fx ? Math.round(cost.usd * fx) : null, aiCalls: cost.calls, unknownPrices: !!cost.unknown, fx: fx || null, capUsd: caps.codefix ?? null },
      days,
    };
  });

  // Find an account by email or name: its plan, what it used today and this month, and its controls.
  app.get("/api/codefix-admin/customers", { config: { perm: "billing.manage" } }, async (req) => {
    const q = String(req.query?.q ?? "").trim().toLowerCase().slice(0, 100);
    if (q.length < 2) return { customers: [] };
    const { rows } = await db.query(`SELECT c.id, c.email, c.name, c.status, c.unlimited, c.codefix_blocked AS blocked, c.codefix_bonus AS bonus, c.email_verified_at IS NOT NULL AS verified, c.created_at,
        (SELECT count(*) FILTER (WHERE repair)::int FROM codefix_uses u WHERE u.customer_id = c.id AND u.created_at >= ${DAY}) AS repairs_today,
        (SELECT coalesce(sum(tokens), 0)::bigint FROM codefix_uses u WHERE u.customer_id = c.id AND u.created_at >= ${DAY}) AS tokens_today,
        (SELECT count(*) FILTER (WHERE repair)::int FROM codefix_uses u WHERE u.customer_id = c.id AND u.created_at >= ${MONTH}) AS repairs_month,
        (SELECT coalesce(sum(tokens), 0)::bigint FROM codefix_uses u WHERE u.customer_id = c.id AND u.created_at >= ${MONTH}) AS tokens_month
      FROM customers c WHERE lower(c.email) LIKE $1 OR lower(coalesce(c.name, '')) LIKE $1 ORDER BY c.created_at DESC LIMIT 10`, [`%${q.replace(/[%_\\]/g, "\\$&")}%`]);
    const s = await codefixSettings(db);
    const out = [];
    for (const r of rows) {
      const plan = await codefixPlan(db, r.id, s);
      out.push({ id: r.id, email: r.email, name: r.name, status: r.status, verified: r.verified, unlimited: r.unlimited, blocked: r.blocked, bonus: r.bonus == null ? null : num(r.bonus), createdAt: r.created_at,
        plan: { name: plan.name, daily: plan.daily, tokens: plan.tokens ?? null, paidUntil: plan.paidUntil },
        today: { repairs: r.repairs_today, tokens: num(r.tokens_today) }, month: { repairs: r.repairs_month, tokens: num(r.tokens_month) } });
    }
    return { customers: out };
  });

  // Controls for one account. addTokens adds to (or takes from) its extra tokens; never below 0.
  const CHANGE = z.object({ addTokens: z.number().int().min(-10_000_000).max(10_000_000).optional(), unlimited: z.boolean().optional(), blocked: z.boolean().optional() })
    .refine((b) => b.addTokens !== undefined || b.unlimited !== undefined || b.blocked !== undefined, "nothing to change");
  // Which AI each plan uses: "fable" (Claude Fable 5.2 first), "opus" (Claude Opus 5.6 first) or "free" (free AIs only).
  const AI = z.object(Object.fromEntries(AI_PLANS.map((k) => [k, z.enum(AI_LEVELS)]))).strict();
  app.post("/api/codefix-admin/ai", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = AI.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "choose Fable, Opus or Free for every plan" });
    await db.query("INSERT INTO settings (key, value) VALUES ('codefix', $1) ON CONFLICT (key) DO UPDATE SET value = settings.value || EXCLUDED.value", [JSON.stringify({ ai: b.data })]);
    await audit(db, req, "codefix.ai", "settings", b.data);
    return { ok: true, ai: b.data };
  });

  // The Claude key (from console.anthropic.com → API keys), pasted here by the owner: checked with Anthropic (listing the
  // models is free), then kept sealed in the CodeFix settings and never shown again. A key in the server's
  // ANTHROPIC_API_KEY wins over it. { clear: true } removes it.
  const KEY = z.union([z.object({ key: z.string().trim().regex(/^sk-ant-[A-Za-z0-9_-]{20,300}$/) }).strict(), z.object({ clear: z.literal(true) }).strict()]);
  app.post("/api/codefix-admin/claude-key", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = KEY.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "paste the whole key: it starts with sk-ant-" });
    if (b.data.clear) {
      await db.query("UPDATE settings SET value = value - 'claude_key' WHERE key = 'codefix'");
      forgetCodefixKeys(ctx);
      await audit(db, req, "codefix.claude_key", "settings", { removed: true });
      return { ok: true, claudeKey: cfg.supportAi?.apiKey ? "server" : null };
    }
    try {
      await new Anthropic({ apiKey: b.data.key, authToken: null, maxRetries: 0, timeout: 20_000, fetch: ctx.anthropicFetch ?? fetch }).models.list({ limit: 1 });
    } catch (e) {
      const why = e.status === 401 ? "Anthropic says this key isn't valid — copy it again" : e.status === 403 ? "this key isn't allowed to use the API" : "couldn't reach Anthropic to check the key — try again in a minute";
      return reply.code(400).send({ error: why });
    }
    await db.query("INSERT INTO settings (key, value) VALUES ('codefix', $1) ON CONFLICT (key) DO UPDATE SET value = settings.value || EXCLUDED.value",
      [JSON.stringify({ claude_key: await ctx.sealer.seal(b.data.key) })]);
    forgetCodefixKeys(ctx);
    await audit(db, req, "codefix.claude_key", "settings", { saved: true, last4: b.data.key.slice(-4) });
    return { ok: true, claudeKey: cfg.supportAi?.apiKey ? "server" : "saved" };
  });

  // Shared lessons (what fixed other people's problems): the newest and most used, searchable; any can be deleted.
  // Who gave a lesson is never shown.
  app.get("/api/codefix-admin/lessons", { config: { perm: "billing.manage" } }, async (req) => {
    const q = String(req.query?.q ?? "").trim().toLowerCase().slice(0, 100);
    const { rows } = await db.query(`SELECT id, language, problem, fix, worked, created_at, updated_at FROM codefix_lessons
      WHERE $1 = '' OR lower(problem || ' ' || fix) LIKE $2 ORDER BY updated_at DESC LIMIT 50`, [q, `%${q.replace(/[%_\\]/g, "\\$&")}%`]);
    const { rows: [t] } = await db.query("SELECT count(*)::int AS n, coalesce(sum(worked), 0)::int AS worked FROM codefix_lessons");
    return { total: t.n, worked: t.worked, lessons: rows.map((r) => ({ id: r.id, language: r.language, problem: r.problem, fix: r.fix, worked: r.worked, at: r.updated_at })) };
  });
  app.delete("/api/codefix-admin/lessons/:id", { config: { perm: "billing.manage" } }, async (req, reply) => {
    if (!/^[0-9a-f-]{36}$/i.test(String(req.params.id))) return reply.code(404).send({ error: "lesson not found" });
    const { rows: [l] } = await db.query("DELETE FROM codefix_lessons WHERE id = $1 RETURNING problem", [req.params.id]);
    if (!l) return reply.code(404).send({ error: "lesson not found" });
    await audit(db, req, "codefix.lesson_deleted", req.params.id, { problem: l.problem });
    return { ok: true };
  });

  // What customers sent from the account menu (Send feedback), newest first; unread ones count on the card.
  app.get("/api/codefix-admin/feedback", { config: { perm: "billing.manage" } }, async () => {
    const { rows } = await db.query(`SELECT f.id, f.source, f.version, f.kind, f.message, f.created_at, f.read_at, c.name, c.email
      FROM codefix_feedback f LEFT JOIN customers c ON c.id = f.customer_id ORDER BY f.created_at DESC LIMIT 100`);
    const { rows: [n] } = await db.query("SELECT count(*) FILTER (WHERE read_at IS NULL)::int AS unread, count(*)::int AS total FROM codefix_feedback");
    const { rows: [g] } = await db.query("SELECT count(*)::int AS made, count(redeemed_by)::int AS used FROM codefix_guest_passes");
    return { unread: n.unread, total: n.total, guestPasses: g, feedback: rows.map((r) => ({ id: r.id, source: r.source, version: r.version, kind: r.kind, message: r.message, at: r.created_at, read: !!r.read_at, name: r.name, email: r.email })) };
  });
  app.post("/api/codefix-admin/feedback/:id/read", { config: { perm: "billing.manage" } }, async (req, reply) => {
    if (!/^[0-9a-f-]{36}$/i.test(String(req.params.id))) return reply.code(404).send({ error: "feedback not found" });
    const { rowCount } = await db.query("UPDATE codefix_feedback SET read_at = coalesce(read_at, now()) WHERE id = $1", [req.params.id]);
    if (!rowCount) return reply.code(404).send({ error: "feedback not found" });
    return { ok: true };
  });

  app.post("/api/codefix-admin/customers/:id", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = CHANGE.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: b.error.issues[0]?.message ?? "check what you sent" });
    const id = String(req.params.id);
    if (!/^[0-9a-f-]{36}$/i.test(id)) return reply.code(404).send({ error: "account not found" });
    const { rows: [c] } = await db.query(`UPDATE customers SET
        codefix_bonus = CASE WHEN $2::int IS NULL THEN codefix_bonus ELSE GREATEST(0, coalesce(codefix_bonus, 0) + $2::int) END,
        unlimited = coalesce($3::boolean, unlimited), codefix_blocked = coalesce($4::boolean, codefix_blocked)
      WHERE id = $1 RETURNING email, unlimited, codefix_blocked AS blocked, codefix_bonus AS bonus`, [id, b.data.addTokens ?? null, b.data.unlimited ?? null, b.data.blocked ?? null]);
    if (!c) return reply.code(404).send({ error: "account not found" });
    await audit(db, req, "codefix.customer", id, { email: c.email, ...b.data });
    return { ok: true, unlimited: c.unlimited, blocked: c.blocked, bonus: c.bonus == null ? null : num(c.bonus) };
  });
}
