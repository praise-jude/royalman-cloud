// Email & Business Mail Doctor: reads a domain's public mail settings (DNS) and says, in plain words, whether its mail
// will arrive, whether others can fake it, and what to change. Nothing is sent to the domain: only DNS lookups.
import dns from "node:dns/promises";
import { levelOf, scoreOf } from "./seo-scan.js";
import { isPublicDomain } from "./doctor/scan.js";

// Common DKIM selector names of the mail services our customers use. A domain can use any name, so "not found" is worded carefully.
const SELECTORS = ["default", "google", "zoho", "selector1", "selector2", "k1", "k2", "s1", "s2", "mail", "dkim", "resend", "mandrill", "mg", "smtp", "zmail"];
const PROVIDERS = [
  { name: "Zoho Mail", mx: /zoho\./i, spf: /zoho\.com|zohomail/i, spfInclude: "include:zoho.com" },
  { name: "Google Workspace", mx: /google\.com|googlemail\.com/i, spf: /_spf\.google\.com/i, spfInclude: "include:_spf.google.com" },
  { name: "Microsoft 365", mx: /protection\.outlook\.com/i, spf: /spf\.protection\.outlook\.com/i, spfInclude: "include:spf.protection.outlook.com" },
  { name: "Titan", mx: /titan\.email/i, spf: /titan\.email/i, spfInclude: "include:spf.titan.email" },
];
const first = async (p) => { try { return await p; } catch { return []; } };
const txtOf = (rows) => rows.map((r) => (Array.isArray(r) ? r.join("") : String(r)));

export const areaOfEmail = (code) => (/^mx_/.test(code) ? "Receiving" : /^(spf|dkim|dmarc)_/.test(code) ? "Trust" : "Protection");

