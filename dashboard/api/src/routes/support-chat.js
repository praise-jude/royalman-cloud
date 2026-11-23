// Live chat in the admin dashboard: every customer chat with the assistant, the ones waiting for a person first.
import { z } from "zod";

export default async function supportChatRoutes(app, { ctx }) {
  const { db, supportChat, supportAi } = ctx;
  const notFound = (reply) => reply.code(404).send({ error: "chat not found" });

  app.get("/api/support/chats", { config: { perm: "read" } }, async (req) => {
    const closed = req.query.status === "closed";
    const { rows } = await db.query(
      `SELECT c.id, c.status, c.handover_reason, c.staff_name, c.created_at, c.updated_at,
         COALESCE(cu.name, c.visitor_name, 'Website visitor') AS customer_name, COALESCE(cu.email, c.visitor_contact, 'not signed in') AS customer_email, (c.customer_id IS NULL) AS visitor,
         (SELECT body FROM chat_messages m WHERE m.conversation_id = c.id AND m.role <> 'system' ORDER BY id DESC LIMIT 1) AS last_message,
         (SELECT role FROM chat_messages m WHERE m.conversation_id = c.id AND m.role <> 'system' ORDER BY id DESC LIMIT 1) AS last_role
       FROM chat_conversations c LEFT JOIN customers cu ON cu.id = c.customer_id
       WHERE ${closed ? "c.status = 'closed'" : "c.status <> 'closed'"}
       ORDER BY (c.status = 'waiting') DESC, c.updated_at DESC LIMIT 100`);
    const { rows: [w] } = await db.query("SELECT count(*)::int AS n FROM chat_conversations WHERE status = 'waiting'");
    return { assistant: { configured: !!supportAi?.configured, model: supportAi?.model ?? null }, waiting: w.n, chats: rows };
  });

  app.get("/api/support/chats/:id", { config: { perm: "read" } }, async (req, reply) => {
    const { rows: [c] } = await db.query(
      `SELECT c.*, COALESCE(cu.name, c.visitor_name, 'Website visitor') AS customer_name, COALESCE(cu.email, c.visitor_contact) AS customer_email,
         COALESCE(cu.phone, CASE WHEN c.visitor_contact ~ '^[+0-9 ()-]+$' THEN c.visitor_contact END) AS customer_phone, (c.customer_id IS NULL) AS visitor
       FROM chat_conversations c LEFT JOIN customers cu ON cu.id = c.customer_id WHERE c.id = $1`, [req.params.id]).catch(() => ({ rows: [] }));
    if (!c) return notFound(reply);
    return { conversation: c, messages: await supportChat.messages(c.id, req.query.after) };
  });

  app.post("/api/support/chats/:id/reply", { config: { perm: "support.reply" } }, async (req, reply) => {
    const b = z.object({ body: z.string().trim().min(1).max(supportChat.MAX_BODY) }).parse(req.body ?? {});
    const m = await supportChat.staffReply(req.params.id, req.user.name, b.body).catch(() => null);
    if (!m) return reply.code(409).send({ error: "this chat is closed" });
    return m;
  });

  app.post("/api/support/chats/:id/hand-back", { config: { perm: "support.reply" } }, async (req, reply) => {
    if (!supportAi?.configured) return reply.code(409).send({ error: "the assistant is off — add GROQ_API_KEY on the server first" });
    if (!(await supportChat.handBack(req.params.id, req.user.name).catch(() => false))) return reply.code(409).send({ error: "only a chat with the team can be handed back" });
    return { ok: true };
  });

  app.post("/api/support/chats/:id/close", { config: { perm: "support.reply" } }, async (req, reply) => {
    if (!(await supportChat.close(req.params.id, req.user.name).catch(() => false))) return notFound(reply);
    return { ok: true };
  });
}
