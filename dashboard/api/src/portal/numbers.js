// Virtual phone numbers — what's on sale (public), the customer's numbers and their texts, and the carrier's
// signed webhook for incoming texts. Buying goes through the cart (billing.js, kind 'number').
import crypto from "node:crypto";
import { z } from "zod";
import { NG_MOBILE_RE, callSettings, createNumberProvider, prettyNumber, receiveText, toNgE164, verifyTelnyx } from "../lib/numbers.js";
import { refundNumber, saveDocs } from "../lib/number-docs.js";
import { afterDial, hangup, incomingCall, saveRecording, voiceToken, voiceUrl, voicemailSettings } from "../lib/voicemail.js";

export default async function numberPortalRoutes(app, { ctx }) {
  const { db, cfg } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  ctx.numberProvider = ctx.numberProvider ?? createNumberProvider(cfg);

  app.get("/api/numbers/products", { config: { public: true } }, async () => {
    const { rows } = await db.query("SELECT id, name, country, description, price_ngn, needs_docs FROM number_products WHERE on_sale ORDER BY sort");
    const calls = await callSettings(db);
    return { products: rows.map((p) => ({ id: p.id, name: p.name, country: p.country, description: p.description, price: p.price_ngn * 100, areaCodes: ["US", "CA"].includes(p.country), needsDocs: p.needs_docs })),
      calls: calls.on_sale ? { perMinute: Number(calls.per_minute_kobo) } : null,
      voicemail: !!(await voicemailSettings(db)).on_sale };
  });

  app.get("/api/account/numbers", { config: { customer: true } }, async (req) => {
    const { rows } = await db.query(
      `SELECT n.*, p.name AS product, p.price_ngn, (SELECT count(*)::int FROM number_messages m WHERE m.number_id = n.id) AS texts,
         (SELECT count(*)::int FROM voicemails v WHERE v.number_id = n.id AND NOT v.heard) AS unheard,
         (SELECT coalesce(json_agg(b.caller ORDER BY b.caller), '[]'::json) FROM number_blocked_callers b WHERE b.number_id = n.id) AS blocked,
         d.status AS docs_status, d.feedback AS docs_feedback, d.submitted_at AS docs_at
       FROM phone_numbers n JOIN number_products p ON p.id = n.product_id LEFT JOIN number_docs d ON d.number_id = n.id
       WHERE n.customer_id = $1 AND n.status NOT IN ('released', 'cancelled') ORDER BY n.created_at`, [req.customer.id]);
    const { rows: [onSale] } = await db.query("SELECT count(*)::int AS n FROM number_products WHERE on_sale");
    const calls = await callSettings(db);
    const { rows: [w] } = await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [req.customer.id]);
    return {
      onSale: onSale.n > 0,
      calls: calls.on_sale ? { perMinute: Number(calls.per_minute_kobo) } : null,
      balance: Number(w?.balance ?? 0),
      voicemail: !!(await voicemailSettings(db)).on_sale,
      numbers: rows.map((n) => ({ id: n.id, number: n.e164, pretty: prettyNumber(n.e164), product: n.product, status: n.status, paidUntil: n.paid_until, emailSms: n.email_sms, texts: n.texts, price: n.price_ngn * 100, areaCode: n.area_code, forwardTo: n.forward_to, forwarding: n.forwarding,
        voicemail: { on: n.voicemail, greeting: n.voicemail_greeting ?? "", ringSeconds: n.voicemail_ring_seconds, email: n.voicemail_email, unheard: n.unheard, blocked: n.blocked },
        docs: n.docs_status ? { status: n.docs_status, feedback: n.docs_feedback, at: n.docs_at } : null })),
    };
  });

  const own = async (req) => (await db.query("SELECT * FROM phone_numbers WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => ({ rows: [] }))).rows[0];

  // UK numbers: the holder's papers (lib/number-docs.js). Files come as base64 in JSON, so this route takes more.
  app.post("/api/account/numbers/:id/docs", { config: { customer: true }, bodyLimit: 12 * 1024 * 1024 }, async (req, reply) => {
    const n = await own(req);
    if (!n) return bad(reply, 404, "number not found");
    if (n.status !== "needs_docs") return bad(reply, 409, n.status === "docs_review" ? "your papers are already with the carrier" : "this number doesn't need papers");
    try { await saveDocs(ctx, n, req.body); } catch (e) {
      if (e?.issues) return bad(reply, 400, `check the form: ${e.issues[0]?.path?.join(".") || ""} ${e.issues[0]?.message || ""}`.trim());
      if (e?.statusCode) return bad(reply, e.statusCode, e.message);
      throw e;
    }
    return { ok: true };
  });

  // Changed their mind before the number is live: cancel and put the money back in the wallet.
  app.post("/api/account/numbers/:id/cancel", { config: { customer: true } }, async (req, reply) => {
    const n = await own(req);
    if (!n) return bad(reply, 404, "number not found");
    const r = await refundNumber(ctx, n.id, { customerId: req.customer.id, reason: "cancelled by you before it was set up" });
    if (!r) return bad(reply, 409, "only a number that isn't set up yet can be cancelled");
    return { ok: true, refunded: r.amount };
  });

  app.get("/api/account/numbers/:id/texts", { config: { customer: true } }, async (req, reply) => {
    const n = await own(req);
    if (!n) return bad(reply, 404, "number not found");
    const { rows } = await db.query("SELECT from_number, body, received_at FROM number_messages WHERE number_id = $1 ORDER BY received_at DESC LIMIT 100", [n.id]);
    return { texts: rows.map((m) => ({ from: m.from_number, body: m.body, at: m.received_at })) };
  });

  app.patch("/api/account/numbers/:id", { config: { customer: true } }, async (req, reply) => {
    const n = await own(req);
    if (!n) return bad(reply, 404, "number not found");
    const b = z.object({ emailSms: z.boolean() }).parse(req.body);
    await db.query("UPDATE phone_numbers SET email_sms = $2 WHERE id = $1", [n.id, b.emailSms]);
    return { ok: true };
  });

  // Call forwarding to the customer's own Nigerian phone, paid per minute from the wallet.
  app.put("/api/account/numbers/:id/forwarding", { config: { customer: true } }, async (req, reply) => {
    const n = await own(req);
    if (!n || n.status !== "active") return bad(reply, 404, "number not found or not active");
    const b = z.object({ to: z.string().max(20).nullable() }).parse(req.body);
    const calls = await callSettings(db);
    if (b.to === null) {
      try { if (!n.voicemail) await ctx.numberProvider?.setForwarding(n.provider_id, null); } catch (e) { return bad(reply, 502, "couldn't switch it off right now — try again"); }
      await db.query("UPDATE phone_numbers SET forwarding = false WHERE id = $1", [n.id]);
      return { ok: true, forwarding: false };
    }
    if (!calls.on_sale || !ctx.numberProvider) return bad(reply, 503, "call forwarding isn't available yet");
    const to = toNgE164(b.to);
    if (!NG_MOBILE_RE.test(to)) return bad(reply, 400, "enter a Nigerian mobile number, e.g. 08031234567");
    const { rows: [w] } = await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [req.customer.id]);
    const need = 5 * Number(calls.per_minute_kobo);
    if (Number(w?.balance ?? 0) < need) return bad(reply, 402, `keep at least ₦${(need / 100).toLocaleString("en-NG")} (5 minutes) in your wallet to switch forwarding on`);
    try { if (!n.voicemail) await ctx.numberProvider.setForwarding(n.provider_id, to); } catch (e) { return bad(reply, 502, "couldn't switch it on right now — try again"); }
    await db.query("UPDATE phone_numbers SET forward_to = $2, forwarding = true WHERE id = $1", [n.id, to]);
    return { ok: true, forwarding: true, forwardTo: to };
  });

  app.get("/api/account/numbers/:id/calls", { config: { customer: true } }, async (req, reply) => {
    const n = await own(req);
    if (!n) return bad(reply, 404, "number not found");
    const { rows } = await db.query("SELECT from_number, started_at, minutes, charged FROM number_calls WHERE number_id = $1 ORDER BY started_at DESC NULLS LAST LIMIT 50", [n.id]);
    return { calls: rows.map((c) => ({ from: c.from_number, at: c.started_at, minutes: c.minutes, charged: Number(c.charged) })) };
  });

  // ---------- voicemail ----------
  app.put("/api/account/numbers/:id/voicemail", { config: { customer: true } }, async (req, reply) => {
    const n = await own(req);
    if (!n || n.status !== "active") return bad(reply, 404, "number not found or not active");
    const b = z.object({ on: z.boolean(), greeting: z.string().max(300).optional(), ringSeconds: z.number().int().min(10).max(40).optional(), email: z.boolean().optional() }).parse(req.body);
    if (b.on && !n.voicemail && (!(await voicemailSettings(db)).on_sale || !ctx.numberProvider?.setVoicemail)) return bad(reply, 503, "voicemail isn't available yet");
    if (b.on !== n.voicemail) {
      try {
        await ctx.numberProvider.setVoicemail(n.provider_id, b.on, voiceUrl(cfg));
        // Going back: the carrier's own forwarding takes over again.
        if (!b.on && n.forwarding) await ctx.numberProvider.setForwarding(n.provider_id, n.forward_to);
      } catch (e) {
        req.log.warn({ err: e.message }, "voicemail switch");
        return bad(reply, 502, "couldn't change voicemail right now — try again");
      }
    }
    await db.query(
      `UPDATE phone_numbers SET voicemail = $2, voicemail_greeting = CASE WHEN $3::boolean THEN $4 ELSE voicemail_greeting END,
         voicemail_ring_seconds = coalesce($5, voicemail_ring_seconds), voicemail_email = coalesce($6, voicemail_email),
         voicemail_on_at = CASE WHEN $2 AND NOT voicemail THEN now() ELSE voicemail_on_at END,
         voicemail_off_at = CASE WHEN voicemail AND NOT $2 THEN now() ELSE voicemail_off_at END
       WHERE id = $1`,
      [n.id, b.on, b.greeting !== undefined, b.greeting?.trim() || null, b.ringSeconds ?? null, b.email ?? null]);
    return { ok: true };
  });

  app.get("/api/account/numbers/:id/voicemails", { config: { customer: true } }, async (req, reply) => {
    const n = await own(req);
    if (!n) return bad(reply, 404, "number not found");
    const { rows } = await db.query("SELECT id, from_number, seconds, heard, created_at FROM voicemails WHERE number_id = $1 ORDER BY created_at DESC LIMIT 100", [n.id]);
    return { voicemails: rows.map((v) => ({ id: v.id, from: v.from_number, seconds: v.seconds, heard: v.heard, at: v.created_at })) };
  });

  // One of this customer's messages, or nothing.
  const message = async (req, columns) => {
    const n = await own(req);
    if (!n) return null;
    return (await db.query(`SELECT ${columns} FROM voicemails WHERE id = $1 AND number_id = $2`, [req.params.vid, n.id]).catch(() => ({ rows: [] }))).rows[0] ?? null;
  };

  app.get("/api/account/numbers/:id/voicemails/:vid/audio", { config: { customer: true } }, async (req, reply) => {
    const v = await message(req, "audio");
    if (!v) return bad(reply, 404, "message not found");
    const audio = Buffer.from(v.audio);
    reply.header("content-type", "audio/mpeg").header("accept-ranges", "bytes").header("cache-control", "private, no-store");
    // iPhones only play audio that can be asked for in pieces.
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
    if (!range || (!range[1] && !range[2])) return reply.send(audio);
    const start = range[1] ? Number(range[1]) : Math.max(0, audio.length - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), audio.length - 1) : audio.length - 1;
    if (start > end) return reply.code(416).header("content-range", `bytes */${audio.length}`).send();
    return reply.code(206).header("content-range", `bytes ${start}-${end}/${audio.length}`).send(audio.subarray(start, end + 1));
  });

  app.patch("/api/account/numbers/:id/voicemails/:vid", { config: { customer: true } }, async (req, reply) => {
    const v = await message(req, "id");
    if (!v) return bad(reply, 404, "message not found");
    await db.query("UPDATE voicemails SET heard = $2 WHERE id = $1", [v.id, z.object({ heard: z.boolean() }).parse(req.body).heard]);
    return { ok: true };
  });

  app.delete("/api/account/numbers/:id/voicemails/:vid", { config: { customer: true } }, async (req, reply) => {
    const v = await message(req, "id");
    if (!v) return bad(reply, 404, "message not found");
    await db.query("DELETE FROM voicemails WHERE id = $1", [v.id]);
    return { ok: true };
  });

  // Blocked callers hear a busy signal. Applies while voicemail is on, which is when we answer the call.
  app.put("/api/account/numbers/:id/blocked", { config: { customer: true } }, async (req, reply) => {
    const n = await own(req);
    if (!n) return bad(reply, 404, "number not found");
    const b = z.object({ caller: z.string().regex(/^\+?\d{3,20}$/), blocked: z.boolean() }).parse(req.body);
    if (b.blocked) await db.query("INSERT INTO number_blocked_callers (number_id, caller) VALUES ($1,$2) ON CONFLICT DO NOTHING", [n.id, b.caller]);
    else await db.query("DELETE FROM number_blocked_callers WHERE number_id = $1 AND caller = $2", [n.id, b.caller]);
    return { ok: true };
  });

  // The carrier's call script webhooks. The address carries a secret; bodies are form-encoded.
  await app.register(async (voice) => {
    voice.removeAllContentTypeParsers();
    voice.addContentTypeParser("*", { parseAs: "string", bodyLimit: 64 * 1024 }, (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(body))));
    const hook = (path, run) => voice.post(`/api/numbers/voice/:token${path}`, { config: { public: true } }, async (req, reply) => {
      const given = Buffer.from(String(req.params.token)), real = Buffer.from(voiceToken(cfg));
      if (given.length !== real.length || !crypto.timingSafeEqual(given, real)) return reply.code(404).send({ error: "not found" });
      return reply.header("content-type", "application/xml").send(await run(req.body ?? {}));
    });
    hook("", (b) => incomingCall(ctx, b));
    hook("/after", (b) => afterDial(ctx, b));
    hook("/done", () => hangup());
    hook("/recording", async (b) => { await saveRecording(ctx, b); return hangup(); });
  });

  // Incoming texts from Telnyx. The raw body is needed for the signature, so this lives in its own plugin.
  await app.register(async (hook) => {
    hook.removeAllContentTypeParsers();
    hook.addContentTypeParser("*", { parseAs: "buffer", bodyLimit: 256 * 1024 }, (_req, body, done) => done(null, body));
    hook.post("/api/numbers/telnyx/webhook", { config: { public: true } }, async (req, reply) => {
      const publicKey = cfg.telnyx?.publicKey;
      if (!publicKey) return reply.code(503).send({ error: "not configured" });
      const raw = req.body ?? Buffer.alloc(0);
      if (!verifyTelnyx(raw, req.headers["telnyx-signature-ed25519"], req.headers["telnyx-timestamp"], publicKey)) return reply.code(401).send({ error: "bad signature" });
      let evt;
      try { evt = JSON.parse(raw.toString("utf8")); } catch { return reply.code(400).send({ error: "bad json" }); }
      const d = evt?.data;
      if (d?.event_type !== "message.received") return { ignored: d?.event_type ?? "unknown" };
      const p = d.payload ?? {};
      for (const to of p.to ?? []) await receiveText(ctx, { to: to.phone_number, from: p.from?.phone_number, text: p.text, messageId: `${p.id ?? d.id}:${to.phone_number}` });
      return { ok: true };
    });
  });
}
