// The paid Email Doctor fix, run by itself. We can't change the settings of a domain we don't control, so as soon as the
// fix is paid the customer gets the exact lines to paste, the domain is re-checked on a schedule, and the job is closed
// with a "your email is fixed" message once nothing serious is left. The team is only told when a person is needed.
import { runEmailDoctor } from "./email-doctor.js";

const WHATSAPP = "+234 803 630 5562";

const INCLUDE = { "Zoho Mail": "include:zoho.com", "Google Workspace": "include:_spf.google.com", "Microsoft 365": "include:spf.protection.outlook.com", Titan: "include:spf.titan.email" };
const DKIM_HELP = {
  "Zoho Mail": "Zoho Mail admin (mailadmin.zoho.com) → Domains → your domain → Email Configuration → DKIM → Add selector, then copy the TXT record it shows.",
  "Google Workspace": "Google Admin (admin.google.com) → Apps → Google Workspace → Gmail → Authenticate email → Generate new record.",
  "Microsoft 365": "Microsoft Defender (security.microsoft.com) → Email authentication settings → DKIM → your domain → turn on, then add the two CNAME records it shows.",
  Titan: "Titan admin panel → your domain → DKIM → copy the TXT record it shows.",
};
const serious = (r) => r.issues.filter((i) => i.level !== "minor");

// What to paste, worked out from what the domain has today. Anything that would be a guess is a step for a person.
export function emailFixPlan(r, domain, contactEmail) {
  const codes = new Set(r.issues.map((i) => i.code));
  const provider = r.facts.provider, include = INCLUDE[provider];
  const records = [], steps = [];
  if (codes.has("mx_missing") || codes.has("mx_dead")) steps.push("Your domain can't receive email yet. Reply to this message and tell us which email service you use (Zoho, Google, Microsoft…), or ask us to set one up.");
  if (codes.has("spf_missing")) {
    if (include) records.push({ host: "@", value: `v=spf1 ${include} ~all`, note: "new TXT record" });
    else steps.push("SPF: ask your email provider for their SPF line, or reply with the provider's name and we will write it for you.");
  } else if (codes.has("spf_multiple")) steps.push("You have two SPF records. Reply to this message and we will write the single record to replace them.");
  else if (["spf_open", "spf_weak", "spf_provider"].some((c) => codes.has(c))) {
    const parts = String(r.facts.spf).trim().split(/\s+/).filter((p) => !/^[~\-?+]?all$/i.test(p));
    if (codes.has("spf_provider") && include) parts.push(include);
    if (!parts.some((p) => /^redirect=/i.test(p))) parts.push("~all");
    records.push({ host: "@", value: parts.join(" "), note: "REPLACE your current v=spf1 record with this one" });
  }
  if (codes.has("dmarc_missing")) {
    const to = String(contactEmail ?? "").toLowerCase().endsWith(`@${domain}`) ? contactEmail.toLowerCase() : `dmarc@${domain}`;
    records.push({ host: "_dmarc", value: `v=DMARC1; p=none; rua=mailto:${to}`, note: `new TXT record (make sure ${to} can receive mail)` });
  }
  if (codes.has("dkim_missing")) steps.push(`DKIM (signs your mail): ${DKIM_HELP[provider] ?? "turn on DKIM in your email provider's admin panel and add the record it shows."}`);
  return { records, steps };
}

const instructions = (name, domain, r, plan, link) => [
  `Hello ${String(name ?? "").split(" ")[0]},`,
  "",
  `Thank you for your payment. We have checked ${domain} and it scores ${r.score} out of 100 today.`,
  "",
  "Open the place where you manage your domain (where you bought it, or Cloudflare), go to DNS settings, and do this:",
  "",
  ...plan.records.map((x, i) => `${i + 1}. TXT record — Name/Host: ${x.host}\n   Value: ${x.value}\n   (${x.note})`),
  ...plan.steps.map((s, i) => `${plan.records.length + i + 1}. ${s}`),
  "",
  "You don't need to tell us when you finish: we check by ourselves and email you when your mail passes. Changes can take a few hours to show.",
  "",
  `Your full report: ${link}`,
  `Would you like us to do it for you? Reply to this email or WhatsApp ${WHATSAPP}.`,
].join("\n");

