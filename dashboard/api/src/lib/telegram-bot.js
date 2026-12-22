// Manage everything from Telegram (migration 060): the same alerts and commands as WhatsApp (lib/whatsapp.js), with
// no Meta approval and no cost per message.
//   Linking: Account → Settings → Link Telegram opens t.me/<bot>?start=<code>; pressing Start sends "/start <code>",
//            which proves the chat belongs to that account.
//   Alerts:  important messages (site down/back, renewals, money received, service updates, SEO reports…).
//   Replies: STATUS, RENEW, RESTART, CLEAR CACHE, STOP/START, HELP (with or without "/").
// Off until TELEGRAM_CUSTOMER_BOT_TOKEN is set (a bot made with @BotFather, separate from the owner's alert bot).
// The webhook registers itself (and re-registers if Telegram loses it), protected by a secret header.
import crypto from "node:crypto";
import { safeEqual } from "./crypto.js";
import { WA_KINDS, HELP as WA_HELP } from "./whatsapp.js";

export const TG_KINDS = [...WA_KINDS, "service_update", "service_renewal", "seo_report", "cart_left"];
export const HELP = WA_HELP.replace("Reply with:", "Send:").replace(/\*([A-Z ]+)\*/g, "/$1").replace("/CLEAR CACHE", "/clearcache").replace(/\/([A-Z]+)/g, (m, w) => `/${w.toLowerCase()}`);
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// WhatsApp-style *bold* → Telegram HTML.
export const toHtml = (s) => esc(s).replace(/\*([^*\n]+)\*/g, "<b>$1</b>");

