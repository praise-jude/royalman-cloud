// Live support chat shared by the portal (signed-in customers in My account, and website visitors through the chat
// bubble) and the admin dashboard (Live chat). A conversation starts with the AI assistant (status "ai"); the
// customer/visitor or the assistant can hand it to the team ("waiting"), and once a team member replies it is
// "human" until they hand it back to the assistant or close it.
// A "who" is either { customer } (signed in) or { visitorKey, name, contact } (sha256 of the browser's chat token).
const QUIET_MS = 10 * 60_000; // at most one "customer is still writing" alert per chat every 10 minutes
const MAX_BODY = 2000;
const WHATSAPP = "+234 803 630 5562";

export function createSupportChat({ db, cfg, supportAi, log }) {
  const busy = new Set(); // conversations the assistant is answering right now
  const lastPing = new Map();

  async function telegram(text) {
    const t = cfg.telegram;
    if (!t?.token || !t.chatId) return;
    await fetch(`https://api.telegram.org/bot${t.token}/sendMessage`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: t.chatId, text }), signal: AbortSignal.timeout(15000),
    }).catch((e) => log?.warn({ err: e.message }, "chat alert failed"));
  }
  const link = () => (cfg.dashboardUrl ? `\n${cfg.dashboardUrl.replace(/\/$/, "")}/live-chat` : "");

  const addMessage = async (conversationId, role, body, author = null) => {
    const { rows: [m] } = await db.query("INSERT INTO chat_messages (conversation_id, role, body, author) VALUES ($1,$2,$3,$4) RETURNING id, role, body, author, created_at",
      [conversationId, role, body, author]);
    await db.query("UPDATE chat_conversations SET updated_at = now() WHERE id = $1", [conversationId]);
    return m;
  };

  const label = (who) => who.customer ? `${who.customer.name} (${who.customer.email})` : `Website visitor${who.name ? ` ${who.name}` : ""}${who.contact ? ` (${who.contact})` : ""}`;

  async function handOver(conv, who, reason) {
    await db.query("UPDATE chat_conversations SET status = 'waiting', handover_reason = $2, updated_at = now() WHERE id = $1 AND status IN ('ai', 'waiting')", [conv.id, reason]);
    conv.status = "waiting";
    await telegram(`💬 ${label(who)} needs a person in Live chat.\n${reason}${link()}`);
  }

  async function aiAnsweredLastHour(who) {
    const { rows: [r] } = await db.query(
      `SELECT count(*)::int AS n FROM chat_messages m JOIN chat_conversations c ON c.id = m.conversation_id
       WHERE ${who.customer ? "c.customer_id = $1" : "c.visitor_key = $1"} AND m.role = 'ai' AND m.created_at > now() - interval '1 hour'`, [who.customer ? who.customer.id : who.visitorKey]);
    return r.n;
  }

  async function currentFor(who) {
    const { rows: [c] } = await db.query(
      `SELECT id, status, created_at, updated_at FROM chat_conversations WHERE ${who.customer ? "customer_id = $1" : "visitor_key = $1 AND customer_id IS NULL"} AND status <> 'closed' ORDER BY created_at DESC LIMIT 1`,
      [who.customer ? who.customer.id : who.visitorKey]);
    return c ?? null;
  }
  async function openFor(who) {
    return (await currentFor(who)) ?? (await db.query(
      "INSERT INTO chat_conversations (customer_id, visitor_key, visitor_name, visitor_contact, visitor_page) VALUES ($1,$2,$3,$4,$5) RETURNING id, status, created_at, updated_at",
      [who.customer?.id ?? null, who.customer ? null : who.visitorKey, who.name ?? null, who.contact ?? null, who.page ?? null])).rows[0];
  }

  // A message from the customer/visitor; the assistant answers while the chat is with it. Returns the conversation.
  async function send(who, body) {
    const conv = await openFor(who);
    await addMessage(conv.id, "customer", body);
    if (conv.status !== "ai") {
      if (Date.now() - (lastPing.get(conv.id) ?? 0) > QUIET_MS) {
        lastPing.set(conv.id, Date.now());
        await telegram(`💬 ${who.customer ? who.customer.name : label(who)}: ${body.slice(0, 300)}${link()}`);
      }
      return conv;
    }
    if (!supportAi?.configured) {
      await addMessage(conv.id, "system", who.customer
        ? `Our team has been notified and will reply here shortly. For anything urgent, WhatsApp ${WHATSAPP}.`
        : `Thanks! Our team has been notified. Leave your WhatsApp number or email with "Talk to a person" so we can reply, or WhatsApp us on ${WHATSAPP}.`);
      await handOver(conv, who, `${who.customer ? "customer" : "website visitor"} started a chat (assistant is off)`);
      return conv;
    }
    if (busy.has(conv.id)) return conv; // the answer in progress will be followed by this one on the next message
    if (await aiAnsweredLastHour(who) >= (who.customer ? cfg.supportAi?.perHour ?? 30 : cfg.supportAi?.visitorPerHour ?? 15)) {
      await addMessage(conv.id, "system", "You've sent a lot of messages — a person from our team will continue this chat.");
      await handOver(conv, who, "assistant hourly limit reached");
      return conv;
    }
    busy.add(conv.id);
    try {
      const history = (await db.query("SELECT role, body, author FROM chat_messages WHERE conversation_id = $1 ORDER BY id", [conv.id])).rows;
      const r = await supportAi.reply(who.customer?.id ?? null, history);
      // A team member may have taken over while the assistant was thinking; then the assistant stays quiet.
      const { rows: [now] } = await db.query("SELECT status FROM chat_conversations WHERE id = $1", [conv.id]);
      if (now?.status !== "ai") return { ...conv, status: now?.status ?? conv.status };
      if (r.text) await addMessage(conv.id, "ai", r.text, cfg.supportAi?.name || "Ada from Royalman");
      if (r.handover) await handOver(conv, who, r.handover);
    } finally {
      busy.delete(conv.id);
    }
    return conv;
  }

  async function askHuman(who) {
    const conv = await openFor(who);
    if (!who.customer && (who.name || who.contact)) {
      await db.query("UPDATE chat_conversations SET visitor_name = COALESCE($2, visitor_name), visitor_contact = COALESCE($3, visitor_contact) WHERE id = $1", [conv.id, who.name || null, who.contact || null]);
    }
    if (conv.status === "ai") {
      await addMessage(conv.id, "system", who.customer
        ? `A person from our team will reply here shortly. For anything urgent, WhatsApp ${WHATSAPP}.`
        : `Thanks${who.name ? `, ${who.name}` : ""}! A person from our team will reply here${who.contact ? ` or contact you on ${who.contact}` : ""}. For anything urgent, WhatsApp ${WHATSAPP}.`);
      await handOver(conv, who, `${who.customer ? "customer" : "website visitor"} asked for a person`);
    }
    return conv;
  }

  return {
    MAX_BODY,
    async current(customerId) { return currentFor({ customer: { id: customerId } }); },
    async visitorCurrent(visitorKey) { return currentFor({ visitorKey }); },
    async messages(conversationId, after = 0) {
      return (await db.query("SELECT id, role, body, author, created_at FROM chat_messages WHERE conversation_id = $1 AND id > $2 ORDER BY id", [conversationId, Number(after) || 0])).rows;
    },
    customerSend: (customer, body) => send({ customer }, body),
    customerAskHuman: (customer) => askHuman({ customer }),
    visitorSend: (visitor, body) => send(visitor, body),
    visitorAskHuman: (visitor) => askHuman(visitor),

    async close(conversationId, byStaff = null) {
      const { rowCount } = await db.query("UPDATE chat_conversations SET status = 'closed', closed_at = now(), updated_at = now() WHERE id = $1 AND status <> 'closed'", [conversationId]);
      if (rowCount) await addMessage(conversationId, "system", byStaff ? `${byStaff} closed this chat. Send a new message any time to start again.` : "Chat closed.");
      return rowCount > 0;
    },

    // Admin side.
    async staffReply(conversationId, staffName, body) {
      const { rowCount } = await db.query("UPDATE chat_conversations SET status = 'human', staff_name = $2, updated_at = now() WHERE id = $1 AND status <> 'closed'", [conversationId, staffName]);
      if (!rowCount) return null;
      return addMessage(conversationId, "staff", body, staffName);
    },
    async handBack(conversationId, staffName) {
      const { rowCount } = await db.query("UPDATE chat_conversations SET status = 'ai', handover_reason = NULL, updated_at = now() WHERE id = $1 AND status IN ('waiting', 'human')", [conversationId]);
      if (rowCount) await addMessage(conversationId, "system", `${staffName} handed the chat back to the assistant.`);
      return rowCount > 0;
    },
  };
}
