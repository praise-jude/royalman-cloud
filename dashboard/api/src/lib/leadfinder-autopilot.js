// LeadFinder autopilot: once a developer switches it on, matching leads are claimed and emailed by themselves — a first
// email, then follow-ups (settings follow_up_days) — until the business replies, opts out or the developer moves the lead on.
//
// Safety, because this sends cold email for people:
//  - it only runs when the owner's master switch (autopilot_on) is on AND a separate sending address is set up
//    (LEADFINDER_MAIL_FROM on its own domain), so cold email can never hurt the address that sends receipts and sign-ins;
//  - only businesses' own published emails (from their own website), never personal data from elsewhere;
//  - every email has a one-click opt-out; an opt-out, bounce or complaint blocks the address AND its domain for good;
//  - follow-ups stop when the business clicks "I'm interested", opts out, or the developer marks any reply;
//  - limits: the plan's emails a month, the developer's daily limit, and a daily limit across everyone;
//  - autopilot only takes leads that are free on the developer's plan: it never spends their wallet;
//  - it stops by itself after three send failures in a row.
import { emailProvider } from "./email-send.js";
import { ACTIVE, claimLead, createLeadfinderAI, lfSettings, monthUse, planOf, priceFor } from "./leadfinder.js";
import { matchLead, parseQuery } from "./leadfinder-search.js";

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const domainOf = (email) => String(email ?? "").toLowerCase().split("@")[1] ?? "";
const today = "(date_trunc('day', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos')";

// The sending setup: a separate address on its own domain. Returns null (and why) when it isn't ready.
export function sender(cfg) {
  const from = cfg.leadfinder?.mailFrom ?? "";
  const addr = /<([^>]+)>/.exec(from)?.[1] ?? from;
  if (!addr || !addr.includes("@")) return { ready: false, why: "LEADFINDER_MAIL_FROM isn't set (a sending address on a separate domain, e.g. hello@getleads.ng)" };
  const mainAddr = /<([^>]+)>/.exec(cfg.mail?.from ?? "")?.[1] ?? cfg.mail?.from ?? "";
  if (domainOf(addr) && domainOf(addr) === domainOf(mainAddr)) return { ready: false, why: "LEADFINDER_MAIL_FROM must be on a different domain from MAIL_FROM, so cold email can't hurt receipts and sign-in emails" };
  // With LEADFINDER_MAILGUN_DOMAIN set, LeadFinder always sends through Mailgun on that domain, whatever the main
  // mail uses (receipts and sign-ins stay on their own provider and domain).
  const lfDomain = cfg.leadfinder?.mailgunDomain || "";
  const mail = { ...cfg.mail, ...(lfDomain ? { provider: "mailgun" } : {}), mailgun: { ...(cfg.mail?.mailgun ?? {}), domain: lfDomain || cfg.mail?.mailgun?.domain || "" } };
  const provider = emailProvider(mail);
  if (!provider.configured) return { ready: false, why: `the email service isn't set up (${provider.missing})`, address: addr };
  return { ready: true, address: addr, provider };
}

// Warm-up: a new sending domain starts slow and grows, counted from LeadFinder's first email ever sent.
// Days 1-3: 10 first emails a day, to day 7: 25, to 14: 50, to 21: 100, then the owner's daily limit.
export function warmupLimit(firstSentAt, max, now = Date.now()) {
  if (!firstSentAt) return Math.min(max, 10);
  const day = Math.floor((now - new Date(firstSentAt).getTime()) / 86_400_000) + 1;
  const cap = day <= 3 ? 10 : day <= 7 ? 25 : day <= 14 ? 50 : day <= 21 ? 100 : Infinity;
  return Math.min(max, cap);
}
export async function sendLimitToday(db, s) {
  const { rows: [f] } = await db.query("SELECT min(sent_at) AS first FROM lf_outreach WHERE status = 'sent'");
  return s.warmup === false ? s.autopilot_daily_max : warmupLimit(f.first, s.autopilot_daily_max);
}

