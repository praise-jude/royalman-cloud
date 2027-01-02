// "Follow up all": one press sends the ready-written follow-up to everyone you emailed about their website who is due.
// Written so a press can't hurt the sending address (it also carries receipts and sign-in emails):
//  - nobody is written to again within MIN_DAYS of the last email, or after MAX_EMAILS emails in total;
//  - nobody who replied, paid or said no (Find clients / SEO scans), and nobody who is already a customer;
//  - at most PER_PRESS emails a press, one every GAP_MS, in the background; a second press can't start another run;
//  - it stops by itself if the email service fails three times in a row.
import { sender } from "./leadfinder-autopilot.js";

// Cold email to people about their website goes out from the separate LeadFinder address (leads.royalmancloud.com,
// through Mailgun), never from the main address that carries receipts, sign-in codes and customer emails, so spam
// reports from prospects can't hurt those. Replies still come back to the business inbox (Reply-To). If that address
// isn't set up, nothing is sent: { ready: false, why }.
export function outreachMail(ctx) {
  const s = sender(ctx.cfg);
  if (!s.ready && !(ctx.sendMail && s.address)) return { ready: false, why: `Outreach emails go out from the separate prospecting address, and it isn't ready: ${s.why}.` };
  const from = `Royalman Cloud <${s.address}>`;
  const base = ctx.sendMail ?? s.provider.send;
  return { ready: true, from, address: s.address, send: (m) => base({ ...m, from, replyTo: ctx.cfg.mail?.contactAddress }) };
}

export const MIN_DAYS = 3;
export const MAX_EMAILS = 3;
export const PER_PRESS = 60;
const GAP_MS = 2000;

const STOPPED = `(EXISTS (SELECT 1 FROM client_leads c WHERE c.stage IN ('replied', 'paid', 'no') AND (lower(c.email) = g.to_email OR (g.domain <> '' AND c.domain = g.domain)))
  OR EXISTS (SELECT 1 FROM seo_scans s WHERE s.ip_hash = 'owner' AND s.outcome IS NOT NULL AND g.domain <> '' AND s.domain = g.domain)
  OR EXISTS (SELECT 1 FROM customers cu WHERE lower(cu.email) = g.to_email))`;

// One row for each person and website: how many emails, when the last was, and what state they are in.
const PEOPLE = `
  SELECT g.to_email, g.domain, g.n, g.last_at, l.subject,
    CASE WHEN ${STOPPED} THEN 'stopped' WHEN g.n >= $1 THEN 'finished' WHEN g.last_at > now() - make_interval(days => $2) THEN 'waiting' ELSE 'due' END AS state
  FROM (SELECT to_email, domain, count(*)::int AS n, max(sent_at) AS last_at FROM outreach_emails GROUP BY to_email, domain) g
  CROSS JOIN LATERAL (SELECT subject FROM outreach_emails o WHERE o.to_email = g.to_email AND o.domain = g.domain ORDER BY sent_at DESC LIMIT 1) l`;

export async function followUpSummary(ctx) {
  const { rows } = await ctx.db.query(`SELECT state, count(*)::int AS n FROM (${PEOPLE}) p GROUP BY state`, [MAX_EMAILS, MIN_DAYS]);
  const by = Object.fromEntries(rows.map((r) => [r.state, r.n]));
  const run = ctx.outreachRun ?? null;
  return { due: by.due ?? 0, waiting: by.waiting ?? 0, finished: by.finished ?? 0, stopped: by.stopped ?? 0, perPress: PER_PRESS, minDays: MIN_DAYS, maxEmails: MAX_EMAILS, run };
}

export const followUpSubject = (subject) => (/^Following up/i.test(subject) ? subject : `Following up: ${subject}`).slice(0, 150);

export const followUpBody = (at, domain) => [
  "Hello,", "",
  `I'm following up on my email of ${new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Africa/Lagos" })}${domain ? ` about your website ${domain}` : ""}.`, "",
  "Would you like us to fix it for you? Just reply to this email and we'll get started.", "",
  "If you'd rather not hear from us, just reply and tell us. We won't write again.", "",
  "Royalman Cloud", "info@royalmancloud.com",
].join("\n");

// Starts the run and returns at once; the emails go out in the background. Returns how many are queued.
// `only` = people the owner ticked ([{ email, domain }]): they get it now even if the 3 days or the 3 emails are not reached yet,
// but never someone who replied, said no or is a customer.
export async function startFollowUps(ctx, { audit, only = null } = {}) {
  if (ctx.outreachRun?.running) return { already: true, ...ctx.outreachRun };
  const out = outreachMail(ctx);
  if (!out.ready) return { queued: 0, error: out.why };
  let due;
  if (only) {
    const want = new Set(only.map((p) => `${String(p.email).toLowerCase()}|${p.domain ?? ""}`));
    const { rows } = await ctx.db.query(`SELECT * FROM (${PEOPLE}) p WHERE state <> 'stopped' ORDER BY last_at ASC`, [MAX_EMAILS, MIN_DAYS]);
    due = rows.filter((p) => want.has(`${p.to_email}|${p.domain ?? ""}`)).slice(0, PER_PRESS);
  } else {
    ({ rows: due } = await ctx.db.query(`SELECT * FROM (${PEOPLE}) p WHERE state = 'due' ORDER BY last_at ASC LIMIT ${PER_PRESS}`, [MAX_EMAILS, MIN_DAYS]));
  }
  if (!due.length) return { queued: 0 };
  const run = (ctx.outreachRun = { running: true, queued: due.length, sent: 0, failed: 0, startedAt: new Date().toISOString(), finishedAt: null, error: null });
  await audit?.(due.length);
  const send = out.send;
  const wait = ctx.cfg.env === "test" ? 0 : GAP_MS;
  const job = (async () => {
    let inARow = 0;
    for (const p of due) {
      // Written to in the last hour (by hand, or another press)? Then leave them.
      const { rowCount } = await ctx.db.query("SELECT 1 FROM outreach_emails WHERE to_email = $1 AND domain = $2 AND sent_at > now() - interval '1 hour'", [p.to_email, p.domain]);
      if (rowCount) continue;
      const subject = followUpSubject(p.subject), body = followUpBody(p.last_at, p.domain);
      const r = await send({ to: p.to_email, subject, text: body, replyTo: ctx.cfg.mail?.contactAddress }).catch((e) => ({ ok: false, error: e.message }));
      if (r.ok) {
        await ctx.db.query("INSERT INTO outreach_emails (to_email, domain, subject, body) VALUES ($1, $2, $3, $4)", [p.to_email, p.domain, subject, body]);
        run.sent++; inARow = 0;
      } else {
        run.failed++; inARow++; run.error = String(r.error ?? "the email service said no").slice(0, 200);
        if (inARow >= 3) break;
      }
      if (wait) await new Promise((ok) => setTimeout(ok, wait));
    }
    run.running = false; run.finishedAt = new Date().toISOString();
  })().catch((e) => { run.running = false; run.error = String(e.message).slice(0, 200); run.finishedAt = new Date().toISOString(); });
  if (ctx.cfg.env === "test") await job;
  return { queued: due.length };
}
