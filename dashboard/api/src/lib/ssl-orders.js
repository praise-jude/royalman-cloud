// SSL certificates through GoGetSSL (migration 048). Runs in the admin worker every minute:
//   1. a paid ssl-* service request gets an ssl_orders row. A domain we host is proved by an HTTP file we place
//      ourselves (ready at once); otherwise the customer chooses email or DNS in Account → SSL (needs_details).
//      Wildcards can't use HTTP.
//   2. ready → our GoGetSSL balance is checked (too low: waiting_funds, the owner is told once), a private key and CSR
//      are made here (key sealed), and the order is placed.
//   3. validating → checked every 5 minutes; the HTTP file is put on the customer's site (as the customer); when the
//      certificate is issued it's stored, the service request is done and the customer is emailed.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { SSL_PRODUCTS, createGoGetSSL } from "./gogetssl.js";

const run = promisify(execFile);
const CHECK_EVERY_MS = 5 * 60_000;
export const isSslPackage = (id) => Object.hasOwn(SSL_PRODUCTS, id);
const bare = (d) => String(d || "").toLowerCase().replace(/^\*\./, "").replace(/^www\./, "");

// A new RSA key and CSR for the domain (wildcards: *.domain). openssl runs here; the key never leaves unsealed.
export async function makeCsr(domain, { wildcard = false, org = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rc-csr-"));
  try {
    const cn = wildcard ? `*.${bare(domain)}` : bare(domain);
    const clean = (s) => String(s ?? "").replace(/[/=\\]/g, " ").slice(0, 60);
    const subj = `/C=NG${org?.city ? `/L=${clean(org.city)}` : ""}${org?.name ? `/O=${clean(org.name)}` : ""}/CN=${cn}`;
    await run("openssl", ["req", "-new", "-newkey", "rsa:2048", "-nodes", "-keyout", path.join(dir, "k.pem"), "-out", path.join(dir, "c.pem"), "-subj", subj], { timeout: 30000 });
    return { key: fs.readFileSync(path.join(dir, "k.pem"), "utf8"), csr: fs.readFileSync(path.join(dir, "c.pem"), "utf8"), cn };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

export function createSslOrders({ db, cfg, sealer, log, hostQueue = null, notify, staff, gogetssl = createGoGetSSL(cfg), csr = makeCsr, now = () => Date.now() }) {
  const portal = cfg.portalUrl || "";
  async function hostedAccount(domain) {
    const d = bare(domain);
    const { rows: [h] } = await db.query("SELECT s.account FROM hosting_sites h JOIN hosting_services s ON s.id = h.service_id WHERE h.domain = ANY($1) AND h.status = 'active' AND s.status = 'active' LIMIT 1", [[d, `www.${d}`]]);
    return h?.account ?? null;
  }

  // 1. New paid SSL requests → ssl_orders.
  async function intake() {
    const { rows } = await db.query(`SELECT r.* FROM service_requests r WHERE r.package_id = ANY($1) AND r.status IN ('new','in_progress')
      AND NOT EXISTS (SELECT 1 FROM ssl_orders o WHERE o.request_id = r.id) ORDER BY r.created_at LIMIT 20`, [Object.keys(SSL_PRODUCTS)]);
    for (const r of rows) {
      const p = SSL_PRODUCTS[r.package_id];
      const account = p.wildcard ? null : await hostedAccount(r.domain_name);
      await db.query(`INSERT INTO ssl_orders (customer_id, request_id, package_id, product_id, domain, status, dcv_method, hosted_account) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
        [r.customer_id, r.id, r.package_id, p.productId, bare(r.domain_name), account ? "ready" : "needs_details", account ? "http" : null, account]);
      await db.query("UPDATE service_requests SET status = 'in_progress', customer_note = $2, updated_at = now() WHERE id = $1", [r.id,
        account ? "We're ordering your certificate — it's usually issued within an hour." : "Open Account → SSL certificates and choose how to prove you own the domain."]);
      if (!account) await notify(r.customer_id, "ssl_action", `One step to get your SSL certificate for ${bare(r.domain_name)}`,
        `To issue your certificate, the certificate authority needs proof that you own ${bare(r.domain_name)}. Choose how (an email to the domain, or a DNS record) here: ${portal}/account/ssl`, `ssl_action:${r.id}`);
    }
  }

  // 2. Place the order with GoGetSSL.
  async function submit() {
    const { rows } = await db.query(`SELECT o.*, r.details, c.name, c.email, c.phone FROM ssl_orders o JOIN service_requests r ON r.id = o.request_id JOIN customers c ON c.id = o.customer_id
      WHERE o.status IN ('ready','waiting_funds') ORDER BY o.created_at LIMIT 5`);
    for (const o of rows) {
      const p = SSL_PRODUCTS[o.package_id];
      try {
        const bal = await gogetssl.balance();
        if (bal.usd < p.costUsd) {
          if (o.status !== "waiting_funds") {
            await db.query("UPDATE ssl_orders SET status = 'waiting_funds', updated_at = now() WHERE id = $1", [o.id]);
            await staff?.(`GoGetSSL balance too low for an SSL order`, `A customer paid for ${p.name} (${o.domain}). It costs $${p.costUsd}; your GoGetSSL balance is $${bal.usd.toFixed(2)}. Add funds at my.gogetssl.com (Finances → Deposit) — the order goes through by itself within a few minutes after.`);
          }
          continue;
        }
        const d = o.details ?? {};
        const [firstname, ...rest] = String(o.name || "Customer").trim().split(/\s+/);
        const org = p.validation === "dv" ? null : { name: d.business || o.name, address: d.address || "", city: d.city || "Lagos", country: "NG" };
        const made = await csr(o.domain, { wildcard: p.wildcard, org });
        const res = await gogetssl.addOrder({ productId: p.productId, csr: made.csr, domain: made.cn, dcvMethod: o.dcv_method, approverEmail: o.approver_email,
          admin: { firstname, lastname: rest.join(" ") || firstname, email: o.email, phone: o.phone || d.whatsapp || "+2348000000000", title: "Owner" }, org });
        await db.query(`UPDATE ssl_orders SET status = 'validating', csr = $2, key_enc = $3, supplier_order_id = $4, validation = $5, raw = $6, error = NULL, checked_at = NULL, updated_at = now() WHERE id = $1`,
          [o.id, made.csr, await sealer.seal(made.key), res.supplierOrderId, JSON.stringify(res.validation), JSON.stringify(res.raw).slice(0, 20000)]);
      } catch (e) {
        log?.warn({ err: e.message, ssl: o.id }, "SSL order not placed");
        await db.query("UPDATE ssl_orders SET status = 'failed', error = $2, raw = $3, updated_at = now() WHERE id = $1", [o.id, String(e.message).slice(0, 300), JSON.stringify(e.raw ?? {}).slice(0, 20000)]);
        await staff?.(`SSL order failed: ${o.domain}`, `${p.name} for ${o.domain} couldn't be ordered at GoGetSSL: ${e.message}. Check it in Admin → Client services; the customer has paid.`);
      }
    }
  }

  // 3. Follow the order until the certificate is issued.
  async function follow() {
    const at = new Date(now()).toISOString();
    const { rows } = await db.query(`SELECT * FROM ssl_orders WHERE status = 'validating' AND supplier_order_id IS NOT NULL AND supplier_order_id <> ''
      AND (checked_at IS NULL OR checked_at < $1::timestamptz - interval '${CHECK_EVERY_MS / 60000} minutes') ORDER BY checked_at NULLS FIRST LIMIT 10`, [at]);
    for (const o of rows) {
      await db.query("UPDATE ssl_orders SET checked_at = $2 WHERE id = $1", [o.id, at]);
      try {
        const s = await gogetssl.status(o.supplier_order_id);
        const v = s.validation?.http || s.validation?.dns ? s.validation : o.validation;
        // Our own customer's site: the proof file goes into their website folder (as them).
        if (o.dcv_method === "http" && o.hosted_account && !o.dcv_placed_at && v?.http?.path && v?.http?.content && hostQueue?.enabled) {
          await hostQueue.run({ action: "place_dcv_file", user: o.hosted_account, domain: o.domain, path: v.http.path, content: v.http.content }).then(
            () => db.query("UPDATE ssl_orders SET dcv_placed_at = now() WHERE id = $1", [o.id]),
            (e) => log?.warn({ err: e.message, ssl: o.id }, "DCV file not placed"));
        }
        await db.query("UPDATE ssl_orders SET validation = $2, raw = $3, updated_at = now() WHERE id = $1", [o.id, JSON.stringify(v ?? {}), JSON.stringify(s.raw).slice(0, 20000)]);
        if (s.status === "active" && s.crt) {
          await db.query("UPDATE ssl_orders SET status = 'issued', crt = $2, ca = $3, valid_from = $4, valid_till = $5, updated_at = now() WHERE id = $1", [o.id, s.crt, s.ca, s.validFrom || null, s.validTill || null]);
          await db.query("UPDATE service_requests SET status = 'done', completed_at = now(), customer_note = 'Your certificate is issued — download it in Account → SSL certificates.', updated_at = now() WHERE id = $1", [o.request_id]);
          await notify(o.customer_id, "ssl_issued", `Your SSL certificate for ${o.domain} is ready`, `Your certificate for ${o.domain} has been issued. Download it (certificate, CA bundle and private key) here: ${portal}/account/ssl\n\nNeed help installing it? Reply to this email or chat with us.`, `ssl_issued:${o.id}`);
        } else if (["cancelled", "rejected", "expired"].includes(s.status)) {
          await db.query("UPDATE ssl_orders SET status = 'failed', error = $2, updated_at = now() WHERE id = $1", [o.id, `GoGetSSL says the order is ${s.status}`]);
          await staff?.(`SSL order ${s.status}: ${o.domain}`, `GoGetSSL order ${o.supplier_order_id} for ${o.domain} is ${s.status}. The customer has paid — check it.`);
        }
      } catch (e) { log?.warn({ err: e.message, ssl: o.id }, "SSL status check failed"); }
    }
  }

  async function tick() {
    if (!gogetssl.configured) return;
    await intake(); await submit(); await follow();
  }
  let timer = null, busy = false;
  return { tick, intake, submit, follow, gogetssl,
    start(ms = 60_000) { if (!gogetssl.configured) return; timer = setInterval(() => { if (busy) return; busy = true; tick().catch((e) => log?.warn({ err: e.message }, "SSL worker failed")).finally(() => { busy = false; }); }, ms); timer.unref?.(); },
    stop() { clearInterval(timer); } };
}

// Telegram alert when the GoGetSSL balance runs low — paid SSL orders wait at "waiting_funds" until it's topped up.
// Checked every 30 minutes; alerts once below the warning level and again below the critical level, and resets
// after a top-up (same as the Telnyx and Termii alerts).
export function createSslBalanceAlert(ctx, { warnUsd = 10, criticalUsd = 1 } = {}) {
  let last = 0;
  return async () => {
    const g = ctx.ssl?.gogetssl;
    if (!g?.configured || Date.now() - last < (ctx.cfg.env === "test" ? 0 : 1_800_000)) return [];
    last = Date.now();
    let usd;
    try { usd = (await g.balance()).usd; } catch (e) { ctx.log?.warn?.({ err: e.message }, "GoGetSSL balance"); return []; }
    if (!Number.isFinite(usd)) return [];
    const { db } = ctx;
    const prev = (await db.query("SELECT value FROM settings WHERE key = 'ssl_balance'")).rows[0]?.value ?? {};
    const rank = { ok: 0, warn: 1, critical: 2 };
    const level = usd < criticalUsd ? "critical" : usd < warnUsd ? "warn" : "ok";
    const before = prev.alerted ?? "ok";
    if (rank[level] > rank[before]) {
      await ctx.automation?.notify?.(`${level === "critical" ? "🔴" : "🟡"} GoGetSSL balance is $${usd.toFixed(2)} — paid SSL orders wait until it's topped up. Add funds at my.gogetssl.com → Finances → Deposit.`);
    }
    const alerted = level === "ok" ? "ok" : rank[level] > rank[before] ? level : before;
    await db.query("INSERT INTO settings (key, value) VALUES ('ssl_balance', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
      [JSON.stringify({ usd, checkedAt: new Date().toISOString(), alerted })]);
    return [];
  };
}
