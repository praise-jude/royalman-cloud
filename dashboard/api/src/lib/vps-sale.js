// Customer VPS sales (migration 028). The portal sells; billing.js turns a paid 'vps' order item into a 'queued'
// row in `vps`; this worker (admin service only — it holds the Hetzner token) creates the server, keeps the root
// password sealed for the customer's account page, and runs the monthly cycle:
//   reminder 5 days before paid_until → 3-day grace → powered off ('suspended', routes/vps.js) → paid again: back on.
import crypto from "node:crypto";

export const VPS_OSES = ["Ubuntu 24.04", "Debian 12", "Rocky 9"];
export const VPS_LOCATIONS = {
  nbg1: { label: "Nuremberg, Germany", pool: "Hetzner · Nuremberg" },
  fsn1: { label: "Falkenstein, Germany", pool: "Hetzner · Falkenstein" },
  hel1: { label: "Helsinki, Finland", pool: "Hetzner · Helsinki" },
};
export const SSH_KEY_RE = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)) [A-Za-z0-9+/]{40,}={0,3}( [^\r\n]{0,100})?$/;

const fmtDate = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

// Cloud-init that adds the customer's SSH key for root (Hetzner images log in as root).
export function cloudInit(sshKey) {
  return sshKey ? `#cloud-config\nssh_authorized_keys:\n  - ${sshKey}\n` : undefined;
}

export function createVpsSales(ctx) {
  const { db, sealer, log } = ctx;
  const portalUrl = ctx.cfg.portalUrl || "";

  async function notify(customerId, kind, subject, body, key) {
    const { rows } = await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id", [customerId, kind, subject, body, key]);
    if (rows.length) await ctx.mailer?.deliver(rows[0].id).catch(() => {});
  }
  const telegram = (msg) => ctx.automation?.notify?.(msg)?.catch?.(() => {});

  async function provisionOne(v) {
    // Claim it so two passes never create the same server twice.
    const { rows: [mine] } = await db.query("UPDATE vps SET status = 'provisioning' WHERE id = $1 AND status = 'queued' RETURNING *", [v.id]);
    if (!mine) return;
    const provider = ctx.providers?.[v.provider];
    const fail = async (msg) => {
      await db.query("UPDATE vps SET status = 'failed', error = $2 WHERE id = $1", [v.id, msg.slice(0, 500)]);
      if (v.order_item_id) await db.query("UPDATE order_items SET status = 'failed', result = $2 WHERE id = $1", [v.order_item_id, JSON.stringify({ error: "server could not be created" })]);
      await telegram(`🔴 Customer VPS ${v.name} could not be created: ${msg}\nThe customer has paid — fix and retry in Admin → VPS, or refund.`);
      log?.error?.({ vps: v.name, err: msg }, "customer VPS create failed");
    };
    if (!provider) return fail(`${v.provider} is not configured`);
    const { rows: [plan] } = await db.query("SELECT * FROM vps_plans WHERE id = $1", [v.plan_id]);
    let r;
    try {
      r = await provider.create({ name: v.name, plan, os: v.os, location: v.location, userData: cloudInit(v.ssh_key) });
    } catch (e) { return fail(e.message); }
    await db.query("UPDATE vps SET provider_id = $2, ipv4 = COALESCE($3, ipv4), root_password_enc = $4, status = 'running', error = NULL WHERE id = $1",
      [v.id, r.providerId, r.ipv4, r.rootPassword ? await sealer.seal(r.rootPassword) : null]);
    if (v.order_item_id) {
      await db.query("UPDATE order_items SET status = 'done', result = $2 WHERE id = $1", [v.order_item_id, JSON.stringify({ vpsId: v.id, ip: r.ipv4 })]);
      const { rows: [it] } = await db.query("SELECT order_id FROM order_items WHERE id = $1", [v.order_item_id]);
      if (it) await ctx.billing?.refreshOrderStatus?.(it.order_id).catch(() => {});
    }
    await notify(v.customer_id, "vps_ready", `Your server ${v.name} is ready`,
      `Your ${plan.name} server is running.\n\nIP address: ${r.ipv4 ?? "(shown in your account in a minute)"}\nUser: root\nPassword: open ${portalUrl}/account/vps and press "Show password"${v.ssh_key ? " (or log in with the SSH key you gave us)" : ""}.\n\nConnect with: ssh root@${r.ipv4 ?? "<IP>"}\nPlease change the password after your first login. Paid until ${fmtDate(v.paid_until)}.`, `vps_ready:${v.id}`);
    await telegram(`🖥️ Customer VPS ${v.name} is up (${plan.name}, ${v.location}, ${r.ipv4}).`);
  }

  async function tick() {
    const { rows: queued } = await db.query("SELECT * FROM vps WHERE owner = 'customer' AND status = 'queued' AND deleted_at IS NULL ORDER BY created_at LIMIT 3");
    for (const v of queued) await provisionOne(v).catch((e) => log?.warn?.({ err: e.message }, "vps provision pass"));

    // Paid again after a suspension: power back on.
    const { rows: back } = await db.query("SELECT * FROM vps WHERE owner = 'customer' AND status = 'suspended' AND deleted_at IS NULL AND paid_until > now() AND provider_id IS NOT NULL");
    for (const v of back) {
      try {
        await ctx.providers[v.provider].powerOn(v.provider_id);
        await db.query("UPDATE vps SET status = 'running', suspended_at = NULL WHERE id = $1", [v.id]);
        await notify(v.customer_id, "vps_resumed", `Your server ${v.name} is back on`, `Thank you for renewing. ${v.name} has been switched back on and is paid until ${fmtDate(v.paid_until)}.`, `vps_resumed:${v.id}:${new Date(v.paid_until).toISOString()}`);
      } catch (e) { log?.warn?.({ vps: v.name, err: e.message }, "vps power on after renewal"); }
    }

    // Renewal reminder 5 days before the end, once per period.
    const { rows: soon } = await db.query(
      `SELECT v.*, p.name AS plan_name, p.price_ngn FROM vps v JOIN vps_plans p ON p.id = v.plan_id
       WHERE v.owner = 'customer' AND v.deleted_at IS NULL AND v.status = 'running' AND v.paid_until > now() AND v.paid_until <= now() + interval '5 days'
         AND (v.reminded_for IS NULL OR v.reminded_for <> v.paid_until)`);
    for (const v of soon) {
      await db.query("UPDATE vps SET reminded_for = paid_until WHERE id = $1", [v.id]);
      await notify(v.customer_id, "vps_renewal", `Renew your server ${v.name} before ${fmtDate(v.paid_until)}`,
        `Your ${v.plan_name} server ${v.name} (${v.ipv4 ?? ""}) is paid until ${fmtDate(v.paid_until)}. Renew for ₦${Number(v.price_ngn).toLocaleString("en-NG")} a month here: ${portalUrl}/account/vps\n\nIf it isn't renewed, the server is switched off 3 days after that date and deleted 14 days later.`, `vps_renewal:${v.id}:${new Date(v.paid_until).toISOString()}`);
    }
    return [];
  }

  return { tick, provisionOne };
}

// Unique, readable server names: vps-<8 hex>.
export const vpsName = () => `vps-${crypto.randomBytes(4).toString("hex")}`;