export async function suppressed(db, email) {
  const e = String(email ?? "").toLowerCase();
  const { rows } = await db.query("SELECT 1 FROM lf_suppress WHERE target = $1 OR target = $2", [e, domainOf(e)]);
  return rows.length > 0;
}
export async function suppress(db, email, reason, { domain = true } = {}) {
  const e = String(email ?? "").toLowerCase();
  if (!e) return;
  await db.query("INSERT INTO lf_suppress (target, reason) VALUES ($1, $2) ON CONFLICT (target) DO NOTHING", [e, reason]);
  if (domain && domainOf(e)) await db.query("INSERT INTO lf_suppress (target, reason) VALUES ($1, $2) ON CONFLICT (target) DO NOTHING", [domainOf(e), reason]);
  await db.query("UPDATE lf_outreach SET status = 'cancelled', error = $2 WHERE status = 'queued' AND (lower(to_email) = $1 OR split_part(lower(to_email), '@', 2) = $3)", [e, reason, domainOf(e)]);
}

// Footer on every email: book a call, "I'm interested", opt out. Links go through the portal.
function footer(portalUrl, dev, token) {
  return [
    dev.booking_url ? `Book a quick call: ${dev.booking_url}` : null,
    `Interested? One click and I'll get back to you: ${portalUrl}/lf/i/${token}`,
    "",
    `Don't want emails like this? Opt out in one click: ${portalUrl}/lf/o/${token}`,
  ].filter((x) => x !== null).join("\n");
}

// Writes the whole sequence for one claimed lead and queues it. The first email goes on the next pass.
export async function startSequence(ctx, { claim, lead, dev, customer }) {
  const { db } = ctx;
  const s = await lfSettings(db);
  if (!lead.email) throw fail(409, "this business shows no email on its website — contact it by phone or WhatsApp");
  if (await suppressed(db, lead.email)) throw fail(409, "this business asked not to be emailed");
  const ai = ctx.leadfinderAi ?? createLeadfinderAI(ctx.cfg ?? {});
  const who = { name: dev.sender_name || customer?.name || "", skills: dev.skills ?? [], portfolio: dev.portfolio ?? "" };
  const first = (await ai.draft(lead, who, "email")).text;
  const subject = (/^Subject:\s*(.+)$/m.exec(first)?.[1] ?? `A few things I noticed${lead.name ? ` about ${lead.name}` : ""}`).slice(0, 150);
  const bodies = [first.replace(/^Subject:.*\n+/, "").trim()];
  for (const _ of s.follow_up_days) bodies.push((await ai.draft(lead, who, "followup")).text.replace(/^Subject:.*\n+/, "").trim());
  const days = [0, ...s.follow_up_days];
  await db.tx(async (t) => {
    for (let i = 0; i < bodies.length; i++) {
      await t.query(`INSERT INTO lf_outreach (claim_id, customer_id, step, to_email, subject, body, send_after) VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7::int))
        ON CONFLICT (claim_id, step) DO NOTHING`, [claim.id, claim.customer_id, i, lead.email, i ? `Re: ${subject}` : subject, bodies[i], days[i]]);
    }
    await t.query("UPDATE lf_claims SET status = CASE WHEN status = 'claimed' THEN 'contacted' ELSE status END, contacted_at = COALESCE(contacted_at, now()), contact_method = 'email', updated_at = now() WHERE id = $1", [claim.id]);
  });
  return { queued: bodies.length };
}

// Stops what's still queued for a claim (a reply, an opt-out, the developer moved it on).
export const stopSequence = (db, claimId, why) => db.query("UPDATE lf_outreach SET status = 'cancelled', error = $2 WHERE claim_id = $1 AND status = 'queued'", [claimId, why]);

