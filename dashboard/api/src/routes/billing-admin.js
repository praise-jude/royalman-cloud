// Admin side of the domain/hosting business: overview, orders, pricing, extensions, plans, customers, tickets,
// CSV exports, the provisioning worker, refunds (approval), renewal reminders, and the portal → registrar bridge.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { domainPrice, koboToBalanceCurrency, naira, validatePriceRow } from "../lib/billing.js";
import { registrarName } from "../lib/registrar.js";
import { startSalesAlerts } from "../lib/sales-alerts.js";
import { startCustomerEmails } from "../lib/customer-emails.js";
import { startEmailFixes } from "../lib/email-fix.js";
import { startAlertSender } from "../lib/alert-sender.js";
import { sendConfirmationLink, sendConfirmationLinksToAll } from "../lib/confirm-email.js";

const kobo = z.number().int().min(0).max(1e11);

export default async function billingAdminRoutes(app, { ctx }) {
  const { db, billing, automation, cfg } = ctx;

  // ---------- overview ----------
  app.get("/api/billing/overview", { config: { perm: "read" } }, async () => {
    const { rows: [k] } = await db.query(`SELECT
      (SELECT count(*) FROM customers WHERE password_hash IS NOT NULL)::int AS customers,
      (SELECT count(*) FROM customers WHERE password_hash IS NOT NULL AND created_at > date_trunc('month', now()))::int AS new_customers,
      (SELECT count(*) FROM customer_domains WHERE status IN ('active','renewal_due'))::int AS active_domains,
      (SELECT count(*) FROM hosting_services WHERE status = 'active')::int AS active_hosting,
      (SELECT count(*) FROM orders WHERE status = 'pending_payment')::int AS pending_orders,
      (SELECT count(*) FROM order_items WHERE status = 'failed' AND kind LIKE 'domain_%')::int AS failed_registrations,
      (SELECT count(*) FROM order_items WHERE status = 'uncertain')::int AS uncertain_items,
      (SELECT count(*) FROM customer_domains WHERE status IN ('active','renewal_due') AND expires_at < now() + interval '30 days')::int AS renewals_30d,
      (SELECT COALESCE(sum(amount_kobo),0) FROM invoices WHERE status = 'paid' AND order_id IS NOT NULL AND paid_at > date_trunc('month', now()))::bigint AS revenue_month,
      (SELECT COALESCE(sum(amount),0) FROM refunds WHERE status = 'processed' AND processed_at > date_trunc('month', now()))::bigint AS refunds_month,
      (SELECT COALESCE(sum(i.amount - COALESCE(i.wholesale_cost,0)),0) FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.status = 'done' AND o.paid_at > date_trunc('month', now()))::bigint AS est_margin_month,
      (SELECT COALESCE(sum(p.wholesale_renew),0) FROM customer_domains d JOIN domain_prices p ON p.tld = d.tld WHERE d.status IN ('active','renewal_due') AND d.expires_at < now() + interval '90 days')::bigint AS renewal_liability_90d`);
    const { rows: queue } = await db.query("SELECT status, count(*)::int AS n FROM provisioning_jobs GROUP BY status");
    const balance = (await db.query("SELECT value FROM settings WHERE key = 'registrar_balance'")).rows[0]?.value ?? null;
    const paused = (await db.query("SELECT value FROM settings WHERE key = 'domain_sales_paused'")).rows[0]?.value ?? null;
    return {
      balance, salesPaused: !!paused?.paused,
      kpis: k, provisioning: Object.fromEntries(queue.map((q) => [q.status, q.n])),
      registrar: { provider: cfg.registrar.provider, mode: ctx.registrar?.mode ?? null, configured: !!ctx.registrar },
      payments: { provider: ctx.payments?.kind ?? null, testMode: ctx.payments?.testMode ?? null },
      mail: { configured: ctx.mailer.configured },
      note: "Margin is an ESTIMATE from wholesale prices at order time; realized margin needs provider invoices reconciled.",
    };
  });

  // ---------- orders ----------
  app.get("/api/billing/orders", { config: { perm: "read" } }, async (req) => {
    const status = req.query.status ? String(req.query.status) : null;
    const { rows } = await db.query(
      `SELECT o.*, c.email, c.name AS customer_name, (SELECT json_agg(json_build_object('id', i.id, 'description', i.description, 'status', i.status, 'kind', i.kind)) FROM order_items i WHERE i.order_id = o.id) AS items
       FROM orders o JOIN customers c ON c.id = o.customer_id WHERE ($1::text IS NULL OR o.status = $1) ORDER BY o.created_at DESC LIMIT 200`, [status]);
    return rows;
  });

  app.get("/api/billing/orders/:id", { config: { perm: "read" } }, async (req) => {
    const o = await billing.getOrder(null, req.params.id);
    const { rows: jobs } = await db.query("SELECT j.* FROM provisioning_jobs j JOIN order_items i ON i.id = j.order_item_id WHERE i.order_id = $1", [o.id]);
    const { rows: tx } = await db.query("SELECT op, subject, ok, http_status, created_at FROM provider_transactions WHERE idempotency_key IN (SELECT id::text FROM order_items WHERE order_id = $1) ORDER BY created_at", [o.id]);
    const { rows: pays } = await db.query("SELECT event, amount_kobo, status, received_at FROM payments WHERE invoice_id = $1 ORDER BY received_at", [o.invoice?.id]);
    return { ...o, jobs, providerTransactions: tx, payments: pays };
  });

  // Cancel an order nobody has paid for. If their money arrives later anyway, confirmPayment() reopens it.
  app.post("/api/billing/orders/:id/cancel", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const number = await db.tx(async (t) => {
      // The invoice is locked first, the same way a payment locks it, so a payment arriving now can't be overtaken.
      const { rows: [inv] } = await t.query("SELECT id, status FROM invoices WHERE order_id::text = $1 FOR UPDATE", [String(req.params.id)]);
      if (inv?.status === "paid") return null;
      const { rows: [o] } = await t.query("UPDATE orders SET status = 'cancelled' WHERE id::text = $1 AND status = 'pending_payment' RETURNING number", [String(req.params.id)]);
      if (o && inv) await t.query("UPDATE invoices SET status = 'cancelled' WHERE id = $1", [inv.id]);
      return o?.number ?? null;
    });
    if (!number) return reply.code(409).send({ error: "only an unpaid order can be cancelled" });
    await audit(db, req, "billing.order_cancel", req.params.id, { number });
    return { ok: true };
  });

  // Retry a failed/uncertain item. Safe: the worker reconciles with the registrar before acting again.
  app.post("/api/billing/items/:id/retry", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const { rowCount } = await db.query("UPDATE provisioning_jobs SET status = 'queued', next_run_at = now(), updated_at = now() WHERE order_item_id = $1 AND status IN ('failed','uncertain')", [req.params.id]);
    if (!rowCount) return reply.code(409).send({ error: "nothing to retry" });
    await db.query("UPDATE order_items SET status = 'pending' WHERE id = $1 AND status IN ('failed','uncertain')", [req.params.id]);
    await audit(db, req, "billing.retry", req.params.id);
    return { ok: true };
  });

  // ---------- refunds (Control Center approval) ----------
  automation.register("billing.refund", async ({ refundId }) => {
    const { rows: [rf] } = await db.query("SELECT r.*, i.reference FROM refunds r JOIN invoices i ON i.id = r.invoice_id WHERE r.id = $1", [refundId]);
    if (!rf || rf.status !== "requested") return { ok: true, note: "already handled" };
    if (!ctx.payments) throw new Error("payments not configured");
    const r = await ctx.payments.refund({ reference: rf.reference, amount: Number(rf.amount) });
    await db.query("UPDATE refunds SET status = 'approved', provider_ref = $2 WHERE id = $1", [rf.id, r.providerRef]);
    if (rf.order_item_id) await db.query("UPDATE order_items SET status = 'refunded' WHERE id = $1", [rf.order_item_id]);
    return { ok: true, providerRef: r.providerRef };
  });

  // ---------- pricing ----------
  app.get("/api/billing/pricing", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query("SELECT e.*, p.* , e.tld AS tld FROM domain_extensions e LEFT JOIN domain_prices p ON p.tld = e.tld ORDER BY e.sort, e.tld");
    return rows.map((r) => ({
      ...r,
      marginPct: r.wholesale_register ? Math.round(((r.retail_register - r.wholesale_register) / r.retail_register) * 100) : null,
      problems: r.retail_register !== null ? validatePriceRow(r) : ["no price set"],
      example2y: r.retail_register !== null ? domainPrice(r, "domain_register", 2).amount : null,
    }));
  });

  app.put("/api/billing/pricing/:tld", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = z.object({
      wholesale_register: kobo, wholesale_renew: kobo, wholesale_transfer: kobo, retail_register: kobo, retail_renew: kobo, retail_transfer: kobo,
      min_markup_pct: z.number().min(0).max(500), tax_pct: z.number().min(0).max(50).default(0),
      promo_register: kobo.nullable().default(null), promo_ends_at: z.string().datetime().nullable().default(null),
    }).parse(req.body);
    const errs = validatePriceRow(b);
    if (errs.length) return reply.code(400).send({ error: errs.join("; ") });
    await db.query(
      `INSERT INTO domain_prices (tld, wholesale_register, wholesale_renew, wholesale_transfer, retail_register, retail_renew, retail_transfer, min_markup_pct, tax_pct, promo_register, promo_ends_at, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (tld, currency) DO UPDATE SET wholesale_register=EXCLUDED.wholesale_register, wholesale_renew=EXCLUDED.wholesale_renew, wholesale_transfer=EXCLUDED.wholesale_transfer,
         retail_register=EXCLUDED.retail_register, retail_renew=EXCLUDED.retail_renew, retail_transfer=EXCLUDED.retail_transfer, min_markup_pct=EXCLUDED.min_markup_pct, tax_pct=EXCLUDED.tax_pct,
         promo_register=EXCLUDED.promo_register, promo_ends_at=EXCLUDED.promo_ends_at, source='manual', updated_at=now(), updated_by=EXCLUDED.updated_by`,
      [req.params.tld, b.wholesale_register, b.wholesale_renew, b.wholesale_transfer, b.retail_register, b.retail_renew, b.retail_transfer, b.min_markup_pct, b.tax_pct, b.promo_register, b.promo_ends_at, req.user.name]);
    await audit(db, req, "billing.price", `.${req.params.tld}`, { register: naira(b.retail_register), renew: naira(b.retail_renew) });
    return { ok: true };
  });

  // Enabling a TLD for sale requires a real provider check of that TLD first (verified_at).
  app.put("/api/billing/extensions/:tld", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = z.object({ enabled: z.boolean() }).parse(req.body);
    const { rows: [e] } = await db.query("SELECT e.*, p.id AS price_id FROM domain_extensions e LEFT JOIN domain_prices p ON p.tld = e.tld WHERE e.tld = $1", [req.params.tld]);
    if (!e) return reply.code(404).send({ error: "unknown extension" });
    if (b.enabled && !e.price_id) return reply.code(400).send({ error: "set prices first" });
    if (b.enabled && ctx.registrar?.mode === "live" && !e.verified_at) return reply.code(400).send({ error: "verify this TLD with the provider first (Verify button)" });
    await db.query("UPDATE domain_extensions SET enabled = $2 WHERE tld = $1", [e.tld, b.enabled]);
    await audit(db, req, b.enabled ? "billing.tld_on" : "billing.tld_off", `.${e.tld}`);
    return { ok: true };
  });

  // More extensions: everything the registrar sells that isn't added yet, priced with the saved pricing policy.
  // The registrar's price list is read at most every 10 minutes (Dynadot answers one request a second).
  let costCache = { at: 0, costs: null };
  const registrarCosts = async () => {
    if (!costCache.costs || Date.now() - costCache.at > 10 * 60_000) costCache = { at: Date.now(), costs: await ctx.registrar.costPrices() };
    return costCache.costs;
  };
  const savedPolicy = async () => {
    const p = (await db.query("SELECT value FROM settings WHERE key = 'pricing_policy'")).rows[0]?.value;
    return p?.fx > 0 && p?.markupPct >= 0 ? { fx: Number(p.fx), markupPct: Number(p.markupPct), roundTo: Number(p.roundTo) || 100 } : null;
  };
  app.get("/api/billing/extensions/catalog", { config: { perm: "billing.manage" } }, async (req, reply) => {
    if (!ctx.registrar || cfg.registrar.provider === "simulator") return reply.code(400).send({ error: "connect a real registrar first" });
    const { catalog } = await import("../lib/tld-catalog.js");
    const { rows } = await db.query("SELECT tld FROM domain_extensions");
    const policy = await savedPolicy();
    return { provider: registrarName(cfg.registrar.provider), policy, items: catalog(await registrarCosts(), rows.map((r) => r.tld), policy) };
  });
  app.post("/api/billing/extensions/add", { config: { perm: "billing.manage" } }, async (req, reply) => {
    if (!ctx.registrar || cfg.registrar.provider === "simulator") return reply.code(400).send({ error: "connect a real registrar first" });
    const b = z.object({ tlds: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9-]+(\.[a-z0-9-]+)?$/)).min(1).max(40), sell: z.boolean().default(true) }).parse(req.body ?? {});
    const policy = await savedPolicy();
    if (!policy) return reply.code(400).send({ error: "set the pricing policy (exchange rate and margin) first" });
    const { addExtensions } = await import("../lib/tld-catalog.js");
    const results = await addExtensions(db, ctx.registrar, cfg.registrar.provider, policy, b.tlds, { sell: b.sell, live: ctx.registrar.mode === "live", actor: req.user.name });
    await audit(db, req, "billing.tld_add", results.filter((r) => r.ok).map((r) => `.${r.tld}`).join(" ") || "none", { results: results.map((r) => ({ tld: r.tld, ok: r.ok, onSale: r.onSale, reason: r.reason })) });
    return { results };
  });

  // Real availability call against the configured provider for a throwaway name in that TLD.
  app.post("/api/billing/extensions/:tld/verify", { config: { perm: "billing.manage" } }, async (req, reply) => {
    if (!ctx.registrar) return reply.code(503).send({ error: "registrar not configured" });
    const label = `royalman-check-${Date.now().toString(36)}`;
    const [r] = await ctx.registrar.check(label, [req.params.tld]);
    const ok = r && r.status !== "unknown";
    if (ok) await db.query("UPDATE domain_extensions SET verified_at = now() WHERE tld = $1", [req.params.tld]);
    await audit(db, req, "billing.tld_verify", `.${req.params.tld}`, { status: r?.status, provider: ctx.registrar.kind, mode: ctx.registrar.mode });
    return { ok, status: r?.status, provider: ctx.registrar.kind, mode: ctx.registrar.mode };
  });

  // Pull wholesale costs from the provider. Retail prices are never changed automatically; violations are flagged.
  app.post("/api/billing/pricing/sync", { config: { perm: "billing.manage" } }, async (req, reply) => {
    if (!ctx.registrar) return reply.code(503).send({ error: "registrar not configured" });
    const costs = await ctx.registrar.costPrices();
    const { rows: exts } = await db.query("SELECT e.tld, e.provider_product_key FROM domain_extensions e JOIN domain_prices p ON p.tld = e.tld WHERE e.provider_product_key IS NOT NULL");
    const fx = Number(req.body?.fxNgnPerUnit) || null; // provider prices are in the reseller account currency
    const updated = [], skipped = [];
    for (const e of exts) {
      const c = costs[e.provider_product_key];
      if (!c?.register) { skipped.push(e.tld); continue; }
      if (!fx) return reply.code(400).send({ error: "fxNgnPerUnit is required: the exchange rate you pay the provider at (shown to admins, never hidden)" });
      const k = (v) => Math.round(Number(v) * fx * 100);
      await db.query("UPDATE domain_prices SET wholesale_register = $2, wholesale_renew = $3, wholesale_transfer = $4, wholesale_synced_at = now() WHERE tld = $1", [e.tld, k(c.register), k(c.renew ?? c.register), k(c.transfer ?? c.register)]);
      updated.push(e.tld);
    }
    await audit(db, req, "billing.price_sync", cfg.registrar.provider, { updated, skipped, fx });
    return { updated, skipped };
  });

  // Apply cost × fx × (1 + markup) to every TLD of the current provider. Shown and audited; never silent.
  app.post("/api/billing/pricing/policy", { config: { perm: "billing.manage" } }, async (req, reply) => {
    if (!ctx.registrar || cfg.registrar.provider === "simulator") return reply.code(400).send({ error: "connect a real registrar first" });
    const b = z.object({ fx: z.number().positive().max(100000), markupPct: z.number().min(0).max(500), roundTo: z.number().int().min(1).max(10000).default(100) }).parse(req.body);
    const { applyPricingPolicy } = await import("../lib/pricing-policy.js");
    const r = await applyPricingPolicy(db, ctx.registrar, cfg.registrar.provider, b, req.user.name);
    await audit(db, req, "billing.price_policy", cfg.registrar.provider, { fx: b.fx, markupPct: b.markupPct, applied: r.applied.map((a) => a.tld) });
    return r;
  });
  app.get("/api/billing/pricing/policy", { config: { perm: "read" } }, async () => (await db.query("SELECT value FROM settings WHERE key = 'pricing_policy'")).rows[0]?.value ?? null);

  // ---------- developer products (Monitoring Pro, …): prices and the on-sale switch ----------
  app.get("/api/billing/dev-products", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query(
      `SELECT p.*, (SELECT count(*)::int FROM dev_subscriptions s WHERE s.product_id = p.id AND s.paid_until > now()) AS active_customers
       FROM dev_products p ORDER BY sort, id`);
    return rows.map((p) => ({ ...p, price_monthly: Number(p.price_monthly), price_annual: Number(p.price_annual) }));
  });
  app.put("/api/billing/dev-products/:id", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = z.object({ price_monthly: kobo, price_annual: kobo, on_sale: z.boolean() }).parse(req.body);
    const { rows: [cur] } = await db.query("SELECT kind FROM dev_products WHERE id = $1", [req.params.id]);
    if (!cur) return reply.code(404).send({ error: "unknown product" });
    if (cur.kind === "subscription" && (b.price_monthly <= 0 || b.price_annual <= 0)) return reply.code(400).send({ error: "prices must be above zero" });
    const { rowCount } = await db.query("UPDATE dev_products SET price_monthly = $2, price_annual = $3, on_sale = $4 WHERE id = $1", [req.params.id, b.price_monthly, b.price_annual, b.on_sale]);
    if (!rowCount) return reply.code(404).send({ error: "unknown product" });
    await audit(db, req, b.on_sale ? "billing.dev_product_on" : "billing.dev_product", req.params.id, { monthly: naira(b.price_monthly), annual: naira(b.price_annual), on_sale: b.on_sale });
    return { ok: true };
  });

  // ---------- hosting plans ----------
  app.get("/api/billing/plans", { config: { perm: "read" } }, async () => (await db.query("SELECT * FROM hosting_plans ORDER BY sort")).rows);
  app.put("/api/billing/plans/:id", { config: { perm: "billing.manage" } }, async (req) => {
    const b = z.object({ name: z.string().min(2).max(40), description: z.string().max(300), sites: z.number().int().min(1).max(1000), storage_gb: z.number().int().min(1).max(10000),
      ram_mb: z.number().int().min(128).max(65536), cpu: z.number().min(0.1).max(64), bandwidth_gb: z.number().int().min(1).max(100000), backups: z.string().max(80),
      features: z.array(z.string().max(80)).max(20), price_monthly: kobo, price_annual: kobo, active: z.boolean(), sort: z.number().int().default(0) }).parse(req.body);
    await db.query(`INSERT INTO hosting_plans (id, name, description, sites, storage_gb, ram_mb, cpu, bandwidth_gb, backups, features, price_monthly, price_annual, active, sort)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description, sites=EXCLUDED.sites, storage_gb=EXCLUDED.storage_gb,
      ram_mb=EXCLUDED.ram_mb, cpu=EXCLUDED.cpu, bandwidth_gb=EXCLUDED.bandwidth_gb, backups=EXCLUDED.backups, features=EXCLUDED.features, price_monthly=EXCLUDED.price_monthly, price_annual=EXCLUDED.price_annual, active=EXCLUDED.active, sort=EXCLUDED.sort`,
      [req.params.id, b.name, b.description, b.sites, b.storage_gb, b.ram_mb, b.cpu, b.bandwidth_gb, b.backups, b.features, b.price_monthly, b.price_annual, b.active, b.sort]);
    await audit(db, req, "billing.plan", req.params.id);
    return { ok: true };
  });

  // ---------- customers & tickets ----------
  app.get("/api/billing/customers/unconfirmed", { config: { perm: "read" } }, async () => {
    const { rows: [r] } = await db.query("SELECT count(*)::int AS n FROM customers WHERE email_verified_at IS NULL AND (status IS NULL OR status = 'active')");
    return { count: r.n };
  });
  app.get("/api/billing/customers", { config: { perm: "read" } }, async (req) => {
    const q = `%${String(req.query.q || "").toLowerCase()}%`;
    const { rows } = await db.query(`SELECT c.id, c.email, c.name, c.status, c.created_at, c.email_verified_at IS NOT NULL AS verified,
      (SELECT count(*) FROM customer_domains d WHERE d.customer_id = c.id)::int AS domains, (SELECT count(*) FROM hosting_services h WHERE h.customer_id = c.id)::int AS hosting,
      (SELECT COALESCE(sum(amount_kobo),0) FROM invoices i WHERE i.customer_id = c.id AND i.status = 'paid')::bigint AS paid
      FROM customers c WHERE lower(c.email) LIKE $1 OR lower(c.name) LIKE $1 ORDER BY c.created_at DESC LIMIT 100`, [q]);
    return rows;
  });

  // A new "confirm your email" link: to one customer, or to every customer who hasn't confirmed yet (at most one an hour each).
  app.post("/api/billing/customers/:id/resend-confirmation", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const r = await sendConfirmationLink(ctx, req.params.id);
    if (r === "missing") return reply.code(404).send({ error: "customer not found" });
    if (r === "confirmed") return reply.code(400).send({ error: "this email is already confirmed" });
    if (r === "closed") return reply.code(400).send({ error: "this account isn't active" });
    if (r === "recent") return reply.code(429).send({ error: "a link was sent less than an hour ago" });
    await audit(db, req, "billing.resend_confirmation", req.params.id, {});
    return { ok: true };
  });
  app.post("/api/billing/customers/resend-confirmations", { config: { perm: "billing.manage" } }, async (req) => {
    const r = await sendConfirmationLinksToAll(ctx);
    await audit(db, req, "billing.resend_confirmations", null, r);
    return r;
  });

  // A message from the team: shows in the customer's inbox (bell in My account) and, by default, is emailed too.
  app.post("/api/billing/customers/:id/message", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = z.object({ subject: z.string().trim().min(2).max(150), body: z.string().trim().min(1).max(5000), email: z.boolean().default(true) }).parse(req.body ?? {});
    const { rows: [c] } = await db.query("SELECT id, email FROM customers WHERE id = $1", [req.params.id]).catch(() => ({ rows: [] }));
    if (!c) return reply.code(404).send({ error: "customer not found" });
    const { rows: [n] } = await db.query(
      `INSERT INTO notifications (customer_id, kind, subject, body, sender, channel, sent_at) VALUES ($1, 'staff_message', $2, $3, $4, $5, ${b.email ? "NULL" : "now()"}) RETURNING id`,
      [c.id, b.subject, b.body, req.user.name, b.email ? "email" : "inbox"]);
    if (b.email) await ctx.mailer?.deliver(n.id).catch(() => {});
    await audit(db, req, "billing.message", c.id, { subject: b.subject, email: b.email });
    return { ok: true, id: n.id };
  });
  app.get("/api/billing/customers/:id/messages", { config: { perm: "read" } }, async (req) =>
    (await db.query("SELECT id, subject, body, sender, channel, sent_at, read_at, error, created_at FROM notifications WHERE customer_id = $1 AND kind = 'staff_message' ORDER BY created_at DESC LIMIT 30", [req.params.id]).catch(() => ({ rows: [] }))).rows);

  // ---------- email customers (broadcasts) ----------
  app.get("/api/billing/broadcasts", { config: { perm: "read" } }, async () => ({
    audience: await ctx.broadcasts.audience(), dailyLimit: ctx.broadcasts.dailyLimit, sentToday: await ctx.broadcasts.sentToday(),
    emailOn: !!ctx.mailer?.configured, testAddress: cfg.mail.staffAddress || null, list: await ctx.broadcasts.list(),
  }));
  const broadcastBody = z.object({ subject: z.string().trim().min(3).max(150), body: z.string().trim().min(10).max(8000) });
  app.post("/api/billing/broadcasts/test", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = broadcastBody.parse(req.body ?? {});
    if (!cfg.mail.staffAddress) return reply.code(400).send({ error: "set STAFF_EMAIL on the server to receive test emails" });
    const { rows: [n] } = await db.query("INSERT INTO notifications (customer_id, kind, subject, body, sender) VALUES (NULL, 'broadcast_test', $1, $2, $3) RETURNING id", [`[TEST] ${b.subject}`, b.body, req.user.name]);
    await ctx.mailer?.deliver(n.id).catch(() => {});
    const { rows: [r] } = await db.query("SELECT sent_at, error FROM notifications WHERE id = $1", [n.id]);
    if (!r.sent_at) return reply.code(502).send({ error: r.error || "the test email could not be sent" });
    return { ok: true, to: cfg.mail.staffAddress };
  });
  app.post("/api/billing/broadcasts", { config: { perm: "billing.manage" } }, async (req) => {
    const b = broadcastBody.extend({ audience: z.enum(["everyone", "news"]) }).parse(req.body ?? {});
    const out = await ctx.broadcasts.create({ ...b, by: req.user.name });
    await audit(db, req, "billing.broadcast", out.id, { audience: b.audience, recipients: out.recipients, subject: b.subject });
    ctx.broadcasts.tick().catch(() => {}); // start sending now rather than on the next pass
    return out;
  });

  app.get("/api/billing/tickets", { config: { perm: "read" } }, async () =>
    (await db.query("SELECT t.*, c.email FROM support_tickets t JOIN customers c ON c.id = t.customer_id ORDER BY (t.status = 'closed'), t.updated_at DESC LIMIT 100")).rows);

  app.get("/api/billing/tickets/:id", { config: { perm: "read" } }, async (req, reply) => {
    const { rows: [t] } = await db.query("SELECT t.*, c.email, c.name AS customer_name FROM support_tickets t JOIN customers c ON c.id = t.customer_id WHERE t.id = $1", [req.params.id]).catch(() => ({ rows: [] }));
    if (!t) return reply.code(404).send({ error: "no such ticket" });
    const { rows: messages } = await db.query("SELECT author_kind, author_name, body, created_at FROM ticket_messages WHERE ticket_id = $1 ORDER BY created_at", [t.id]);
    const { quotesOf } = await import("../lib/quotes.js");
    return { ...t, messages, quotes: await quotesOf(db, t.id) };
  });
  // Quotations on a ticket (lib/quotes.js): send one, then in progress / completed / cancelled (refunds a paid one).
  app.post("/api/billing/tickets/:id/quotes", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = z.object({ title: z.string().trim().min(3).max(120), note: z.string().trim().max(1000).default(""), validDays: z.number().int().min(1).max(60).default(14),
      items: z.array(z.object({ label: z.string().trim().min(1).max(120), amount: z.number().int().min(100).max(1_000_000_000) })).min(1).max(20) }).parse(req.body ?? {});
    const { rows: [t] } = await db.query("SELECT * FROM support_tickets WHERE id = $1", [req.params.id]).catch(() => ({ rows: [] }));
    if (!t) return reply.code(404).send({ error: "no such ticket" });
    const { createQuote } = await import("../lib/quotes.js");
    try {
      const q = await createQuote(ctx, t, { ...b, by: req.user.name });
      await audit(db, req, "billing.quote_sent", t.number, { total: q.total });
      return q;
    } catch (e) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });
  app.post("/api/billing/quotes/:id/status", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const { status } = z.object({ status: z.enum(["in_progress", "completed", "cancelled"]) }).parse(req.body ?? {});
    const { moveQuote } = await import("../lib/quotes.js");
    try {
      const q = await moveQuote(ctx, req.params.id, status, req.user.name);
      await audit(db, req, `billing.quote_${status}`, req.params.id, { total: q.total });
      return q;
    } catch (e) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });

  app.post("/api/billing/tickets/:id/reply", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = z.object({ body: z.string().min(1).max(10000), close: z.boolean().default(false) }).parse(req.body);
    const { rows: [t] } = await db.query("SELECT * FROM support_tickets WHERE id = $1", [req.params.id]).catch(() => ({ rows: [] }));
    if (!t) return reply.code(404).send({ error: "no such ticket" });
    await db.query("INSERT INTO ticket_messages (ticket_id, author_kind, author_name, body) VALUES ($1,'staff',$2,$3)", [t.id, req.user.name, b.body]);
    await db.query("UPDATE support_tickets SET status = $2, updated_at = now() WHERE id = $1", [t.id, b.close ? "closed" : "awaiting_customer"]);
    await billing.notify(t.customer_id, "ticket_reply", `Re: ${t.subject} [${t.number}]`, b.body, null);
    await audit(db, req, "billing.ticket_reply", t.number);
    return { ok: true };
  });

  // ---------- CSV exports ----------
  const csv = (rows) => {
    if (!rows.length) return "";
    const cols = Object.keys(rows[0]);
    const esc = (v) => { const s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : String(v); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"` : s; };
    return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n") + "\n";
  };
  const EXPORTS = {
    orders: "SELECT o.number, o.status, c.email, o.total/100.0 AS total_ngn, o.created_at, o.paid_at FROM orders o JOIN customers c ON c.id = o.customer_id ORDER BY o.created_at",
    payments: "SELECT p.reference, p.event, p.status, p.amount_kobo/100.0 AS amount_ngn, p.received_at FROM payments p ORDER BY p.received_at",
    refunds: "SELECT r.id, r.status, r.amount/100.0 AS amount_ngn, r.reason, r.created_at, r.processed_at FROM refunds r ORDER BY r.created_at",
    renewals: "SELECT d.name, c.email, d.expires_at, p.retail_renew/100.0 AS retail_renew_ngn, p.wholesale_renew/100.0 AS wholesale_renew_ngn FROM customer_domains d JOIN customers c ON c.id = d.customer_id JOIN domain_prices p ON p.tld = d.tld WHERE d.status IN ('active','renewal_due') ORDER BY d.expires_at",
  };
  app.get("/api/billing/export/:kind", { config: { perm: "read" } }, async (req, reply) => {
    const sql = EXPORTS[String(req.params.kind).replace(/\.csv$/, "")];
    if (!sql) return reply.code(404).send({ error: "unknown export" });
    await audit(db, req, "billing.export", req.params.kind);
    return reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="${req.params.kind.replace(/\.csv$/, "")}.csv"`).send(csv((await db.query(sql)).rows));
  });

  // ---------- portal → registrar bridge (private network, service token) ----------
  app.post("/api/service/registrar", { config: { service: true } }, async (req, reply) => {
    const b = z.object({ op: z.enum(["check", "setNameservers", "lock", "authCode", "status"]), args: z.record(z.string(), z.any()), customerId: z.string().uuid().optional() }).parse(req.body);
    const reg = ctx.registrar;
    if (!reg) return reply.code(503).send({ error: "registrar not configured" });
    if (b.op === "check") {
      const label = z.string().regex(/^[a-z0-9-]{1,63}$/).parse(b.args.label);
      const tlds = z.array(z.string().regex(/^[a-z.]{2,30}$/)).min(1).max(10).parse(b.args.tlds);
      return { result: await reg.check(label, tlds) };
    }
    // Everything else acts on one domain, which must belong to the calling customer and be active.
    const { rows: [d] } = await db.query("SELECT * FROM customer_domains WHERE name = $1 AND customer_id = $2", [String(b.args.domain || ""), b.customerId ?? null]).catch(() => ({ rows: [] }));
    if (!d) return reply.code(404).send({ error: "domain not found" });
    if (b.op === "status") return { result: await reg.status(d.name) };
    if (!["active", "renewal_due"].includes(d.status) || !d.provider_order_id) return reply.code(409).send({ error: `domain is ${d.status.replace("_", " ")}` });
    if (b.op === "setNameservers") {
      const ns = z.array(z.string().regex(/^(?=.{4,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/i)).min(2).max(4).parse(b.args.ns);
      await reg.setNameservers(d.provider_order_id, ns, d.name);
      const st = await reg.status(d.name);
      await db.query("UPDATE customer_domains SET nameservers = $2, updated_at = now() WHERE id = $1", [d.id, st.nameservers?.length ? st.nameservers : ns]);
      return { result: { nameservers: st.nameservers ?? ns } };
    }
    if (b.op === "lock") {
      await reg.lock(d.provider_order_id, !!b.args.on, d.name);
      await db.query("UPDATE customer_domains SET locked = $2, updated_at = now() WHERE id = $1", [d.id, !!b.args.on]);
      return { result: { locked: !!b.args.on } };
    }
    if (d.locked) return reply.code(409).send({ error: "unlock the domain before requesting a transfer code" });
    return { result: { authCode: await reg.authCode(d.name) } };
  });

  // ---------- background work (admin service only) ----------
  automation.addCheck(async () => { await billing.runJobs(20).catch((e) => ctx.log?.warn({ err: e.message }, "provisioning pass failed")); return []; });
  // 🛒 paid orders, ✅/❌ finished items and the 📊 daily summary on Telegram
  startSalesAlerts(ctx);
  startCustomerEmails(ctx);
  startEmailFixes(ctx);
  startAlertSender(ctx);
  // Email customers: send the next small batch of broadcast emails (within the daily allowance).
  automation.addCheck(async () => { await ctx.broadcasts.tick().catch((e) => ctx.log?.warn({ err: e.message }, "broadcast pass failed")); return []; });
  // Reseller balance: warn when low; pause domain sales when it can't cover the cheapest domain on sale.
  automation.addCheck(async () => {
    if (!ctx.registrar?.balance) return [];
    const last = (await db.query("SELECT value FROM settings WHERE key = 'registrar_balance'")).rows[0]?.value;
    if (last?.at && Date.now() - new Date(last.at).getTime() < 15 * 60000) return [];
    let b;
    try { b = await ctx.registrar.balance(); }
    catch (e) {
      await db.query("INSERT INTO settings (key, value) VALUES ('registrar_balance', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ ...(last ?? {}), at: new Date().toISOString(), error: e.message })]);
      return [];
    }
    const { rows: [cheap] } = await db.query("SELECT min(p.wholesale_register) AS k FROM domain_prices p JOIN domain_extensions e ON e.tld = p.tld WHERE e.enabled");
    const cheapest = cheap?.k ? koboToBalanceCurrency(Number(cheap.k), b.currency, cfg.pricing?.fx) : null;
    // Test mode spends nothing, so only a live account can be "too low".
    const live = ctx.registrar.mode === "live";
    const low = live && b.available < (cfg.registrar.lowBalance ?? (String(b.currency).toUpperCase() === "NGN" ? 40000 : 30));
    const paused = live && cheapest !== null && b.available < cheapest;
    const value = { ...b, at: new Date().toISOString(), low, paused, cheapest, mode: ctx.registrar.mode, error: null };
    await db.query("INSERT INTO settings (key, value) VALUES ('registrar_balance', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(value)]);
    const prev = (await db.query("SELECT value FROM settings WHERE key = 'domain_sales_paused'")).rows[0]?.value;
    if (!!prev?.paused !== paused) {
      await db.query("INSERT INTO settings (key, value) VALUES ('domain_sales_paused', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ paused, at: value.at, reason: paused ? "reseller balance too low" : null })]);
      await audit(db, { user: null }, paused ? "billing.sales_paused" : "billing.sales_resumed", "domains", { available: b.available, currency: b.currency });
      await automation.notify(paused ? `🔴 Domain sales PAUSED: reseller balance ${b.available.toFixed(2)} ${b.currency} can't cover a registration. Top up ${registrarName(cfg.registrar.provider)}.` : `🟢 Domain sales resumed (balance ${b.available.toFixed(2)} ${b.currency}).`);
    } else if (low && !last?.low) {
      await automation.notify(`🟠 ${registrarName(cfg.registrar.provider)} balance is low: ${b.available.toFixed(2)} ${b.currency}. Top up soon.`);
    }
    return [];
  });

  // Registrars often publish the expiry date a little after registration: fill it in from the registrar, never guess.
  automation.addCheck(async () => {
    if (!ctx.registrar) return [];
    const { rows } = await db.query("SELECT id, name FROM customer_domains WHERE status = 'active' AND expires_at IS NULL LIMIT 20");
    for (const d of rows) {
      const st = await ctx.registrar.status(d.name).catch(() => null);
      if (st?.expiresAt) {
        await db.query("UPDATE customer_domains SET expires_at = $2, updated_at = now() WHERE id = $1", [d.id, st.expiresAt]);
        await db.query("UPDATE subscriptions SET period_end = $2 WHERE kind = 'domain' AND ref_id = $1", [d.id, st.expiresAt]);
      }
    }
    return [];
  });
  // Renewal reminders at 30/14/7/1 days, renewal_due / expired transitions. Never auto-debits.
  automation.addCheck(async () => {
    await db.query("UPDATE customer_domains SET status = 'renewal_due', updated_at = now() WHERE status = 'active' AND expires_at < now() + interval '30 days'");
    await db.query("UPDATE customer_domains SET status = 'expired', updated_at = now() WHERE status IN ('active','renewal_due') AND expires_at < now()");
    const { rows } = await db.query("SELECT * FROM customer_domains WHERE status IN ('renewal_due','expired') AND expires_at > now() - interval '30 days'");
    for (const d of rows) {
      const days = Math.ceil((new Date(d.expires_at) - Date.now()) / 86400000);
      const step = [30, 14, 7, 1, 0].find((s) => days <= s && days > s - (s >= 14 ? 7 : s >= 7 ? 6 : 1)) ?? (days <= 0 ? 0 : null);
      if (step === null) continue;
      await billing.notify(d.customer_id, "renewal_reminder", days > 0 ? `${d.name} expires in ${days} day${days === 1 ? "" : "s"}` : `${d.name} has expired`,
        `Renew ${d.name} from your account to keep it. ${days <= 0 ? "Expired domains can usually be renewed for a short grace period; after that they may be lost." : ""}\n${cfg.portalUrl}/account/domains`,
        `renew:${d.id}:${d.expires_at.toISOString?.() ?? d.expires_at}:${step}`);
    }
    return [];
  });
}
