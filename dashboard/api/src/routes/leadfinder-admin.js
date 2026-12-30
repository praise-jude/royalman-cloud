// Admin → LeadFinder AI (lib/leadfinder.js): approve developers, review leads, release batches, saved searches,
// reports of wrong leads, settings, CSV exports. Runs the LeadFinder worker in the admin process.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { notifier } from "../lib/virtual-accounts.js";
import { PLAN_KEYS, SKILLS, addLead, band, createLeadfinderAI, createLeadfinderWorker, discover, importLeads, lfSettings, mapsLink, parseLeadCsv, releaseBatch, renewPlans, saveSettings } from "../lib/leadfinder.js";
import { autopilotPass, sendLimitToday, sender, suppress } from "../lib/leadfinder-autopilot.js";
import { COUNTRIES, isCountry } from "../lib/leadfinder-search.js";

const bad = (msg, code = 400) => Object.assign(new Error(msg), { statusCode: code });
const cell = (v) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
const csv = (head, rows) => "\uFEFF" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";

export default async function leadfinderAdminRoutes(app, { ctx }) {
  const { db, cfg } = ctx;
  const wctx = Object.create(ctx);
  wctx.notify = notifier(ctx);
  ctx.automation?.addCheck?.(createLeadfinderWorker(wctx));
  // Plans that ran out, then autopilot (claims and emails), one pass at a time.
  let apBusy = false;
  ctx.automation?.addCheck?.(async () => {
    if (apBusy) return [];
    apBusy = true;
    try {
      await renewPlans(wctx);
      const r = await autopilotPass(wctx);
      await db.query("INSERT INTO settings (key, value) VALUES ('leadfinder_autopilot', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ at: new Date().toISOString(), ...r })]).catch(() => {});
    } catch (e) { ctx.log?.warn?.({ err: e.message }, "leadfinder autopilot"); } finally { apBusy = false; }
    return [];
  });
  const MANAGE = { config: { perm: "billing.manage" } };
  const READ = { config: { perm: "read" } };

  app.get("/api/leadfinder", READ, async (req) => {
    const s = await lfSettings(db);
    const status = String(req.query?.status ?? "review");
    const { rows: counts } = await db.query("SELECT status, count(*)::int AS n FROM lf_leads GROUP BY status");
    const { rows: cycles } = await db.query("SELECT * FROM lf_cycles ORDER BY id DESC LIMIT 10");
    const { rows: devs } = await db.query(`SELECT d.*, c.email, c.name, c.status AS account_status,
        (SELECT count(*)::int FROM lf_claims x WHERE x.customer_id = d.customer_id) AS claims,
        (SELECT count(*)::int FROM lf_claims x WHERE x.customer_id = d.customer_id AND x.status = 'won') AS won,
        (SELECT coalesce(sum(final_value), 0)::bigint FROM lf_claims x WHERE x.customer_id = d.customer_id AND x.status = 'won') AS revenue
      FROM lf_developers d JOIN customers c ON c.id = d.customer_id ORDER BY (d.status = 'pending') DESC, d.applied_at DESC LIMIT 500`);
    const { rows: leads } = await db.query(`SELECT l.*, (SELECT count(*)::int FROM lf_claims c WHERE c.lead_id = l.id) AS claims,
        (SELECT count(*)::int FROM lf_reports r WHERE r.lead_id = l.id AND r.resolved_at IS NULL) AS reports
      FROM lf_leads l WHERE ($1 = 'all' OR l.status = $1) ORDER BY l.score DESC NULLS LAST, l.created_at DESC LIMIT 300`, [status]);
    const { rows: searches } = await db.query("SELECT * FROM lf_searches ORDER BY active DESC, industry, city");
    const { rows: reports } = await db.query(`SELECT r.id, r.reason, r.created_at, r.lead_id, l.name, l.domain, l.industry, l.city, c.email FROM lf_reports r
      JOIN lf_leads l ON l.id = r.lead_id JOIN customers c ON c.id = r.customer_id WHERE r.resolved_at IS NULL ORDER BY r.created_at DESC LIMIT 100`);
    const { rows: claims } = await db.query(`SELECT x.id, x.status, x.claimed_at, x.updated_at, x.final_value, x.proposed_price, c.email, l.name, l.domain, l.industry, l.city
      FROM lf_claims x JOIN customers c ON c.id = x.customer_id JOIN lf_leads l ON l.id = x.lead_id ORDER BY x.updated_at DESC LIMIT 200`);
    const used = (await db.query("SELECT value FROM settings WHERE key = 'lf_searches_today'")).rows[0]?.value;
    const ap = (await db.query("SELECT value FROM settings WHERE key = 'leadfinder_autopilot'")).rows[0]?.value ?? null;
    const { rows: [mail] } = await db.query(`SELECT count(*) FILTER (WHERE status = 'sent' AND sent_at > now() - interval '1 day')::int AS sent_day, count(*) FILTER (WHERE status = 'sent')::int AS sent,
      count(*) FILTER (WHERE status = 'queued')::int AS queued, count(*) FILTER (WHERE status = 'failed')::int AS failed FROM lf_outreach`);
    const { rows: [sup] } = await db.query("SELECT count(*)::int AS n FROM lf_suppress");
    const { rows: plans } = await db.query("SELECT CASE WHEN plan_until > now() THEN plan ELSE 'free' END AS plan, count(*)::int AS n FROM lf_developers WHERE status = 'approved' GROUP BY 1");
    const snd = sender(cfg);
    const last = cycles[0]?.released_at;
    return {
      settings: s, skills: SKILLS,
      setup: { google: !!cfg.google?.placesKey, ai: createLeadfinderAI(cfg).provider ?? "templates only", sender: snd.ready ? snd.address : null, senderWhy: snd.ready ? null : snd.why },
      countries: Object.fromEntries(Object.entries(COUNTRIES).map(([k, c]) => [k, c.name])), planKeys: PLAN_KEYS,
      autopilot: { last: ap, ...mail, suppressed: sup.n, limitToday: await sendLimitToday(db, s), plans: Object.fromEntries(plans.map((p) => [p.plan, p.n])) },
      searchesToday: used?.day === new Date().toISOString().slice(0, 10) ? used.n : 0,
      counts: Object.fromEntries(counts.map((c) => [c.status, c.n])),
      nextRelease: last ? new Date(new Date(last).getTime() + s.release_hours * 3_600_000) : null,
      cycles, searches, reports,
      developers: devs.map((d) => ({ id: d.customer_id, email: d.email, name: d.name, status: d.status, accountStatus: d.account_status, skills: d.skills, about: d.about, city: d.city, state: d.state,
        portfolio: d.portfolio, note: d.note, appliedAt: d.applied_at, decidedAt: d.decided_at, claims: d.claims, won: d.won, revenue: Number(d.revenue) })),
      leads: leads.map((l) => ({ id: l.id, source: l.source, status: l.status, name: l.name, domain: l.domain, email: l.email, phone: l.phone, maps: mapsLink(l.place_id),
        industry: l.industry, city: l.city, state: l.state, search: l.search, findings: l.findings, opportunities: l.opportunities, siteScore: l.site_score, score: l.score,
        band: l.score == null ? null : band(l.score), scoreReasons: l.score_reasons, exclusive: l.exclusive, checkError: l.check_error, checkedAt: l.checked_at,
        releasedAt: l.released_at, createdAt: l.created_at, claims: l.claims, reports: l.reports })),
      claims: claims.map((x) => ({ ...x, final_value: x.final_value == null ? null : Number(x.final_value), proposed_price: x.proposed_price == null ? null : Number(x.proposed_price) })),
    };
  });

  app.put("/api/leadfinder/settings", MANAGE, async (req) => {
    const int = (min, max) => z.number().int().min(min).max(max).optional();
    const b = z.object({
      on: z.boolean().optional(), open: z.boolean().optional(), auto_approve: z.boolean().optional(), auto_search: z.boolean().optional(),
      release_hours: int(1, 720), batch_size: int(1, 500), claims_per_cycle: int(0, 500), claim_days: int(1, 60), shared_max: int(1, 20),
      min_score: int(0, 100), daily_searches: int(0, 50), stale_days: int(3, 365), drafts_per_day: int(0, 500),
      free_claims: int(0, 100), claim_price: int(0, 100_000_000),
      plans: z.object(Object.fromEntries(PLAN_KEYS.map((k) => [k, z.object({ name: z.string().trim().min(1).max(30).optional(), price: int(0, 1_000_000_000), leads: int(0, 100_000), emails: int(0, 1_000_000) }).strict().optional()]))).strict().optional(),
      autopilot_on: z.boolean().optional(), autopilot_daily_max: int(0, 100_000), warmup: z.boolean().optional(),
      follow_up_days: z.array(z.number().int().min(1).max(60)).max(5).optional(),
      review_links: z.object({ google: z.string().url().or(z.literal("")).optional(), trustpilot: z.string().url().or(z.literal("")).optional(), g2: z.string().url().or(z.literal("")).optional() }).strict().optional(),
    }).strict().parse(req.body ?? {});
    if (b.plans) { const cur = await lfSettings(db); b.plans = Object.fromEntries(PLAN_KEYS.map((k) => [k, { ...cur.plans[k], ...(b.plans[k] ?? {}) }])); }
    if (b.review_links) b.review_links = { ...(await lfSettings(db)).review_links, ...b.review_links };
    const s = await saveSettings(db, b);
    await audit(db, req, "leadfinder.settings", "", b);
    return s;
  });

  app.post("/api/leadfinder/developers/:id", MANAGE, async (req) => {
    const b = z.object({ status: z.enum(["approved", "suspended", "rejected"]), note: z.string().trim().max(300).optional() }).parse(req.body ?? {});
    const { rows: [d] } = await db.query("UPDATE lf_developers SET status = $2, note = $3, decided_at = now(), decided_by = $4 WHERE customer_id = $1 RETURNING customer_id",
      [req.params.id, b.status, b.note || null, req.user?.email ?? req.user?.name ?? null]).catch(() => ({ rows: [] }));
    if (!d) throw bad("developer not found", 404);
    await audit(db, req, `leadfinder.developer.${b.status}`, d.customer_id, { note: b.note });
    const msg = {
      approved: ["You're approved on LeadFinder", `Your LeadFinder developer account is approved. New business leads are released every few days; claim the ones that fit your skills.\n\n${cfg.portalUrl}/account/leadfinder`],
      suspended: ["Your LeadFinder account is paused", `Your LeadFinder developer account has been paused${b.note ? `: ${b.note}` : ""}. Reply to this email if you think this is a mistake.`],
      rejected: ["About your LeadFinder application", `We couldn't approve your LeadFinder application this time${b.note ? `: ${b.note}` : ""}. You can update your profile and apply again.`],
    }[b.status];
    await notifier(ctx)(d.customer_id, "leadfinder", msg[0], msg[1], `lf-decide:${d.customer_id}:${b.status}:${Date.now()}`);
    return { ok: true };
  });

  app.post("/api/leadfinder/leads", MANAGE, async (req) => {
    const id = await addLead(db, req.body ?? {}, req.user?.email ?? req.user?.name ?? null);
    await audit(db, req, "leadfinder.lead.add", String(req.body?.domain ?? ""));
    return { id };
  });

  app.post("/api/leadfinder/leads/:id", MANAGE, async (req) => {
    const b = z.object({ action: z.enum(["approve", "reject", "archive", "recheck", "back_to_review"]).optional(), exclusive: z.boolean().optional() }).parse(req.body ?? {});
    const next = { approve: "approved", reject: "rejected", archive: "archived", recheck: "checking", back_to_review: "review" }[b.action] ?? null;
    const { rows: [l] } = await db.query(`UPDATE lf_leads SET status = COALESCE($2, status), exclusive = COALESCE($3, exclusive),
        reviewed_by = CASE WHEN $2 IS NULL THEN reviewed_by ELSE $4 END, reviewed_at = CASE WHEN $2 IS NULL THEN reviewed_at ELSE now() END
      WHERE id = $1 AND ($2::text IS NULL OR $2 <> 'approved' OR (status IN ('review', 'rejected') AND score IS NOT NULL)) RETURNING id, status`,
      [req.params.id, next, b.exclusive ?? null, req.user?.email ?? req.user?.name ?? null]).catch(() => ({ rows: [] }));
    if (!l) throw bad(b.action === "approve" ? "only a checked lead waiting for review can be approved" : "lead not found", 404);
    await audit(db, req, `leadfinder.lead.${b.action ?? "edit"}`, l.id, { exclusive: b.exclusive });
    return { ok: true, status: l.status };
  });

  app.post("/api/leadfinder/leads/approve-all", MANAGE, async (req) => {
    const s = await lfSettings(db);
    const min = z.number().int().min(0).max(100).optional().parse(req.body?.minScore) ?? s.min_score;
    const { rowCount } = await db.query("UPDATE lf_leads SET status = 'approved', reviewed_by = $2, reviewed_at = now() WHERE status = 'review' AND score >= $1", [min, req.user?.email ?? req.user?.name ?? null]);
    await audit(db, req, "leadfinder.lead.approve_all", "", { min, n: rowCount });
    return { approved: rowCount };
  });

  app.post("/api/leadfinder/release", MANAGE, async (req) => {
    const r = await releaseBatch(wctx, { by: req.user?.email ?? req.user?.name ?? "admin", size: req.body?.size });
    await audit(db, req, "leadfinder.release", String(r.cycle), r);
    return r;
  });

  app.post("/api/leadfinder/searches", MANAGE, async (req) => {
    const b = z.object({ industry: z.string().trim().min(3).max(60), city: z.string().trim().min(2).max(60), state: z.string().trim().max(60).default(""),
      country: z.string().trim().toUpperCase().refine(isCountry, "choose a country we search").default("NG") }).parse(req.body ?? {});
    const { rows: [q] } = await db.query("INSERT INTO lf_searches (industry, city, state, country) VALUES ($1,$2,$3,$4) ON CONFLICT (industry, city, country) DO UPDATE SET active = true, state = $3 RETURNING id", [b.industry, b.city, b.state, b.country]);
    await audit(db, req, "leadfinder.search.add", `${b.industry} in ${b.city}, ${b.country}`);
    return { id: q.id };
  });
  app.patch("/api/leadfinder/searches/:id", MANAGE, async (req) => {
    const active = z.boolean().parse(req.body?.active);
    await db.query("UPDATE lf_searches SET active = $2 WHERE id = $1", [Number(req.params.id), active]);
    return { ok: true };
  });
  app.post("/api/leadfinder/searches/:id/run", MANAGE, async (req) => {
    const r = await discover(wctx, { searchId: Number(req.params.id) });
    await audit(db, req, "leadfinder.search.run", String(req.params.id), r);
    return r;
  });

  // Many business websites at once: CSV text (website[,industry,city,state,country]), up to 30,000 rows. Each is checked
  // like any other lead; repeats are skipped.
  app.post("/api/leadfinder/import", { ...MANAGE, bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const rows = parseLeadCsv(String(req.body?.csv ?? ""));
    if (!rows.length) throw bad("no websites found — the first column must be the business's website");
    if (rows.length > 30_000) throw bad("at most 30,000 rows at a time");
    const r = await importLeads(db, rows, req.user?.email ?? req.user?.name ?? null);
    await audit(db, req, "leadfinder.import", "", r);
    return r;
  });

  // Never email an address or a whole domain again (the owner adds one by hand).
  app.post("/api/leadfinder/suppress", MANAGE, async (req) => {
    const t = z.string().trim().toLowerCase().min(3).max(200).parse(req.body?.target);
    if (t.includes("@")) await suppress(db, t, "added by admin", { domain: false });
    else await db.query("INSERT INTO lf_suppress (target, reason) VALUES ($1, 'added by admin') ON CONFLICT DO NOTHING", [t]);
    await audit(db, req, "leadfinder.suppress", t);
    return { ok: true };
  });

  app.post("/api/leadfinder/reports/:id/resolve", MANAGE, async (req) => {
    const b = z.object({ removeLead: z.boolean().default(false) }).parse(req.body ?? {});
    const { rows: [r] } = await db.query("UPDATE lf_reports SET resolved_at = now() WHERE id = $1 AND resolved_at IS NULL RETURNING lead_id", [req.params.id]).catch(() => ({ rows: [] }));
    if (!r) throw bad("report not found", 404);
    if (b.removeLead) await db.query("UPDATE lf_leads SET status = 'archived' WHERE id = $1", [r.lead_id]);
    await audit(db, req, "leadfinder.report.resolve", r.lead_id, b);
    return { ok: true };
  });

  app.get("/api/leadfinder/export/leads.csv", READ, async (req, reply) => {
    const { rows } = await db.query("SELECT * FROM lf_leads ORDER BY created_at DESC LIMIT 20000");
    reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", 'attachment; filename="leadfinder-leads.csv"');
    return csv(["Found", "Status", "Score", "Business", "Website", "Email", "Phone", "Industry", "City", "State", "Confirmed findings", "Recommended services", "Released"],
      rows.map((l) => [l.created_at?.toISOString?.() ?? l.created_at, l.status, l.score, l.name, l.domain, l.email, l.phone, l.industry, l.city, l.state,
        (l.findings ?? []).map((f) => f.title).join("; "), (l.opportunities ?? []).join("; "), l.released_at?.toISOString?.() ?? l.released_at ?? ""]));
  });
  app.get("/api/leadfinder/export/claims.csv", READ, async (req, reply) => {
    const { rows } = await db.query(`SELECT x.*, c.email, l.name, l.domain, l.industry, l.city FROM lf_claims x JOIN customers c ON c.id = x.customer_id JOIN lf_leads l ON l.id = x.lead_id ORDER BY x.claimed_at DESC LIMIT 20000`);
    reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", 'attachment; filename="leadfinder-claims.csv"');
    return csv(["Claimed", "Developer", "Business", "Website", "Industry", "City", "Status", "Contact method", "Proposed (NGN)", "Final value (NGN)", "Next follow-up"],
      rows.map((x) => [x.claimed_at?.toISOString?.() ?? x.claimed_at, x.email, x.name, x.domain, x.industry, x.city, x.status, x.contact_method,
        x.proposed_price == null ? "" : (Number(x.proposed_price) / 100).toFixed(2), x.final_value == null ? "" : (Number(x.final_value) / 100).toFixed(2), x.next_follow_up ?? ""]));
  });
}
