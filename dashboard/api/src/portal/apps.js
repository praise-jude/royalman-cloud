// Our own Android apps downloaded from the website (Royal-VPN isn't on Google Play yet). The download page and the
// app's "update available" banner both read the current release from the `royal_vpn_release` setting:
// { version, versionCode, url, sha256, sizeMb, notes, publishedAt }.
export async function royalVpnRelease(db) {
  const { rows: [r] } = await db.query("SELECT value FROM settings WHERE key = 'royal_vpn_release'");
  const v = r?.value;
  return v && Number(v.versionCode) > 0 && /^https:\/\//.test(v.url ?? "") ? v : null;
}

export default async function appRoutes(app, { ctx }) {
  app.get("/api/apps/royal-vpn/latest", { config: { public: true } }, async (_req, reply) => {
    const r = await royalVpnRelease(ctx.db);
    reply.header("cache-control", "public, max-age=300");
    if (!r) return reply.code(404).send({ error: "No release published yet" });
    return { version: r.version, versionCode: Number(r.versionCode), url: r.url, sha256: r.sha256 ?? null, sizeMb: r.sizeMb ?? null, notes: r.notes ?? null, publishedAt: r.publishedAt ?? null };
  });
}

// royalmancloud.com/promo: the newest discount code that's running now (the page saves it for the cart).
export async function promoRoutes(app, { ctx }) {
  app.get("/api/promo", { config: { public: true } }, async (_req, reply) => {
    const { rows: [d] } = await ctx.db.query(
      `SELECT code, percent, first_order_only, expires_at FROM discount_codes
       WHERE active AND (expires_at IS NULL OR expires_at > now()) AND (max_uses IS NULL OR uses < max_uses)
       ORDER BY created_at DESC LIMIT 1`).catch(() => ({ rows: [] }));
    reply.header("cache-control", "public, max-age=60");
    return { promo: d ? { code: d.code, percent: d.percent, firstOrderOnly: d.first_order_only, endsAt: d.expires_at } : null };
  });
}
