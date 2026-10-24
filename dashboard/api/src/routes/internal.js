// Endpoints for scripts/host-agent.sh, which runs on the host (systemd timer) and does the things a
// container must not: `wg set`, restic restores, reading sshd/ufw/fail2ban state. Auth: x-internal-token.
import { z } from "zod";
import { setSetting } from "./overview.js";

export default async function internalRoutes(app, { ctx }) {
  const { db } = ctx;

  // Claims pending tasks atomically so two agents never run the same one.
  app.post("/api/internal/tasks/claim", { config: { internal: true } }, async () => {
    const { rows } = await db.query(
      `UPDATE host_tasks SET status = 'running' WHERE id IN (SELECT id FROM host_tasks WHERE status = 'pending' ORDER BY created_at LIMIT 10 FOR UPDATE SKIP LOCKED)
       RETURNING id, kind, payload`);
    return rows;
  });

  app.post("/api/internal/tasks/:id", { config: { internal: true } }, async (req) => {
    const b = z.object({ ok: z.boolean(), result: z.string().max(20000).default("") }).parse(req.body);
    await db.query("UPDATE host_tasks SET status = $2, result = $3, finished_at = now() WHERE id = $1", [req.params.id, b.ok ? "done" : "failed", b.result]);
    return { ok: true };
  });

  app.post("/api/internal/host-report", { config: { internal: true } }, async (req) => {
    const b = z.object({
      checks: z.array(z.object({ title: z.string(), detail: z.string(), ok: z.boolean() })),
      ports: z.array(z.object({ port: z.string(), what: z.string(), state: z.string() })),
      fail2ban: z.object({ recentBans: z.object({ attempts: z.number(), source: z.string() }).nullable().optional() }).optional(),
    }).parse(req.body);
    await setSetting(db, "host_report", { ...b, at: new Date().toISOString() });
    return { ok: true };
  });

  app.post("/api/internal/backup-runs", { config: { internal: true } }, async (req) => {
    const runs = z.array(z.object({ what: z.string(), dest: z.string(), size: z.string().optional(), status: z.string(), ok: z.boolean() })).parse(req.body);
    for (const r of runs) await db.query("INSERT INTO backup_runs (what, dest, size_label, status, ok) VALUES ($1,$2,$3,$4,$5)", [r.what, r.dest, r.size ?? null, r.status, r.ok]);
    return { ok: true };
  });

  app.post("/api/internal/restore-test", { config: { internal: true } }, async (req) => {
    const b = z.object({ ok: z.boolean(), detail: z.string().max(2000).optional() }).parse(req.body);
    await setSetting(db, "restore_test", { ...b, at: new Date().toISOString() });
    return { ok: true };
  });

  // Output of `wg show wg0 dump`, parsed by the agent.
  app.post("/api/internal/wg-stats", { config: { internal: true } }, async (req) => {
    const peers = z.array(z.object({ publicKey: z.string(), latestHandshake: z.number(), rx: z.number(), tx: z.number() })).parse(req.body);
    for (const p of peers) {
      await db.query("UPDATE vpn_devices SET last_handshake = CASE WHEN $2 > 0 THEN to_timestamp($2) ELSE last_handshake END, rx_bytes = $3, tx_bytes = $4 WHERE public_key = $1",
        [p.publicKey, p.latestHandshake, p.rx, p.tx]);
    }
    return { ok: true };
  });
}