// One pass: claim and start sequences for developers on autopilot, then send what's due. Safe to call every minute.
export async function autopilotPass(ctx, { maxSend = 30, gapMs = 1500 } = {}) {
  const { db, cfg } = ctx;
  const s = await lfSettings(db);
  if (!s.autopilot_on || !s.open) return { ran: false, why: "autopilot is off" };
  const snd = ctx.lfSender ?? sender(cfg);
  if (!snd.ready) return { ran: false, why: snd.why };
  const out = { started: 0, sent: 0, failed: 0, cancelled: 0 };

  // 1. Developers on autopilot: claim matching leads that have an email and are free on their plan.
  const { rows: devs } = await db.query(`SELECT d.*, c.name AS customer_name, c.email AS customer_email FROM lf_developers d JOIN customers c ON c.id = d.customer_id
    WHERE d.autopilot AND d.status = 'approved' AND c.status NOT IN ('closed', 'suspended')`);
  if (devs.length) {
    const { rows: pool } = await db.query(`SELECT l.* FROM lf_leads l WHERE l.status = 'released' AND l.email IS NOT NULL
      AND (SELECT count(*) FROM lf_claims c WHERE c.lead_id = l.id AND c.status = ANY($1::text[])) < CASE WHEN l.exclusive THEN 1 ELSE $2::int END
      ORDER BY l.score DESC LIMIT 500`, [ACTIVE, s.shared_max]);
    for (const d of devs) {
      const plan = planOf(d, s), use = await monthUse(db, d.customer_id);
      const { rows: [td] } = await db.query(`SELECT count(*)::int AS n FROM lf_outreach WHERE customer_id = $1 AND step = 0 AND created_at >= ${today}`, [d.customer_id]);
      let room = Math.min(d.autopilot_daily - td.n, plan.emails - use.emails, 5); // at most 5 new leads a pass each
      if (room <= 0) continue;
      const f = parseQuery(d.autopilot_query, pool);
      for (const l of pool) {
        if (room <= 0) break;
        // With no country or place in the search, stay in the developer's own country.
        if (!matchLead(l, f) || (d.country && l.country && !f.countries.length && !f.places.length && l.country !== d.country)) continue;
        if (await suppressed(db, l.email)) continue;
        if ((await priceFor(db, d, s)) !== 0) break; // never spend the wallet by itself
        const { rows: mine } = await db.query("SELECT 1 FROM lf_claims WHERE lead_id = $1 AND customer_id = $2", [l.id, d.customer_id]);
        if (mine.length) continue;
        try {
          const c = await claimLead(ctx, d.customer_id, l.id);
          await startSequence(ctx, { claim: c, lead: l, dev: d, customer: { name: d.customer_name } });
          out.started++; room--;
        } catch { /* taken by someone else just now, or a limit: try the next */ }
      }
    }
  }

  // 2. Send what's due, within the limits.
  const { rows: [g] } = await db.query(`SELECT count(*)::int AS n FROM lf_outreach WHERE status = 'sent' AND step = 0 AND sent_at >= ${today}`);
  let firstsLeft = (await sendLimitToday(db, s)) - g.n, failures = 0;
  const { rows: due } = await db.query(`SELECT o.*, c.status AS claim_status, d.reply_email, d.sender_name, d.booking_url, d.plan, d.plan_until, cu.email AS customer_email, cu.name AS customer_name
    FROM lf_outreach o JOIN lf_claims c ON c.id = o.claim_id JOIN lf_developers d ON d.customer_id = o.customer_id JOIN customers cu ON cu.id = o.customer_id
    WHERE o.status = 'queued' AND o.send_after <= now() ORDER BY o.step, o.send_after LIMIT $1`, [maxSend]);
  const used = new Map();
  for (const o of due) {
    // Anything past "contacted" means the business answered (or the developer ended it): no more emails.
    if (o.claim_status !== "contacted" || (await suppressed(db, o.to_email))) {
      await stopSequence(db, o.claim_id, o.claim_status !== "contacted" ? `lead moved to ${o.claim_status}` : "opted out");
      out.cancelled++; continue;
    }
    if (o.step === 0 && firstsLeft <= 0) continue;
    const plan = planOf(o, s);
    if (!used.has(o.customer_id)) used.set(o.customer_id, (await monthUse(db, o.customer_id)).emails);
    if (used.get(o.customer_id) >= plan.emails) continue;
    const name = o.sender_name || o.customer_name || "LeadFinder";
    const r = await snd.provider.send({
      to: o.to_email, subject: o.subject, from: `${name.replace(/[<>"]/g, "")} <${snd.address}>`, replyTo: o.reply_email || o.customer_email,
      text: `${o.body}\n\n${footer(cfg.portalUrl ?? "", o, o.token)}`,
    });
    if (r.ok) {
      await db.query("UPDATE lf_outreach SET status = 'sent', sent_at = now(), error = NULL WHERE id = $1", [o.id]);
      used.set(o.customer_id, used.get(o.customer_id) + 1);
      if (o.step === 0) firstsLeft--;
      out.sent++; failures = 0;
    } else {
      const hard = /bounce|invalid|does not exist|rejected|suppress/i.test(r.error ?? "");
      await db.query("UPDATE lf_outreach SET status = 'failed', error = $2 WHERE id = $1", [o.id, String(r.error).slice(0, 300)]);
      if (hard) await suppress(db, o.to_email, "bounced", { domain: false });
      out.failed++;
      if (++failures >= 3) break;
    }
    if (gapMs) await new Promise((res) => setTimeout(res, gapMs));
  }
  return { ran: true, ...out };
}

