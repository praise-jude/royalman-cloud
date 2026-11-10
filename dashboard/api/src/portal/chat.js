// Customer side of the support chat (Help button in My account). Always scoped to req.customer.id.
import { z } from "zod";

export default async function chatRoutes(app, { ctx }) {
  const { cfg, limiter, supportChat, supportAi } = ctx;
  const message = z.object({ body: z.string().trim().min(1, "type a message").max(supportChat.MAX_BODY) });

  const slowDown = async (req, reply, perMin) => {
    const r = await limiter.take(`chat:${req.customer.id}`, cfg.env === "test" ? perMin * 100 : perMin);
    if (!r.ok) { reply.code(429).header("retry-after", String(r.retryAfterSec)).send({ error: "you're sending messages quickly — wait a moment" }); return true; }
    return false;
  };
  const view = async (conv, after) => ({
    assistant: !!supportAi?.configured,
    conversation: conv ? { id: conv.id, status: conv.status } : null,
    messages: conv ? await supportChat.messages(conv.id, after) : [],
  });

  app.get("/api/account/chat", { config: { customer: true } }, async (req) =>
    view(await supportChat.current(req.customer.id), req.query.after));

  app.post("/api/account/chat/messages", { config: { customer: true } }, async (req, reply) => {
    if (await slowDown(req, reply, 12)) return;
    const b = message.parse(req.body ?? {});
    const conv = await supportChat.customerSend(req.customer, b.body);
    return view(await supportChat.current(req.customer.id) ?? conv, req.query.after);
  });

  app.post("/api/account/chat/human", { config: { customer: true } }, async (req, reply) => {
    if (await slowDown(req, reply, 12)) return;
    const conv = await supportChat.customerAskHuman(req.customer);
    return view(await supportChat.current(req.customer.id) ?? conv, req.query.after);
  });

  app.post("/api/account/chat/close", { config: { customer: true } }, async (req) => {
    const conv = await supportChat.current(req.customer.id);
    if (conv) await supportChat.close(conv.id);
    return { ok: true };
  });
}
