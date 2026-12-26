// AI Website Doctor — the customer's side (lib/doctor). Every query is scoped to req.customer.id: a customer only ever
// sees and acts on their own websites, issues and repairs.
import dnsPromises from "node:dns/promises";
import { z } from "zod";
import { INTERVALS, newVerifyToken } from "../lib/doctor/index.js";
import { REPAIRS } from "../lib/doctor/repairs.js";
import { doctorPlan, enforceDoctorLimits } from "../lib/doctor/plans.js";
import { guidesFor } from "../lib/doctor/guides.js";

export default async function doctorRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const doc = () => ctx.doctor;
  const limit = async (req, reply, key, n) => {
    const r = await limiter.take(`${key}:${req.customer.id}`, cfg.env === "test" ? n * 100 : n);
    if (!r.ok) { reply.code(429).send({ error: "too many requests — wait a little" }); return false; }
    return true;
  };
  const bad = (reply, code, error) => { reply.code(code).send({ error }); return null; };
  const ownSite = async (req, reply) => {
    const { rows: [s] } = await db.query("SELECT * FROM doctor_sites WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => ({ rows: [] }));
    return s ?? bad(reply, 404, "website not found");
  };
  const ownIssue = async (req, reply) => {
    const { rows: [i] } = await db.query("SELECT i.*, d.domain, d.customer_id FROM doctor_issues i JOIN doctor_sites d ON d.id = i.site_id WHERE i.id = $1 AND d.customer_id = $2", [req.params.id, req.customer.id]).catch(() => ({ rows: [] }));
    return i ?? bad(reply, 404, "issue not found");
  };
  const issueView = (i, where = {}) => ({ guides: guidesFor(i.code, where), id: i.id, code: i.code, severity: i.severity, title: i.title, description: i.description, cause: i.cause, evidence: i.evidence, affected: i.affected,
    advice: i.advice, status: i.status, explanation: i.ai_explanation, firstSeen: i.first_seen, lastSeen: i.last_seen,
    repair: i.repair && REPAIRS[i.repair] ? { code: i.repair, title: REPAIRS[i.repair].title, plan: REPAIRS[i.repair].plan, risk: REPAIRS[i.repair].risk } : null });
  const repairView = (r) => ({ id: r.id, code: r.code, title: REPAIRS[r.code]?.title ?? r.code, status: r.status, stage: r.stage, steps: r.steps, plan: r.plan, backup: r.backup ? true : false,
    verified: r.verified, approvedBy: r.approved_by, error: r.error, createdAt: r.created_at, finishedAt: r.finished_at, issueId: r.issue_id });

  // Without a paid plan the report is locked: how many problems and how serious, never what they are or how to fix them.
  const LOCKED = "subscribe to Website Doctor to see this problem and fix it";
  const paid = async (req, reply) => ((await doctorPlan(db, req.customer.id)).plan !== "free" ? true : (bad(reply, 402, LOCKED), false));

  // The customer's plan and the plans on sale (Account → Website Doctor shows them; buying goes through the cart).
  async function planView(customerId) {
    const p = await doctorPlan(db, customerId);
    const { rows: products } = await db.query("SELECT id, name, description, price_monthly, price_annual, limits, on_sale FROM dev_products WHERE id IN ('doctor_basic','doctor_pro') ORDER BY sort");
    const { rows: [{ n }] } = await db.query("SELECT count(*)::int AS n FROM doctor_sites WHERE customer_id = $1 AND hosting_site_id IS NULL AND NOT paused", [customerId]);
    return { current: p.plan, name: p.name, paidUntil: p.paidUntil, unlimited: Boolean(p.unlimited), limits: { sites: p.sites, minInterval: p.minInterval, autoRepairs: p.autoRepairs, whatsapp: p.whatsapp, scansPerDay: p.scansPerDay },
      externalUsed: n, products: products.map((x) => ({ id: x.id, name: x.name, description: x.description, monthly: Number(x.price_monthly), annual: Number(x.price_annual), limits: x.limits, onSale: x.on_sale })) };
  }

  // The plans on sale, for the public page royalmancloud.com/website-doctor.
  app.get("/api/public/doctor-plans", { config: { public: true } }, async () => {
    const { rows } = await db.query("SELECT id, name, description, price_monthly, price_annual, limits FROM dev_products WHERE id IN ('doctor_basic','doctor_pro') AND on_sale ORDER BY sort");
    return rows.map((x) => ({ id: x.id, name: x.name, description: x.description, monthly: Number(x.price_monthly), annual: Number(x.price_annual), limits: x.limits }));
  });

  app.get("/api/account/doctor", { config: { customer: true } }, async (req) => {
    const id = req.customer.id;
    await enforceDoctorLimits(db, id); // a plan bought or ended applies at once
    const { rows: sites } = await db.query(`SELECT d.*, (SELECT count(*)::int FROM doctor_issues i WHERE i.site_id = d.id AND i.status = 'open') AS open_issues,
        (SELECT count(*)::int FROM doctor_issues i WHERE i.site_id = d.id AND i.status = 'open' AND i.severity = 'critical') AS critical,
        (SELECT count(*)::int FROM doctor_repairs r WHERE r.site_id = d.id AND r.status = 'needs_approval') AS approvals,
        h.git_status, h.cdn, s.status AS hosting_status
      FROM doctor_sites d LEFT JOIN hosting_sites h ON h.id = d.hosting_site_id LEFT JOIN hosting_services s ON s.id = h.service_id WHERE d.customer_id = $1 ORDER BY d.grp NULLS LAST, d.domain`, [id]);
    const { rows: [t] } = await db.query(`SELECT
        (SELECT count(*)::int FROM doctor_issues i JOIN doctor_sites d ON d.id = i.site_id WHERE d.customer_id = $1 AND i.first_seen > now() - interval '1 day') AS today,
        (SELECT count(*)::int FROM doctor_repairs WHERE customer_id = $1 AND status = 'done') AS repaired,
        (SELECT count(*)::int FROM doctor_repairs WHERE customer_id = $1 AND status = 'needs_approval') AS pending`, [id]);
    const ok = sites.reduce((n, s) => n + s.checks_ok, 0), total = sites.reduce((n, s) => n + s.checks_total, 0);
    const timed = sites.filter((s) => s.response_ms != null);
    return {
      overview: { total: sites.length, online: sites.filter((s) => s.status === "online" || s.status === "degraded").length, offline: sites.filter((s) => s.status === "offline").length,
        critical: sites.filter((s) => s.critical > 0).length, attention: sites.filter((s) => s.open_issues > 0).length, issuesToday: t.today, autoRepaired: t.repaired, pendingApprovals: t.pending,
        uptime: total ? Math.round((ok / total) * 10000) / 100 : null, avgResponseMs: timed.length ? Math.round(timed.reduce((n, s) => n + s.response_ms, 0) / timed.length) : null },
      sites: sites.map((s) => ({ id: s.id, domain: s.domain, name: s.name, group: s.grp, hosted: !!s.hosting_site_id, provider: s.hosting_site_id ? "Royalman Cloud" : "External",
        verified: !!s.verified_at, verifyToken: s.hosting_site_id ? null : s.verify_token, interval: s.interval_min, paused: s.paused, status: s.status, health: s.health, responseMs: s.response_ms,
        lastScan: s.last_full_at, lastCheck: s.last_quick_at, weekly: s.weekly, openIssues: s.open_issues, critical: s.critical, approvals: s.approvals, deploy: s.git_status, cdn: s.cdn,
        uptime: s.checks_total ? Math.round((s.checks_ok / s.checks_total) * 10000) / 100 : null })),
      intervals: INTERVALS, aiProvider: doc().ai.provider,
      plan: await planView(id),
    };
  });

  app.get("/api/account/doctor/sites/:id", { config: { customer: true } }, async (req, reply) => {
    const s = await ownSite(req, reply); if (!s) return;
    const { rows: issues } = await db.query("SELECT * FROM doctor_issues WHERE site_id = $1 AND (status = 'open' OR resolved_at > now() - interval '7 days') ORDER BY status, CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, first_seen", [s.id]);
    const { rows: repairs } = await db.query("SELECT * FROM doctor_repairs WHERE site_id = $1 ORDER BY created_at DESC LIMIT 50", [s.id]);
    const { rows: scans } = await db.query("SELECT id, kind, status, health, error, started_at, finished_at, summary->'status' AS result FROM doctor_scans WHERE site_id = $1 ORDER BY started_at DESC LIMIT 20", [s.id]);
    const locked = (await doctorPlan(db, req.customer.id)).plan === "free";
    const { rows: [last] } = await db.query("SELECT summary->'facts'->'platform' AS platform FROM doctor_scans WHERE site_id = $1 AND kind = 'full' AND status = 'done' ORDER BY started_at DESC LIMIT 1", [s.id]);
    const where = { cms: last?.platform?.cms ?? null, cloudflare: !!last?.platform?.cloudflare, hosted: !!s.hosting_site_id };
    return { site: { id: s.id, domain: s.domain, health: s.health, status: s.status, hosted: !!s.hosting_site_id, verified: !!s.verified_at, weekly: s.weekly, platform: where.cms, cloudflare: where.cloudflare }, locked,
      issues: locked ? issues.filter((i) => i.status === "open").map((i, n) => ({ id: `locked-${n}`, severity: i.severity, status: i.status, locked: true })) : issues.map((i) => issueView(i, where)),
      repairs: locked ? [] : repairs.map(repairView), scans: scans.map((x) => ({ id: x.id, kind: x.kind, status: x.status, health: x.health, result: x.result, error: x.error, at: x.started_at, finishedAt: x.finished_at })) };
  });

  // Add a website: one we host is linked (deeper checks and repairs); any other gets public checks until verified.
  app.post("/api/account/doctor/sites", { config: { customer: true } }, async (req, reply) => {
    const plan = await doctorPlan(db, req.customer.id);
    if (!plan.unlimited && !(await limit(req, reply, "doctor-add", 10))) return;
    const b = z.object({ domain: z.string().max(300), name: z.string().trim().max(80).optional(), group: z.string().trim().max(40).optional(), interval: z.number().int().refine((n) => INTERVALS.includes(n)).optional() }).parse(req.body);
    const domain = doc().normaliseDomain(b.domain);
    if (!domain) return bad(reply, 400, "enter a website address like mybusiness.com.ng");
    const s = await doc().settings();
    const { rows: [h] } = await db.query("SELECT h.id FROM hosting_sites h JOIN hosting_services v ON v.id = h.service_id WHERE h.domain = $1 AND v.customer_id = $2 AND h.status = 'active'", [domain, req.customer.id]);
    if (!h) {
      const { rows: [{ n }] } = await db.query("SELECT count(*)::int AS n FROM doctor_sites WHERE customer_id = $1 AND hosting_site_id IS NULL AND NOT paused AND domain <> $2", [req.customer.id, domain]);
      const cap = plan.unlimited ? plan.sites : Math.min(plan.sites, s.maxSites);
      if (n >= cap) return bad(reply, 402, plan.sites === 0 ? "Watching websites hosted elsewhere is part of Website Doctor Basic (₦3,000/month) and Pro — choose a plan above. Websites hosted with us are watched free." : `Your ${plan.name} plan watches up to ${cap} websites hosted elsewhere — remove one, or move up to Pro (20 websites).`);
    }
    const { rows: [site] } = await db.query(`INSERT INTO doctor_sites (customer_id, domain, name, grp, hosting_site_id, verify_token, verified_at, interval_min) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT (customer_id, domain) DO UPDATE SET name = COALESCE(EXCLUDED.name, doctor_sites.name), grp = COALESCE(EXCLUDED.grp, doctor_sites.grp) RETURNING *`,
      [req.customer.id, domain, b.name || null, b.group || null, h?.id ?? null, newVerifyToken(), h ? new Date().toISOString() : null, Math.max(b.interval ?? s.defaultInterval, plan.minInterval)]);
    doc().scanSite(site.id, "full").catch(() => {});
    return reply.code(201).send({ id: site.id });
  });
  app.patch("/api/account/doctor/sites/:id", { config: { customer: true } }, async (req, reply) => {
    const s = await ownSite(req, reply); if (!s) return;
    const b = z.object({ name: z.string().trim().max(80).optional(), group: z.string().trim().max(40).optional(), interval: z.number().int().refine((n) => INTERVALS.includes(n)).optional(), weekly: z.boolean().optional() }).parse(req.body);
    const plan = await doctorPlan(db, req.customer.id);
    if (b.weekly != null) await db.query("UPDATE doctor_sites SET weekly = $2 WHERE id = $1", [s.id, b.weekly]);
    if (b.interval != null && b.interval < plan.minInterval) return bad(reply, 402, `checks every ${b.interval} minutes are part of ${b.interval >= 30 ? "Website Doctor Basic" : "Website Doctor Pro"} — your plan checks every ${plan.minInterval} minutes or slower`);
    await db.query("UPDATE doctor_sites SET name = COALESCE($2, name), grp = COALESCE($3, grp), interval_min = COALESCE($4, interval_min) WHERE id = $1", [s.id, b.name ?? null, b.group ?? null, b.interval ?? null]);
    return { ok: true };
  });
  app.delete("/api/account/doctor/sites/:id", { config: { customer: true } }, async (req, reply) => {
    const s = await ownSite(req, reply); if (!s) return;
    if (s.hosting_site_id) return bad(reply, 400, "websites hosted with us are always watched — you can change how often in its settings");
    await db.query("DELETE FROM doctor_sites WHERE id = $1", [s.id]);
    return { ok: true };
  });

  // Prove you own an external website: TXT record royalman-verify=<token>, or the token in /.well-known/royalman-verify.txt.
  app.post("/api/account/doctor/sites/:id/verify", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "doctor-verify", 10))) return;
    const s = await ownSite(req, reply); if (!s) return;
    if (s.verified_at) return { verified: true };
    const txt = (await (ctx.doctorDns ?? dnsPromises).resolveTxt(s.domain).catch(() => [])).map((r) => r.join(""));
    let ok = txt.includes(`royalman-verify=${s.verify_token}`);
    if (!ok) {
      try { const r = await (ctx.doctorFetch ?? fetch)(`https://${s.domain}/.well-known/royalman-verify.txt`, { redirect: "follow", signal: AbortSignal.timeout(10000) }); ok = r.ok && (await r.text()).trim() === s.verify_token; } catch { /* not there */ }
    }
    if (!ok) return bad(reply, 400, `we couldn't find the code yet — add the TXT record royalman-verify=${s.verify_token} (DNS can take a while), or put the code in https://${s.domain}/.well-known/royalman-verify.txt`);
    await db.query("UPDATE doctor_sites SET verified_at = now() WHERE id = $1", [s.id]);
    return { verified: true };
  });

  app.post("/api/account/doctor/sites/:id/scan", { config: { customer: true } }, async (req, reply) => {
    const s = await ownSite(req, reply); if (!s) return;
    if (s.paused) return bad(reply, 402, "this website is paused because it's over your plan — choose a plan to watch it again");
    const plan = await doctorPlan(db, req.customer.id);
    const { rows: [{ n }] } = await db.query("SELECT count(*)::int AS n FROM doctor_scans x JOIN doctor_sites d ON d.id = x.site_id WHERE d.customer_id = $1 AND x.kind = 'full' AND x.started_at > now() - interval '1 day'", [req.customer.id]);
    if (n >= plan.scansPerDay) return bad(reply, 429, `you've run ${plan.scansPerDay} scans today${plan.plan === "pro" ? "" : " — Pro allows 50 a day"}. The Doctor keeps checking by itself; try again tomorrow`);
    if (!plan.unlimited && !(await limit(req, reply, "doctor-scan", 6))) return;
    const r = await doc().scanSite(s.id, "full");
    return { health: r.health, status: r.status, issues: r.issues.length };
  });

  app.post("/api/account/doctor/issues/:id/explain", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "doctor-explain", 20))) return;
    const i = await ownIssue(req, reply); if (!i) return;
    if (!(await paid(req, reply))) return;
    if (i.ai_explanation) return { explanation: i.ai_explanation };
    const e = await doc().ai.explain(i, { domain: i.domain });
    if (e.by !== "doctor") await db.query("UPDATE doctor_issues SET ai_explanation = $2 WHERE id = $1", [i.id, e.text]);
    return { explanation: e.text, by: e.by };
  });
  // "Ask the Doctor": a question about one website, answered from its latest scan (paid plans).
  app.post("/api/account/doctor/sites/:id/ask", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "doctor-ask", 20))) return;
    const s = await ownSite(req, reply); if (!s) return;
    if (!(await paid(req, reply))) return;
    const b = z.object({ question: z.string().trim().min(2).max(500), history: z.array(z.object({ q: z.string().max(500), a: z.string().max(2000) })).max(6).default([]) }).parse(req.body);
    const { rows: [last] } = await db.query("SELECT summary, started_at FROM doctor_scans WHERE site_id = $1 AND kind = 'full' AND status = 'done' ORDER BY started_at DESC LIMIT 1", [s.id]);
    const { rows: issues } = await db.query("SELECT code, severity, title, description, cause, advice, evidence, repair, first_seen FROM doctor_issues WHERE site_id = $1 AND status = 'open' ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END LIMIT 15", [s.id]);
    const { rows: fixed } = await db.query("SELECT title, resolved_at FROM doctor_issues WHERE site_id = $1 AND status = 'resolved' AND resolved_at > now() - interval '30 days' ORDER BY resolved_at DESC LIMIT 10", [s.id]);
    const { rows: repairs } = await db.query("SELECT code, status, created_at FROM doctor_repairs WHERE site_id = $1 ORDER BY created_at DESC LIMIT 5", [s.id]);
    const f = last?.summary?.facts ?? {};
    const where = { cms: f.platform?.cms ?? null, cloudflare: !!f.platform?.cloudflare, hosted: !!s.hosting_site_id };
    const context = { website: s.domain, hostedWithRoyalman: !!s.hosting_site_id, status: s.status, health: s.health, lastFullScan: last?.started_at ?? null,
      responseMs: s.response_ms, uptimePercent: s.checks_total ? Math.round((s.checks_ok / s.checks_total) * 10000) / 100 : null,
      facts: { platform: f.platform ?? null, ssl: f.ssl ?? null, home: f.home ?? null, pageWeight: f.weight ?? null, linksChecked: f.links?.checked ?? null, title: f.fingerprint?.title ?? null, words: f.fingerprint?.words ?? null, outsideScripts: f.fingerprint?.scripts ?? null },
      problems: issues.map((i) => ({ problem: i.title, severity: i.severity, found: i.description, cause: i.cause, advice: i.advice, evidence: i.evidence, since: i.first_seen,
        oneClickRepair: i.repair && REPAIRS[i.repair] ? REPAIRS[i.repair].title : null, steps: guidesFor(i.code, where)[0]?.steps ?? null })),
      fixedLast30Days: fixed.map((x) => x.title), recentRepairs: repairs.map((r) => ({ repair: REPAIRS[r.code]?.title ?? r.code, status: r.status, at: r.created_at })) };
    const a = await doc().ai.ask(context, b.question, b.history);
    return { answer: a.text, by: a.by };
  });
  // "Approve repair" / "Repair automatically": the customer's click is the approval.
  app.post("/api/account/doctor/issues/:id/repair", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "doctor-repair", 10))) return;
    const i = await ownIssue(req, reply); if (!i) return;
    if (!(await paid(req, reply))) return;
    const id = await doc().request(i.id, { by: `customer ${req.customer.email}`, approved: true });
    await db.query("UPDATE doctor_repairs SET status = 'queued', stage = 'queued', approved_by = $2, approved_at = now() WHERE id = $1 AND status = 'needs_approval'", [id, `customer ${req.customer.email}`]);
    doc().runRepairs().catch(() => {});
    return reply.code(202).send({ repairId: id });
  });
  app.post("/api/account/doctor/issues/:id/ignore", { config: { customer: true } }, async (req, reply) => {
    const i = await ownIssue(req, reply); if (!i) return;
    await db.query("UPDATE doctor_issues SET status = 'ignored' WHERE id = $1", [i.id]);
    // "These are mine": the new outside scripts are accepted, so later scans don't ask again.
    if (i.code === "scripts_new" && Array.isArray(i.evidence?.hosts)) await db.query(`UPDATE doctor_sites SET known_scripts = (SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements_text(COALESCE(known_scripts, '[]'::jsonb) || $2::jsonb) x) WHERE id = $1`, [i.site_id, JSON.stringify(i.evidence.hosts.slice(0, 30))]);
    return { ok: true };
  });
  // "Fix all safe issues": every open issue whose repair is low-risk.
  app.post("/api/account/doctor/sites/:id/fix-safe", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "doctor-repair", 10))) return;
    const s = await ownSite(req, reply); if (!s) return;
    if (!(await paid(req, reply))) return;
    const { rows } = await db.query("SELECT id, repair FROM doctor_issues WHERE site_id = $1 AND status = 'open' AND repair IS NOT NULL", [s.id]);
    const started = [];
    for (const i of rows.filter((x) => REPAIRS[x.repair]?.risk === "low")) {
      try { const id = await doc().request(i.id, { by: `customer ${req.customer.email}`, approved: true }); await db.query("UPDATE doctor_repairs SET status = 'queued', stage = 'queued' WHERE id = $1 AND status = 'needs_approval'", [id]); started.push(id); } catch { /* off or busy */ }
    }
    doc().runRepairs(5).catch(() => {});
    return reply.code(202).send({ started: started.length });
  });
  app.post("/api/account/doctor/repairs/:id/rollback", { config: { customer: true } }, async (req, reply) => {
    const { rows: [r] } = await db.query("SELECT id FROM doctor_repairs WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => ({ rows: [] }));
    if (!r) return bad(reply, 404, "repair not found");
    try { await doc().rollback(r.id, `customer ${req.customer.email}`); } catch (e) { return bad(reply, e.statusCode ?? 500, e.message); }
    return { ok: true };
  });
}
