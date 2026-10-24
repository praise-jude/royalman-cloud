// VPN: Royal-VPN exit nodes/plans (read from the platform) and the team WireGuard server.
// Team devices: the keypair is generated in the browser; only the PUBLIC key reaches this API.
// Peers are applied on the host by scripts/host-agent.sh (wg set …), queued here as host tasks.
import { z } from "zod";
import { audit } from "../lib/audit.js";

const WG_KEY = z.string().refine((k) => { try { return Buffer.from(k, "base64").length === 32 && k.length === 44; } catch { return false; } }, "not a WireGuard public key");

export function nextIp(subnet, used) {
  const [base, bits] = subnet.split("/");
  if (Number(bits) !== 24) throw new Error("WG_SUBNET must be a /24");
  const prefix = base.split(".").slice(0, 3).join(".");
  for (let i = 2; i < 255; i++) if (!used.has(`${prefix}.${i}`)) return `${prefix}.${i}`;
  throw Object.assign(new Error("no free addresses in the VPN subnet"), { statusCode: 409 });
}

export default async function vpnRoutes(app, { ctx }) {
  const { db, cfg } = ctx;

  app.get("/api/vpn", { config: { perm: "read" } }, async () => {
    const nodes = (await db.query("SELECT * FROM vpn_nodes ORDER BY sort, city")).rows;
    const plans = (await db.query("SELECT * FROM vpn_plans ORDER BY sort")).rows;
    const devices = (await db.query("SELECT d.*, u.name AS owner FROM vpn_devices d LEFT JOIN users u ON u.id = d.user_id ORDER BY d.ip")).rows;
    return {
      nodes, plans,
      devices: devices.map((d) => ({
        id: d.id, name: d.name, ip: d.ip, owner: d.owner, revoked: !!d.revoked_at, lastHandshake: d.last_handshake,
        usedGb: (Number(d.rx_bytes) + Number(d.tx_bytes)) / 1e9, quotaGb: d.quota_gb,
      })),
      server: { endpoint: cfg.server.wgEndpoint, publicKey: cfg.server.wgServerPublicKey, subnet: cfg.server.wgSubnet, dns: cfg.server.wgDns },
    };
  });

  app.post("/api/vpn/devices", { config: { perm: "vpn.manage" } }, async (req, reply) => {
    const b = z.object({ name: z.string().min(2).max(80), publicKey: WG_KEY, userId: z.string().uuid().optional() }).parse(req.body);
    if (!cfg.server.wgServerPublicKey || !cfg.server.wgEndpoint) {
      if (!cfg.demo) return reply.code(503).send({ error: "set WG_ENDPOINT and WG_SERVER_PUBLIC_KEY first" });
    }
    const used = new Set((await db.query("SELECT ip FROM vpn_devices")).rows.map((r) => r.ip));
    used.add(cfg.server.wgSubnet.split("/")[0].replace(/\.0$/, ".1"));
    const ip = nextIp(cfg.server.wgSubnet, used);
    const device = await db.tx(async (t) => {
      const { rows: [d] } = await t.query("INSERT INTO vpn_devices (name, user_id, ip, public_key) VALUES ($1,$2,$3,$4) RETURNING *", [b.name, b.userId ?? req.user.id, ip, b.publicKey]);
      await t.query("INSERT INTO host_tasks (kind, payload, created_by) VALUES ('wg.add_peer', $1, $2)", [JSON.stringify({ publicKey: b.publicKey, ip }), req.user.name]);
      return d;
    }).catch((e) => { throw e.code === "23505" ? Object.assign(new Error("that key is already registered"), { statusCode: 409 }) : e; });
    await audit(db, req, "vpn.device_add", b.name, { ip });
    return reply.code(201).send({
      id: device.id, ip,
      server: { endpoint: cfg.server.wgEndpoint || "vpn.example.com:51820", publicKey: cfg.server.wgServerPublicKey || "DEMO-SERVER-PUBLIC-KEY-NOT-REAL=", dns: cfg.server.wgDns, subnet: cfg.server.wgSubnet },
      expiresInSec: 600,
    });
  });

  async function revoke(id, actorName) {
    const { rows: [d] } = await db.query("UPDATE vpn_devices SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING *", [id]).catch(() => ({ rows: [] }));
    if (!d) return null;
    await db.query("INSERT INTO host_tasks (kind, payload, created_by) VALUES ('wg.remove_peer', $1, $2)", [JSON.stringify({ publicKey: d.public_key }), actorName]);
    return d;
  }

  // Revoking is always immediate — it only ever reduces access.
  app.post("/api/vpn/devices/:id/revoke", { config: { perm: "vpn.manage" } }, async (req, reply) => {
    const d = await revoke(req.params.id, req.user.name);
    if (!d) return reply.code(404).send({ error: "no active device" });
    await audit(db, req, "vpn.device_revoke", d.name, { ip: d.ip });
    return { ok: true };
  });

  ctx.automation.register("vpn.revoke_stale", async ({ deviceId }, actor) => {
    const d = await revoke(deviceId, actor.name);
    return { ok: true, revoked: !!d };
  });
  ctx.automation.addCheck(async () => {
    const { rows } = await db.query("SELECT * FROM vpn_devices WHERE revoked_at IS NULL AND COALESCE(last_handshake, created_at) < now() - interval '30 days'");
    return rows.map((d) => ({
      kind: "vpn.revoke_stale", dedupeKey: `vpn.revoke_stale:${d.id}`, title: `Revoke unused device ${d.name}`,
      summary: `${d.ip} has not connected for ${Math.floor((Date.now() - new Date(d.last_handshake ?? d.created_at)) / 86400000)} days. Unused keys are a risk if the device is lost.`,
      payload: { deviceId: d.id },
    }));
  });

  // "Add location": records the planned exit node. Creating its VPS happens on the VPS screen;
  // the node goes LIVE once its status agent reports and it is added to Royal-VPN's REAL_SERVERS.
  app.post("/api/vpn/nodes", { config: { perm: "vpn.manage" } }, async (req, reply) => {
    const b = z.object({ id: z.string().regex(/^[a-z0-9-]{2,20}$/), city: z.string().min(2).max(60), host: z.string().max(80).default("not provisioned") }).parse(req.body);
    await db.query("INSERT INTO vpn_nodes (id, city, host, status, sort) VALUES ($1,$2,$3,'SOON', 100)", [b.id, b.city, b.host])
      .catch((e) => { throw e.code === "23505" ? Object.assign(new Error("node id exists"), { statusCode: 409 }) : e; });
    await audit(db, req, "vpn.node_add", b.id, { city: b.city });
    return reply.code(201).send({ ok: true });
  });
}