export async function runEmailDoctor(input, { resolver = dns } = {}) {
  const domain = String(input ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "");
  if (!isPublicDomain(domain)) throw new Error("Enter a domain name, like mybusiness.com.ng");
  const issues = [];
  const add = (code, severity, title, description, advice) => issues.push({ code, severity, level: levelOf(severity), area: areaOfEmail(code), title, description, advice });

  const [mxRows, ns, a] = await Promise.all([first(resolver.resolveMx(domain)), first(resolver.resolveNs(domain)), first(resolver.resolve4(domain))]);
  if (!mxRows.length && !ns.length && !a.length) throw new Error(`${domain} doesn't seem to exist yet. Check the spelling, or that the domain is registered.`);

  const mx = [...mxRows].sort((x, y) => x.priority - y.priority);
  const provider = PROVIDERS.find((p) => mx.some((m) => p.mx.test(m.exchange)));
  if (!mx.length) add("mx_missing", "critical", "This domain can't receive email", `${domain} has no mail server (MX record), so every email sent to an address @${domain} bounces or disappears.`, "Add the MX records your email provider gave you (Zoho, Google, Microsoft…) in the domain's DNS settings.");
  else {
    const dead = [];
    for (const m of mx.slice(0, 5)) {
      const ips = [...await first(resolver.resolve4(m.exchange)), ...await first(resolver.resolve6(m.exchange))];
      if (!ips.length) dead.push(m.exchange);
    }
    if (dead.length === Math.min(mx.length, 5)) add("mx_dead", "critical", "The mail servers don't exist", `The mail servers listed for ${domain} (${dead.join(", ")}) don't answer to their names, so incoming mail can't be delivered.`, "Replace the MX records with the exact ones from your email provider.");
    else if (dead.length) add("mx_partly_dead", "medium", "One of the mail servers is wrong", `${dead.join(", ")} doesn't exist. Some senders will try it first and delay your mail.`, "Delete the MX record that doesn't belong to your provider.");
    if (mx.length === 1 && !provider) add("mx_single", "low", "Only one mail server", "If that server is down, incoming mail waits and can be lost after a few days.", "Add the backup mail server your provider recommends, if they have one.");
  }

  const txts = txtOf(await first(resolver.resolveTxt(domain)));
  const spfs = txts.filter((t) => /^v=spf1\b/i.test(t));
  const spf = spfs[0] ?? "";
  if (!spfs.length) add("spf_missing", "high", "Anyone can send mail pretending to be you", `${domain} has no SPF record, which lists who may send email for it. Receiving mail servers get suspicious, so your mail goes to spam more often and scammers can fake your address.`, `Add a TXT record: v=spf1 ${provider?.spfInclude ?? "include:your-mail-provider"} ~all`);
  else {
    if (spfs.length > 1) add("spf_multiple", "high", "Two SPF records cancel each other", "A domain may have only one SPF record. With two, many mail servers ignore both.", "Merge them into a single record and delete the other.");
    if (/\+all\b/i.test(spf)) add("spf_open", "critical", "The SPF record lets anyone send as you", "The record ends with +all, which says every server in the world is allowed to send mail for your domain.", "Change +all to ~all (or -all once everything works).");
    else if (/\?all\b/i.test(spf) || !/[~\-?+]all\b/i.test(spf) && !/redirect=/i.test(spf)) add("spf_weak", "medium", "The SPF record doesn't say what to do with strangers", "Without ~all or -all at the end, receiving servers have no instruction for mail from unlisted senders.", "End the record with ~all (or -all).");
    const lookups = (spf.match(/\b(include:|a\b|mx\b|ptr\b|exists:|redirect=)/gi) ?? []).length;
    if (lookups > 10) add("spf_toomany", "high", "The SPF record is too long to work", `It makes about ${lookups} lookups; the limit is 10, and over it the whole record fails.`, "Remove services you no longer use from the record.");
    if (provider && !provider.spf.test(spf)) add("spf_provider", "high", `The SPF record doesn't include ${provider.name}`, `Your mail runs on ${provider.name}, but its sending servers aren't in the SPF record, so mail you send can be marked as spam or rejected.`, `Add ${provider.spfInclude} to the SPF record.`);
  }

  const dmarcs = txtOf(await first(resolver.resolveTxt(`_dmarc.${domain}`))).filter((t) => /^v=DMARC1/i.test(t));
  if (!dmarcs.length) add("dmarc_missing", "high", "No DMARC policy", "DMARC tells Gmail, Yahoo and others what to do with mail that fails your checks. Gmail and Yahoo now expect it, and without it more of your mail lands in spam.", `Add a TXT record at _dmarc.${domain}: v=DMARC1; p=none; rua=mailto:dmarc@${domain}  (then tighten to p=quarantine once reports look clean).`);
  else {
    const policy = (dmarcs[0].match(/\bp\s*=\s*(\w+)/i) ?? [])[1]?.toLowerCase();
    if (policy === "none") add("dmarc_monitor_only", "low", "DMARC is only watching", "p=none reports problems but doesn't stop anyone from faking your address.", "After a few weeks of clean reports, change to p=quarantine, then p=reject.");
    if (!/\brua\s*=/i.test(dmarcs[0])) add("dmarc_no_reports", "low", "DMARC isn't sending you reports", "Without a report address (rua) you never learn who is sending mail as you.", `Add rua=mailto:dmarc@${domain} to the record.`);
  }

  let dkim = null;
  for (const sel of SELECTORS) {
    const name = `${sel}._domainkey.${domain}`;
    const rec = txtOf(await first(resolver.resolveTxt(name))).find((t) => /v=DKIM1|k=rsa|p=/i.test(t)) ?? ((await first(resolver.resolveCname(name)))[0] ? "cname" : null);
    if (rec) { dkim = sel; break; }
  }
  if (!dkim) add("dkim_missing", "high", "Your mail isn't signed (DKIM not found)", `We looked for the usual DKIM signing records for ${domain} and found none. Unsigned mail is far more likely to be treated as spam.`, `In your email provider's admin (${provider?.name ?? "Zoho, Google, Microsoft…"}), turn on DKIM and add the TXT record it shows you. If you already did, tell us the selector name and we'll check it.`);

  const mtasts = txtOf(await first(resolver.resolveTxt(`_mta-sts.${domain}`))).some((t) => /^v=STSv1/i.test(t));
  if (!mtasts && mx.length) add("protect_mtasts", "low", "Mail in transit isn't forced to be encrypted", "MTA-STS makes other mail servers deliver to you only over an encrypted connection.", "Optional: add MTA-STS once the basics above are fixed.");

  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  issues.sort((p, q) => order[p.severity] - order[q.severity]);
  const count = (l) => issues.filter((i) => i.level === l).length;
  const areas = {};
  for (const ar of ["Receiving", "Trust", "Protection"]) areas[ar] = scoreOf(issues.filter((i) => i.area === ar));
  return {
    kind: "email", target: domain, score: scoreOf(issues), issues, counts: { critical: count("critical"), important: count("important"), minor: count("minor") }, areas,
    facts: { provider: provider?.name ?? (mx[0]?.exchange ?? null), mx: mx.slice(0, 5).map((m) => m.exchange), spf: spf || null, dmarc: dmarcs[0] ?? null, dkimSelector: dkim },
  };
}
