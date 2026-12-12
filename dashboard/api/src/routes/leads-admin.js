// Admin → Find clients (lib/leads.js).
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { DAILY_SEARCHES, FOLLOW_UP_DUE, checkWaiting, createFollowUpReminder, findBusinesses, searchesToday } from "../lib/leads.js";
import { intlPhone } from "../lib/reviews.js";

export default async function leadsAdminRoutes(app, { ctx }) {
  const { db } = ctx;
  // The ways a message can go out, and the column that records each one.
  const SENT = { whatsapp: "sent_whatsapp_at", email: "sent_email_at", text: "sent_text_at" };
  const via = z.enum(["whatsapp", "email", "text"]);
  const PERM = { config: { perm: "billing.manage" } };
  ctx.automation?.addCheck?.(createFollowUpReminder(ctx));
  const sampleLink = (token) => (token ? `${String(ctx.cfg.portalUrl).replace(/\/$/, "")}/api/public/sample/${token}` : null);
  const check = () => checkWaiting(ctx).catch((e) => ctx.log?.warn?.({ err: e.message }, "find clients"));

  app.get("/api/leads", PERM, async () => {
    // Google's rules don't let us keep its listings for good: ones never contacted are dropped after 30 days.
    await db.query("DELETE FROM client_leads WHERE contacted_at IS NULL AND found_at < now() - interval '30 days'");
    if (ctx.cfg.env !== "test") check();
    const { rows } = await db.query(`SELECT *, (${FOLLOW_UP_DUE}) AS due FROM client_leads WHERE NOT hidden ORDER BY (${FOLLOW_UP_DUE}) DESC, (stage <> 'new') DESC, found_at DESC LIMIT 400`);
    const { rows: prices } = await db.query("SELECT id, price, billing FROM service_packages WHERE id IN ('seo-setup', 'website-starter') AND active");
    const price = (id) => { const p = prices.find((x) => x.id === id); return p ? Number(p.price) : null; };
    const base = String(ctx.cfg.portalUrl).replace(/\/$/, "");
    return {
      ready: Boolean(ctx.cfg.google?.placesKey), used: await searchesToday(db), limit: DAILY_SEARCHES,
      seoPrice: price("seo-setup"), websitePrice: price("website-starter"), servicesLink: `${base}/services`,
      leads: rows.map((r) => ({ id: r.place_id, name: r.name, kind: r.kind, address: r.address, phone: r.phone, whatsapp: intlPhone(r.phone), email: r.email,
        website: r.website, domain: r.domain, rating: r.rating, reviews: r.reviews, mapsUrl: r.maps_url, search: r.search, status: r.scan_status, score: r.score,
        counts: r.result?.counts ?? null, areas: r.result?.areas ?? null, down: Boolean(r.result?.down),
        report: r.scan_id ? `${base}/seo-scan?id=${r.scan_id}` : null, contactedAt: r.contacted_at, stage: r.stage, due: Boolean(r.due), lastContactAt: r.last_contact_at, followUps: r.follow_ups, sent: { whatsapp: r.sent_whatsapp_at, email: r.sent_email_at, text: r.sent_text_at }, sample: sampleLink(r.sample_token), foundAt: r.found_at })),
    };
  });

  app.post("/api/leads/search", PERM, async (req, reply) => {
    const { query } = z.object({ query: z.string().trim().min(3).max(120) }).parse(req.body);
    let found;
    try { found = await findBusinesses(ctx, query); } catch (e) { if (!e.statusCode) throw e; return reply.code(e.statusCode).send({ error: e.message }); }
    const job = check();
    if (ctx.cfg.env === "test") await job;
    await audit(db, req, "leads.search", "client_leads", { query, found });
    return { found };
  });

  app.post("/api/leads/:id/contacted", PERM, async (req, reply) => {
    const { on, via: by } = z.object({ on: z.boolean(), via: via.optional() }).parse(req.body);
    // A second message on a later day counts as a follow-up (WhatsApp and email on the same day count once).
    const { rows } = await db.query(on ? `UPDATE client_leads SET
        follow_ups = follow_ups + CASE WHEN stage = 'contacted' AND last_contact_at < now() - interval '20 hours' THEN 1 ELSE 0 END,
        stage = CASE WHEN stage = 'new' THEN 'contacted' ELSE stage END, contacted_at = COALESCE(contacted_at, now()), last_contact_at = now()${by ? `, ${SENT[by]} = now()` : ""}
      WHERE place_id = $1 RETURNING 1`
      : "UPDATE client_leads SET contacted_at = NULL, last_contact_at = NULL, follow_ups = 0, stage = 'new', sent_whatsapp_at = NULL, sent_email_at = NULL, sent_text_at = NULL, found_at = now() WHERE place_id = $1 RETURNING 1", [String(req.params.id)]);
    return rows.length ? { ok: true } : reply.code(404).send({ error: "Business not found" });
  });

  // A tick set or cleared by hand (a message sent some other way, or ticked by mistake). It doesn't count as a new follow-up.
  app.post("/api/leads/:id/sent", PERM, async (req, reply) => {
    const { via: by, on } = z.object({ via, on: z.boolean() }).parse(req.body);
    const col = SENT[by];
    const { rows } = await db.query(on ? `UPDATE client_leads SET ${col} = COALESCE(${col}, now()), stage = CASE WHEN stage = 'new' THEN 'contacted' ELSE stage END,
        contacted_at = COALESCE(contacted_at, now()), last_contact_at = COALESCE(last_contact_at, now()) WHERE place_id = $1 RETURNING 1`
      : `UPDATE client_leads SET ${col} = NULL WHERE place_id = $1 RETURNING 1`, [String(req.params.id)]);
    return rows.length ? { ok: true } : reply.code(404).send({ error: "Business not found" });
  });

  // What came of it.
  app.post("/api/leads/:id/stage", PERM, async (req, reply) => {
    const { stage } = z.object({ stage: z.enum(["contacted", "replied", "paid", "no"]) }).parse(req.body);
    const { rows } = await db.query("UPDATE client_leads SET stage = $2, contacted_at = COALESCE(contacted_at, now()), last_contact_at = COALESCE(last_contact_at, now()) WHERE place_id = $1 RETURNING 1", [String(req.params.id), stage]);
    return rows.length ? { ok: true } : reply.code(404).send({ error: "Business not found" });
  });

  app.post("/api/leads/:id/sample", PERM, async (req, reply) => {
    const { rows: [l] } = await db.query("UPDATE client_leads SET sample_token = COALESCE(sample_token, $2) WHERE place_id = $1 RETURNING sample_token", [String(req.params.id), randomBytes(12).toString("base64url")]);
    return l ? { link: sampleLink(l.sample_token) } : reply.code(404).send({ error: "Business not found" });
  });

  app.post("/api/leads/:id/hide", PERM, async (req, reply) => {
    const { rows } = await db.query("UPDATE client_leads SET hidden = true WHERE place_id = $1 RETURNING 1", [String(req.params.id)]);
    return rows.length ? { ok: true } : reply.code(404).send({ error: "Business not found" });
  });
}
