// Customer VPS sales (migration 028). The portal sells; billing.js turns a paid 'vps' order item into a 'queued'
// row in `vps`; this worker (admin service only — it holds the Hetzner token) creates the server, keeps the root
// password sealed for the customer's account page, and runs the monthly cycle:
//   reminder 5 days before paid_until → 3-day grace → powered off ('suspended', routes/vps.js) → paid again: back on.
import crypto from "node:crypto";
import { walletMove } from "./vtu.js";

export const VPS_OSES = ["Ubuntu 24.04", "Debian 12", "Rocky 9"];
export const VPS_LOCATIONS = {
  nbg1: { label: "Nuremberg, Germany", pool: "Hetzner · Nuremberg" },
  fsn1: { label: "Falkenstein, Germany", pool: "Hetzner · Falkenstein" },
  hel1: { label: "Helsinki, Finland", pool: "Hetzner · Helsinki" },
  // Resold by hand: only Lagos plans are sold here, and the owner sets each server up (see fulfil below).
  lagos: { label: "Lagos, Nigeria", pool: "Lagos (set up by hand)", manual: true },
};
// Locations a customer picks for the automatic (Hetzner) plans.
export const AUTO_LOCATIONS = Object.fromEntries(Object.entries(VPS_LOCATIONS).filter(([, l]) => !l.manual));
export const IPV4_RE = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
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
    const { rows: queued } = await db.query("SELECT * FROM vps WHERE owner = 'customer' AND status = 'queued' AND provider <> 'manual' AND deleted_at IS NULL ORDER BY created_at LIMIT 3");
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

    // Renewal reminder 5 days before the end (10 for Lagos servers, so they pay before the supplier charges us), once per period.
    const { rows: soon } = await db.query(
      `SELECT v.*, p.name AS plan_name, p.price_ngn FROM vps v JOIN vps_plans p ON p.id = v.plan_id
       WHERE v.owner = 'customer' AND v.deleted_at IS NULL AND v.status = 'running' AND v.paid_until > now()
         AND v.paid_until <= now() + CASE WHEN v.provider = 'manual' THEN interval '10 days' ELSE interval '5 days' END
         AND (v.reminded_for IS NULL OR v.reminded_for <> v.paid_until)`);
    for (const v of soon) {
      await db.query("UPDATE vps SET reminded_for = paid_until WHERE id = $1", [v.id]);
      if (v.auto_renew) {
        await notify(v.customer_id, "vps_renewal", `${v.name} renews from your wallet soon`,
          `Your ${v.plan_name} server ${v.name} is paid until ${fmtDate(v.paid_until)}. Automatic renewal is on, so ₦${Number(v.price_ngn).toLocaleString("en-NG")} for the next month will be taken from your Royalman wallet a few days before that date.\n\nPlease make sure your wallet has enough: ${portalUrl}/account/wallet\nYou can switch automatic renewal off here: ${portalUrl}/account/vps`, `vps_renewal:${v.id}:${new Date(v.paid_until).toISOString()}`);
        continue;
      }
      await notify(v.customer_id, "vps_renewal", `Renew your server ${v.name} before ${fmtDate(v.paid_until)}`,
        `Your ${v.plan_name} server ${v.name} (${v.ipv4 ?? ""}) is paid until ${fmtDate(v.paid_until)}. Renew for ₦${Number(v.price_ngn).toLocaleString("en-NG")} a month here: ${portalUrl}/account/vps\n\nIf it isn't renewed, the server is switched off 3 days after that date and deleted 14 days later.`, `vps_renewal:${v.id}:${new Date(v.paid_until).toISOString()}`);
    }

    await autoRenewPass();
    await manualPass();
    return [];
  }

  // Automatic renewal from the wallet, one month at a time, a few days before the end (9 for Lagos servers, so the
  // customer has paid before the supplier charges us). A server switched off for non-payment comes back on as usual.
  async function autoRenewPass() {
    const { rows } = await db.query(
      `SELECT v.*, p.name AS plan_name, p.price_ngn FROM vps v JOIN vps_plans p ON p.id = v.plan_id
       WHERE v.owner = 'customer' AND v.auto_renew AND v.deleted_at IS NULL AND v.status IN ('running', 'stopped', 'suspended') AND v.paid_until IS NOT NULL
         AND v.paid_until <= now() + CASE WHEN v.provider = 'manual' THEN interval '9 days' ELSE interval '3 days' END
         AND v.paid_until > now() - interval '14 days' AND (v.auto_renewed_for IS NULL OR v.auto_renewed_for <> v.paid_until)`);
    for (const v of rows) {
      const price = Number(v.price_ngn) * 100;
      try {
        const done = await db.tx(async (t) => {
          // Claim this period first, so two passes can't both charge it.
          const { rowCount } = await t.query("UPDATE vps SET auto_renewed_for = paid_until WHERE id = $1 AND paid_until = $2 AND (auto_renewed_for IS NULL OR auto_renewed_for <> paid_until)", [v.id, v.paid_until]);
          if (!rowCount) return null;
          await walletMove(t, v.customer_id, -price, "charge", `Server ${v.name} (${v.plan_name}): automatic renewal, 1 month`);
          return (await t.query("UPDATE vps SET paid_until = GREATEST(paid_until, now()) + interval '1 month', low_balance_for = NULL WHERE id = $1 RETURNING paid_until", [v.id])).rows[0];
        });
        if (!done) continue;
        await notify(v.customer_id, "vps_auto_renewed", `${v.name} renewed from your wallet`,
          `₦${Number(v.price_ngn).toLocaleString("en-NG")} was taken from your Royalman wallet to renew ${v.name} (${v.plan_name}) for one month. It is now paid until ${fmtDate(done.paid_until)}.\n\nManage your server: ${portalUrl}/account/vps`, `vps_auto_renewed:${v.id}:${new Date(done.paid_until).toISOString()}`);
      } catch (e) {
        if (e.statusCode !== 402) { log?.warn?.({ vps: v.name, err: e.message }, "vps auto renew"); continue; }
        // Not enough in the wallet: ask once for this period (the next pass tries again after a top-up).
        if (v.low_balance_for && +new Date(v.low_balance_for) === +new Date(v.paid_until)) continue;
        await db.query("UPDATE vps SET low_balance_for = paid_until WHERE id = $1", [v.id]);
        await notify(v.customer_id, "vps_renewal", `Top up your wallet to renew ${v.name}`,
          `We tried to renew ${v.name} (${v.plan_name}) automatically, but your Royalman wallet doesn't have ₦${Number(v.price_ngn).toLocaleString("en-NG")}. Top up here and it renews by itself within the hour: ${portalUrl}/account/wallet\n\nIt is paid until ${fmtDate(v.paid_until)}. If it isn't renewed, the server is switched off 3 days after that date.`, `vps_low_balance:${v.id}:${new Date(v.paid_until).toISOString()}`);
      }
    }
  }

  // ---- Lagos servers, resold by hand (no supplier API) ----

  // New paid orders: tell the owner what to buy (again every 12 hours until it's done), and tell the customer it's coming.
  async function manualPass() {
    const { rows: waiting } = await db.query(
      `SELECT v.*, p.name AS plan_name, p.vcpu, p.ram_gb, p.disk_gb, p.supplier, p.supplier_cost, c.email FROM vps v
       JOIN vps_plans p ON p.id = v.plan_id JOIN customers c ON c.id = v.customer_id
       WHERE v.provider = 'manual' AND v.status = 'setup' AND v.deleted_at IS NULL AND (v.owner_alerted_at IS NULL OR v.owner_alerted_at < now() - interval '12 hours')`);
    for (const v of waiting) {
      const first = !v.owner_alerted_at;
      await db.query("UPDATE vps SET owner_alerted_at = now() WHERE id = $1", [v.id]);
      await telegram(`${first ? "🇳🇬 New Lagos VPS order — the customer has paid." : "⏰ Still waiting: Lagos VPS not set up yet."}\n${v.plan_name} (${v.vcpu} vCPU · ${v.ram_gb} GB · ${v.disk_gb} GB) · ${v.os} · ${v.name}\nBuy it from ${v.supplier ?? "the supplier"} (${v.supplier_cost ?? "see price list"})${v.supplier === "Consolutech" ? " at https://www.consolutech.co.th/vps/nigeria/ (choose this OS when ordering)" : ""}, then open Admin → VPS → ${v.name} → "Set up" and paste the IP and login.`);
      if (first) await notify(v.customer_id, "vps_setup", `We're setting up your Lagos server ${v.name}`,
        `Thank you for your order. Our team is setting up your ${v.plan_name} server in Lagos now. It's usually ready within 24 hours on weekdays, or up to 48 hours at weekends and on public holidays.\n\nWe'll email you the IP address as soon as it's ready, and the login will be in your account: ${portalUrl}/account/vps`, `vps_setup:${v.id}`);
    }

    // Renewed after a suspension: the owner switches it back on in the supplier's panel.
    const { rows: back } = await db.query("SELECT * FROM vps WHERE provider = 'manual' AND owner = 'customer' AND status = 'suspended' AND deleted_at IS NULL AND paid_until > now()");
    for (const v of back) {
      await db.query("UPDATE vps SET status = 'running', suspended_at = NULL WHERE id = $1", [v.id]);
      await telegram(`🟢 ${v.name} (${v.ipv4 ?? "Lagos"}) was renewed — switch it back on in the supplier's panel now.`);
      await notify(v.customer_id, "vps_resumed", `Your server ${v.name} is coming back on`, `Thank you for renewing. ${v.name} is being switched back on (within a few hours) and is paid until ${fmtDate(v.paid_until)}.`, `vps_resumed:${v.id}:${new Date(v.paid_until).toISOString()}`);
    }

    // The supplier renews by itself each month. Once its date has passed, it has charged us: move on a month.
    await db.query("UPDATE vps SET supplier_renews_at = supplier_renews_at + interval '1 month' WHERE provider = 'manual' AND deleted_at IS NULL AND supplier_renews_at IS NOT NULL AND supplier_renews_at < now()");

    // 8 days before the supplier charges us (and again 2 days before): warn if the customer hasn't paid past that date.
    const { rows: due } = await db.query(
      `SELECT v.*, p.name AS plan_name, p.supplier, p.supplier_cost FROM vps v JOIN vps_plans p ON p.id = v.plan_id
       WHERE v.provider = 'manual' AND v.owner = 'customer' AND v.deleted_at IS NULL AND v.supplier_renews_at IS NOT NULL
         AND v.supplier_renews_at <= now() + interval '8 days' AND (v.paid_until IS NULL OR v.paid_until < v.supplier_renews_at + interval '15 days')`);
    for (const v of due) {
      const when = new Date(v.supplier_renews_at).toISOString();
      const stage = new Date(v.supplier_renews_at) - Date.now() <= 2 * 86400e3 ? 2 : 1;
      const done = v.supplier_alerted?.startsWith(when) ? Number(v.supplier_alerted.split("|")[1]) : 0;
      if (done >= stage) continue;
      await db.query("UPDATE vps SET supplier_alerted = $2 WHERE id = $1", [v.id, `${when}|${stage}`]);
      await telegram(`${stage === 2 ? "🔴 Cancel now" : "🟠 Heads up"}: ${v.supplier ?? "the supplier"} will charge you ${v.supplier_cost ?? ""} for ${v.name} (${v.ipv4 ?? ""}${v.supplier_ref ? `, their ref ${v.supplier_ref}` : ""}) on ${fmtDate(v.supplier_renews_at)}, but the customer has only paid until ${v.paid_until ? fmtDate(v.paid_until) : "—"}.\n${stage === 2 ? "If they haven't renewed by tomorrow, cancel it with the supplier, then delete it in Admin → VPS." : "We've emailed the customer to renew. If they don't, cancel it with the supplier before that date."}`);
    }
  }

  // Owner pasted the details from the supplier: the server is ready for the customer. Also used to correct details later.
  async function fulfil(v, { ip, user, password, supplierRef, supplierRenewsAt }) {
    const first = v.status === "setup";
    // The customer's month starts when they can log in, not when they paid.
    await db.query(
      `UPDATE vps SET ipv4 = $2, login_user = $3, root_password_enc = COALESCE($4, root_password_enc), supplier_ref = COALESCE($5, supplier_ref),
         supplier_renews_at = COALESCE($6, supplier_renews_at, now() + interval '1 month'), status = CASE WHEN status = 'setup' THEN 'running' ELSE status END,
         paid_until = CASE WHEN status = 'setup' THEN paid_until + (now() - created_at) ELSE paid_until END, error = NULL
       WHERE id = $1`,
      [v.id, ip, user || "root", password ? await sealer.seal(password) : null, supplierRef || null, supplierRenewsAt || null]);
    if (!first) return;
    if (v.order_item_id) {
      await db.query("UPDATE order_items SET status = 'done', result = $2 WHERE id = $1", [v.order_item_id, JSON.stringify({ vpsId: v.id, ip })]);
      const { rows: [it] } = await db.query("SELECT order_id FROM order_items WHERE id = $1", [v.order_item_id]);
      if (it) await ctx.billing?.refreshOrderStatus?.(it.order_id).catch(() => {});
    }
    const { rows: [n] } = await db.query("SELECT v.paid_until, p.name FROM vps v JOIN vps_plans p ON p.id = v.plan_id WHERE v.id = $1", [v.id]);
    const u = user || "root";
    await notify(v.customer_id, "vps_ready", `Your server ${v.name} is ready`,
      `Your ${n.name} server in Lagos is running.\n\nIP address: ${ip}\nUser: ${u}\nPassword: open ${portalUrl}/account/vps and press "Show password".\n\nConnect with: ssh ${u}@${ip}\nPlease change the password after your first login. Paid until ${fmtDate(n.paid_until)}.`, `vps_ready:${v.id}`);
  }

  return { tick, provisionOne, fulfil };
}

// Unique, readable server names: vps-<8 hex>.
export const vpsName = () => `vps-${crypto.randomBytes(4).toString("hex")}`;
