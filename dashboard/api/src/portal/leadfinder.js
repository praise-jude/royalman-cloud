// Account → LeadFinder (lib/leadfinder.js): apply as a developer, browse released leads, claim, record progress, ask the
// AI for a draft message. A developer only sees who a business is after claiming it; drafts are never sent by us.
import { z } from "zod";
import { ACTIVE, SKILLS, STAGES, band, claimLead, claimsLeft, createLeadfinderAI, developer, leadView, lfSettings, nextPrice } from "../lib/leadfinder.js";

export default async function leadfinderRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const take = async (reply, key, n) => { const r = await limiter.take(key, cfg.env === "test" ? n * 100 : n); if (!r.ok) { reply.code(429).send({ error: "too many tries — wait a minute" }); return false; } return true; };
  const ai = ctx.leadfinderAi ?? createLeadfinderAI(cfg);
  const fail = (reply, e) => (e.statusCode ? bad(reply, e.statusCode, e.message) : Promise.reject(e));
  const kobo = (n) => (n == null ? null : Math.round(Number(n) * 100));

  const profile = z.object({
    skills: z.array(z.enum(Object.keys(SKILLS))).min(1).max(7),
    about: z.string().trim().max(600).default(""),
    city: z.string().trim().max(60).default(""),
    state: z.string().trim().max(60).default(""),
    // "mysite.com" is fine: https:// is added when it's missing.
    portfolio: z.string().trim().max(200).transform((s) => (s && !/^https?:\/\//i.test(s) ? `https://${s}` : s))
      .refine((s) => !s || /^https?:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/\S*)?$/i.test(s), "portfolio must be a web link").default(""),
  });

  app.get("/api/account/leadfinder", { config: { customer: true } }, async (req) => {
    const cid = req.customer.id;
    const s = await lfSettings(db);
    const d = await developer(db, cid);
    const { rows: [cyc] } = await db.query("SELECT id, released_at FROM lf_cycles ORDER BY id DESC LIMIT 1");
    const nextRelease = cyc ? new Date(new Date(cyc.released_at).getTime() + s.release_hours * 3_600_000) : null;
    const out = {
      open: !!s.open, skills: SKILLS, stages: STAGES, emailVerified: !!req.customer.email_verified_at,
      rules: { claimsPerCycle: s.claims_per_cycle, claimDays: s.claim_days, releaseHours: s.release_hours, sharedMax: s.shared_max, freeClaims: s.free_claims, claimPrice: Number(s.claim_price) },
      nextRelease, developer: d && { status: d.status, plan: d.plan, skills: d.skills, about: d.about, city: d.city, state: d.state, portfolio: d.portfolio, note: d.note, appliedAt: d.applied_at },
    };
    if (!d || d.status !== "approved" || !s.open) return out;

    const { rows: mine } = await db.query(`SELECT c.*, l.* , c.id AS claim_id, c.status AS claim_status FROM lf_claims c JOIN lf_leads l ON l.id = c.lead_id
      WHERE c.customer_id = $1 ORDER BY c.updated_at DESC LIMIT 300`, [cid]);
    const { rows: avail } = await db.query(`SELECT l.* FROM lf_leads l WHERE l.status = 'released'
      AND NOT EXISTS (SELECT 1 FROM lf_claims c WHERE c.lead_id = l.id AND c.customer_id = $1)
      AND (SELECT count(*) FROM lf_claims c WHERE c.lead_id = l.id AND c.status = ANY($2::text[])) < CASE WHEN l.exclusive THEN 1 ELSE $3::int END
      ORDER BY l.released_at DESC, l.score DESC LIMIT 200`, [cid, ACTIVE, s.shared_max]);
    const count = (st) => mine.filter((m) => st.includes(m.claim_status)).length;
    const contactedOrLater = ["contacted", "responded", "interested", "proposal_sent", "negotiating", "won", "lost"];
    // Where batch alerts reach this developer besides email: their linked Telegram and WhatsApp (Account → Settings).
    const linked = async (t) => (await db.query(`SELECT 1 FROM ${t} WHERE customer_id = $1 AND linked_at IS NOT NULL AND alerts`, [cid]).catch(() => ({ rows: [] }))).rows.length > 0;
    return {
      ...out,
      alerts: { telegram: await linked("customer_telegram"), whatsapp: await linked("customer_whatsapp") },
      claimsLeft: await claimsLeft(db, cid, s),
      nextPrice: await nextPrice(db, cid, s),
      wallet: Number((await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [cid])).rows[0]?.balance ?? 0),
      stats: {
        available: avail.length, newThisRelease: cyc ? avail.filter((l) => l.cycle_id === cyc.id).length : 0,
        claimed: count(ACTIVE), contacted: count(contactedOrLater), responded: count(["responded", "interested", "proposal_sent", "negotiating", "won"]),
        proposals: count(["proposal_sent", "negotiating", "won"]), negotiating: count(["negotiating"]), won: count(["won"]), lost: count(["lost"]),
        revenue: mine.filter((m) => m.claim_status === "won").reduce((n, m) => n + Number(m.final_value ?? 0), 0),
      },
      available: avail.map((l) => ({ ...leadView(l), band: band(l.score) })),
      mine: mine.map((m) => ({
        claimId: m.claim_id, status: m.claim_status, claimedAt: m.claimed_at, expiresAt: m.expires_at, contactedAt: m.contacted_at, contactMethod: m.contact_method,
        clientResponse: m.client_response, proposedPrice: m.proposed_price == null ? null : Number(m.proposed_price), finalValue: m.final_value == null ? null : Number(m.final_value),
        project: m.project, notes: m.notes, nextFollowUp: m.next_follow_up, paid: Number(m.price ?? 0), lead: { ...leadView(m, { claimed: true }), band: band(m.score) },
      })),
    };
  });

  app.post("/api/account/leadfinder/apply", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `lf-apply:${req.customer.id}`, 5))) return;
    const s = await lfSettings(db);
    if (!s.open) return bad(reply, 503, "LeadFinder isn't open yet");
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your account email first");
    const b = profile.safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, b.error.issues.some((i) => i.path[0] === "portfolio") ? "the portfolio link doesn't look like a website, e.g. yoursite.com" : b.error.issues.some((i) => i.path[0] === "skills") ? "pick at least one skill" : `check the form: ${b.error.issues[0]?.message ?? ""}`);
    const { rows: [d] } = await db.query(`INSERT INTO lf_developers (customer_id, skills, about, city, state, portfolio) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (customer_id) DO UPDATE SET skills = $2, about = $3, city = $4, state = $5, portfolio = $6,
        status = CASE WHEN lf_developers.status = 'rejected' THEN 'pending' ELSE lf_developers.status END,
        applied_at = CASE WHEN lf_developers.status = 'rejected' THEN now() ELSE lf_developers.applied_at END
      RETURNING status`, [req.customer.id, b.data.skills, b.data.about, b.data.city, b.data.state, b.data.portfolio]);
    if (d.status === "pending") {
      await db.query("INSERT INTO notifications (kind, subject, body, channel, dedupe_key) VALUES ('leadfinder', $1, $2, 'staff', $3) ON CONFLICT (dedupe_key) DO NOTHING",
        [`LeadFinder application: ${req.customer.name || req.customer.email}`, `${req.customer.email} applied as a developer (${b.data.skills.map((k) => SKILLS[k]).join(", ")}). Approve or reject in Admin → LeadFinder AI.`, `lf-apply:${req.customer.id}:${new Date().toISOString().slice(0, 10)}`]).catch(() => {});
    }
    return { status: d.status };
  });

  app.post("/api/account/leadfinder/leads/:id/claim", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `lf-claim:${req.customer.id}`, 20))) return;
    if (!z.string().uuid().safeParse(req.params.id).success) return bad(reply, 404, "that lead isn't available");
    try {
      const c = await claimLead(ctx, req.customer.id, req.params.id);
      return { claimId: c.id, expiresAt: c.expires_at };
    } catch (e) { return fail(reply, e); }
  });

  const mineClaim = async (cid, id) => (z.string().uuid().safeParse(id).success
    ? (await db.query("SELECT c.*, l.status AS lead_status FROM lf_claims c JOIN lf_leads l ON l.id = c.lead_id WHERE c.id = $1 AND c.customer_id = $2", [id, cid])).rows[0] : null);

  app.patch("/api/account/leadfinder/claims/:id", { config: { customer: true } }, async (req, reply) => {
    const c = await mineClaim(req.customer.id, req.params.id);
    if (!c) return bad(reply, 404, "claim not found");
    if (["returned", "expired"].includes(c.status)) return bad(reply, 409, "this claim has ended");
    const b = z.object({
      status: z.enum(STAGES).optional(), contactMethod: z.enum(["whatsapp", "email", "phone", "visit", "other"]).nullable().optional(),
      clientResponse: z.string().trim().max(1000).nullable().optional(), proposedPriceNaira: z.number().min(0).max(1e9).nullable().optional(),
      finalValueNaira: z.number().min(0).max(1e9).nullable().optional(), project: z.string().trim().max(1000).nullable().optional(),
      notes: z.string().trim().max(2000).nullable().optional(), nextFollowUp: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "check the details and try again");
    const v = b.data;
    if (v.status === "claimed" && c.status !== "claimed") return bad(reply, 400, "a contacted lead can't go back to just claimed");
    const set = [], args = [c.id];
    const put = (col, val) => { args.push(val); set.push(`${col} = $${args.length}`); };
    if (v.status !== undefined) {
      put("status", v.status);
      if (v.status !== "claimed" && !c.contacted_at) set.push("contacted_at = now()");
    }
    if (v.contactMethod !== undefined) put("contact_method", v.contactMethod);
    if (v.clientResponse !== undefined) put("client_response", v.clientResponse);
    if (v.proposedPriceNaira !== undefined) put("proposed_price", kobo(v.proposedPriceNaira));
    if (v.finalValueNaira !== undefined) put("final_value", kobo(v.finalValueNaira));
    if (v.project !== undefined) put("project", v.project);
    if (v.notes !== undefined) put("notes", v.notes);
    if (v.nextFollowUp !== undefined) { put("next_follow_up", v.nextFollowUp); set.push("reminded_on = NULL"); }
    if (!set.length) return { ok: true };
    await db.query(`UPDATE lf_claims SET ${set.join(", ")}, updated_at = now() WHERE id = $1`, args);
    return { ok: true };
  });

  // Give a lead back: it's free again for others (this developer can't claim it again).
  app.post("/api/account/leadfinder/claims/:id/return", { config: { customer: true } }, async (req, reply) => {
    const c = await mineClaim(req.customer.id, req.params.id);
    if (!c) return bad(reply, 404, "claim not found");
    if (!["claimed", "contacted", "responded", "interested", "proposal_sent", "negotiating"].includes(c.status)) return bad(reply, 409, "this claim can't be returned");
    await db.query("UPDATE lf_claims SET status = 'returned', updated_at = now() WHERE id = $1", [c.id]);
    return { ok: true };
  });

  app.post("/api/account/leadfinder/leads/:id/report", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `lf-report:${req.customer.id}`, 10))) return;
    const d = await developer(db, req.customer.id);
    if (d?.status !== "approved") return bad(reply, 403, "your LeadFinder account isn't approved");
    const b = z.object({ reason: z.string().trim().min(5).max(500) }).safeParse(req.body ?? {});
    if (!b.success || !z.string().uuid().safeParse(req.params.id).success) return bad(reply, 400, "say briefly what's wrong (5–500 letters)");
    const { rows: [l] } = await db.query("SELECT id FROM lf_leads WHERE id = $1 AND status IN ('released', 'archived')", [req.params.id]);
    if (!l) return bad(reply, 404, "lead not found");
    await db.query("INSERT INTO lf_reports (lead_id, customer_id, reason) VALUES ($1,$2,$3) ON CONFLICT (lead_id, customer_id) DO UPDATE SET reason = $3, resolved_at = NULL", [l.id, req.customer.id, b.data.reason]);
    return { ok: true };
  });

  // A draft for the developer to edit and send themselves. Counted per day.
  app.post("/api/account/leadfinder/claims/:id/draft", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `lf-draft:${req.customer.id}`, 6))) return;
    const c = await mineClaim(req.customer.id, req.params.id);
    if (!c || ["returned", "expired"].includes(c.status)) return bad(reply, 404, "claim not found");
    const kind = String(req.body?.kind ?? "");
    const s = await lfSettings(db);
    const day = new Date().toISOString().slice(0, 10);
    const { rows: ok } = await db.query(`INSERT INTO settings (key, value) VALUES ($1, jsonb_build_object('day', $2::text, 'n', 1))
      ON CONFLICT (key) DO UPDATE SET value = CASE WHEN settings.value->>'day' = $2 THEN jsonb_set(settings.value, '{n}', to_jsonb((settings.value->>'n')::int + 1)) ELSE jsonb_build_object('day', $2::text, 'n', 1) END
      WHERE settings.value->>'day' <> $2 OR (settings.value->>'n')::int < $3 RETURNING 1`, [`lf_drafts:${req.customer.id}`, day, s.drafts_per_day]);
    if (!ok.length) return bad(reply, 429, `that's today's ${s.drafts_per_day} drafts — more tomorrow`);
    const { rows: [lead] } = await db.query("SELECT * FROM lf_leads WHERE id = $1", [c.lead_id]);
    const d = await developer(db, req.customer.id);
    try {
      const r = await ai.draft(lead, { name: req.customer.name || "", skills: d?.skills ?? [], portfolio: d?.portfolio ?? "" }, kind);
      return r;
    } catch (e) { return fail(reply, e); }
  });
}
