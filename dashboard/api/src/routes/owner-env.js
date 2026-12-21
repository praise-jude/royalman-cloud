// Admin → Variables: see and change the settings of the owner's own apps (Forex AI, Wealthora, Royal Chat), then
// restart the app, like Railway's Variables tab. The file itself is read and written by the root helper
// (hostctl owner_env_get / owner_env_set); secret values never come back here. Admin only; every change is audited
// (names only, never values).
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { createHostQueue } from "../lib/hosting.js";
import { OWNER_APPS, checkChanges, isOwnerApp } from "../lib/hosting-config.js";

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
    ({ apps: Object.entries(OWNER_APPS).map(([id, a]) => ({ id, name: a.name, unit: a.unit, buildTime: !!a.buildTime })) }));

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
}

