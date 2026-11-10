// Live support chat shared by the portal (customer side) and the admin dashboard (Live chat). A conversation starts
// with the AI assistant (status "ai"); the customer or the assistant can hand it to the team ("waiting"), and once a
// team member replies it is "human" until they hand it back to the assistant or close it.
const QUIET_MS = 10 * 60_000; // at most one "customer is still writing" alert per chat every 10 minutes
const MAX_BODY = 2000;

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

  async function handOver(conv, customer, reason) {
    await db.query("UPDATE chat_conversations SET status = 'waiting', handover_reason = $2, updated_at = now() WHERE id = $1 AND status IN ('ai', 'waiting')", [conv.id, reason]);
    conv.status = "waiting";
    await telegram(`💬 ${customer.name} (${customer.email}) needs a person in Live chat.\n${reason}${link()}`);
  }

  async function aiAnsweredLastHour(customerId) {
    const { rows: [r] } = await db.query(
      `SELECT count(*)::int AS n FROM chat_messages m JOIN chat_conversations c ON c.id = m.conversation_id
       WHERE c.customer_id = $1 AND m.role = 'ai' AND m.created_at > now() - interval '1 hour'`, [customerId]);
    return r.n;
  }

  return {
    MAX_BODY,
    async current(customerId) {
      const { rows: [c] } = await db.query("SELECT id, status, created_at, updated_at FROM chat_conversations WHERE customer_id = $1 AND status <> 'closed' ORDER BY created_at DESC LIMIT 1", [customerId]);
      return c ?? null;
    },
    async messages(conversationId, after = 0) {
      return (await db.query("SELECT id, role, body, author, created_at FROM chat_messages WHERE conversation_id = $1 AND id > $2 ORDER BY id", [conversationId, Number(after) || 0])).rows;
    },

    // A customer message; the assistant answers while the chat is with it. Returns the conversation.
    async customerSend(customer, body) {
      let conv = await this.current(customer.id);
      if (!conv) {
        ({ rows: [conv] } = await db.query("INSERT INTO chat_conversations (customer_id) VALUES ($1) RETURNING id, status, created_at, updated_at", [customer.id]));
      }
      await addMessage(conv.id, "customer", body);

      if (conv.status !== "ai") {
        if (Date.now() - (lastPing.get(conv.id) ?? 0) > QUIET_MS) {
          lastPing.set(conv.id, Date.now());
          await telegram(`💬 ${customer.name}: ${body.slice(0, 300)}${link()}`);
        }
        return conv;
      }
      if (!supportAi?.configured) {
        await addMessage(conv.id, "system", "Our team has been notified and will reply here shortly. For anything urgent, WhatsApp +234 803 630 5562.");
        await handOver(conv, customer, "customer started a chat (assistant is off)");
        return conv;
      }
      if (busy.has(conv.id)) return conv; // the answer in progress will be followed by this one on the next message
      if (await aiAnsweredLastHour(customer.id) >= (cfg.supportAi?.perHour ?? 30)) {
        await addMessage(conv.id, "system", "You've sent a lot of messages — a person from our team will continue this chat.");
        await handOver(conv, customer, "assistant hourly limit reached");
        return conv;
      }
      busy.add(conv.id);
      try {
        const history = (await db.query("SELECT role, body, author FROM chat_messages WHERE conversation_id = $1 ORDER BY id", [conv.id])).rows;
        const r = await supportAi.reply(customer.id, history);
        // A team member may have taken over while the assistant was thinking; then the assistant stays quiet.
        const { rows: [now] } = await db.query("SELECT status FROM chat_conversations WHERE id = $1", [conv.id]);
        if (now?.status !== "ai") return { ...conv, status: now?.status ?? conv.status };
        if (r.text) await addMessage(conv.id, "ai", r.text, "Assistant");
        if (r.handover) await handOver(conv, customer, r.handover);
      } finally {
        busy.delete(conv.id);
      }
      return conv;
    },

    async customerAskHuman(customer) {
      const conv = await this.current(customer.id)
        ?? (await db.query("INSERT INTO chat_conversations (customer_id) VALUES ($1) RETURNING id, status, created_at, updated_at", [customer.id])).rows[0];
      if (conv.status === "ai") {
        await addMessage(conv.id, "system", "A person from our team will reply here shortly. For anything urgent, WhatsApp +234 803 630 5562.");
        await handOver(conv, customer, "customer asked for a person");
      }
      return conv;
    },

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
