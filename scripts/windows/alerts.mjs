// Owner alerts from the Windows scripts (supervisor, deploy): Telegram and/or email, whichever is set up in
// dashboard/api/.env.production — TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID, and/or RESEND_API_KEY + STAFF_EMAIL (+ MAIL_FROM).
// Every alert is also written to dashboard/api/.logs/alerts.log, so nothing is lost while no channel is set up.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const logs = path.join(root, "dashboard", "api", ".logs");
const envFile = path.join(root, "dashboard", "api", ".env.production");

export const readEnvFile = (file) => Object.fromEntries(fs.readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].trim()]));
const settings = () => (fs.existsSync(envFile) ? readEnvFile(envFile) : {});
// Email alerts go through Mailgun (MAILGUN_API_KEY + MAILGUN_DOMAIN) or Resend (RESEND_API_KEY), like dashboard/api.
const mailReady = (env) => !!((env.RESEND_API_KEY || (env.MAILGUN_API_KEY && env.MAILGUN_DOMAIN)) && env.STAFF_EMAIL);

export function alertChannels() {
  const env = settings();
  return [env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID && "telegram", mailReady(env) && "email"].filter(Boolean);
}

export async function sendAlert(subject, body = "") {
  const env = settings();
  const record = (line) => { fs.mkdirSync(logs, { recursive: true }); fs.appendFileSync(path.join(logs, "alerts.log"), `${new Date().toISOString()} ${line}\n`); };
  record(`${subject}${body ? ` | ${body.replace(/\s+/g, " ")}` : ""}`);
  const text = `${subject}${body ? `\n${body}` : ""}\n— ${os.hostname()}`;
  const sends = [];
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    sends.push(["telegram", fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(10000),
    })]);
  }
  if (mailReady(env)) {
    const useMailgun = env.MAIL_PROVIDER === "mailgun" || (env.MAIL_PROVIDER !== "resend" && env.MAILGUN_API_KEY && env.MAILGUN_DOMAIN);
    sends.push(["email", useMailgun
      ? fetch(`https://${env.MAILGUN_REGION === "eu" ? "api.eu.mailgun.net" : "api.mailgun.net"}/v3/${encodeURIComponent(env.MAILGUN_DOMAIN)}/messages`, {
        method: "POST", headers: { authorization: `Basic ${Buffer.from(`api:${env.MAILGUN_API_KEY}`).toString("base64")}` },
        body: new URLSearchParams({ from: env.MAIL_FROM, to: env.STAFF_EMAIL, subject: `[Royalman Cloud] ${subject}`, text }),
        signal: AbortSignal.timeout(10000),
      })
      : fetch("https://api.resend.com/emails", {
        method: "POST", headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
        body: JSON.stringify({ from: env.MAIL_FROM, to: env.STAFF_EMAIL, subject: `[Royalman Cloud] ${subject}`, text }),
        signal: AbortSignal.timeout(10000),
      })]);
  }
  let sent = 0;
  for (const [channel, p] of sends) {
    const res = await p.catch((e) => ({ ok: false, status: e.message }));
    if (res.ok) sent++;
    else record(`  ${channel} delivery failed: ${res.status}`);
  }
  return { sent, channels: sends.length };
}
