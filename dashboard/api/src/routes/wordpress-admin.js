// Admin → WordPress sites: client websites running the Royalman Care plugin (portal/wordpress.js).
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { sha256 } from "../lib/crypto.js";
import { normaliseDomain } from "../lib/seo-scan.js";
import { writeFixes } from "../lib/seo-fixes.js";

export default async function wordpressAdminRoutes(app, { ctx }) {
  const { db } = ctx;
  const PERM = { config: { perm: "ai.manage" } };
  const site = async (req) => {
    const id = z.string().uuid().safeParse(req.params.id);
    return id.success ? (await db.query("SELECT * FROM wp_sites WHERE id = $1", [id.data])).rows[0] : null;
  };

  app.get("/api/wordpress", PERM, async () => {
    const { rows: sites } = await db.query("SELECT id, domain, report, auto, last_seen_at, created_at FROM wp_sites ORDER BY created_at DESC");
    const { rows: jobs } = await db.query("SELECT id, site_id, kind, args, ok, detail, done_at, created_at FROM wp_commands WHERE created_at > now() - interval '7 days' ORDER BY created_at DESC LIMIT 300");
    const { rows: fixes } = await db.query("SELECT domain, data FROM seo_fixes");
    return {
      plugin: `${String(ctx.cfg.portalUrl).replace(/\/$/, "")}/api/public/wp/royalman-care.zip`,
      sites: sites.map((s) => ({ id: s.id, domain: s.domain, report: s.report, auto: s.auto, lastSeenAt: s.last_seen_at, fixes: fixes.find((f) => f.domain === s.domain)?.data ?? null,
        jobs: jobs.filter((j) => j.site_id === s.id).slice(0, 8).map(({ site_id, ...j }) => j) })),
    };
  });

  // Adds a website, or makes a new code for one already added. The code is shown this once.
  app.post("/api/wordpress", PERM, async (req, reply) => {
    const { website } = z.object({ website: z.string().min(3).max(300) }).parse(req.body);
    const domain = normaliseDomain(website);
    if (!domain) return reply.code(400).send({ error: "Enter the client's website, like mybusiness.com.ng" });
    const code = randomBytes(24).toString("base64url");
    await db.query("INSERT INTO wp_sites (domain, key_hash) VALUES ($1, $2) ON CONFLICT (domain) DO UPDATE SET key_hash = EXCLUDED.key_hash", [domain, sha256(`wp:${code}`)]);
    await audit(db, req, "wordpress.add", domain, null);
    return { domain, code };
  });

  app.post("/api/wordpress/:id/job", PERM, async (req, reply) => {
    const s = await site(req);
    if (!s) return reply.code(404).send({ error: "Website not found" });
    const b = z.object({ kind: z.enum(["scan", "seo", "quarantine", "restore", "repair", "backup"]), path: z.string().max(400).optional(), file: z.string().max(40).optional() }).parse(req.body);
    let args = {};
    if (b.kind === "quarantine" || b.kind === "repair") {
      const types = b.kind === "repair" ? ["changed"] : ["upload", "extra"];
      if (!s.report?.scan?.found?.some((f) => f.path === b.path && types.includes(f.type))) return reply.code(409).send({ error: "Run a virus check first" });
      args = { path: b.path };
    } else if (b.kind === "restore") {
      if (!s.report?.quarantine?.some((q) => q.id === b.file)) return reply.code(409).send({ error: "That file isn't in quarantine" });
      args = { id: b.file };
      // The owner wants this file where it is: auto repair leaves it alone from now on.
      const path = s.report.quarantine.find((q) => q.id === b.file).path;
      await db.query("UPDATE wp_sites SET keep = $2 WHERE id = $1", [s.id, JSON.stringify([...new Set([...s.keep, path])])]);
    } else if (b.kind === "seo") {
      let fixes = (await db.query("SELECT data FROM seo_fixes WHERE domain = $1", [s.domain])).rows[0]?.data;
      try { fixes ??= await writeFixes(ctx, s.domain); } catch (e) { if (!e.statusCode) throw e; return reply.code(e.statusCode).send({ error: e.message }); }
      args = { title: fixes.title, description: fixes.description, makeVisible: true };
    }
    // Pressing twice doesn't queue the same job twice.
    const { rows: [same] } = await db.query("SELECT 1 FROM wp_commands WHERE site_id = $1 AND kind = $2 AND args = $3::jsonb AND done_at IS NULL AND created_at > now() - interval '1 day'", [s.id, b.kind, JSON.stringify(args)]);
    if (!same) await db.query("INSERT INTO wp_commands (site_id, kind, args) VALUES ($1, $2, $3)", [s.id, b.kind, JSON.stringify(args)]);
    await audit(db, req, `wordpress.${b.kind}`, s.domain, args);
    return { ok: true };
  });

  app.post("/api/wordpress/:id/auto", PERM, async (req, reply) => {
    const s = await site(req);
    if (!s) return reply.code(404).send({ error: "Website not found" });
    const { on } = z.object({ on: z.boolean() }).parse(req.body);
    await db.query("UPDATE wp_sites SET auto = $2 WHERE id = $1", [s.id, on]);
    // Switching it off also cancels fixes it queued that haven't been sent yet.
    if (!on) await db.query("DELETE FROM wp_commands WHERE site_id = $1 AND auto AND sent_at IS NULL", [s.id]);
    await audit(db, req, "wordpress.auto", s.domain, { on });
    return { ok: true };
  });

  app.delete("/api/wordpress/:id", PERM, async (req, reply) => {
    const s = await site(req);
    if (!s) return reply.code(404).send({ error: "Website not found" });
    await db.query("DELETE FROM wp_sites WHERE id = $1", [s.id]);
    await audit(db, req, "wordpress.remove", s.domain, null);
    return { ok: true };
  });
}
