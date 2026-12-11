// Admin → Website reports (lib/client-reports.js).
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { createMonthlyReports, emailReport, newReport, reportLink, runReport, safetyCheck, speedTest } from "../lib/client-reports.js";
import { normaliseDomain } from "../lib/seo-scan.js";

export default async function clientReportsAdminRoutes(app, { ctx }) {
  const { db } = ctx;
  ctx.automation?.addCheck?.(createMonthlyReports(ctx));
  const find = async (req, reply) => {
    const { rows: [r] } = await db.query("SELECT * FROM client_reports WHERE id = $1", [req.params.id]).catch(() => ({ rows: [] }));
    if (!r) reply.code(404).send({ error: "report not found" });
    return r;
  };

  app.get("/api/website-reports", { config: { perm: "billing.manage" } }, async () => {
    const { rows } = await db.query("SELECT * FROM client_reports ORDER BY created_at DESC LIMIT 200");
    return {
      googleKey: Boolean(ctx.cfg.google?.apiKey),
      shareWith: rows.find((r) => r.data?.shareWith)?.data.shareWith ?? null,
      reports: rows.map((r) => ({ id: r.id, domain: r.domain, competitor: r.competitor, client: r.client_name, email: r.email, status: r.status, error: r.error, score: r.score,
        rivalScore: r.data?.competitor?.score ?? null, before: r.data?.before?.score ?? null, speed: r.data?.speed?.score ?? null, safety: r.data?.safety ?? null, positions: r.data?.positions?.length ?? 0,
        monthly: r.monthly, at: r.created_at, sentAt: r.sent_at, link: reportLink(ctx, r) })),
    };
  });

  app.post("/api/website-reports", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = z.object({ website: z.string().min(3).max(300), competitor: z.string().max(300).default(""), clientName: z.string().trim().max(120).default(""),
      email: z.union([z.literal(""), z.string().trim().email().max(200)]).default(""), fullDetail: z.boolean().default(false), monthly: z.boolean().default(false) }).parse(req.body);
    const domain = normaliseDomain(b.website), competitor = b.competitor.trim() ? normaliseDomain(b.competitor) : null;
    if (!domain) return reply.code(400).send({ error: "Enter the client's website, like mybusiness.com.ng" });
    if (b.competitor.trim() && !competitor) return reply.code(400).send({ error: "Check the competitor's website address" });
    if (b.monthly && !b.email) return reply.code(400).send({ error: "Add the client's email to send a report every month" });
    // One monthly report per client website: the newest request replaces the older one.
    if (b.monthly) await db.query("UPDATE client_reports SET monthly = false WHERE domain = $1", [domain]);
    const row = await newReport(db, { domain, competitor, clientName: b.clientName, email: b.email || null, fullDetail: b.fullDetail, monthly: b.monthly });
    const job = runReport(ctx, row).catch((e) => ctx.log?.warn?.({ err: e.message }, "website report"));
    if (ctx.cfg.env === "test") await job;
    await audit(db, req, "website_report.create", "client_reports", { domain, competitor });
    return reply.code(202).send({ id: row.id });
  });

  // One check on its own (nothing saved): Google's phone speed test, or Google's dangerous-site list.
  app.post("/api/website-reports/quick", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = z.object({ website: z.string().min(3).max(300), kind: z.enum(["speed", "hack"]) }).parse(req.body);
    const domain = normaliseDomain(b.website);
    if (!domain) return reply.code(400).send({ error: "Enter a website, like mybusiness.com.ng" });
    if (!ctx.cfg.google?.apiKey) return reply.code(409).send({ error: "the Google key isn't set on the server" });
    return { domain, kind: b.kind, speed: b.kind === "speed" ? await speedTest(ctx, domain) : null, safety: b.kind === "hack" ? await safetyCheck(ctx, domain) : null };
  });

  app.post("/api/website-reports/:id/send", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const r = await find(req, reply); if (!r) return reply;
    const { email } = z.object({ email: z.string().trim().email().max(200) }).parse(req.body);
    if (r.status !== "done") return reply.code(409).send({ error: "the report isn't ready yet" });
    await db.query("UPDATE client_reports SET email = $2 WHERE id = $1", [r.id, email]);
    const res = await emailReport(ctx, { ...r, email });
    if (!res.ok) return reply.code(502).send({ error: `The email wasn't sent: ${res.error}` });
    await audit(db, req, "website_report.send", "client_reports", { domain: r.domain, to: email });
    return { ok: true };
  });

  app.post("/api/website-reports/:id/monthly", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const r = await find(req, reply); if (!r) return reply;
    const { on } = z.object({ on: z.boolean() }).parse(req.body);
    if (on && !r.email) return reply.code(400).send({ error: "send it to the client's email first" });
    if (on) await db.query("UPDATE client_reports SET monthly = false WHERE domain = $1", [r.domain]);
    await db.query("UPDATE client_reports SET monthly = $2 WHERE id = $1", [r.id, on]);
    return { ok: true };
  });
}
