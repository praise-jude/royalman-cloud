// Admin → Support centre: every doctor check (visitors' and the owner's own), the leads they
// left, a button to run a check on any client, and the switch for the paid fixes. Checks run like the public
// ones (lib/doctors.js) but without the hourly limit; the owner's links open unlocked.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { DOCTORS, KINDS, runDoctor } from "../lib/doctors.js";
import { REPAIRS } from "../lib/doctor/repairs.js";

const FIXES = Object.fromEntries(KINDS.map((k) => [DOCTORS[k].fix, k]));

const bare = (d) => String(d ?? "").split("/")[0].toLowerCase().replace(/^www\./, "");

export default async function supportCentreAdminRoutes(app, { ctx }) {
  const { db } = ctx;
  const PERM = { config: { perm: "billing.manage" } };
  const base = () => String(ctx.cfg.portalUrl ?? "").replace(/\/$/, "");
  // Websites we host (the only ones that can be repaired from here), by address without www.
  const hostedSites = async () => new Map((await db.query(`SELECT h.id, h.domain, v.customer_id FROM hosting_sites h JOIN hosting_services v ON v.id = h.service_id
    WHERE h.status = 'active' AND v.status = 'active'`)).rows.map((h) => [bare(h.domain), h]));

  app.get("/api/support-centre", PERM, async () => {
    const { rows: checks } = await db.query(`SELECT id, kind, target, score, ip_hash = 'owner' AS mine, owner_key, name, email, phone, lead_at, created_at,
        result->'counts' AS counts, result->'issues' AS issues
      FROM doctor_checks ORDER BY (lead_at IS NOT NULL) DESC, created_at DESC LIMIT 300`);
    const { rows: packages } = await db.query("SELECT id, name, price, active FROM service_packages WHERE id = ANY($1) ORDER BY sort", [Object.keys(FIXES)]);
    const { rows: [s] } = await db.query(`SELECT count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS week,
        count(*) FILTER (WHERE lead_at IS NOT NULL AND lead_at > now() - interval '7 days')::int AS leads, round(avg(score))::int AS avg FROM doctor_checks`);
    const hosted = await hostedSites();
    return {
      stats: { week: s.week, leads: s.leads, avg: s.avg },
      packages: packages.map((p) => ({ ...p, price: Number(p.price), kind: FIXES[p.id] })),
      checks: checks.map((c) => ({ hosted: (c.kind === "security" || c.kind === "speed") && hosted.has(bare(c.target)), id: c.id, kind: c.kind, target: c.target, score: c.score, mine: c.mine, name: c.name, email: c.email, phone: c.phone, leadAt: c.lead_at, at: c.created_at,
        counts: c.counts, problems: (c.issues ?? []).map((i) => ({ level: i.level, area: i.area, title: i.title, advice: i.advice })),
        report: `${base()}/support-centre?id=${c.id}`, fullReport: `${base()}/support-centre?id=${c.id}&key=${c.owner_key}` })),
    };
  });

  app.post("/api/support-centre/run", PERM, async (req, reply) => {
    const b = z.object({ kind: z.enum(KINDS), target: z.string().trim().min(3).max(300) }).parse(req.body ?? {});
    let r;
    try {
      r = await runDoctor(b.kind, b.target, ctx);
    } catch (e) { return reply.code(400).send({ error: String(e.message).slice(0, 300) }); }
    const { rows: [row] } = await db.query("INSERT INTO doctor_checks (kind, target, score, result, ip_hash) VALUES ($1, $2, $3, $4, 'owner') RETURNING id", [b.kind, r.target, r.score, JSON.stringify(r)]);
    return reply.code(201).send({ id: row.id, score: r.score });
  });

  // "Repair now" on a WebGuard or Speed result: the AI Website Doctor's repairs, for websites we host. Low-risk repairs,
  // plus shrinking pictures for a speed result (it takes a backup first and can be rolled back).
  app.post("/api/support-centre/repair/:id", PERM, async (req, reply) => {
    const id = z.string().uuid().safeParse(req.params.id);
    const { rows: [c] } = id.success ? await db.query("SELECT kind, target FROM doctor_checks WHERE id = $1 AND kind IN ('security', 'speed')", [id.data]) : { rows: [] };
    if (!c) return reply.code(404).send({ error: "check not found" });
    const h = (await hostedSites()).get(bare(c.target));
    if (!h) return reply.code(409).send({ error: "This website is hosted elsewhere. Move it to Royalman hosting to repair it from here." });
    const { rows: [site] } = await db.query(`INSERT INTO doctor_sites (customer_id, domain, hosting_site_id, verify_token, verified_at) VALUES ($1, $2, $3, gen_random_uuid()::text, now())
      ON CONFLICT (customer_id, domain) DO UPDATE SET hosting_site_id = EXCLUDED.hosting_site_id RETURNING id`, [h.customer_id, h.domain, h.id]);
    try { await ctx.doctor.scanSite(site.id, "full"); } catch (e) { return reply.code(400).send({ error: `The website couldn't be scanned: ${String(e.message).slice(0, 200)}` }); }
    const { rows: issues } = await db.query("SELECT id, repair FROM doctor_issues WHERE site_id = $1 AND status = 'open' AND repair IS NOT NULL", [site.id]);
    const started = [];
    for (const i of issues.filter((x) => REPAIRS[x.repair] && (REPAIRS[x.repair].risk === "low" || (c.kind === "speed" && x.repair === "shrink_images")))) {
      try {
        const repair = await ctx.doctor.request(i.id, { by: `owner ${req.user?.email ?? ""}`.trim(), approved: true });
        await db.query("UPDATE doctor_repairs SET status = 'queued', stage = 'queued' WHERE id = $1 AND status = 'needs_approval'", [repair]);
        started.push(REPAIRS[i.repair].title);
      } catch { /* switched off, or no longer open */ }
    }
    await audit(db, req, "support_centre.repair", c.target, { repairs: started });
    if (started.length) ctx.doctor.runRepairs(5).catch(() => {});
    return { started };
  });

  // Switch a paid fix on or off (off: the Pay button disappears and visitors see the lead form only).
  app.post("/api/support-centre/packages/:id", PERM, async (req, reply) => {
    const id = String(req.params.id);
    if (!FIXES[id]) return reply.code(404).send({ error: "not found" });
    const { on } = z.object({ on: z.boolean() }).parse(req.body ?? {});
    await db.query("UPDATE service_packages SET active = $2 WHERE id = $1", [id, on]);
    await audit(db, req, "support_centre.fix_toggle", id, { on });
    return { ok: true };
  });
}
