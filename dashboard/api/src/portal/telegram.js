// Telegram (lib/telegram-bot.js): link it from Account → Settings; Telegram's webhook brings the customer's messages here.
import { z } from "zod";
import { newLinkCode } from "../lib/whatsapp.js";

export default async function telegramRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const tg = ctx.telegramBot;
  const view = async (customerId) => {
    const { rows: [l] } = await db.query("SELECT * FROM customer_telegram WHERE customer_id = $1", [customerId]);
    const bot = tg?.configured ? await tg.username() : null;
    return { available: Boolean(bot), linked: Boolean(l?.chat_id), username: l?.username ?? null, alerts: l?.alerts ?? true, linkedAt: l?.linked_at ?? null,
      bot: bot ? `@${bot}` : null, chatUrl: bot ? `https://t.me/${bot}` : null };
  };
  app.get("/api/account/telegram", { config: { customer: true } }, async (req) => view(req.customer.id));
  app.post("/api/account/telegram/link", { config: { customer: true } }, async (req, reply) => {
    const r = await limiter.take(`tglink:${req.customer.id}`, cfg.env === "test" ? 100 : 10);
    if (!r.ok) return reply.code(429).send({ error: "too many tries — wait a little" });
    const bot = tg?.configured ? await tg.username() : null;
    if (!bot) return reply.code(503).send({ error: "Telegram isn't available yet" });
    let code;
    for (let i = 0; i < 5; i++) {
      code = newLinkCode();
      try {
        await db.query(`INSERT INTO customer_telegram (customer_id, link_code, link_expires_at) VALUES ($1,$2, now() + interval '30 minutes')
          ON CONFLICT (customer_id) DO UPDATE SET link_code = EXCLUDED.link_code, link_expires_at = EXCLUDED.link_expires_at`, [req.customer.id, code]);
        break;
      } catch (e) { if (!/unique|duplicate/i.test(e.message) || i === 4) throw e; }
    }
    return { ...(await view(req.customer.id)), code, url: `https://t.me/${bot}?start=${code}` };
  });
  app.put("/api/account/telegram", { config: { customer: true } }, async (req) => {
    const { alerts } = z.object({ alerts: z.boolean() }).parse(req.body);
    await db.query("UPDATE customer_telegram SET alerts = $2 WHERE customer_id = $1", [req.customer.id, alerts]);
    return view(req.customer.id);
  });
  app.delete("/api/account/telegram", { config: { customer: true } }, async (req) => {
    await db.query("DELETE FROM customer_telegram WHERE customer_id = $1", [req.customer.id]);
    return view(req.customer.id);
  });

  // Telegram → us, with the secret header set when the webhook was registered.
  app.post("/api/hooks/telegram", { config: { public: true } }, async (req, reply) => {
    if (!tg?.configured) return reply.code(503).send({ error: "not configured" });
    if (!tg.verifySecret(req.headers["x-telegram-bot-api-secret-token"])) return reply.code(401).send({ error: "bad secret" });
    const u = req.body ?? {};
    if (!u.message || u.update_id == null) return { ok: true };
    // Each update once (Telegram retries until it gets a 200).
    const { rows } = await db.query("INSERT INTO payment_webhook_events (provider, event_id, event, reference) VALUES ('telegram',$1,'message',$2) ON CONFLICT DO NOTHING RETURNING id", [String(u.update_id), String(u.message.chat?.id ?? "")]);
    if (rows.length) await tg.handle(u.message, { portalUrl: cfg.portalUrl || "", actions: ctx.whatsappActions }).catch((e) => req.log.warn({ err: e.message }, "Telegram message not handled"));
    return { ok: true };
  });
}
