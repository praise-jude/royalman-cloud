// Transactional email. Notifications are stored first (deduplicated), then delivered; failures stay visible.
// Provider: Resend HTTP API when RESEND_API_KEY is set. Without it, mail is recorded but not sent.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// HTML twin of the plain-text mail, with the Royalman Cloud logo on top. The logo is loaded from the portal,
// so it only shows where PORTAL_URL is a public address (the plain-text part is always sent too).
function htmlBody(body, portalUrl) {
  const base = String(portalUrl || "").replace(/\/+$/, "");
  const logo = /^https:\/\//.test(base) ? `<img src="${esc(base)}/logo-icon.png" width="40" height="40" alt="" style="vertical-align:middle;margin-right:10px">` : "";
  return `<div style="font:15px/1.5 -apple-system,Segoe UI,Arial,sans-serif;color:#1b1f24;max-width:560px">`
    + `<div style="padding-bottom:14px;margin-bottom:16px;border-bottom:2px solid #E9B949;font-weight:800;font-size:18px;color:#0A2A8C">${logo}Royalman Cloud</div>`
    + `<div style="white-space:pre-wrap">${esc(body)}</div>`
    + `<p style="margin-top:24px;color:#68707a;font-size:13px">— Royalman Cloud${base ? `<br><a href="${esc(base)}" style="color:#68707a">${esc(base)}</a>` : ""}</p></div>`;
}

export function createMailer(cfg, db) {
  return {
    configured: !!cfg.mail.resendApiKey,
    async deliver(notificationId) {
      const { rows: [n] } = await db.query("SELECT n.*, c.email FROM notifications n LEFT JOIN customers c ON c.id = n.customer_id WHERE n.id = $1 AND n.sent_at IS NULL", [notificationId]);
      if (!n) return;
      const to = n.email || cfg.mail.staffAddress;
      if (!cfg.mail.resendApiKey || !to) {
        await db.query("UPDATE notifications SET error = $2 WHERE id = $1", [n.id, cfg.mail.resendApiKey ? "no recipient" : "email provider not configured (RESEND_API_KEY)"]);
        return;
      }
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST", headers: { authorization: `Bearer ${cfg.mail.resendApiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ from: cfg.mail.from, to, subject: n.subject, text: `${n.body}\n\n— Royalman Cloud\n${cfg.portalUrl || ""}`, html: htmlBody(n.body, cfg.portalUrl) }),
        signal: AbortSignal.timeout(10000),
      }).catch((e) => ({ ok: false, statusText: e.message }));
      if (res.ok) await db.query("UPDATE notifications SET sent_at = now(), error = NULL WHERE id = $1", [n.id]);
      else await db.query("UPDATE notifications SET error = $2 WHERE id = $1", [n.id, `send failed: ${res.status ?? ""} ${res.statusText ?? ""}`]);
    },
  };
}
