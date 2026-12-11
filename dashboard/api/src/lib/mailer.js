// Transactional email. Notifications are stored first (deduplicated), then delivered; failures stay visible.
// Provider: Mailgun or Resend, whichever is set up (lib/email-send.js). Without one, mail is recorded but not sent.
import { emailProvider } from "./email-send.js";

export function createMailer(cfg, db) {
  const provider = emailProvider(cfg.mail);
  return {
    configured: provider.configured,
    // A reply that is not a stored notification, e.g. "we got your message" to someone who is not a customer yet.
    sendNow: (m) => provider.send({ replyTo: cfg.mail.contactAddress, ...m }),
    provider: provider.name,
    // attachments: [{ filename, content: Buffer }] — e.g. the PDF receipt. Only sent with this delivery attempt.
    async deliver(notificationId, { attachments } = {}) {
      const { rows: [n] } = await db.query("SELECT n.*, COALESCE(c.email, s.email) AS email FROM notifications n LEFT JOIN customers c ON c.id = n.customer_id LEFT JOIN subscribers s ON s.id = n.subscriber_id WHERE n.id = $1 AND n.sent_at IS NULL", [notificationId]);
      if (!n) return;
      const to = n.email || (n.subscriber_id ? null : cfg.mail.staffAddress); // a subscriber's mail never falls back to staff
      const r = await provider.send({ to, subject: n.subject, replyTo: cfg.mail.contactAddress, text: `${n.body}\n\n— Royalman Cloud\n${cfg.portalUrl || ""}`, attachments });
      if (r.ok) await db.query("UPDATE notifications SET sent_at = now(), error = NULL WHERE id = $1", [n.id]);
      else await db.query("UPDATE notifications SET error = $2 WHERE id = $1", [n.id, r.error]);
    },
  };
}
