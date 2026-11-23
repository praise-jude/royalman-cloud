// Customer side of the support chat (Help button in My account). Always scoped to req.customer.id.
import { z } from "zod";
import { sha256 } from "../lib/crypto.js";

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

  // ---------- website visitors (chat bubble on every public page) ----------
  // The browser keeps a random token (X-Chat-Token); we only store its sha256. Limits per token and per IP keep
  // the AI bill bounded: a visitor gets ~15 assistant answers an hour, then a person takes over.
  const visitorKey = (req, reply) => {
    const t = String(req.headers["x-chat-token"] || "");
    if (!/^[A-Za-z0-9_-]{32,80}$/.test(t)) { reply.code(400).send({ error: "missing chat token" }); return null; }
    return sha256(t);
  };
  const visitorLimit = async (req, reply, key, perMin) => {
    for (const k of [`vchat:${key}`, `vchat-ip:${req.ip}`]) {
      const r = await limiter.take(k, cfg.env === "test" ? perMin * 100 : perMin);
      if (!r.ok) { reply.code(429).header("retry-after", String(r.retryAfterSec)).send({ error: "you're sending messages quickly — wait a moment" }); return false; }
    }
    return true;
  };
  const visitorView = async (key, after) => {
    const conv = await supportChat.visitorCurrent(key);
    return view(conv, after);
  };

  app.get("/api/public/chat", { config: { public: true } }, async (req, reply) => {
    const key = visitorKey(req, reply); if (!key) return;
    return visitorView(key, req.query.after);
  });

  app.post("/api/public/chat/messages", { config: { public: true } }, async (req, reply) => {
    const key = visitorKey(req, reply); if (!key) return;
    if (!(await visitorLimit(req, reply, key, 8))) return;
    const b = message.extend({ page: z.string().max(200).optional() }).parse(req.body ?? {});
    await supportChat.visitorSend({ visitorKey: key, page: b.page }, b.body);
    return visitorView(key, req.query.after);
  });

  app.post("/api/public/chat/human", { config: { public: true } }, async (req, reply) => {
    const key = visitorKey(req, reply); if (!key) return;
    if (!(await visitorLimit(req, reply, key, 4))) return;
    const b = z.object({ name: z.string().trim().min(2, "tell us your name").max(80), contact: z.string().trim().min(5, "add your WhatsApp number or email").max(120) }).parse(req.body ?? {});
    const looksOk = /^\+?[\d\s()-]{7,20}$/.test(b.contact) || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.contact);
    if (!looksOk) return reply.code(400).send({ error: "add a WhatsApp/phone number or an email address we can reply to" });
    await supportChat.visitorAskHuman({ visitorKey: key, name: b.name, contact: b.contact });
    return visitorView(key, req.query.after);
  });

  app.post("/api/public/chat/close", { config: { public: true } }, async (req, reply) => {
    const key = visitorKey(req, reply); if (!key) return;
    const conv = await supportChat.visitorCurrent(key);
    if (conv) await supportChat.close(conv.id);
    return { ok: true };
  });
}
