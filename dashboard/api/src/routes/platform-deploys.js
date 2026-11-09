// Deploys of Royalman Cloud itself (scripts/linux/deploy.mjs on the Linux VPS): history, full build logs (read
// while they're being written) and a "Deploy now" request. The deploy script runs as root and keeps its files in
// PLATFORM_DEPLOY_DIR; this service only reads them, and asks for a deploy by dropping a `request` file there,
// which royalman-deploy.path picks up at once.
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { audit } from "../lib/audit.js";

const ID = /^[0-9T]{15}-[0-9a-f]{7}$/;
const MAX_CHUNK = 512 * 1024;

export default async function platformDeployRoutes(app, { ctx }) {
  const { db, cfg } = ctx;
  const dir = cfg.platformDeployDir;
  const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };

  app.get("/api/platform/deploys", { config: { perm: "read" } }, async () => {
    const enabled = fs.existsSync(dir);
    const request = enabled ? readJson(path.join(dir, "request"), null) : null;
    return {
      enabled, repo: cfg.deploy.repo, branch: cfg.deploy.branch,
      history: enabled ? readJson(path.join(dir, "history.json"), []) : [],
      requested: request,
    };
  });

  // Log text from byte `from` on, so the page can follow a running deploy without re-reading everything.
  app.get("/api/platform/deploys/:id/log", { config: { perm: "read" } }, async (req, reply) => {
    const { id } = req.params;
    const from = Math.max(0, Number(req.query.from) || 0);
    if (!ID.test(id)) return reply.code(400).send({ error: "invalid deploy id" });
    const file = path.join(dir, `${id}.log`);
    if (!fs.existsSync(file)) return reply.code(404).send({ error: "no log for this deploy" });
    const size = fs.statSync(file).size;
    if (from >= size) return { text: "", next: size, size };
    const len = Math.min(size - from, MAX_CHUNK);
    const buf = Buffer.alloc(len);
    const fd = fs.openSync(file, "r");
    try { fs.readSync(fd, buf, 0, len, from); } finally { fs.closeSync(fd); }
    return { text: buf.toString("utf8"), next: from + len, size };
  });

  app.post("/api/platform/deploys/run", { config: { perm: "automation.manage" } }, async (req, reply) => {
    z.object({}).passthrough().parse(req.body ?? {});
    if (!fs.existsSync(dir)) return reply.code(409).send({ error: "push-to-deploy isn't set up on this server" });
    const file = path.join(dir, "request");
    if (fs.existsSync(file)) return reply.code(409).send({ error: "a deploy is already requested" });
    const request = { by: req.user?.name || req.user?.email || "dashboard", at: new Date().toISOString() };
    fs.writeFileSync(file, JSON.stringify(request));
    await audit(db, req, "platform.deploy_requested", cfg.deploy.branch, null);
    return { ok: true, requested: request };
  });
}
