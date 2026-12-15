// Admin → Marketing: the card library, the autopilot for Facebook and LinkedIn, and the next card for WhatsApp / TikTok
// (lib/marketing.js). The posting check runs with the other automation checks.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { PLATFORMS, createMarketingCheck, lagosNow, markPosted, marketingSettings, nextCard, nextSlot, postNow, verifyAccount } from "../lib/marketing.js";

const IMAGE = { png: [[0x89, 0x50, 0x4e, 0x47], "image/png"], jpg: [[0xff, 0xd8, 0xff], "image/jpeg"], webp: [[0x52, 0x49, 0x46, 0x46], "image/webp"] };
const mimeOf = (buf) => Object.values(IMAGE).find(([sig]) => sig.every((b, i) => buf[i] === b))?.[1] ?? null;
const platform = z.enum(["facebook", "linkedin", "x", "whatsapp", "tiktok"]);
const auto = z.enum(["facebook", "linkedin", "x"]);
const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export default async function marketingAdminRoutes(app, { ctx }) {
  const { db } = ctx;
  ctx.automation?.addCheck?.(createMarketingCheck(ctx));
  const READ = { config: { perm: "read" } }, WRITE = { config: { perm: "billing.manage" } };

  app.get("/api/marketing", READ, async () => {
    const settings = await marketingSettings(db), now = lagosNow();
    const { rows: acc } = await db.query("SELECT platform, account_name, account_id, expires_at FROM marketing_accounts");
    const accounts = Object.fromEntries(acc.map((a) => [a.platform, { name: a.account_name, id: a.account_id, expiresAt: a.expires_at }]));
    const next = {};
    for (const p of Object.keys(PLATFORMS)) next[p] = await nextCard(db, p, PLATFORMS[p].auto ? settings[p].brands : null);
    const { rows: brands } = await db.query("SELECT brand, count(*)::int AS cards, count(*) FILTER (WHERE auto AND active)::int AS auto FROM marketing_cards GROUP BY brand ORDER BY brand");
    const { rows: recent } = await db.query(`SELECT p.id, p.platform, p.how, p.status, p.error, p.at, c.title, c.brand, p.card_id FROM marketing_posts p JOIN marketing_cards c ON c.id = p.card_id ORDER BY p.at DESC LIMIT 40`);
    return { settings, accounts, next, brands, recent, nextAt: { facebook: nextSlot(settings.facebook.times, now), linkedin: nextSlot(settings.linkedin.times, now), x: nextSlot(settings.x.times, now) } };
  });

  app.get("/api/marketing/cards", READ, async () => (await db.query(`SELECT c.id, c.brand, c.title, c.caption, c.position, c.auto, c.active,
      (SELECT jsonb_object_agg(platform, n) FROM (SELECT platform, count(*)::int AS n FROM marketing_posts p WHERE p.card_id = c.id AND p.status = 'posted' GROUP BY platform) x) AS posts
    FROM marketing_cards c ORDER BY c.brand, c.position, c.created_at`)).rows);

  app.get("/api/marketing/cards/:id/image", READ, async (req, reply) => {
    const { rows: [c] } = await db.query("SELECT image, mime FROM marketing_cards WHERE id = $1", [z.string().uuid().parse(req.params.id)]);
    if (!c) return reply.code(404).send({ error: "Card not found" });
    return reply.header("cache-control", "private, max-age=3600").type(c.mime).send(c.image);
  });

  // A new card: the picture arrives as base64 (up to 2.5 MB of picture) with its write-up.
  app.post("/api/marketing/cards", { ...WRITE, bodyLimit: 4 * 1024 * 1024 }, async (req, reply) => {
    const b = z.object({ brand: z.string().trim().toLowerCase().min(2).max(30), title: z.string().trim().min(1).max(120), caption: z.string().max(3000).default(""), image: z.string().min(100), auto: z.boolean().default(true) }).parse(req.body);
    const buf = Buffer.from(b.image.replace(/^data:[^,]*,/, ""), "base64");
    if (buf.length > 2.5 * 1024 * 1024) return reply.code(413).send({ error: "That picture is over 2.5 MB." });
    const mime = mimeOf(buf);
    if (!mime) return reply.code(400).send({ error: "Use a PNG, JPG or WebP picture." });
    const { rows: [c] } = await db.query(`INSERT INTO marketing_cards (brand, title, caption, image, mime, auto, position)
      VALUES ($1, $2, $3, $4, $5, $6, COALESCE((SELECT max(position) + 1 FROM marketing_cards WHERE brand = $1), 1)) RETURNING id`, [b.brand, b.title, b.caption, buf, mime, b.auto]);
    await audit(db, req, "marketing.card_add", "marketing_cards", { id: c.id, brand: b.brand });
    return { id: c.id };
  });

  app.patch("/api/marketing/cards/:id", WRITE, async (req, reply) => {
    const b = z.object({ title: z.string().trim().min(1).max(120).optional(), caption: z.string().max(3000).optional(), brand: z.string().trim().toLowerCase().min(2).max(30).optional(), auto: z.boolean().optional(), active: z.boolean().optional() }).parse(req.body);
    const { rowCount } = await db.query(`UPDATE marketing_cards SET title = COALESCE($2, title), caption = COALESCE($3, caption), brand = COALESCE($4, brand), auto = COALESCE($5, auto), active = COALESCE($6, active) WHERE id = $1`,
      [z.string().uuid().parse(req.params.id), b.title ?? null, b.caption ?? null, b.brand ?? null, b.auto ?? null, b.active ?? null]);
    return rowCount ? { ok: true } : reply.code(404).send({ error: "Card not found" });
  });

  app.delete("/api/marketing/cards/:id", WRITE, async (req, reply) => {
    const { rowCount } = await db.query("DELETE FROM marketing_cards WHERE id = $1", [z.string().uuid().parse(req.params.id)]);
    if (rowCount) await audit(db, req, "marketing.card_delete", "marketing_cards", { id: req.params.id });
    return rowCount ? { ok: true } : reply.code(404).send({ error: "Card not found" });
  });

  // When Facebook / LinkedIn post by themselves, and which brands they take cards from.
  app.post("/api/marketing/settings", WRITE, async (req) => {
    const one = z.object({ enabled: z.boolean(), times: z.array(hm).max(4), brands: z.array(z.string().trim().toLowerCase().max(30)).min(1).max(10) });
    const b = z.object({ facebook: one.optional(), linkedin: one.optional(), x: one.optional() }).parse(req.body);
    const next = { ...(await marketingSettings(db)), ...b };
    await db.query("INSERT INTO settings (key, value) VALUES ('marketing', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(next)]);
    await audit(db, req, "marketing.settings", "settings", b);
    return next;
  });

  // Connect an account: the token is checked with the platform first, then kept sealed.
  app.post("/api/marketing/accounts/:platform", WRITE, async (req, reply) => {
    const p = auto.parse(req.params.platform);
    const b = z.object({ token: z.string().trim().min(20).max(4000).optional(), accountId: z.string().trim().max(60).optional(), days: z.number().int().min(1).max(365).optional(),
      keys: z.object({ ck: z.string().trim().min(10).max(200), cs: z.string().trim().min(10).max(200), at: z.string().trim().min(10).max(200), ats: z.string().trim().min(10).max(200) }).optional() }).parse(req.body);
    if (p === "x" ? !b.keys : !b.token) return reply.code(400).send({ error: p === "x" ? "Paste all four keys from your X app." : "Paste the access token." });
    if (p === "x") b.token = JSON.stringify(b.keys); // the four keys are kept together, sealed
    let who;
    try { who = await verifyAccount(ctx, p, b.token, b.accountId); } catch (e) { return reply.code(400).send({ error: e.message }); }
    const expires = p === "linkedin" ? new Date(Date.now() + (b.days ?? 58) * 86400000) : null;
    await db.query(`INSERT INTO marketing_accounts (platform, token_enc, account_id, account_name, expires_at) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (platform) DO UPDATE SET token_enc = EXCLUDED.token_enc, account_id = EXCLUDED.account_id, account_name = EXCLUDED.account_name, expires_at = EXCLUDED.expires_at, updated_at = now()`,
    [p, await ctx.sealer.seal(b.token), who.id, who.name, expires]);
    await audit(db, req, "marketing.connect", "marketing_accounts", { platform: p, account: who.name });
    return { ok: true, name: who.name };
  });
  app.delete("/api/marketing/accounts/:platform", WRITE, async (req) => {
    const p = auto.parse(req.params.platform);
    await db.query("DELETE FROM marketing_accounts WHERE platform = $1", [p]);
    await audit(db, req, "marketing.disconnect", "marketing_accounts", { platform: p });
    return { ok: true };
  });

  // Post a card right now (Facebook / LinkedIn), or record that it was posted by hand (WhatsApp / TikTok).
  app.post("/api/marketing/post", WRITE, async (req, reply) => {
    const b = z.object({ cardId: z.string().uuid(), platform }).parse(req.body);
    if (!PLATFORMS[b.platform].auto) {
      try { await markPosted(db, b.platform, b.cardId); } catch (e) { return reply.code(404).send({ error: e.message }); }
      return { ok: true };
    }
    let r;
    try { r = await postNow(ctx, b.platform, b.cardId); } catch (e) { return reply.code(400).send({ error: e.message }); }
    await audit(db, req, "marketing.post_now", "marketing_cards", { id: b.cardId, platform: b.platform, ok: r.ok });
    return r.ok ? { ok: true } : reply.code(424).send({ error: r.error ?? "It wasn't posted." });
  });
}
