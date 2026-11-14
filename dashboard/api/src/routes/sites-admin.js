// Admin → Customer websites (Site Builder): see every site, open it, and suspend one that breaks the rules
// (scam, fake shop, impersonation). A suspended site shows "No website here" and its owner can't republish it.
import { z } from "zod";
import { audit } from "../lib/audit.js";

export default async function siteAdminRoutes(app, { ctx }) {
  const { db, cfg } = ctx;
  const base = cfg.appsBaseDomain || "royalmancloud.com";

  app.get("/api/sites", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query(
      `SELECT s.id, s.slug, s.template, s.status, s.plan, s.suspended_reason, s.created_at, s.updated_at, s.published_at,
              s.content->>'name' AS name, c.name AS customer_name, c.email AS customer_email,
              (SELECT count(*)::int FROM site_messages m WHERE m.site_id = s.id) AS messages
       FROM sites s JOIN customers c ON c.id = s.customer_id ORDER BY s.created_at DESC LIMIT 1000`);
    return rows.map((r) => ({ ...r, url: `https://${r.slug}.${base}` }));
  });

  app.post("/api/sites/:id/suspend", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const { suspend, reason } = z.object({ suspend: z.boolean(), reason: z.string().trim().max(200).optional() }).parse(req.body);
    const { rows: [s] } = await db.query(
      `UPDATE sites SET status = CASE WHEN $2 THEN 'suspended' ELSE 'draft' END, suspended_reason = CASE WHEN $2 THEN $3 ELSE NULL END, updated_at = now()
       WHERE id = $1 RETURNING id, slug`, [req.params.id, suspend, reason ?? null]).catch(() => ({ rows: [] }));
    if (!s) return reply.code(404).send({ error: "site not found" });
    await audit(db, req, suspend ? "sites.suspend" : "sites.restore", s.slug, { reason });
    return { ok: true };
  });
}
