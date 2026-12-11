// The owner's own website scans (Admin → SEO engine and Website Doctor): as many as they like, many at once, with
// follow-ups. Same scanner as the public free scan, which keeps its hourly limit for visitors.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { homeEmail } from "../lib/leads.js";
import { normaliseDomain, runSeoScan } from "../lib/seo-scan.js";

const AT_ONCE = 2;
const DUE = "outcome IS NULL AND follow_ups < 3 AND last_contact_at < now() - interval '3 days'";

export default async function ownerScansAdminRoutes(app, { ctx }) {
  const { db } = ctx;
  const PERM = { config: { perm: "billing.manage" } };

  async function scanOne(s) {
    let timer;
    try {
      const r = await Promise.race([(ctx.leadScan ?? runSeoScan)(s.domain), new Promise((_, no) => { timer = setTimeout(no, 150_000, new Error("The website took too long to check")); })]);
      const down = r.issues.some((i) => /^(site_down|dns_)/.test(i.code));
      await db.query("UPDATE seo_scans SET status = 'done', score = $2, result = $3, email = COALESCE(email, $4), finished_at = now() WHERE id = $1",
        [s.id, r.score, JSON.stringify(r), down ? null : await homeEmail(ctx, s.domain)]);
    } catch (e) {
      await db.query("UPDATE seo_scans SET status = 'failed', error = $2, finished_at = now() WHERE id = $1", [s.id, String(e.message).slice(0, 300)]);
    } finally { clearTimeout(timer); }
  }
  // Works through the waiting ones, two at a time. A restart leaves them waiting, so opening the page resumes.
  let running = null;
  const work = () => (running ??= (async () => {
    for (;;) {
      const { rows } = await db.query("SELECT id, domain FROM seo_scans WHERE ip_hash = 'owner' AND status = 'running' ORDER BY created_at LIMIT $1", [AT_ONCE]);
      if (!rows.length) return;
      await Promise.all(rows.map(scanOne));
    }
  })().catch((e) => ctx.log?.warn?.({ err: e.message }, "owner scans")).finally(() => { running = null; }));

  app.get("/api/owner-scans", PERM, async () => {
    if (ctx.cfg.env !== "test") work();
    const { rows } = await db.query(`SELECT id, domain, status, score, error, email, phone, created_at, last_contact_at, follow_ups, outcome, (${DUE}) AS due,
        result->'counts' AS counts, result->'areas' AS areas, result->'issues' AS issues
      FROM seo_scans WHERE ip_hash = 'owner' ORDER BY (${DUE}) DESC NULLS LAST, created_at DESC LIMIT 500`);
    const { rows: [p] } = await db.query("SELECT price FROM service_packages WHERE id = 'seo-setup' AND active");
    const base = String(ctx.cfg.portalUrl).replace(/\/$/, "");
    return {
      price: p ? Number(p.price) : null,
      scans: rows.map((s) => ({ id: s.id, domain: s.domain, status: s.status, score: s.score, error: s.error, email: s.email, phone: s.phone, at: s.created_at,
        lastContactAt: s.last_contact_at, followUps: s.follow_ups, outcome: s.outcome, due: Boolean(s.due), counts: s.counts, areas: s.areas,
        down: (s.issues ?? []).some((i) => /^(site_down|dns_)/.test(i.code)), problems: (s.issues ?? []).map((i) => ({ level: i.level, title: i.title, advice: i.advice })),
        report: `${base}/seo-scan?id=${s.id}` })),
    };
  });

  app.post("/api/owner-scans", PERM, async (req, reply) => {
    const { websites } = z.object({ websites: z.string().min(3).max(20000) }).parse(req.body);
    const domains = [...new Set(websites.split(/[\s,;]+/).filter(Boolean).map(normaliseDomain).filter(Boolean))];
    if (!domains.length) return reply.code(400).send({ error: "Enter a website, like mybusiness.com.ng" });
    for (const d of domains) {
      // Scanning a website again keeps its contact details and follow-up history.
      const { rows } = await db.query("UPDATE seo_scans SET status = 'running', error = NULL, created_at = now() WHERE ip_hash = 'owner' AND domain = $1 RETURNING 1", [d]);
      if (!rows.length) await db.query("INSERT INTO seo_scans (domain, ip_hash) VALUES ($1, 'owner')", [d]);
    }
    const job = work();
    if (ctx.cfg.env === "test") await job;
    await audit(db, req, "owner_scan", "seo_scans", { websites: domains.length });
    return reply.code(202).send({ added: domains.length });
  });

  const idOf = (req) => z.string().uuid().parse(req.params.id);
  const answer = (rows, reply) => (rows.length ? { ok: true } : reply.code(404).send({ error: "Scan not found" }));

  // A message was sent: remember the address used, and count follow-ups (one a day at most).
  app.post("/api/owner-scans/:id/contacted", PERM, async (req, reply) => {
    const b = z.object({ email: z.string().trim().max(200).optional(), phone: z.string().trim().max(30).optional() }).parse(req.body ?? {});
    const { rows } = await db.query(`UPDATE seo_scans SET email = COALESCE(NULLIF($2, ''), email), phone = COALESCE(NULLIF($3, ''), phone), contacted = true,
        follow_ups = follow_ups + CASE WHEN last_contact_at < now() - interval '20 hours' THEN 1 ELSE 0 END, last_contact_at = now()
      WHERE id = $1 AND ip_hash = 'owner' RETURNING 1`, [idOf(req), b.email ?? "", b.phone ?? ""]);
    return answer(rows, reply);
  });

  app.post("/api/owner-scans/:id/outcome", PERM, async (req, reply) => {
    const { outcome } = z.object({ outcome: z.enum(["replied", "paid", "no"]).nullable() }).parse(req.body);
    return answer((await db.query("UPDATE seo_scans SET outcome = $2 WHERE id = $1 AND ip_hash = 'owner' RETURNING 1", [idOf(req), outcome])).rows, reply);
  });

  app.delete("/api/owner-scans/:id", PERM, async (req, reply) => answer((await db.query("DELETE FROM seo_scans WHERE id = $1 AND ip_hash = 'owner' RETURNING 1", [idOf(req)])).rows, reply));
}
