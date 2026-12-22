// Admin → My apps: the owner's own apps on this server (Forex AI, Wealthora, Royal Chat), like a Railway service page.
// Variables: see and change the settings, then restart. The file itself is read and written by the root helper
// (hostctl owner_env_get / owner_env_set); secret values never come back here. Admin only; every change is audited
// (names only, never values).
import fs from "node:fs";
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { createHostQueue } from "../lib/hosting.js";
import { APP_METRICS_FILE, OWNER_APPS, checkChanges, isOwnerApp, isReleaseName } from "../lib/hosting-config.js";

export default async function ownerEnvRoutes(app, { ctx }) {
  const { db, cfg } = ctx;
  const queue = () => ctx.hostQueue ?? (ctx.hostQueue = createHostQueue(cfg.hostingJobsDir));
  const pick = (req, reply) => {
    if (!isOwnerApp(req.params.app)) { reply.code(404).send({ error: "No such app." }); return null; }
    if (!queue().enabled) { reply.code(503).send({ error: "This only works on the server (the root helper isn't set up here)." }); return null; }
    return OWNER_APPS[req.params.app];
  };
  const failed = (reply, e) => reply.code(502).send({ error: e.message });

  app.get("/api/owner-apps", { config: { perm: "app.settings" } }, async () =>
    ({ apps: Object.entries(OWNER_APPS).map(([id, a]) => ({ id, name: a.name, unit: a.unit, buildTime: !!a.buildTime, deploys: !!a.deploy, db: !!(a.deploy && a.db) })) }));

  app.get("/api/owner-apps/:app/variables", { config: { perm: "app.settings" } }, async (req, reply) => {
    const a = pick(req, reply); if (!a) return;
    try { return { app: req.params.app, name: a.name, ...(await queue().run({ action: "owner_env_get", app: req.params.app })) }; } catch (e) { return failed(reply, e); }
  });

  // { changes: { NAME: "value" | null to remove }, restart: true }
  app.put("/api/owner-apps/:app/variables", { config: { perm: "app.settings" } }, async (req, reply) => {
    const a = pick(req, reply); if (!a) return;
    const b = z.object({ changes: z.record(z.string(), z.string().nullable()).default({}), restart: z.boolean().default(false) }).parse(req.body ?? {});
    try { checkChanges(b.changes); } catch (e) { return reply.code(400).send({ error: e.message }); }
    if (!Object.keys(b.changes).length && !b.restart) return reply.code(400).send({ error: "Nothing to save." });
    let r;
    try { r = await queue().run({ action: "owner_env_set", app: req.params.app, changes: b.changes, restart: b.restart }, { timeoutMs: 180_000 }); } catch (e) { return failed(reply, e); }
    await audit(db, req, r.changed.length ? "owner_env.set" : "owner_env.restart", a.unit, { changed: r.changed, removed: Object.entries(b.changes).filter(([, v]) => v === null).map(([k]) => k), restarted: r.restarted });
    return r;
  });

  // Logs: the latest lines of the app's output (secret values blanked out by the root helper).
  app.get("/api/owner-apps/:app/logs", { config: { perm: "app.settings" } }, async (req, reply) => {
    const a = pick(req, reply); if (!a) return;
    const lines = Math.min(2000, Math.max(50, Number(req.query?.lines) || 300));
    try { return await queue().run({ action: "owner_logs", app: req.params.app, lines }, { timeoutMs: 45_000 }); } catch (e) { return failed(reply, e); }
  });

  // Metrics: readings every 2 minutes for the last 24 hours (scripts/linux/app-metrics.mjs), read straight from the file.
  app.get("/api/owner-apps/:app/metrics", { config: { perm: "app.settings" } }, async (req, reply) => {
    if (!isOwnerApp(req.params.app)) return reply.code(404).send({ error: "No such app." });
    let all = {};
    try { all = JSON.parse(fs.readFileSync(ctx.appMetricsFile ?? APP_METRICS_FILE, "utf8")); } catch { /* none yet */ }
    const m = all[OWNER_APPS[req.params.app].unit] ?? {};
    return { points: m.points ?? [], since: m.since ?? null };
  });

  // Deployments (apps deployed from GitHub here: Forex AI).
  const deployApp = (req, reply) => {
    const a = pick(req, reply); if (!a) return null;
    if (!a.deploy) { reply.code(404).send({ error: `${a.name} isn't deployed from here.` }); return null; }
    return a;
  };
  app.get("/api/owner-apps/:app/deploys", { config: { perm: "app.settings" } }, async (req, reply) => {
    if (!deployApp(req, reply)) return;
    try { return await queue().run({ action: "owner_deploys", app: req.params.app }); } catch (e) { return failed(reply, e); }
  });
  app.post("/api/owner-apps/:app/redeploy", { config: { perm: "app.settings" } }, async (req, reply) => {
    const a = deployApp(req, reply); if (!a) return;
    try { const r = await queue().run({ action: "owner_redeploy", app: req.params.app }); await audit(db, req, "owner_app.redeploy", a.unit, {}); return r; } catch (e) { return failed(reply, e); }
  });
  app.post("/api/owner-apps/:app/rollback", { config: { perm: "app.settings" } }, async (req, reply) => {
    const a = deployApp(req, reply); if (!a) return;
    const b = z.object({ release: z.string() }).safeParse(req.body ?? {});
    if (!b.success || !isReleaseName(b.data.release)) return reply.code(400).send({ error: "Unknown version." });
    try { const r = await queue().run({ action: "owner_rollback", app: req.params.app, release: b.data.release }, { timeoutMs: 240_000 }); await audit(db, req, "owner_app.rollback", a.unit, { release: b.data.release }); return r; } catch (e) { return failed(reply, e); }
  });
  app.post("/api/owner-apps/:app/autodeploy", { config: { perm: "app.settings" } }, async (req, reply) => {
    const a = deployApp(req, reply); if (!a) return;
    const b = z.object({ on: z.boolean() }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "Say on or off." });
    try { const r = await queue().run({ action: "owner_autodeploy", app: req.params.app, on: b.data.on }); await audit(db, req, b.data.on ? "owner_app.autodeploy_on" : "owner_app.autodeploy_off", a.unit, {}); return r; } catch (e) { return failed(reply, e); }
  });

  // Database updates (Forex AI's drizzle migrations): see what's waiting, then run them after a backup.
  const dbApp = (req, reply) => {
    const a = deployApp(req, reply); if (!a) return null;
    if (!a.db) { reply.code(404).send({ error: `${a.name} has no database updates here.` }); return null; }
    return a;
  };
  // Performance: closed trades per account, read live (read-only) from the app's database on every request.
  app.get("/api/owner-apps/:app/performance", { config: { perm: "app.settings" } }, async (req, reply) => {
    if (!dbApp(req, reply)) return;
    try { return await queue().run({ action: "owner_perf", app: req.params.app }, { timeoutMs: 45_000 }); } catch (e) { return failed(reply, e); }
  });
  app.get("/api/owner-apps/:app/database", { config: { perm: "app.settings" } }, async (req, reply) => {
    if (!dbApp(req, reply)) return;
    try { return await queue().run({ action: "owner_db_status", app: req.params.app }, { timeoutMs: 60_000 }); } catch (e) { return failed(reply, e); }
  });
  // { tags: [...exactly the waiting updates shown] }
  app.post("/api/owner-apps/:app/database/update", { config: { perm: "app.settings" } }, async (req, reply) => {
    const a = dbApp(req, reply); if (!a) return;
    const b = z.object({ tags: z.array(z.string().regex(/^\d{4}_[a-z0-9_]+$/)).max(100) }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "Reload the page and try again." });
    try {
      const r = await queue().run({ action: "owner_db_update", app: req.params.app, tags: b.data.tags }, { timeoutMs: 15 * 60_000 });
      await audit(db, req, "owner_app.db_update", a.unit, { applied: r.applied, backup: r.backup, installing: r.deploying });
      return r;
    } catch (e) {
      await audit(db, req, "owner_app.db_update_failed", a.unit, { tags: b.data.tags, error: e.message.slice(0, 300) });
      return failed(reply, e);
    }
  });
}
