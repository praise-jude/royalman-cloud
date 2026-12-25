// Account → Agency → Client reports (lib/agency-reports.js): add client websites, make a branded report now, or let
// one be made every month; each report is a private link the agency shares with its client.
import { z } from "zod";
import { makeReport, reportSettings } from "../lib/agency-reports.js";
import { renderReport, reportPdfOf } from "../lib/agency-reports.js";
import { normaliseDomain } from "../lib/doctor/scan.js";

export default async function agencyReportRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const mine = async (req) => (await db.query("SELECT * FROM agencies WHERE customer_id = $1 AND status = 'active'", [req.customer.id])).rows[0] ?? null;
  const link = (token) => `${cfg.portalUrl}/api/public/reports/${token}`;

  app.get("/api/account/agency/reports", { config: { customer: true } }, async (req, reply) => {
    const ag = await mine(req);
    if (!ag) return bad(reply, 403, "client reports are for approved agencies");
    const s = await reportSettings(db);
    const { rows } = await db.query(`SELECT s.*, r.period, r.health, r.token, r.created_at AS made_at FROM agency_report_sites s
      LEFT JOIN LATERAL (SELECT period, health, token, created_at FROM agency_reports WHERE site_id = s.id ORDER BY created_at DESC LIMIT 1) r ON true
      WHERE s.agency_id = $1 ORDER BY s.created_at`, [ag.id]);
    return { onSale: !!s.on_sale, price: Number(s.price_kobo),
      sites: rows.map((x) => ({ id: x.id, domain: x.domain, clientName: x.client_name, monthly: x.monthly,
        last: x.token ? { period: x.period, health: x.health, link: link(x.token), at: x.made_at } : null })) };
  });
  app.post("/api/account/agency/reports/sites", { config: { customer: true } }, async (req, reply) => {
    const ag = await mine(req);
    if (!ag) return bad(reply, 403, "client reports are for approved agencies");
    const b = z.object({ domain: z.string().max(300), clientName: z.string().trim().min(2).max(80), monthly: z.boolean().default(true) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "add the website address and your client's name");
    const domain = normaliseDomain(b.data.domain);
    if (!domain) return bad(reply, 400, "send a website address like clientsite.com");
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM agency_report_sites WHERE agency_id = $1", [ag.id]);
    if (n.n >= 200) return bad(reply, 400, "up to 200 client websites — remove one first");
    const { rows: [s] } = await db.query("INSERT INTO agency_report_sites (agency_id, domain, client_name, monthly) VALUES ($1,$2,$3,$4) ON CONFLICT (agency_id, domain) DO NOTHING RETURNING id",
      [ag.id, domain, b.data.clientName, b.data.monthly]);
    if (!s) return bad(reply, 409, `${domain} is already on your list`);
    return reply.code(201).send({ id: s.id, domain });
  });
  app.patch("/api/account/agency/reports/sites/:id", { config: { customer: true } }, async (req, reply) => {
    const ag = await mine(req);
    if (!ag) return bad(reply, 403, "client reports are for approved agencies");
    const b = z.object({ monthly: z.boolean().optional(), clientName: z.string().trim().min(2).max(80).optional() }).parse(req.body ?? {});
    const { rows: [s] } = await db.query("UPDATE agency_report_sites SET monthly = COALESCE($3, monthly), client_name = COALESCE($4, client_name) WHERE id = $1 AND agency_id = $2 RETURNING id",
      [req.params.id, ag.id, b.monthly ?? null, b.clientName ?? null]).catch(() => ({ rows: [] }));
    if (!s) return bad(reply, 404, "website not found");
    return { ok: true };
  });
  app.delete("/api/account/agency/reports/sites/:id", { config: { customer: true } }, async (req, reply) => {
    const ag = await mine(req);
    if (!ag) return bad(reply, 403, "client reports are for approved agencies");
    const { rowCount } = await db.query("DELETE FROM agency_report_sites WHERE id = $1 AND agency_id = $2", [req.params.id, ag.id]).catch(() => ({ rowCount: 0 }));
    if (!rowCount) return bad(reply, 404, "website not found");
    return { ok: true };
  });
  app.post("/api/account/agency/reports/sites/:id/report", { config: { customer: true } }, async (req, reply) => {
    const ag = await mine(req);
    if (!ag) return bad(reply, 403, "client reports are for approved agencies");
    const r = await limiter.take(`agency-report:${req.customer.id}`, cfg.env === "test" ? 1000 : 10);
    if (!r.ok) return bad(reply, 429, "too many reports in a minute — slow down");
    if (!(await reportSettings(db)).on_sale) return bad(reply, 503, "client reports aren't open yet");
    const { rows: [site] } = await db.query("SELECT * FROM agency_report_sites WHERE id = $1 AND agency_id = $2", [req.params.id, ag.id]).catch(() => ({ rows: [] }));
    if (!site) return bad(reply, 404, "website not found");
    try {
      const rep = await makeReport(ctx, site);
      return reply.code(201).send({ link: link(rep.token), health: rep.health, period: rep.period, cost: Number(rep.cost) });
    } catch (e) { return bad(reply, e.statusCode ?? 500, e.message); }
  });

  // The report itself: a private, unguessable link the agency shares with its client. Agency-branded HTML.
  app.get("/api/public/reports/:token", { config: { public: true } }, async (req, reply) => {
    if (!/^[\w-]{20,40}$/.test(req.params.token)) return reply.code(404).type("text/plain").send("Report not found");
    const { rows: [rep] } = await db.query("SELECT * FROM agency_reports WHERE token = $1", [req.params.token]);
    if (!rep) return reply.code(404).type("text/plain").send("Report not found");
    const { rows: [ag] } = await db.query("SELECT * FROM agencies WHERE id = $1", [rep.agency_id]);
    return reply.header("cache-control", "private, max-age=300").header("x-robots-tag", "noindex").type("text/html; charset=utf-8").send(renderReport(rep, ag));
  });
  // The same report as a white-label PDF (only the agency's name, never Royalman's).
  app.get("/api/public/reports/:token/pdf", { config: { public: true } }, async (req, reply) => {
    if (!/^[\w-]{20,40}$/.test(req.params.token)) return reply.code(404).type("text/plain").send("Report not found");
    const { rows: [rep] } = await db.query("SELECT * FROM agency_reports WHERE token = $1", [req.params.token]);
    if (!rep) return reply.code(404).type("text/plain").send("Report not found");
    const { rows: [ag] } = await db.query("SELECT * FROM agencies WHERE id = $1", [rep.agency_id]);
    const file = `${rep.data.domain}-report-${rep.period}.pdf`.replace(/[^\w.-]/g, "-");
    return reply.header("cache-control", "private, max-age=300").header("x-robots-tag", "noindex").header("content-disposition", `attachment; filename="${file}"`)
      .type("application/pdf").send(await reportPdfOf(rep, ag));
  });
}
