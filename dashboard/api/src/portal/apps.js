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
