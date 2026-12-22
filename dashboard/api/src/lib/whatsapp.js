// Manage everything from WhatsApp (migration 046) through Meta's WhatsApp Business Cloud API.
//   Linking: the panel shows a one-time code and a wa.me link that opens WhatsApp with "LINK <code>" ready to send to
//            our number. The message proves the customer holds that WhatsApp number — no code is ever sent to them.
//   Alerts:  important messages (site down/back, deploy failed, renewal due, refund, money received…) also go to
//            WhatsApp. Inside 24 hours of the customer's last message we may write freely; after that Meta only allows
//            an approved template (WHATSAPP_TEMPLATE, with {{1}} name and {{2}} the message).
//   Replies: status, renew, restart, clear cache, help — answered at once (always inside the 24-hour window).
// Off until WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN are set.
import crypto from "node:crypto";
import { safeEqual } from "./crypto.js";

const GRAPH = "https://graph.facebook.com/v21.0";
export const WA_KINDS = ["hosting_down", "hosting_up", "hosting_git_failed", "hosting_due", "hosting_paused", "hosting_back", "hosting_sla_credit", "wallet_transfer", "hosting_disk", "hosting_domain", "number_due", "number_renewal", "domain_expiry", "renewal_due", "vps_renewal", "doctor_down", "doctor_up", "doctor_issue", "doctor_repair", "review_feedback", "leadfinder", "booking", "order_waiting"];
const WINDOW_MS = 24 * 3600_000;
export const newLinkCode = () => String(crypto.randomInt(100000, 1000000));
const digits = (s) => String(s ?? "").replace(/\D/g, "");