// The business clicked a link in an email. "o" = opt out (never again, address and domain); "i" = interested.
export async function linkClicked(ctx, token, kind) {
  const { db } = ctx;
  const { rows: [o] } = await db.query(`SELECT o.*, d.booking_url, l.name, l.industry, l.city, l.email AS lead_email, l.phone FROM lf_outreach o
    JOIN lf_developers d ON d.customer_id = o.customer_id JOIN lf_claims c ON c.id = o.claim_id JOIN lf_leads l ON l.id = c.lead_id WHERE o.token = $1`, [token]);
  if (!o) throw fail(404, "this link isn't valid");
  const who = o.name || [o.industry, o.city].filter(Boolean).join(", ") || o.to_email;
  if (kind === "o") {
    await suppress(db, o.to_email, "opted out");
    await db.query("UPDATE lf_claims SET status = CASE WHEN status IN ('claimed', 'contacted') THEN 'lost' ELSE status END, client_response = COALESCE(client_response, 'Opted out of emails'), updated_at = now() WHERE id = $1", [o.claim_id]);
    await ctx.notify?.(o.customer_id, "leadfinder", "A business opted out of your emails", `${who} asked not to be emailed again. We've stopped all emails to them, for everyone.`, `lf-optout:${o.claim_id}`);
    return { ok: true, kind: "optout" };
  }
  await stopSequence(db, o.claim_id, "the business is interested");
  await db.query("UPDATE lf_claims SET status = CASE WHEN status IN ('claimed', 'contacted', 'responded') THEN 'interested' ELSE status END, updated_at = now() WHERE id = $1", [o.claim_id]);
  await ctx.notify?.(o.customer_id, "leadfinder", `🔥 ${who} is interested`, `${who} clicked "I'm interested" in your email. Follow-ups have stopped — get in touch now.\n\nEmail: ${o.lead_email ?? o.to_email}${o.phone ? `\nPhone: ${o.phone}` : ""}\n\n${ctx.cfg?.portalUrl ?? ""}/account/leadfinder`, `lf-hot:${o.claim_id}`);
  await pushHubspot(ctx, o.claim_id).catch(() => {});
  return { ok: true, kind: "interested", booking: o.booking_url || null };
}

// ---------- HubSpot ----------
// With the developer's HubSpot private app token: a contact when a lead is interested (or later), a deal when won.
export async function pushHubspot(ctx, claimId, { fetchImpl = ctx.hubspotFetch ?? fetch } = {}) {
  const { db, sealer } = ctx;
  const { rows: [x] } = await db.query(`SELECT c.*, d.hubspot_sealed, l.name, l.email, l.phone, l.domain, l.industry, l.city FROM lf_claims c
    JOIN lf_developers d ON d.customer_id = c.customer_id JOIN lf_leads l ON l.id = c.lead_id WHERE c.id = $1`, [claimId]);
  if (!x?.hubspot_sealed || !x.email || !["interested", "proposal_sent", "negotiating", "won", "responded"].includes(x.status)) return { pushed: false };
  const token = await sealer.open(x.hubspot_sealed);
  const call = async (method, path, body) => {
    const r = await fetchImpl(`https://api.hubapi.com${path}`, { method, signal: AbortSignal.timeout(15_000), headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body && JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, j };
  };
  const props = { email: x.email, company: x.name ?? "", website: x.domain ?? "", phone: x.phone ?? "", city: x.city ?? "", industry: undefined, lifecyclestage: x.status === "won" ? "customer" : "lead" };
  delete props.industry;
  let c = await call("POST", "/crm/v3/objects/contacts", { properties: props });
  let contactId = c.j?.id;
  if (!c.ok && c.status === 409) contactId = /Existing ID:\s*(\d+)/.exec(c.j?.message ?? "")?.[1];
  if (!contactId) throw fail(502, `HubSpot: ${c.j?.message ?? c.status}`);
  if (x.status === "won") {
    await call("POST", "/crm/v3/objects/deals", {
      properties: { dealname: `${x.name ?? x.domain ?? "LeadFinder"} — ${x.project ?? "website project"}`, amount: x.final_value ? String(Number(x.final_value) / 100) : undefined, dealstage: "closedwon", pipeline: "default" },
      associations: [{ to: { id: contactId }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: 3 }] }],
    });
  }
  return { pushed: true, contactId };
}
