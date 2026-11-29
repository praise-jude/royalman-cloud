// WhatsApp (lib/whatsapp.js): link it from Account → Settings; Meta's webhook brings the customer's messages here.
import { z } from "zod";
import { newLinkCode } from "../lib/whatsapp.js";

export default async function whatsappRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const wa = ctx.whatsapp;
  const mask = (n) => (n ? `+${n.slice(0, 3)} ••• ${n.slice(-4)}` : null);
  const view = async (customerId) => {
    const { rows: [l] } = await db.query("SELECT * FROM customer_whatsapp WHERE customer_id = $1", [customerId]);
    return { available: !!wa?.configured && !!wa.businessNumber, linked: !!l?.wa_id, number: mask(l?.wa_id), alerts: l?.alerts ?? true, linkedAt: l?.linked_at ?? null,
      business: wa?.businessNumber ? `+${wa.businessNumber}` : null, chatUrl: wa?.businessNumber ? `https://wa.me/${wa.businessNumber}?text=${encodeURIComponent("HELP")}` : null };
  };
  app.get("/api/account/whatsapp", { config: { customer: true } }, async (req) => view(req.customer.id));
  app.post("/api/account/whatsapp/link", { config: { customer: true } }, async (req, reply) => {
    const r = await limiter.take(`walink:${req.customer.id}`, cfg.env === "test" ? 100 : 10);
    if (!r.ok) return reply.code(429).send({ error: "too many tries — wait a little" });
    if (!wa?.configured || !wa.businessNumber) return reply.code(503).send({ error: "WhatsApp isn't available yet" });
    let code;
    for (let i = 0; i < 5; i++) {
      code = newLinkCode();
      try {
        await db.query(`INSERT INTO customer_whatsapp (customer_id, link_code, link_expires_at) VALUES ($1,$2, now() + interval '30 minutes')
          ON CONFLICT (customer_id) DO UPDATE SET link_code = EXCLUDED.link_code, link_expires_at = EXCLUDED.link_expires_at`, [req.customer.id, code]);
        break;
      } catch (e) { if (!/unique|duplicate/i.test(e.message) || i === 4) throw e; }
    }
    return { ...(await view(req.customer.id)), code, url: `https://wa.me/${wa.businessNumber}?text=${encodeURIComponent(`LINK ${code}`)}` };
  });
  app.put("/api/account/whatsapp", { config: { customer: true } }, async (req) => {
    const { alerts } = z.object({ alerts: z.boolean() }).parse(req.body);
    await db.query("UPDATE customer_whatsapp SET alerts = $2 WHERE customer_id = $1", [req.customer.id, alerts]);
    return view(req.customer.id);
  });
  app.delete("/api/account/whatsapp", { config: { customer: true } }, async (req) => {
    await db.query("DELETE FROM customer_whatsapp WHERE customer_id = $1", [req.customer.id]);
    return view(req.customer.id);
  });

  // Meta → us. GET is the one-time check when the webhook is set up; POST carries messages (signed with the app secret).
  await app.register(async (hooks) => {
    hooks.addContentTypeParser("application/json", { parseAs: "buffer", bodyLimit: 1024 * 1024 }, (_req, body, done) => done(null, body));
    hooks.get("/api/hooks/whatsapp", { config: { public: true } }, async (req, reply) => {
      const q = req.query ?? {};
      if (wa?.configured && q["hub.mode"] === "subscribe" && q["hub.verify_token"] === wa.verifyToken) return reply.type("text/plain").send(String(q["hub.challenge"] ?? ""));
      return reply.code(403).send({ error: "forbidden" });
    });
    hooks.post("/api/hooks/whatsapp", { config: { public: true } }, async (req, reply) => {
      if (!wa?.configured) return reply.code(503).send({ error: "not configured" });
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body ?? ""));
      if (!wa.verifySignature(raw, req.headers["x-hub-signature-256"])) return reply.code(401).send({ error: "bad signature" });
      let body; try { body = JSON.parse(raw.toString("utf8")); } catch { return reply.code(400).send({ error: "bad json" }); }
      const actions = ctx.whatsappActions;
      for (const entry of body.entry ?? []) for (const change of entry.changes ?? []) for (const m of change.value?.messages ?? []) {
        // Each message once (Meta retries until it gets a 200).
        const { rows } = await db.query("INSERT INTO payment_webhook_events (provider, event_id, event, reference) VALUES ('whatsapp',$1,'message',$2) ON CONFLICT DO NOTHING RETURNING id", [String(m.id), String(m.from)]);
        if (!rows.length) continue;
        const text = m.type === "text" ? m.text?.body : m.type === "button" ? m.button?.text : m.type === "interactive" ? (m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title) : "";
        await wa.handle(m.from, text, { portalUrl: cfg.portalUrl || "", actions }).catch((e) => req.log.warn({ err: e.message }, "WhatsApp message not handled"));
      }
      return { ok: true };
    });
  });
}