export function createWhatsApp(cfg, { db, log, sealer = null, fetchImpl = fetch, hostQueue = null, cdn = null, now = () => Date.now() } = {}) {
  // Values saved in Admin → WhatsApp (settings key 'whatsapp', secrets sealed) win over the WHATSAPP_* server settings.
  // Both the admin and the portal process read them again every minute, so a save reaches the portal without a restart.
  let w = { ...(cfg.whatsapp ?? {}) }, configured = false, businessNumber = "";
  const apply = () => { configured = !!(w.token && w.phoneNumberId && w.appSecret && w.verifyToken); businessNumber = digits(w.displayNumber); };
  async function reload() {
    if (!db || !sealer) return;
    const v = (await db.query("SELECT value FROM settings WHERE key = 'whatsapp'")).rows[0]?.value;
    const base = { ...(cfg.whatsapp ?? {}) };
    if (v) {
      w = { ...base, phoneNumberId: v.phoneNumberId || base.phoneNumberId, verifyToken: v.verifyToken || base.verifyToken, displayNumber: v.displayNumber || base.displayNumber,
        template: v.template ?? base.template, templateLang: v.templateLang || base.templateLang,
        token: v.tokenEnc ? await sealer.open(v.tokenEnc) : base.token, appSecret: v.appSecretEnc ? await sealer.open(v.appSecretEnc) : base.appSecret };
    } else w = base;
    apply();
  }
  apply();
  let reloader = null;

  async function post(body) {
    const res = await fetchImpl(`${GRAPH}/${w.phoneNumberId}/messages`, { method: "POST", headers: { authorization: `Bearer ${w.token}`, "content-type": "application/json" }, body: JSON.stringify({ messaging_product: "whatsapp", ...body }), signal: AbortSignal.timeout(20000) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`WhatsApp: ${j.error?.message || res.status}`);
    return j;
  }
  const text = (to, body) => post({ to, type: "text", text: { preview_url: false, body: String(body).slice(0, 4000) } });
  const template = (to, name, message) => post({ to, type: "template", template: { name: w.template, language: { code: w.templateLang || "en" },
    components: [{ type: "body", parameters: [{ type: "text", text: String(name || "there").slice(0, 60) }, { type: "text", text: String(message).replace(/\s*\n+\s*/g, " · ").slice(0, 900) }] }] } });

  // Any approved template, for the WhatsApp and OTP APIs sold to customers (portal/devapi.js). `buttonParam` fills a
  // URL/copy-code button (Meta's authentication templates need the code there too). Returns Meta's message id.
  async function sendTemplate(to, name, params = [], { lang, buttonParam } = {}) {
    if (!configured) throw new Error("WhatsApp isn't set up yet");
    const components = [{ type: "body", parameters: params.map((p) => ({ type: "text", text: String(p).replace(/\s*\n+\s*/g, " · ").slice(0, 900) })) }];
    if (buttonParam) components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: String(buttonParam) }] });
    const j = await post({ to: digits(to), type: "template", template: { name, language: { code: lang || w.templateLang || "en" }, components } });
    return j.messages?.[0]?.id ?? null;
  }

  // Sends to a linked customer: free text inside the 24-hour window, else the approved template (or not at all).
  async function sendTo(link, name, message) {
    const open = link.last_inbound_at && now() - Date.parse(link.last_inbound_at) < WINDOW_MS;
    if (open) return text(link.wa_id, message);
    if (w.template) return template(link.wa_id, name, message);
    return null; // no template set up: nothing may be sent outside the window
  }

  // Worker: new important messages go to WhatsApp too (once each).
  async function flush() {
    if (!configured) return 0;
    const { rows } = await db.query(`SELECT n.id, n.kind, n.subject, n.body, c.name, l.wa_id, l.last_inbound_at FROM notifications n
      JOIN customer_whatsapp l ON l.customer_id = n.customer_id JOIN customers c ON c.id = n.customer_id
      WHERE n.whatsapp_at IS NULL AND n.kind = ANY($1) AND l.alerts AND l.wa_id IS NOT NULL AND n.created_at > now() - interval '6 hours'
        AND (n.kind NOT LIKE 'doctor%' OR EXISTS (SELECT 1 FROM dev_subscriptions d WHERE d.customer_id = n.customer_id AND d.product_id = 'doctor_pro' AND d.paid_until > now()))
      ORDER BY n.created_at LIMIT 20`, [WA_KINDS]);
    let sent = 0;
    for (const n of rows) {
      await db.query("UPDATE notifications SET whatsapp_at = now() WHERE id = $1", [n.id]); // once, even if sending fails
      try { if (await sendTo(n, n.name, `*${n.subject}*\n\n${n.body}\n\nReply HELP for what I can do.`)) sent++; }
      catch (e) { log?.warn({ err: e.message, notification: n.id }, "WhatsApp alert not sent"); }
    }
    return sent;
  }

  // Meta's webhook: X-Hub-Signature-256 = sha256 HMAC of the raw body with the app secret.
  const verifySignature = (raw, header) => {
    const want = "sha256=" + crypto.createHmac("sha256", w.appSecret || "").update(raw).digest("hex");
    return configured && safeEqual(String(header || ""), want);
  };

  // One incoming message → the reply text (also sent). Unknown numbers are told how to link.
  async function handle(from, body, { portalUrl, actions }) {
    const waId = digits(from), msg = String(body ?? "").trim();
    const word = msg.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
    const link = /^link (\d{6})$/.exec(word);
    if (link) {
      // One WhatsApp number belongs to one account: linking it here unlinks it anywhere else.
      await db.query("UPDATE customer_whatsapp SET wa_id = NULL WHERE wa_id = $1 AND customer_id <> COALESCE((SELECT customer_id FROM customer_whatsapp WHERE link_code = $2 AND link_expires_at > now()), customer_id)", [waId, link[1]]);
      const { rows: [l] } = await db.query(`UPDATE customer_whatsapp SET wa_id = $2, linked_at = now(), last_inbound_at = now(), link_code = NULL, link_expires_at = NULL
        WHERE link_code = $1 AND link_expires_at > now() RETURNING customer_id`, [link[1], waId]);
      return reply(waId, l ? "✅ Your WhatsApp is linked to your Royalman Cloud account. You'll get important alerts here.\n\n" + HELP : "That code isn't valid any more. Press *Link WhatsApp* in your account settings for a new one.");
    }
    const { rows: [me] } = await db.query("SELECT l.customer_id, c.name, c.email FROM customer_whatsapp l JOIN customers c ON c.id = l.customer_id WHERE l.wa_id = $1", [waId]);
    if (!me) return reply(waId, `Hello! This is Royalman Cloud. To manage your account here, open ${portalUrl}/account/settings and press *Link WhatsApp*.`);
    await db.query("UPDATE customer_whatsapp SET last_inbound_at = now() WHERE customer_id = $1", [me.customer_id]);
    if (/^(stop|unsubscribe)$/.test(word)) { await db.query("UPDATE customer_whatsapp SET alerts = false WHERE customer_id = $1", [me.customer_id]); return reply(waId, "OK — no more alerts on WhatsApp. Reply START to turn them back on."); }
    if (word === "start") { await db.query("UPDATE customer_whatsapp SET alerts = true WHERE customer_id = $1", [me.customer_id]); return reply(waId, "Alerts are back on. ✅"); }
    if (word === "status") return reply(waId, await actions.status(me));
    if (/^renew/.test(word)) return reply(waId, await actions.renew(me));
    if (/^restart/.test(word)) return reply(waId, await actions.restart(me));
    if (/^(clear )?cache|^clear/.test(word)) return reply(waId, await actions.clearCache(me));
    return reply(waId, `Hi ${me.name?.split(" ")[0] || "there"} 👋\n\n${HELP}`);
  }
  async function reply(waId, message) { if (configured) await text(waId, message).catch((e) => log?.warn({ err: e.message }, "WhatsApp reply not sent")); return message; }
  let timer = null;
  if (db && sealer) {
    reload().catch((e) => log?.warn({ err: e.message }, "WhatsApp settings not read"));
    reloader = setInterval(() => reload().catch(() => {}), 60_000); reloader.unref?.();
  }
  return { get configured() { return configured; }, get businessNumber() { return businessNumber; }, get verifyToken() { return w.verifyToken; }, reload,
    flush, verifySignature, handle, sendTo, sendTemplate,
    start(ms = 20_000) { if (timer) return; timer = setInterval(() => flush().catch((e) => log?.warn({ err: e.message }, "WhatsApp alerts failed")), ms); timer.unref?.(); },
    stop() { clearInterval(timer); clearInterval(reloader); } };
}

