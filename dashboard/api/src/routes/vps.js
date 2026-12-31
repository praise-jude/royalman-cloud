// VPS service. Customer VPSs are provisioned ONLY after Korapay confirms the payment (verified server-side);
// the amount is always looked up on the server from the plan, never taken from the browser.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { randomToken } from "../lib/crypto.js";
import { POOLS } from "../adapters/vps.js";
import { getSetting } from "./overview.js";
import { createVpsSales, IPV4_RE } from "../lib/vps-sale.js";

const OSES = ["Ubuntu 24.04", "Debian 12", "Rocky 9", "Windows Server 2022"];
const naira = (n) => "₦" + Number(n).toLocaleString("en-NG");

export default async function vpsRoutes(app, { ctx }) {
  const { db, providers, cfg } = ctx;

  const providerFor = (name) => {
    const p = providers[name];
    if (!p) throw Object.assign(new Error(`${name} is not configured (set its API token in env/dashboard.env)`), { statusCode: 400 });
    return p;
  };
  const getVps = async (id) => {
    const { rows: [v] } = await db.query("SELECT v.*, p.name AS plan_name FROM vps v JOIN vps_plans p ON p.id = v.plan_id WHERE v.id = $1 AND v.deleted_at IS NULL", [id]).catch(() => ({ rows: [] }));
    if (!v) throw Object.assign(new Error("no such VPS"), { statusCode: 404 });
    return v;
  };
  const getPlan = async (id) => {
    const { rows: [p] } = await db.query("SELECT * FROM vps_plans WHERE id = $1 AND active", [id]);
    if (!p) throw Object.assign(new Error("unknown plan"), { statusCode: 400 });
    return p;
  };

  async function provision(v) {
    const plan = await getPlan(v.plan_id);
    const pool = POOLS[v.pool];
    const r = await providerFor(v.provider).create({ name: v.name, plan, os: v.os, location: pool?.location });
    await db.query("UPDATE vps SET provider_id = $2, ipv4 = COALESCE($3, ipv4), status = 'running' WHERE id = $1", [v.id, r.providerId, r.ipv4]);
  }

  app.get("/api/vps", { config: { perm: "read" } }, async () => {
    const { rows: plans } = await db.query(
      "SELECT p.*, (SELECT count(*)::int FROM vps v WHERE v.plan_id = p.id AND v.deleted_at IS NULL AND v.status <> 'pending_payment') AS active_count FROM vps_plans p WHERE p.active ORDER BY p.price_ngn");
    const { rows: list } = await db.query(
      `SELECT v.*, p.name AS plan_name, p.supplier, p.supplier_cost, c.email AS customer_email FROM vps v JOIN vps_plans p ON p.id = v.plan_id
       LEFT JOIN customers c ON c.id = v.customer_id WHERE v.deleted_at IS NULL ORDER BY (v.status = 'setup') DESC, v.owner, v.created_at`);
    // Only locations you can actually use: a provider with its API token set. "Hetzner · Frankfurt" is an old
    // name for Falkenstein (fsn1), kept so older servers still resolve, but not offered again.
    const usable = Object.keys(POOLS).filter((name) => providers[POOLS[name].provider] && name !== "Hetzner · Frankfurt");
    return {
      pools: await getSetting(db, "vps_pools", usable.map((name) => ({ name, kind: `${POOLS[name].provider} · ${POOLS[name].location ?? "own hardware"}`, tag: POOLS[name].provider === "proxmox" ? "OWN" : "RESELL", configured: true }))),
      poolNames: usable,
      oses: OSES,
      plans: plans.map((p) => ({ id: p.id, name: p.name, spec: `${p.vcpu} vCPU · ${p.ram_gb} GB${p.extra ? ` · ${p.extra}` : ` · ${p.disk_gb} GB NVMe · ${p.transfer_tb} TB`}`, price: naira(p.price_ngn), priceNgn: p.price_ngn, count: `${p.active_count} active`, manual: !!p.supplier, supplier: p.supplier, supplierCost: p.supplier_cost, onSale: p.on_sale })),
      list: list.map((v) => ({
        id: v.id, name: v.name, ip: v.ipv4 ?? "—", os: v.os, plan: v.plan_name, where: v.pool, owner: v.owner, status: v.status,
        manual: v.provider === "manual", supplier: v.supplier, supplierCost: v.supplier_cost, supplierRef: v.supplier_ref, supplierRenewsAt: v.supplier_renews_at,
        paidUntil: v.paid_until, customer: v.customer_email, user: v.login_user,
      })),
    };
  });

  app.post("/api/vps", { config: { perm: "vps.manage" } }, async (req, reply) => {
    const b = z.object({
      pool: z.enum(Object.keys(POOLS)), planId: z.string(), os: z.enum(OSES), owner: z.enum(["customer", "internal"]),
      name: z.string().regex(/^[a-z0-9][a-z0-9-]{2,40}$/).optional(), customerEmail: z.string().email().optional(), customerName: z.string().max(80).optional(),
    }).parse(req.body);
    const plan = await getPlan(b.planId);
    const pool = POOLS[b.pool];
    if (b.os === "Windows Server 2022" && pool.provider !== "proxmox") return reply.code(400).send({ error: "Windows images are only offered from your own Proxmox templates (license required)" });
    if (b.owner === "customer" && !b.customerEmail) return reply.code(400).send({ error: "customer email required" });
    const name = b.name ?? `${b.owner === "customer" ? "cust" : "int"}-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, "x")}`;
    let customerId = null;
    if (b.owner === "customer") {
      const { rows: [c] } = await db.query("INSERT INTO customers (email, name) VALUES ($1, $2) ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING id", [b.customerEmail.toLowerCase(), b.customerName ?? b.customerEmail]);
      customerId = c.id;
    }
    const { rows: [v] } = await db.query(
      "INSERT INTO vps (name, provider, pool, plan_id, customer_id, owner, os, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
      [name, pool.provider, b.pool, plan.id, customerId, b.owner, b.os, b.owner === "customer" ? "pending_payment" : "provisioning"],
    ).catch((e) => { throw e.code === "23505" ? Object.assign(new Error(`name ${name} in use`), { statusCode: 409 }) : e; });

    if (b.owner === "customer") {
      const reference = `rvps_${v.id.replace(/-/g, "").slice(0, 16)}`;
      await db.query("INSERT INTO invoices (customer_id, vps_id, plan_id, amount_kobo, reference) VALUES ($1,$2,$3,$4,$5)", [customerId, v.id, plan.id, plan.price_ngn * 100, reference]);
      await audit(db, req, "vps.order", name, { plan: plan.id, pool: b.pool, reference });
      return reply.code(202).send({ id: v.id, name, status: "pending_payment", reference, amount: naira(plan.price_ngn), note: "Provisioning starts after Korapay confirms payment" });
    }
    const r = await ctx.automation.request({ kind: "vps.create_internal", title: `Create internal VPS ${name}`, summary: `${plan.name} · ${b.os} · ${b.pool}`, payload: { vpsId: v.id }, req });
    if (r.status === "pending") await db.query("UPDATE vps SET status = 'awaiting_approval' WHERE id = $1", [v.id]);
    if (r.status === "pending") return reply.code(202).send({ id: v.id, name, status: "awaiting_approval", approvalId: r.approvalId });
    return reply.code(201).send({ id: v.id, name, status: "running" });
  });

  ctx.automation.register("vps.create_internal", async ({ vpsId }) => {
    const { rows: [v] } = await db.query("SELECT * FROM vps WHERE id = $1", [vpsId]);
    await provision(v).catch(async (e) => { await db.query("UPDATE vps SET status = 'failed' WHERE id = $1", [v.id]); throw e; });
    return { ok: true, auditDetail: { vps: v.name } };
  });
  ctx.automation.register("vps.reinstall", async ({ vpsId, os }) => runAction(await getVps(vpsId), "reinstall", { os }));
  ctx.automation.register("vps.delete", async ({ vpsId }) => runAction(await getVps(vpsId), "delete", {}));
  ctx.automation.register("vps.delete_unpaid", async ({ vpsId }) => {
    const v = await getVps(vpsId);
    if (v.provider !== "manual") return runAction(v, "delete", {});
    await db.query("UPDATE vps SET status = 'deleted', deleted_at = now(), supplier_renews_at = NULL WHERE id = $1", [v.id]);
    return { ok: true, auditDetail: { vps: v.name, manual: true } };
  });
  ctx.automation.register("vps.suspend_unpaid", async ({ vpsId }) => {
    const v = await getVps(vpsId);
    if (v.provider_id) await providerFor(v.provider).powerOff(v.provider_id);
    await db.query("UPDATE vps SET status = 'suspended', suspended_at = now() WHERE id = $1", [v.id]);
    if (v.provider === "manual") await ctx.automation.notify(`🔴 ${v.name} (${v.ipv4 ?? "Lagos"}) wasn't renewed — switch it off in the supplier's panel now, and cancel it there if you don't want to pay for another month.`).catch(() => {});
    if (v.customer_id) {
      const { rows } = await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,'vps_suspended',$2,$3,$4) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id",
        [v.customer_id, `Your server ${v.name} has been switched off`, `${v.name} was not renewed, so it has been switched off. Your files are still there. Renew at ${cfg.portalUrl}/account/vps within 14 days and it comes straight back on; after that the server is deleted.`, `vps_suspended:${v.id}:${new Date(v.paid_until).toISOString()}`]);
      if (rows.length) await ctx.mailer?.deliver(rows[0].id).catch(() => {});
    }
    return { ok: true, auditDetail: { vps: v.name } };
  });

  // Billing lifecycle: 3-day grace → suspend (power off) → delete after 14 days. Each step emails/Telegrams.
  ctx.automation.addCheck(async () => {
    const out = [];
    const { rows: overdue } = await db.query("SELECT * FROM vps WHERE owner = 'customer' AND deleted_at IS NULL AND status IN ('running', 'stopped') AND paid_until < now() - interval '3 days'");
    for (const v of overdue) out.push({ kind: "vps.suspend_unpaid", dedupeKey: `vps.suspend:${v.id}`, title: `Suspend unpaid VPS ${v.name}`, summary: `Payment overdue since ${new Date(v.paid_until).toDateString()} (3-day grace over). ${v.provider === "manual" ? "Lagos server: switch it off in the supplier's panel too." : "The server is powered off, not deleted."}`, payload: { vpsId: v.id } });
    const { rows: stale } = await db.query("SELECT * FROM vps WHERE owner = 'customer' AND deleted_at IS NULL AND status = 'suspended' AND paid_until < now() - interval '14 days'");
    for (const v of stale) out.push({ kind: "vps.delete_unpaid", dedupeKey: `vps.delete_unpaid:${v.id}`, title: `Delete unpaid VPS ${v.name}`, summary: `Unpaid for 14+ days and suspended since ${new Date(v.suspended_at).toDateString()}. ${v.provider === "manual" ? "Lagos server: cancel it with the supplier, then approve to remove it here." : "A final snapshot is kept 7 days."}`, payload: { vpsId: v.id } });
    return out;
  });

  app.post("/api/vps/:id/actions/:action", { config: { perm: "vps.manage" } }, async (req, reply) => {
    const v = await getVps(req.params.id);
    const action = z.enum(["reboot", "snapshot", "resize", "reinstall", "delete", "console"]).parse(req.params.action);
    const b = z.object({ confirm: z.string().optional(), planId: z.string().optional(), os: z.enum(OSES).optional() }).parse(req.body ?? {});
    if (["reinstall", "delete"].includes(action) && b.confirm !== v.name) return reply.code(400).send({ error: `type ${v.name} to confirm` });
    if (v.provider === "manual") {
      // Lagos servers live in the supplier's panel; here we only take them off our books.
      if (action !== "delete") return reply.code(409).send({ error: "this Lagos server is managed in the supplier's panel — do that there" });
      await db.query("UPDATE vps SET status = 'deleted', deleted_at = now(), supplier_renews_at = NULL WHERE id = $1", [v.id]);
      await audit(db, req, "vps.delete", v.name, { manual: true });
      return { ok: true, note: "Removed here. Make sure it's cancelled with the supplier too, or they keep charging you." };
    }
    if (!v.provider_id) return reply.code(409).send({ error: `VPS is ${v.status}` });
    if (action === "reinstall" || action === "delete") {
      const r = await ctx.automation.request({
        kind: `vps.${action}`, title: `${action === "delete" ? "Delete" : "Reinstall"} VPS ${v.name}`,
        summary: action === "delete" ? `Destroys ${v.name} (${v.owner}). A final snapshot is kept for 7 days.` : `Wipes the disk and installs ${b.os ?? v.os}.`,
        payload: { vpsId: v.id, os: b.os }, dedupeKey: `vps.${action}:${v.id}`, req,
      });
      return reply.code(202).send(r.status === "pending" ? { pending: true, approvalId: r.approvalId } : r.result);
    }
    const result = await runAction(v, action, b);
    await audit(db, req, `vps.${action}`, v.name, action === "resize" ? { plan: b.planId } : undefined);
    return result;
  });

  // Lagos VPS: the owner bought it from the supplier and pastes the details here. Sent again later, it corrects them.
  app.post("/api/vps/:id/fulfil", { config: { perm: "vps.manage" } }, async (req, reply) => {
    const v = await getVps(req.params.id);
    if (v.provider !== "manual") return reply.code(409).send({ error: "only Lagos servers are set up by hand" });
    if (!["setup", "running", "stopped", "suspended"].includes(v.status)) return reply.code(409).send({ error: `the server is ${v.status}` });
    const b = z.object({
      ip: z.string().trim().regex(IPV4_RE, "that isn't an IPv4 address (like 169.255.57.45)"),
      user: z.string().trim().regex(/^[a-z_][a-z0-9_-]{0,31}$/i, "the login user is one word, like root").optional().or(z.literal("")),
      password: z.string().max(200).optional().or(z.literal("")),
      supplierRef: z.string().trim().max(100).optional().or(z.literal("")),
      supplierRenewsAt: z.string().trim().optional().or(z.literal("")),
    }).parse(req.body ?? {});
    if (v.status === "setup" && !b.password) return reply.code(400).send({ error: "paste the login password the supplier gave you (the customer sees it in their account)" });
    let renews = null;
    if (b.supplierRenewsAt) {
      renews = new Date(b.supplierRenewsAt);
      if (Number.isNaN(+renews) || renews < new Date() || renews > new Date(Date.now() + 400 * 86400e3)) return reply.code(400).send({ error: "the supplier's renewal date must be a date in the next year" });
    }
    await ctx.vpsSales.fulfil(v, { ip: b.ip, user: b.user, password: b.password, supplierRef: b.supplierRef, supplierRenewsAt: renews });
    await audit(db, req, v.status === "setup" ? "vps.fulfil" : "vps.update_details", v.name, { ip: b.ip });
    return { ok: true, status: "running" };
  });

  async function runAction(v, action, b) {
    const p = providerFor(v.provider);
    let result = { ok: true };
    switch (action) {
      case "reboot": await p.reboot(v.provider_id); break;
      case "snapshot": {
        const ref = await p.snapshot(v.provider_id, `${v.name}-${new Date().toISOString().slice(0, 10)}`);
        await db.query("INSERT INTO snapshots (vps_id, provider_ref, kind, expires_at) VALUES ($1,$2,'manual', now() + interval '7 days')", [v.id, ref]);
        result.snapshot = ref; break;
      }
      case "resize": {
        const [cur, next] = [await getPlan(v.plan_id), await getPlan(b.planId)];
        if (next.disk_gb < cur.disk_gb) throw Object.assign(new Error("disks can only grow — pick a plan with at least as much disk"), { statusCode: 400 });
        await p.resize(v.provider_id, next);
        await db.query("UPDATE vps SET plan_id = $2 WHERE id = $1", [v.id, next.id]);
        break;
      }
      case "reinstall": await p.reinstall(v.provider_id, b.os ?? v.os); await db.query("UPDATE vps SET os = $2 WHERE id = $1", [v.id, b.os ?? v.os]); break;
      case "delete": {
        // A final snapshot is kept for 7 days before the server is destroyed.
        const ref = await p.snapshot(v.provider_id, `${v.name}-final`).catch(() => null);
        if (ref) await db.query("INSERT INTO snapshots (vps_id, provider_ref, kind, expires_at) VALUES ($1,$2,'final', now() + interval '7 days')", [v.id, ref]);
        await p.remove(v.provider_id);
        await db.query("UPDATE vps SET status = 'deleted', deleted_at = now() WHERE id = $1", [v.id]);
        result.finalSnapshot = ref; break;
      }
      case "console": result = await p.console(v.provider_id); break;
    }
    return result;
  }

  // Customer VPSs bought in the portal cart: create queued servers, power renewed ones back on, send reminders.
  ctx.vpsSales = createVpsSales(ctx);
  ctx.automation.addCheck(() => ctx.vpsSales.tick());

  // Portal → power buttons on the customer's own server (private network, service token).
  app.post("/api/service/vps", { config: { service: true } }, async (req, reply) => {
    const b = z.object({ op: z.enum(["reboot", "poweroff", "poweron"]), vpsId: z.string().uuid(), customerId: z.string().uuid() }).parse(req.body);
    const { rows: [v] } = await db.query("SELECT * FROM vps WHERE id = $1 AND customer_id = $2 AND owner = 'customer' AND deleted_at IS NULL", [b.vpsId, b.customerId]);
    if (!v) return reply.code(404).send({ error: "server not found" });
    if (v.status === "suspended") return reply.code(409).send({ error: "this server is switched off for non-payment — renew it and it comes back on within a minute" });
    if (v.provider === "manual") return reply.code(409).send({ error: "restart this server from inside it (sudo reboot), or open a support ticket and we'll do it for you" });
    if (!v.provider_id || !["running", "stopped"].includes(v.status)) return reply.code(409).send({ error: `the server is ${v.status}` });
    const p = providerFor(v.provider);
    if (b.op === "reboot") await p.reboot(v.provider_id);
    if (b.op === "poweroff") { await p.powerOff(v.provider_id); await db.query("UPDATE vps SET status = 'stopped' WHERE id = $1", [v.id]); }
    if (b.op === "poweron") { await p.powerOn(v.provider_id); await db.query("UPDATE vps SET status = 'running' WHERE id = $1", [v.id]); }
    await audit(db, { user: null }, `vps.customer_${b.op}`, v.name);
    return { result: { ok: true, status: b.op === "poweroff" ? "stopped" : "running" } };
  });

  // Paid VPS invoices (the shared Korapay webhook confirms them). Provisioning happens only here,
  // after the payment was verified; the portal service records payment and the check below picks it up.
  async function onVpsPaid(inv) {
    await db.query("UPDATE vps SET paid_until = GREATEST(COALESCE(paid_until, now()), now()) + interval '30 days' WHERE id = $1", [inv.vps_id]);
    const v = await getVps(inv.vps_id);
    if (v.status === "suspended" && v.provider_id) {
      await providerFor(v.provider).powerOn(v.provider_id);
      await db.query("UPDATE vps SET status = 'running', suspended_at = NULL WHERE id = $1", [v.id]);
    }
    if (v.status === "pending_payment") {
      await db.query("UPDATE vps SET status = 'provisioning' WHERE id = $1", [v.id]);
      await provision(v).catch(async (e) => { await db.query("UPDATE vps SET status = 'failed' WHERE id = $1", [v.id]); app.log.error(e); });
    }
    await audit(db, { user: null }, "billing.paid", inv.reference, { kobo: inv.amount_kobo });
  }
  ctx.hooks.onVpsPaid = onVpsPaid;
  ctx.automation.addCheck(async () => {
    const { rows } = await db.query("SELECT i.* FROM invoices i JOIN vps v ON v.id = i.vps_id WHERE i.status = 'paid' AND v.status = 'pending_payment'");
    for (const inv of rows) await onVpsPaid(inv);
    return [];
  });
}
