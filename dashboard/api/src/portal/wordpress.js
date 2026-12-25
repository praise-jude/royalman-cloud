// The public side of the Royalman Care WordPress plugin (src/wp-plugin): the download, and the plugin's check-in.
// A website is known by its connection code, of which only the fingerprint is stored.
import { readFileSync } from "node:fs";
import { z } from "zod";
import { sha256 } from "../lib/crypto.js";
import { zip } from "../lib/zip.js";
import { autoRepair } from "../lib/wp-auto.js";
import { wordpressDone } from "../lib/ai-visibility.js";
import { fetchBackup } from "../lib/website-services.js";

const short = (n) => z.string().transform((s) => s.slice(0, n));
const Report = z.object({
  plugin: short(20), wordpress: short(20), php: short(30), url: short(200), hiddenFromGoogle: z.boolean(),
  seo: z.object({ title: short(200), description: short(400) }).nullish().catch(null),
  scan: z.object({ at: short(40), files: z.number(), coreChecked: z.boolean(),
    found: z.array(z.object({ path: short(400), type: z.enum(["changed", "extra", "upload", "suspicious"]), why: short(200) })).max(200) }).nullish().catch(null),
  quarantine: z.array(z.object({ id: short(40), path: short(400), at: short(40) })).max(100).default([]),
  referrers: z.record(z.string().max(100), z.number()).catch({}),
  // Plugin 1.1+: its AI Visibility settings.
  ai: z.object({ llms: z.boolean(), schema: z.boolean(), faq: z.number().int().min(0).max(50), allowBots: z.boolean(), robotsFile: z.boolean() }).nullish().catch(null),
  // Plugin 1.2+: the latest copy of the website, waiting to be fetched (off-site backups).
  backup: z.object({ id: short(40), size: z.number(), sha256: short(64), at: short(40) }).nullish().catch(null),
});

export default async function wordpressRoutes(app, { ctx }) {
  const { db } = ctx;

  app.get("/api/public/wp/royalman-care.zip", { config: { public: true } }, async (req, reply) =>
    reply.type("application/zip").header("content-disposition", 'attachment; filename="royalman-care.zip"')
      .send(zip({ "royalman-care/royalman-care.php": readFileSync(new URL("../wp-plugin/royalman-care.php", import.meta.url)) })));

  app.post("/api/public/wp/sync", { config: { public: true }, bodyLimit: 512 * 1024 }, async (req, reply) => {
    const key = String(req.headers["x-royalman-key"] ?? "");
    const { rows: [site] } = key.length >= 20 && key.length <= 100 ? await db.query("SELECT id, domain, auto, keep, told FROM wp_sites WHERE key_hash = $1", [sha256(`wp:${key}`)]) : { rows: [] };
    if (!site) return reply.code(401).send({ error: "Unknown connection code" });
    const b = z.object({ report: Report, results: z.array(z.object({ id: z.string().uuid(), ok: z.boolean(), detail: short(300) })).max(50).default([]) }).parse(req.body);
    await db.query("UPDATE wp_sites SET report = $2, last_seen_at = now() WHERE id = $1", [site.id, JSON.stringify(b.report)]);
    if (b.report.ai) await db.query("UPDATE wp_sites SET ai = $2 WHERE id = $1", [site.id, JSON.stringify(b.report.ai)]);
    for (const r of b.results) {
      const { rows: [c] } = await db.query("UPDATE wp_commands SET done_at = now(), ok = $3, detail = $4 WHERE id = $1 AND site_id = $2 RETURNING kind, args", [r.id, site.id, r.ok, r.detail || null]);
      if (c?.kind === "ai" && c.args?.fixId) await wordpressDone(db, c.args.fixId, r.ok, r.detail);
    }
    await autoRepair(ctx, site, b.report, b.results);
    // A finished copy: fetched in the background, with the code the plugin just sent (only its fingerprint is stored).
    if (b.report.backup) {
      const job = fetchBackup(ctx, site, key, b.report).catch((e) => ctx.log?.warn?.({ err: e.message }, "offsite backup"));
      if (ctx.cfg.env === "test") ctx.backupFetchJob = job;
    }
    // Jobs not yet sent, or sent a while ago with no answer.
    const { rows: commands } = await db.query(`UPDATE wp_commands SET sent_at = now() WHERE site_id = $1 AND done_at IS NULL AND created_at > now() - interval '7 days'
      AND (sent_at IS NULL OR sent_at < now() - interval '15 minutes') RETURNING id, kind, args, created_at`, [site.id]);
    commands.sort((a, b2) => new Date(a.created_at) - new Date(b2.created_at));
    return { commands: commands.map(({ id, kind, args }) => ({ id, kind, args })) };
  });
}