export const HELP = "Reply with:\n• *STATUS* — your websites, wallet and what's due\n• *RENEW* — pay what's due\n• *RESTART* — restart your websites' apps and PHP\n• *CLEAR CACHE* — show visitors your newest version now\n• *STOP* — no more alerts";

// What the commands do, with the real services (kept apart so the module above stays testable).
export function whatsappActions({ db, cfg, hostQueue, cdn }) {
  const ngn = (k) => `₦${(Number(k) / 100).toLocaleString("en-NG")}`;
  const day = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const portal = cfg.portalUrl || "";
  return {
    async status(me) {
      const { rows: svcs } = await db.query("SELECT s.id, s.account, s.status, s.paid_until FROM hosting_services s WHERE s.customer_id = $1 AND s.status IN ('active','suspended') ORDER BY s.created_at", [me.customer_id]);
      const lines = [];
      for (const s of svcs) {
        const { rows: sites } = await db.query("SELECT domain, up_fails, cdn FROM hosting_sites WHERE service_id = $1 AND status = 'active' ORDER BY temporary DESC", [s.id]);
        lines.push(`🌐 Hosting ${s.account}: ${s.status === "active" ? "active" : "paused"} · paid until ${s.paid_until ? day(s.paid_until) : "—"}`);
        for (const x of sites) lines.push(`   ${x.up_fails >= 2 ? "🔴" : "🟢"} ${x.domain}${x.cdn ? " · CDN on" : ""}`);
      }
      const { rows: doms } = await db.query("SELECT name, expires_at FROM domains WHERE customer_id = $1 AND status = 'active' AND expires_at IS NOT NULL ORDER BY expires_at LIMIT 5", [me.customer_id]).catch(() => ({ rows: [] }));
      for (const d of doms) lines.push(`🔗 ${d.name} · renews ${day(d.expires_at)}`);
      const { rows: [w] } = await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [me.customer_id]);
      lines.push(`💰 Wallet: ${ngn(w?.balance ?? 0)}`);
      return `${lines.join("\n")}\n\nEverything: ${portal}/account`;
    },
    async renew(me) {
      const { rows: due } = await db.query("SELECT account, paid_until FROM hosting_services WHERE customer_id = $1 AND status IN ('active','suspended') AND paid_until < now() + interval '30 days' ORDER BY paid_until", [me.customer_id]);
      const { rows: inv } = await db.query("SELECT count(*)::int AS n FROM invoices i JOIN orders o ON o.id = i.order_id WHERE o.customer_id = $1 AND i.status <> 'paid'", [me.customer_id]).catch(() => ({ rows: [{ n: 0 }] }));
      if (!due.length && !inv[0].n) return "Nothing is due right now. ✅";
      return [...due.map((d) => `• Hosting ${d.account} — ends ${day(d.paid_until)}`), inv[0].n ? `• ${inv[0].n} unpaid invoice${inv[0].n > 1 ? "s" : ""}` : null].filter(Boolean).join("\n")
        + `\n\nRenew in one tap (card, bank transfer or your wallet): ${portal}/account/hosting`;
    },
    async restart(me) {
      const { rows } = await db.query("SELECT account FROM hosting_services WHERE customer_id = $1 AND status = 'active' AND account IS NOT NULL", [me.customer_id]);
      if (!rows.length || !hostQueue?.enabled) return "You have no active hosting to restart.";
      const done = [];
      for (const r of rows) { const out = await hostQueue.run({ action: "restart_apps", user: r.account }).catch((e) => ({ error: e.message })); done.push(out.error ? `• ${r.account}: couldn't restart (${out.error})` : `• ${r.account}: restarted ${out.restarted.join(", ")}`); }
      return `🔄 Done:\n${done.join("\n")}`;
    },
    async clearCache(me) {
      const { rows } = await db.query("SELECT h.domain FROM hosting_sites h JOIN hosting_services s ON s.id = h.service_id WHERE s.customer_id = $1 AND s.status = 'active' AND h.cdn", [me.customer_id]);
      if (!rows.length) return "None of your websites uses the global CDN, so there's nothing to clear.";
      if (!cdn?.configured) return "The CDN isn't available right now — try again later.";
      await cdn.purge(rows.map((r) => r.domain));
      await db.query("UPDATE hosting_sites SET cdn_purged_at = now() WHERE domain = ANY($1)", [rows.map((r) => r.domain)]);
      return `🧹 Cache cleared for ${rows.map((r) => r.domain).join(", ")}. Visitors get your newest version now.`;
    },
  };
}