export function createTelegramBot(cfg, { db, log, fetchImpl = fetch } = {}) {
  const token = cfg.telegramBot?.token || "";
  const configured = Boolean(token);
  const secret = configured ? crypto.createHash("sha256").update(`royalman-tg:${token}`).digest("hex").slice(0, 48) : "";
  const hookUrl = `${String(cfg.portalUrl || "").replace(/\/$/, "")}/api/hooks/telegram`;
  let me = cfg.telegramBot?.username ? { username: cfg.telegramBot.username } : null;

  async function call(method, body) {
    let res;
    try { res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(20000) }); }
    catch (e) { const err = new Error(`Telegram unreachable: ${e.cause?.code || e.message}`); err.network = true; throw err; }
    const j = await res.json().catch(() => ({}));
    if (!j.ok) { const e = new Error(`Telegram: ${j.description || res.status}`); e.code = j.error_code; throw e; }
    return j.result;
  }
  const send = (chatId, text) => call("sendMessage", { chat_id: chatId, text: toHtml(text).slice(0, 4000), parse_mode: "HTML", disable_web_page_preview: true });
  async function username() { if (!me && configured) me = await call("getMe").catch(() => null); return me?.username ?? null; }

  // Points Telegram at our webhook when it isn't already (first start, new token, or Telegram dropped it).
  // Health for the maintenance check: webhook in place, nothing piling up, Telegram's last delivery error.
  const saveStatus = (v) => db?.query("INSERT INTO settings (key, value) VALUES ('telegram_bot_status', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ at: new Date().toISOString(), ...v })]).catch(() => {});
  async function ensureWebhook() {
    if (!configured || !/^https:\/\//.test(hookUrl)) return false;
    let info;
    try { info = await call("getWebhookInfo"); }
    catch (e) { await saveStatus({ ok: false, error: e.message, network: Boolean(e.network), tokenBad: e.code === 401 || e.code === 404 }); throw e; }
    const recentError = info.last_error_date && Date.now() / 1000 - info.last_error_date < 3600 ? info.last_error_message : null;
    await saveStatus({ ok: !recentError && (info.pending_update_count ?? 0) < 50, pending: info.pending_update_count ?? 0, error: recentError, urlOk: info.url === hookUrl });
    if (info.url === hookUrl) return false;
    await call("setWebhook", { url: hookUrl, secret_token: secret, allowed_updates: ["message"], drop_pending_updates: false });
    await call("setMyCommands", { commands: [["status", "Your websites, wallet and what's due"], ["renew", "Pay what's due"], ["restart", "Restart your websites' apps"], ["clearcache", "Show visitors your newest version"], ["stop", "No more alerts"], ["help", "What I can do"]].map(([command, description]) => ({ command, description })) }).catch(() => {});
    log?.info?.({ url: hookUrl }, "Telegram webhook set");
    return true;
  }

  // Worker: new important messages go to Telegram too (once each).
  async function flush() {
    if (!configured) return 0;
    const { rows } = await db.query(`SELECT n.id, n.subject, n.body, l.chat_id, l.customer_id FROM notifications n
      JOIN customer_telegram l ON l.customer_id = n.customer_id
      WHERE n.telegram_at IS NULL AND n.kind = ANY($1) AND l.alerts AND l.chat_id IS NOT NULL AND n.created_at > now() - interval '6 hours'
        AND (n.kind NOT LIKE 'doctor%' OR EXISTS (SELECT 1 FROM dev_subscriptions d WHERE d.customer_id = n.customer_id AND d.product_id = 'doctor_pro' AND d.paid_until > now()))
      ORDER BY n.created_at LIMIT 30`, [TG_KINDS]);
    let sent = 0;
    for (const n of rows) {
      await db.query("UPDATE notifications SET telegram_at = now() WHERE id = $1", [n.id]); // once, even if sending fails
      try { await send(n.chat_id, `*${n.subject}*\n\n${n.body}\n\nSend /help for what I can do.`); sent++; }
      catch (e) {
        // The customer blocked the bot or deleted the chat: stop trying.
        if (e.code === 403 || e.code === 400) await db.query("UPDATE customer_telegram SET chat_id = NULL WHERE customer_id = $1", [n.customer_id]);
        log?.warn?.({ err: e.message, notification: n.id }, "Telegram alert not sent");
      }
    }
    return sent;
  }

  const verifySecret = (header) => configured && safeEqual(String(header || ""), secret);

  // One incoming message → the reply text (also sent).
  async function handle(msg, { portalUrl, actions }) {
    const chatId = msg?.chat?.id;
    if (!chatId || msg.chat.type !== "private") return null;
    const word = String(msg.text ?? "").trim().toLowerCase().replace(/@\w+/g, "").replace(/^\//, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
    const link = /^start (\d{6})$/.exec(word) ?? /^link (\d{6})$/.exec(word);
    if (link) {
      await db.query("UPDATE customer_telegram SET chat_id = NULL WHERE chat_id = $1 AND customer_id <> COALESCE((SELECT customer_id FROM customer_telegram WHERE link_code = $2 AND link_expires_at > now()), customer_id)", [chatId, link[1]]);
      const { rows: [l] } = await db.query(`UPDATE customer_telegram SET chat_id = $2, username = $3, linked_at = now(), link_code = NULL, link_expires_at = NULL
        WHERE link_code = $1 AND link_expires_at > now() RETURNING customer_id`, [link[1], chatId, msg.from?.username ?? null]);
      return reply(chatId, l ? `✅ Telegram is linked to your Royalman Cloud account. You'll get important alerts here.\n\n${HELP}` : `That link has expired. Open ${portalUrl}/account/settings and press *Link Telegram* again.`);
    }
    const { rows: [me] } = await db.query("SELECT l.customer_id, c.name, c.email FROM customer_telegram l JOIN customers c ON c.id = l.customer_id WHERE l.chat_id = $1", [chatId]);
    if (!me) return reply(chatId, `Hello! This is Royalman Cloud 👋\n\nTo get alerts and manage your account here, open ${portalUrl}/account/settings and press *Link Telegram*.\n\nNo account yet? Domains, hosting, websites and more: ${portalUrl}`);
    if (/^(stop|unsubscribe)$/.test(word)) { await db.query("UPDATE customer_telegram SET alerts = false WHERE customer_id = $1", [me.customer_id]); return reply(chatId, "OK — no more alerts on Telegram. Send /start to turn them back on."); }
    if (word === "start") { await db.query("UPDATE customer_telegram SET alerts = true WHERE customer_id = $1", [me.customer_id]); return reply(chatId, `Alerts are on. ✅\n\n${HELP}`); }
    try {
      if (word === "status") return reply(chatId, await actions.status(me));
      if (/^renew/.test(word)) return reply(chatId, await actions.renew(me));
      if (/^restart/.test(word)) return reply(chatId, await actions.restart(me));
      if (/^(clear ?cache|cache|clear)/.test(word)) return reply(chatId, await actions.clearCache(me));
    } catch (e) { log?.warn?.({ err: e.message }, "Telegram command failed"); return reply(chatId, "Sorry, that didn't work just now. Try again in a minute, or open your account on the website."); }
    return reply(chatId, `Hi ${me.name?.split(" ")[0] || "there"} 👋\n\n${HELP}`);
  }
  async function reply(chatId, text) { await send(chatId, text).catch((e) => log?.warn?.({ err: e.message }, "Telegram reply not sent")); return text; }

  let timer = null;
  return { configured, secret, hookUrl, username, ensureWebhook, flush, verifySecret, handle, send,
    start(ms = 20_000) {
      if (!configured) return;
      let n = 0, retry = false;
      const tick = async () => {
        // The webhook is checked at start and then every 10 minutes, so it repairs itself; a failed check is retried
        // on the next tick (the first one right after a restart sometimes can't reach Telegram yet).
        if (n++ % 30 === 0 || retry) {
          retry = await ensureWebhook().then(() => false, (e) => { if (n > 3) log?.warn?.({ err: e.message }, "Telegram webhook check failed"); return n < 60; });
        }
        await flush().catch((e) => log?.warn?.({ err: e.message }, "Telegram alerts failed"));
      };
      tick(); timer = setInterval(tick, ms); timer.unref?.();
    },
    stop() { clearInterval(timer); } };
}
