// Admin → Support centre: every Email Doctor and API Doctor check (visitors' and the owner's own), the leads they
// left, a button to run a check on any client, and the switch for the two paid fixes. Checks run like the public
// ones (lib/email-doctor.js, lib/api-doctor.js) but without the hourly limit; the owner's links open unlocked.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { runEmailDoctor } from "../lib/email-doctor.js";
import { runApiDoctor } from "../lib/api-doctor.js";
import { publicNet } from "../lib/seo-scan.js";

const FIXES = { "email-doctor-fix": "email", "api-doctor-fix": "api" };

export default async function supportCentreAdminRoutes(app, { ctx }) {
  const { db } = ctx;
  const PERM = { config: { perm: "billing.manage" } };
  const base = () => String(ctx.cfg.portalUrl ?? "").replace(/\/$/, "");

  app.get("/api/support-centre", PERM, async () => {
    const { rows: checks } = await db.query(`SELECT id, kind, target, score, ip_hash = 'owner' AS mine, owner_key, name, email, phone, lead_at, created_at,
        result->'counts' AS counts, result->'issues' AS issues
      FROM doctor_checks ORDER BY (lead_at IS NOT NULL) DESC, created_at DESC LIMIT 300`);
    const { rows: packages } = await db.query("SELECT id, name, price, active FROM service_packages WHERE id = ANY($1) ORDER BY sort", [Object.keys(FIXES)]);
    const { rows: [s] } = await db.query(`SELECT count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS week,
        count(*) FILTER (WHERE lead_at IS NOT NULL AND lead_at > now() - interval '7 days')::int AS leads, round(avg(score))::int AS avg FROM doctor_checks`);
    return {
      stats: { week: s.week, leads: s.leads, avg: s.avg },
      packages: packages.map((p) => ({ ...p, price: Number(p.price), kind: FIXES[p.id] })),
      checks: checks.map((c) => ({ id: c.id, kind: c.kind, target: c.target, score: c.score, mine: c.mine, name: c.name, email: c.email, phone: c.phone, leadAt: c.lead_at, at: c.created_at,
        counts: c.counts, problems: (c.issues ?? []).map((i) => ({ level: i.level, area: i.area, title: i.title, advice: i.advice })),
        report: `${base()}/support-centre?id=${c.id}`, fullReport: `${base()}/support-centre?id=${c.id}&key=${c.owner_key}` })),
    };
  });

  app.post("/api/support-centre/run", PERM, async (req, reply) => {
    const b = z.object({ kind: z.enum(["email", "api"]), target: z.string().trim().min(3).max(300) }).parse(req.body ?? {});
    let r;
    try {
      r = await Promise.race([
        b.kind === "email" ? runEmailDoctor(b.target, { resolver: ctx.checkResolver }) : runApiDoctor(b.target, { net: ctx.checkNet ?? publicNet() }),
        new Promise((_, no) => setTimeout(() => no(new Error("The check took too long. Please try again.")), 60_000).unref?.()),
      ]);
    } catch (e) { return reply.code(400).send({ error: String(e.message).slice(0, 300) }); }
    const { rows: [row] } = await db.query("INSERT INTO doctor_checks (kind, target, score, result, ip_hash) VALUES ($1, $2, $3, $4, 'owner') RETURNING id", [b.kind, r.target, r.score, JSON.stringify(r)]);
    return reply.code(201).send({ id: row.id, score: r.score });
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
