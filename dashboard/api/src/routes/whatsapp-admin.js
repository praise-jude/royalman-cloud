// Admin → WhatsApp: paste the Meta WhatsApp Cloud API values once (lib/whatsapp.js reads them). The access token and the
// app secret are sealed in the database and never sent back to the browser. Nothing is saved until Meta accepts the token.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { randomToken } from "../lib/crypto.js";

const GRAPH = "https://graph.facebook.com/v21.0";
const clean = (s) => String(s ?? "").trim();

export default async function whatsappAdminRoutes(app, { ctx }) {
  const { db, cfg } = ctx;
  const READ = { config: { perm: "read" } }, WRITE = { config: { perm: "billing.manage" } };
  const stored = async () => (await db.query("SELECT value FROM settings WHERE key = 'whatsapp'")).rows[0]?.value ?? null;
  const view = async () => {
    const v = await stored(), wa = ctx.whatsapp;
    return { configured: !!wa?.configured, saved: !!v, hasToken: !!(v?.tokenEnc || cfg.whatsapp?.token), hasSecret: !!(v?.appSecretEnc || cfg.whatsapp?.appSecret),
      phoneNumberId: v?.phoneNumberId || cfg.whatsapp?.phoneNumberId || "", displayNumber: v?.displayNumber || cfg.whatsapp?.displayNumber || "", verifiedName: v?.verifiedName || "",
      verifyToken: v?.verifyToken || cfg.whatsapp?.verifyToken || "", template: v?.template ?? cfg.whatsapp?.template ?? "", templateLang: v?.templateLang || cfg.whatsapp?.templateLang || "en",
      webhookUrl: `${(cfg.portalUrl || "").replace(/\/$/, "")}/api/hooks/whatsapp`, source: v ? "admin" : (wa?.configured ? "server" : null) };
  };

  app.get("/api/whatsapp-setup", READ, view);

  app.post("/api/whatsapp-setup", WRITE, async (req, reply) => {
    const b = z.object({ token: z.string().max(1000).optional(), phoneNumberId: z.string().max(40).optional(), appSecret: z.string().max(200).optional(),
      verifyToken: z.string().max(100).optional(), template: z.string().max(100).optional(), templateLang: z.string().max(10).optional() }).parse(req.body);
    const old = (await stored()) ?? {};
    const token = clean(b.token) || (old.tokenEnc ? await ctx.sealer.open(old.tokenEnc) : cfg.whatsapp?.token || "");
    const appSecret = clean(b.appSecret) || (old.appSecretEnc ? await ctx.sealer.open(old.appSecretEnc) : cfg.whatsapp?.appSecret || "");
    const phoneNumberId = clean(b.phoneNumberId).replace(/\D/g, "") || old.phoneNumberId || cfg.whatsapp?.phoneNumberId || "";
    if (!token) return reply.code(400).send({ error: "Paste the access token" });
    if (!phoneNumberId) return reply.code(400).send({ error: "Paste the Phone number ID (digits only)" });
    if (!appSecret) return reply.code(400).send({ error: "Paste the App secret" });
    const verifyToken = clean(b.verifyToken) || old.verifyToken || cfg.whatsapp?.verifyToken || randomToken().slice(0, 32);

    // Ask Meta, so a wrong token or number ID is caught here and not later, silently.
    let who;
    try {
      const res = await (ctx.whatsappFetch ?? fetch)(`${GRAPH}/${phoneNumberId}?fields=display_phone_number,verified_name`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) });
      who = await res.json().catch(() => ({}));
      if (!res.ok) return reply.code(424).send({ error: `Meta said: ${who.error?.message || res.status}` });
    } catch (e) { return reply.code(424).send({ error: `Could not reach Meta: ${e.message}` }); }

    const value = { tokenEnc: await ctx.sealer.seal(token), appSecretEnc: await ctx.sealer.seal(appSecret), phoneNumberId, verifyToken,
      displayNumber: String(who.display_phone_number || "").replace(/\D/g, ""), verifiedName: who.verified_name || "",
      template: b.template !== undefined ? clean(b.template) : (old.template ?? ""), templateLang: clean(b.templateLang) || old.templateLang || "en" };
    await db.query("INSERT INTO settings (key, value) VALUES ('whatsapp', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(value)]);
    await ctx.whatsapp?.reload?.();
    await audit(db, req, "whatsapp.connect", value.displayNumber || phoneNumberId);
    return view();
  });

  app.delete("/api/whatsapp-setup", WRITE, async (req) => {
    await db.query("DELETE FROM settings WHERE key = 'whatsapp'");
    await ctx.whatsapp?.reload?.();
    await audit(db, req, "whatsapp.disconnect", "");
    return view();
  });
}
