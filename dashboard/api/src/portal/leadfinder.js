// Account → LeadFinder (lib/leadfinder.js): apply as a developer, browse released leads, claim, record progress, ask the
// AI for a draft message. A developer only sees who a business is after claiming it; drafts are never sent by us.
import { z } from "zod";
import { ACTIVE, PLAN_KEYS, SKILLS, STAGES, band, buyPlan, claimLead, claimsLeft, createLeadfinderAI, developer, leadView, lfSettings, monthUse, nameIn, nextPrice, planOf } from "../lib/leadfinder.js";
import { COUNTRIES, countryOf, fitScore, isCountry, matchLead, parseQuery, placeIn, resultsOf, skillsFrom, textOf } from "../lib/leadfinder-search.js";
import { linkClicked, pushHubspot, sender, startSequence, stopSequence } from "../lib/leadfinder-autopilot.js";
import { notifier } from "../lib/virtual-accounts.js";
import { publicNet, normaliseDomain } from "../lib/seo-scan.js";

export default async function leadfinderRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const take = async (reply, key, n) => { const r = await limiter.take(key, cfg.env === "test" ? n * 100 : n); if (!r.ok) { reply.code(429).send({ error: "too many tries — wait a minute" }); return false; } return true; };
  const ai = ctx.leadfinderAi ?? createLeadfinderAI(cfg);
  const actx = Object.create(ctx);
  actx.notify ??= notifier(ctx);
  actx.leadfinderAi = ai;
  const countries = Object.fromEntries(Object.entries(COUNTRIES).map(([k, c]) => [k, c.name]));
  const planList = (s) => PLAN_KEYS.map((k) => ({ key: k, ...s.plans[k] }));
  const fail = (reply, e) => (e.statusCode ? bad(reply, e.statusCode, e.message) : Promise.reject(e));
  const kobo = (n) => (n == null ? null : Math.round(Number(n) * 100));

  const profile = z.object({
    skills: z.array(z.enum(Object.keys(SKILLS))).min(1).max(7),
    about: z.string().trim().max(600).default(""),
    city: z.string().trim().max(60).default(""),
    state: z.string().trim().max(60).default(""),
    country: z.string().trim().toUpperCase().refine(isCountry).default("NG"),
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
      open: !!s.open, skills: SKILLS, stages: STAGES, emailVerified: !!req.customer.email_verified_at, countries, plans: planList(s), reviewLinks: s.review_links,
      rules: { claimsPerCycle: s.claims_per_cycle, claimDays: s.claim_days, releaseHours: s.release_hours, sharedMax: s.shared_max, freeClaims: s.free_claims, claimPrice: Number(s.claim_price) },
      nextRelease, developer: d && { status: d.status, plan: planOf(d, s).key, planUntil: planOf(d, s).key === "free" ? null : d.plan_until, planRenew: d.plan_renew, skills: d.skills, about: d.about,
        city: d.city, state: d.state, country: d.country, portfolio: d.portfolio, note: d.note, appliedAt: d.applied_at,
        autopilot: { on: d.autopilot, query: d.autopilot_query, daily: d.autopilot_daily, replyEmail: d.reply_email, bookingUrl: d.booking_url, senderName: d.sender_name }, hubspot: !!d.hubspot_sealed },
    };
    if (!d || d.status !== "approved" || !s.open) return out;

    const { rows: mine } = await db.query(`SELECT c.*, l.* , c.id AS claim_id, c.status AS claim_status FROM lf_claims c JOIN lf_leads l ON l.id = c.lead_id
      WHERE c.customer_id = $1 ORDER BY c.updated_at DESC LIMIT 300`, [cid]);
    const { rows: avail } = await db.query(`SELECT l.* FROM lf_leads l WHERE l.status = 'released'
      AND NOT EXISTS (SELECT 1 FROM lf_claims c WHERE c.lead_id = l.id AND c.customer_id = $1)
      AND (SELECT count(*) FROM lf_claims c WHERE c.lead_id = l.id AND c.status = ANY($2::text[])) < CASE WHEN l.exclusive THEN 1 ELSE $3::int END
      ORDER BY l.released_at DESC, l.score DESC LIMIT 200`, [cid, ACTIVE, s.shared_max]);
    const count = (st) => mine.filter((m) => st.includes(m.claim_status)).length;
    const { rows: mail } = await db.query(`SELECT claim_id, count(*) FILTER (WHERE status = 'sent')::int AS sent, min(send_after) FILTER (WHERE status = 'queued') AS next,
      max(sent_at) AS last FROM lf_outreach WHERE customer_id = $1 GROUP BY claim_id`, [cid]);
    const mailBy = new Map(mail.map((m) => [m.claim_id, m]));
    const plan = planOf(d, s), use = await monthUse(db, cid), snd = sender(cfg);
    const contactedOrLater = ["contacted", "responded", "interested", "proposal_sent", "negotiating", "won", "lost"];
    // Where batch alerts reach this developer besides email: their linked Telegram and WhatsApp (Account → Settings).
    const linked = async (t) => (await db.query(`SELECT 1 FROM ${t} WHERE customer_id = $1 AND linked_at IS NOT NULL AND alerts`, [cid]).catch(() => ({ rows: [] }))).rows.length > 0;
    return {
      ...out,
      alerts: { telegram: await linked("customer_telegram"), whatsapp: await linked("customer_whatsapp") },
      claimsLeft: await claimsLeft(db, cid, s, d),
      plan: { ...plan, leadsUsed: use.leads, emailsUsed: use.emails },
      sending: { ready: !!s.autopilot_on && snd.ready, why: !s.autopilot_on ? "Autopilot sending isn't switched on yet" : snd.ready ? null : "Sending isn't set up yet" },
      results: resultsOf(mine.map((m) => ({ status: m.claim_status, price: m.price, final_value: m.final_value }))),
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
        emails: mailBy.has(m.claim_id) ? { sent: mailBy.get(m.claim_id).sent, next: mailBy.get(m.claim_id).next, last: mailBy.get(m.claim_id).last } : null,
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
    const { rows: [d] } = await db.query(`INSERT INTO lf_developers (customer_id, skills, about, city, state, portfolio, country) VALUES ($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT (customer_id) DO UPDATE SET skills = $2, about = $3, city = $4, state = $5, portfolio = $6, country = $7,
        status = CASE WHEN lf_developers.status = 'rejected' THEN 'pending' ELSE lf_developers.status END,
        applied_at = CASE WHEN lf_developers.status = 'rejected' THEN now() ELSE lf_developers.applied_at END
      RETURNING status`, [req.customer.id, b.data.skills, b.data.about, b.data.city, b.data.state, b.data.portfolio, b.data.country]);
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
    // The business answered (or the lead ended): stop the follow-ups, and tell HubSpot.
    if (v.status && !["claimed", "contacted"].includes(v.status)) {
      await stopSequence(db, c.id, `lead moved to ${v.status}`);
      await pushHubspot(ctx, c.id).catch(() => {});
    }
    return { ok: true };
  });

  // Give a lead back: it's free again for others (this developer can't claim it again).
  app.post("/api/account/leadfinder/claims/:id/return", { config: { customer: true } }, async (req, reply) => {
    const c = await mineClaim(req.customer.id, req.params.id);
    if (!c) return bad(reply, 404, "claim not found");
    if (!["claimed", "contacted", "responded", "interested", "proposal_sent", "negotiating"].includes(c.status)) return bad(reply, 409, "this claim can't be returned");
    await db.query("UPDATE lf_claims SET status = 'returned', updated_at = now() WHERE id = $1", [c.id]);
    await stopSequence(db, c.id, "lead given back");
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

  // ---------- plain-English search over the marketplace ----------
  app.get("/api/account/leadfinder/search", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `lf-search:${req.customer.id}`, 60))) return;
    const s = await lfSettings(db);
    const d = await developer(db, req.customer.id);
    if (!s.open || d?.status !== "approved") return bad(reply, 403, "your LeadFinder account isn't approved");
    const q = String(req.query?.q ?? "").slice(0, 300);
    const { rows: pool } = await db.query("SELECT * FROM lf_leads WHERE status = 'released' ORDER BY released_at DESC, score DESC LIMIT 2000");
    const f = parseQuery(q, pool);
    return { understood: f.understood, ignored: f.words, ids: pool.filter((l) => matchLead(l, f)).map((l) => l.id) };
  });

  // ---------- plans ----------
  app.post("/api/account/leadfinder/plan", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `lf-plan:${req.customer.id}`, 5))) return;
    const b = z.object({ plan: z.enum(PLAN_KEYS).optional(), renew: z.boolean().optional() }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "choose a plan");
    try {
      if (b.data.plan) await buyPlan(db, req.customer.id, b.data.plan);
      if (b.data.renew !== undefined) await db.query("UPDATE lf_developers SET plan_renew = $2 WHERE customer_id = $1", [req.customer.id, b.data.renew]);
      return { ok: true };
    } catch (e) { return fail(reply, e); }
  });

  // ---------- autopilot ----------
  app.put("/api/account/leadfinder/autopilot", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `lf-ap:${req.customer.id}`, 10))) return;
    const s = await lfSettings(db);
    const d = await developer(db, req.customer.id);
    if (!s.open || d?.status !== "approved") return bad(reply, 403, "your LeadFinder account isn't approved");
    const url = z.string().trim().max(200).transform((x) => (x && !/^https?:\/\//i.test(x) ? `https://${x}` : x)).refine((x) => !x || /^https?:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/\S*)?$/i.test(x));
    const b = z.object({
      on: z.boolean(), agree: z.boolean().optional(), query: z.string().trim().max(300).default(""), daily: z.number().int().min(1).max(200).default(20),
      replyEmail: z.string().trim().email().or(z.literal("")).default(""), bookingUrl: url.default(""), senderName: z.string().trim().max(80).default(""),
    }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, b.error.issues.some((i) => i.path[0] === "bookingUrl") ? "the booking link doesn't look like a web link" : b.error.issues.some((i) => i.path[0] === "replyEmail") ? "the reply email doesn't look right" : "check the details and try again");
    const v = b.data;
    if (v.on) {
      if (!v.agree) return bad(reply, 400, "tick the box to confirm you'll only pitch businesses honestly and stop when they ask");
      if (!s.autopilot_on || !sender(cfg).ready) return bad(reply, 409, "autopilot sending isn't switched on yet — you can save your settings and turn it on later");
      if (planOf(d, s).emails <= 0) return bad(reply, 402, "your plan has no autopilot emails — pick a plan");
      if (!v.query) return bad(reply, 400, "say which businesses to go after, e.g. \"law firms in Lagos without SSL\"");
    }
    await db.query(`UPDATE lf_developers SET autopilot = $2, autopilot_query = $3, autopilot_daily = $4, reply_email = $5, booking_url = $6, sender_name = $7 WHERE customer_id = $1`,
      [req.customer.id, v.on, v.query, v.daily, v.replyEmail, v.bookingUrl, v.senderName]);
    return { ok: true };
  });

  // "Email them for me": write and send the sequence for one lead the developer claimed by hand.
  app.post("/api/account/leadfinder/claims/:id/sequence", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `lf-seq:${req.customer.id}`, 10))) return;
    const s = await lfSettings(db);
    if (!s.autopilot_on || !sender(cfg).ready) return bad(reply, 409, "sending isn't switched on yet");
    const c = await mineClaim(req.customer.id, req.params.id);
    if (!c || !["claimed", "contacted"].includes(c.status)) return bad(reply, 404, "claim not found");
    const d = await developer(db, req.customer.id);
    const use = await monthUse(db, req.customer.id);
    if (use.emails >= planOf(d, s).emails) return bad(reply, 402, "you've used this month's emails — pick a bigger plan");
    const { rows: [lead] } = await db.query("SELECT * FROM lf_leads WHERE id = $1", [c.lead_id]);
    try { return await startSequence(actx, { claim: c, lead, dev: d, customer: req.customer }); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/account/leadfinder/claims/:id/stop", { config: { customer: true } }, async (req, reply) => {
    const c = await mineClaim(req.customer.id, req.params.id);
    if (!c) return bad(reply, 404, "claim not found");
    await stopSequence(db, c.id, "stopped by the developer");
    return { ok: true };
  });

  // ---------- HubSpot ----------
  app.put("/api/account/leadfinder/hubspot", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `lf-hs:${req.customer.id}`, 5))) return;
    const token = req.body?.token == null ? null : String(req.body.token).trim();
    if (token === null || token === "") { await db.query("UPDATE lf_developers SET hubspot_sealed = NULL WHERE customer_id = $1", [req.customer.id]); return { ok: true, connected: false }; }
    if (!/^pat-[a-z0-9-]{10,}$/i.test(token)) return bad(reply, 400, "that doesn't look like a HubSpot private app token (it starts with pat-)");
    const r = await (ctx.hubspotFetch ?? fetch)("https://api.hubapi.com/crm/v3/objects/contacts?limit=1", { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!r?.ok) return bad(reply, 400, "HubSpot didn't accept that token — check it has the contacts and deals scopes");
    await db.query("UPDATE lf_developers SET hubspot_sealed = $2 WHERE customer_id = $1", [req.customer.id, await ctx.sealer.seal(token)]);
    return { ok: true, connected: true };
  });

  // ---------- public ----------
  // Website-first: type your website, see what we think you offer and leads that fit, before signing up. Leads are shown
  // as in the marketplace before claiming: what the business needs, never who it is.
  app.post("/api/public/leadfinder/preview", { config: { public: true } }, async (req, reply) => {
    if (!(await take(reply, `lf-preview:${req.ip}`, 6))) return;
    const site = normaliseDomain(String(req.body?.website ?? "").trim());
    if (!site || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(site)) return bad(reply, 400, "type your website, e.g. yourstudio.com.ng");
    let html = "";
    try {
      const r = await (ctx.lfFetch ?? publicNet().fetch)(`https://${site}/`, { signal: AbortSignal.timeout(12_000) });
      if (r.ok) html = (await r.text()).slice(0, 600_000);
    } catch { html = ""; }
    if (!html) return bad(reply, 422, "we couldn't open that website — check the address");
    const text = textOf(html);
    const skills = skillsFrom(text);
    const place = placeIn(text);
    const country = countryOf(site, text) ?? place?.country ?? "NG";
    const name = nameIn(html);
    const { rows: pool } = await db.query("SELECT * FROM lf_leads WHERE status = 'released' ORDER BY released_at DESC, score DESC LIMIT 2000");
    const inCountry = pool.filter((l) => (l.country ?? "NG") === country);
    const use = skills.length ? skills : ["website"];
    const ranked = inCountry.map((l) => ({ l, fit: fitScore({ ...l, hasWebsite: !!l.domain }, use) })).filter((x) => x.fit > 0)
      .sort((a, b) => b.fit - a.fit || (b.l.score ?? 0) - (a.l.score ?? 0));
    const top = ranked.slice(0, 6).map((x) => ({ ...leadView(x.l), band: band(x.l.score) }));
    const sample = top[0] ? (await createLeadfinderAI({}).draft({ ...pool.find((l) => l.id === top[0].id), name: null, domain: "your website" }, { name: name || "Your name", skills: use, portfolio: `https://${site}` }, "whatsapp")).text : null;
    const s = await lfSettings(db);
    return {
      site, name, skills: Object.fromEntries(use.map((k) => [k, SKILLS[k]])), detected: skills.length > 0,
      country, countryName: COUNTRIES[country]?.name ?? country, city: place?.city ?? null,
      open: inCountry.length, matching: ranked.length, leads: top, sample, freeLeads: s.plans.free.leads,
    };
  });

  // Results across everyone, live: no names, only counts. Rates only once there's enough to mean something.
  app.get("/api/public/leadfinder/results", { config: { public: true } }, async (req, reply) => {
    if (!(await take(reply, `lf-results:${req.ip}`, 30))) return;
    const { rows: claims } = await db.query("SELECT status, price, final_value, claimed_at FROM lf_claims WHERE status <> 'returned'");
    const { rows: [l] } = await db.query(`SELECT count(*)::int AS checked, count(*) FILTER (WHERE status IN ('released', 'archived'))::int AS released,
      count(DISTINCT country) FILTER (WHERE status IN ('released', 'archived'))::int AS countries FROM lf_leads WHERE checked_at IS NOT NULL`);
    const { rows: [m] } = await db.query("SELECT count(*) FILTER (WHERE status = 'sent')::int AS emails FROM lf_outreach");
    const { rows: [dv] } = await db.query("SELECT count(*)::int AS n FROM lf_developers WHERE status = 'approved'");
    const since = Date.now() - 30 * 86_400_000;
    const { rows: byCountry } = await db.query(`SELECT country, count(*)::int AS n FROM lf_leads WHERE status IN ('released', 'archived') GROUP BY country ORDER BY n DESC`);
    reply.header("cache-control", "public, max-age=300");
    return {
      leads: l, emails: m.emails, developers: dv.n, allTime: resultsOf(claims, { min: 10 }),
      last30: resultsOf(claims.filter((c) => new Date(c.claimed_at).getTime() >= since), { min: 10 }),
      countries: byCountry.map((c) => ({ code: c.country, name: COUNTRIES[c.country]?.name ?? c.country, leads: c.n })), updatedAt: new Date().toISOString(),
      plans: planList(await lfSettings(db)), searchCountries: countries,
    };
  });

  // Links in autopilot emails: opt out, or "I'm interested".
  app.post("/api/public/leadfinder/link", { config: { public: true } }, async (req, reply) => {
    if (!(await take(reply, `lf-link:${req.ip}`, 20))) return;
    const b = z.object({ token: z.string().uuid(), kind: z.enum(["o", "i"]) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 404, "this link isn't valid");
    try { return await linkClicked(actx, b.data.token, b.data.kind); } catch (e) { return fail(reply, e); }
  });
}
