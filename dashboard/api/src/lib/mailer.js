// Transactional email. Notifications are stored first (deduplicated), then delivered; failures stay visible.
// Provider: Resend HTTP API when RESEND_API_KEY is set. Without it, mail is recorded but not sent.
export function createMailer(cfg, db) {
  return {
    configured: !!cfg.mail.resendApiKey,
    async deliver(notificationId) {
      const { rows: [n] } = await db.query("SELECT n.*, COALESCE(c.email, s.email) AS email FROM notifications n LEFT JOIN customers c ON c.id = n.customer_id LEFT JOIN subscribers s ON s.id = n.subscriber_id WHERE n.id = $1 AND n.sent_at IS NULL", [notificationId]);
      if (!n) return;
      const to = n.email || (n.subscriber_id ? null : cfg.mail.staffAddress); // a subscriber's mail never falls back to staff
      if (!cfg.mail.resendApiKey || !to) {
        await db.query("UPDATE notifications SET error = $2 WHERE id = $1", [n.id, cfg.mail.resendApiKey ? "no recipient" : "email provider not configured (RESEND_API_KEY)"]);
        return;
      }
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST", headers: { authorization: `Bearer ${cfg.mail.resendApiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ from: cfg.mail.from, to, subject: n.subject, text: `${n.body}\n\n— Royalman Cloud\n${cfg.portalUrl || ""}` }),
        signal: AbortSignal.timeout(10000),
      }).catch((e) => ({ ok: false, statusText: e.message }));
      if (res.ok) await db.query("UPDATE notifications SET sent_at = now(), error = NULL WHERE id = $1", [n.id]);
      else await db.query("UPDATE notifications SET error = $2 WHERE id = $1", [n.id, `send failed: ${res.status ?? ""} ${res.statusText ?? ""}`]);
    },
  };
}
