// Sends one plain-text email through whichever provider is set up, for the mailer (customer emails, broadcasts) and
// app alerts alike:
//   Mailgun — MAILGUN_API_KEY + MAILGUN_DOMAIN (the sending domain verified in Mailgun, e.g. mg.royalmancloud.com);
//             MAILGUN_REGION=eu for an account in Mailgun's EU region (default us).
//   Resend  — RESEND_API_KEY.
// MAIL_PROVIDER=mailgun|resend picks one when both are set; otherwise Mailgun wins when its key and domain are there.
// attachments: [{ filename, content: Buffer }] (e.g. a PDF receipt). Never throws: resolves { ok, error }.
export function emailProvider(mail = {}) {
  const mg = mail.mailgun ?? {};
  const mailgunReady = !!(mg.apiKey && mg.domain);
  const name = mail.provider === "resend" || mail.provider === "mailgun" ? mail.provider : mailgunReady ? "mailgun" : "resend";
  const configured = name === "mailgun" ? mailgunReady : !!mail.resendApiKey;
  const missing = name === "mailgun" ? "MAILGUN_API_KEY and MAILGUN_DOMAIN" : "RESEND_API_KEY";

  async function send({ to, subject, text, from = mail.from, replyTo, attachments = [] }) {
    const list = [].concat(to).filter(Boolean);
    if (!configured) return { ok: false, error: `email provider not configured (${missing})` };
    if (!list.length) return { ok: false, error: "no recipient" };
    try {
      const res = name === "mailgun"
        ? await fetch(`https://${mg.region === "eu" ? "api.eu.mailgun.net" : "api.mailgun.net"}/v3/${encodeURIComponent(mg.domain)}/messages`, {
          method: "POST",
          headers: { authorization: `Basic ${Buffer.from(`api:${mg.apiKey}`).toString("base64")}` },
          body: mailgunBody([["from", from], ...list.map((t) => ["to", t]), ["subject", subject], ["text", text], ...(replyTo ? [["h:Reply-To", replyTo]] : [])], attachments),
          signal: AbortSignal.timeout(15000),
        })
        : await fetch("https://api.resend.com/emails", {
          method: "POST", headers: { authorization: `Bearer ${mail.resendApiKey}`, "content-type": "application/json" },
          body: JSON.stringify({ from, to: list, subject, text, ...(replyTo ? { reply_to: replyTo } : {}),
            ...(attachments.length ? { attachments: attachments.map((a) => ({ filename: a.filename, content: Buffer.from(a.content).toString("base64") })) } : {}) }),
          signal: AbortSignal.timeout(15000),
        });
      if (res.ok) return { ok: true };
      const detail = await res.text().catch(() => "");
      return { ok: false, error: `${name} send failed: ${res.status} ${detail.slice(0, 200)}`.trim() };
    } catch (e) {
      return { ok: false, error: `${name} send failed: ${e.message}` };
    }
  }
  return { name, configured, missing, send };
}

// Mailgun takes files only as multipart form data; plain messages stay URL-encoded.
function mailgunBody(fields, attachments) {
  if (!attachments.length) return new URLSearchParams(fields);
  const form = new FormData();
  for (const [k, v] of fields) form.append(k, v);
  for (const a of attachments) form.append("attachment", new Blob([a.content]), a.filename);
  return form;
}
