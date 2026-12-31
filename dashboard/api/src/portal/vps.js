// Cloud VPS — what's on sale (public) and the customer's own servers (Lagos ones are set up by hand, see lib/vps-sale.js). Buying goes through the cart (billing.js,
// kind 'vps'); servers are created by the admin service (lib/vps-sale.js), which also does the power buttons,
// because only it holds the Hetzner token.
import { z } from "zod";
import { VPS_OSES, VPS_LOCATIONS, AUTO_LOCATIONS } from "../lib/vps-sale.js";

export default async function vpsPortalRoutes(app, { ctx }) {
  const { db, cfg, limiter, sealer } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });

  // Power buttons go to the admin service, which checks the server belongs to this customer.
  const bridge = ctx.vpsBridge ?? (async (op, vpsId, customerId) => {
    if (!cfg.serviceToken) throw Object.assign(new Error("not available right now"), { statusCode: 503 });
    const res = await fetch(`${cfg.adminInternalUrl}/api/service/vps`, {
      method: "POST", headers: { "content-type": "application/json", "x-service-token": cfg.serviceToken },
      body: JSON.stringify({ op, vpsId, customerId }), signal: AbortSignal.timeout(30000),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(j.error || "the server didn't answer — try again in a minute"), { statusCode: res.status >= 500 ? 502 : res.status });
    return j.result;
  });

  const plansOnSale = async () => (await db.query("SELECT * FROM vps_plans WHERE active AND on_sale ORDER BY price_ngn")).rows.map((p) => ({
    id: p.id, name: p.name, vcpu: p.vcpu, ramGb: p.ram_gb, diskGb: p.disk_gb, transferTb: p.transfer_tb, price: p.price_ngn * 100,
    // Lagos plans: fixed location, set up by our team (not in 2 minutes).
    location: p.location ?? null, manual: !!(p.location && VPS_LOCATIONS[p.location]?.manual),
  }));

  app.get("/api/vps/plans", { config: { public: true } }, async () => ({
    plans: await plansOnSale(),
    oses: VPS_OSES,
    locations: Object.entries(AUTO_LOCATIONS).map(([id, l]) => ({ id, label: l.label })),
  }));

  app.get("/api/account/vps", { config: { customer: true } }, async (req) => {
    const { rows } = await db.query(
      `SELECT v.*, p.name AS plan_name, p.vcpu, p.ram_gb, p.disk_gb, p.price_ngn FROM vps v JOIN vps_plans p ON p.id = v.plan_id
       WHERE v.customer_id = $1 AND v.owner = 'customer' AND v.deleted_at IS NULL ORDER BY v.created_at`, [req.customer.id]);
    return {
      servers: rows.map((v) => ({
        id: v.id, name: v.name, plan: v.plan_name, spec: `${v.vcpu} vCPU · ${v.ram_gb} GB RAM · ${v.disk_gb} GB disk`, os: v.os,
        location: VPS_LOCATIONS[v.location]?.label ?? v.pool, ip: v.ipv4, status: v.status, paidUntil: v.paid_until,
        price: v.price_ngn * 100, hasPassword: !!v.root_password_enc, sshKey: !!v.ssh_key,
        manual: v.provider === "manual", user: v.login_user || "root", autoRenew: !!v.auto_renew,
      })),
      onSale: (await plansOnSale()).length > 0,
    };
  });

  const own = async (req) => (await db.query("SELECT * FROM vps WHERE id = $1 AND customer_id = $2 AND owner = 'customer' AND deleted_at IS NULL", [req.params.id, req.customer.id]).catch(() => ({ rows: [] }))).rows[0];

  app.post("/api/account/vps/:id/password", { config: { customer: true } }, async (req, reply) => {
    const r = await limiter.take(`vps-pw:${req.customer.id}`, cfg.env === "test" ? 1000 : 10);
    if (!r.ok) return bad(reply, 429, "too many requests, slow down");
    const v = await own(req);
    if (!v) return bad(reply, 404, "server not found");
    if (!v.root_password_enc) return bad(reply, 404, "no password stored for this server (you chose to log in with your SSH key, or removed it)");
    return { password: await sealer.open(v.root_password_enc) };
  });

  // Automatic renewal from the wallet (lib/vps-sale.js), on or off per server.
  app.put("/api/account/vps/:id/auto-renew", { config: { customer: true } }, async (req, reply) => {
    const b = z.object({ on: z.boolean() }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "send { on: true } or { on: false }");
    const v = await own(req);
    if (!v) return bad(reply, 404, "server not found");
    if (["failed", "deleted"].includes(v.status)) return bad(reply, 409, `the server is ${v.status}`);
    await db.query("UPDATE vps SET auto_renew = $2 WHERE id = $1", [v.id, b.data.on]);
    return { ok: true, autoRenew: b.data.on };
  });

  // Once they have changed it on the server, the customer can remove our copy.
  app.delete("/api/account/vps/:id/password", { config: { customer: true } }, async (req, reply) => {
    const v = await own(req);
    if (!v) return bad(reply, 404, "server not found");
    await db.query("UPDATE vps SET root_password_enc = NULL WHERE id = $1", [v.id]);
    return { ok: true };
  });

  app.post("/api/account/vps/:id/:op", { config: { customer: true } }, async (req, reply) => {
    const op = z.enum(["reboot", "poweroff", "poweron"]).safeParse(req.params.op);
    if (!op.success) return bad(reply, 404, "unknown action");
    const r = await limiter.take(`vps-op:${req.customer.id}`, cfg.env === "test" ? 1000 : 10);
    if (!r.ok) return bad(reply, 429, "too many requests, slow down");
    const v = await own(req);
    if (!v) return bad(reply, 404, "server not found");
    if (v.provider === "manual") return bad(reply, 409, "restart this server from inside it (sudo reboot), or open a support ticket and we'll do it for you");
    try { return await bridge(op.data, v.id, req.customer.id); }
    catch (e) { return bad(reply, e.statusCode ?? 502, e.message); }
  });
}