const HOUR = 3_600_000;
export async function sweepEmailFixes(ctx, { now = Date.now() } = {}) {
  const { db, billing } = ctx;
  const portal = String(ctx.cfg.portalUrl ?? "").replace(/\/$/, "");
  const staff = (subject, body) => db.query("INSERT INTO notifications (kind, subject, body, channel) VALUES ('email_fix', $1, $2, 'staff')", [subject, body]);
  const { rows } = await db.query(`SELECT r.id, r.customer_id, r.domain_name, r.status, c.name, c.email, f.started_at, f.checked_at, f.instructed_at, f.escalated_at
    FROM service_requests r JOIN customers c ON c.id = r.customer_id LEFT JOIN email_fixes f ON f.request_id = r.id
    WHERE r.package_id = 'email-doctor-fix' AND r.status IN ('new','in_progress') AND f.manual IS NOT TRUE ORDER BY f.checked_at ASC NULLS FIRST LIMIT 50`);
  let checked = 0;
  for (const q of rows) {
    const age = q.started_at ? now - new Date(q.started_at) : 0;
    // Every half hour for three days, then twice a day; after two weeks it stays with the team.
    const every = age < 72 * HOUR ? HOUR / 2 : 12 * HOUR;
    if (q.checked_at && (now - new Date(q.checked_at) < every || age > 14 * 24 * HOUR)) continue;
    const domain = String(q.domain_name ?? "").toLowerCase().replace(/^www\./, "");
    let r;
    await db.query("INSERT INTO email_fixes (request_id, started_at, checked_at) VALUES ($1, $2, $2) ON CONFLICT (request_id) DO UPDATE SET checked_at = EXCLUDED.checked_at", [q.id, new Date(now)]);
    try { r = await runEmailDoctor(domain, { resolver: ctx.checkResolver }); } catch (e) {
      // A lookup that fails once is tried again; only a request we can never check goes to a person.
      if (!q.checked_at) await staff(`Email fix needs you: ${domain || "no domain"}`, `${q.name} <${q.email}> paid for the Email Doctor fix but the domain couldn't be checked: ${e.message}`);
      continue;
    }
    checked++;
    const first = !q.instructed_at;
    await db.query("UPDATE email_fixes SET score = $2 WHERE request_id = $1", [q.id, r.score]);
    const left = serious(r);
    if (!left.length) {
      if (first) {
        await db.query("UPDATE email_fixes SET manual = true WHERE request_id = $1", [q.id]);
        await staff(`Email fix needs you: ${domain}`, `${q.name} <${q.email}> paid for the Email Doctor fix but the check finds nothing serious (score ${r.score}). Ask what is going wrong with their email.`);
        await db.query("UPDATE service_requests SET status = 'in_progress', customer_note = $2, updated_at = now() WHERE id = $1", [q.id, "Your settings pass our check. Our team will contact you about what you are seeing."]);
        continue;
      }
      await db.query("UPDATE service_requests SET status = 'done', completed_at = now(), customer_note = $2, updated_at = now() WHERE id = $1", [q.id, `Fixed: ${domain} now scores ${r.score} out of 100.`]);
      await billing.notify(q.customer_id, "email_fix_done", `Your business email is fixed: ${domain}`,
        [`Hello ${String(q.name ?? "").split(" ")[0]},`, "", `Good news: ${domain} now passes our email check with ${r.score} out of 100.`, "", "Keep those DNS records in place. Send yourself a test email to Gmail to see it arrive."].join("\n"), `emailfix:${q.id}:done`);
      continue;
    }
    const link = `${portal}/support-centre`;
    if (first) {
      const { rows: [saved] } = await db.query("INSERT INTO doctor_checks (kind, target, score, result, ip_hash) VALUES ('email', $1, $2, $3, 'fix') RETURNING id", [domain, r.score, JSON.stringify(r)]);
      const plan = emailFixPlan(r, domain, q.email);
      await billing.notify(q.customer_id, "email_fix_start", `Fixing your business email: what to paste for ${domain}`, instructions(q.name, domain, r, plan, `${link}?id=${saved.id}`), `emailfix:${q.id}:start`);
      await db.query("UPDATE email_fixes SET instructed_at = $2 WHERE request_id = $1", [q.id, new Date(now)]);
      await db.query("UPDATE service_requests SET status = 'in_progress', customer_note = $2, updated_at = now() WHERE id = $1", [q.id, "We've emailed you the exact settings to add. We check by ourselves and tell you when your mail passes."]);
    } else if (age > 72 * HOUR && !q.escalated_at) {
      await db.query("UPDATE email_fixes SET escalated_at = $2 WHERE request_id = $1", [q.id, new Date(now)]);
      await billing.notify(q.customer_id, "email_fix_reminder", `${domain}: your email settings still need adding`,
        [`Hello ${String(q.name ?? "").split(" ")[0]},`, "", `Our check still finds ${left.length} thing${left.length === 1 ? "" : "s"} to fix on ${domain}: ${left.map((i) => i.title).join("; ")}.`, "", `If you are stuck, reply to this email or WhatsApp ${WHATSAPP} and we will do it with you.`].join("\n"), `emailfix:${q.id}:reminder`);
      await staff(`Email fix needs you: ${domain}`, `${q.name} <${q.email}> paid 3 days ago and ${domain} still fails (score ${r.score}). Offer to add the records for them.`);
    }
  }
  return checked;
}

export function startEmailFixes(ctx) {
  const { automation } = ctx;
  if (!automation) return;
  let last = 0;
  automation.addCheck(async () => {
    if (Date.now() - last < 2 * 60_000) return [];
    last = Date.now();
    await sweepEmailFixes(ctx).catch((e) => ctx.log?.warn?.({ err: e.message }, "email fixes"));
    return [];
  });
}
