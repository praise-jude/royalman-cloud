// Admin → Hosting (docs/HOSTING.md): is the server ready, the switch that opens hosting sales, and every account.
import os from "node:os";
import { execFile } from "node:child_process";
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { createHostQueue } from "../lib/hosting.js";
import { createCdn } from "../lib/cdn.js";
import { createReportWorker } from "../lib/agency-reports.js";
import { createSecurityReportWorker } from "../lib/security-reports.js";
import { createSslBalanceAlert } from "../lib/ssl-orders.js";
import { createRunwareBalanceAlert, runwareBalance, platformSpentToday, AI_DEFAULTS as AI_API_DEFAULTS } from "../lib/ai-api.js";
import { createVideoSweep } from "../lib/ai-video.js";

const MIN_CPUS = 2; // the VPS has 2 CPU / 3.8 GB (owner, 2026-11-18); plans are sized to it at H4
const isActive = (unit) => new Promise((resolve) => execFile("systemctl", ["is-active", unit], { timeout: 5000 }, (e, out) => resolve(String(out || "").trim() === "active")));

export default async function hostingAdminRoutes(app, { ctx }) {
  const { db, cfg } = ctx;
  const queue = ctx.hostQueue ?? createHostQueue(cfg.hostingJobsDir);
  const cdn = ctx.cdn ?? createCdn(cfg, { db, log: app.log });
  ctx.automation?.addCheck?.(createReportWorker(ctx)); // agencies' monthly client reports (lib/agency-reports.js)
  ctx.automation?.addCheck?.(createRunwareBalanceAlert(ctx)); // Runware credit for the AI API: saved, Telegram alert when low (lib/ai-api.js)
  ctx.automation?.addCheck?.(createVideoSweep(ctx)); // AI API videos: settles ones nobody asked about, refunding unfilmed scenes (lib/ai-video.js)
  ctx.automation?.addCheck?.(createSecurityReportWorker(ctx)); // monthly security report for monitored websites (lib/security-reports.js)
  ctx.automation?.addCheck?.(createSslBalanceAlert(ctx)); // Telegram alert when the GoGetSSL balance runs low
  const salesOpen = async () => (await db.query("SELECT value FROM settings WHERE key = 'hosting_sales_open'")).rows[0]?.value === true;

  async function readiness() {
    const linux = process.platform === "linux";
    const [nginx, mariadb, runner] = linux ? await Promise.all(["nginx", "mariadb", "royalman-hostctl.path"].map(isActive)) : [false, false, false];
    const cpus = os.cpus().length, memMb = Math.round(os.totalmem() / 1048576);
    const checks = [
      { key: "server", label: `Server size: ${cpus} CPU, ${(memMb / 1024).toFixed(1)} GB memory`, ok: cpus >= MIN_CPUS, help: cpus >= MIN_CPUS ? "" : `Hosting needs at least ${MIN_CPUS} CPUs. Upgrade the VPS in the Truehost panel, then restart it.` },
      { key: "web", label: "Web server (nginx)", ok: nginx },
      { key: "db", label: "Customer databases (MariaDB)", ok: mariadb },
      { key: "runner", label: "Hosting job runner", ok: runner && queue.enabled },
      { key: "domains", label: "Customer domains with HTTPS (Cloudflare)", ok: !!(cfg.cloudflare?.zoneId && cfg.cloudflare?.apiToken) },
    ];
    return { checks, ready: checks.every((c) => c.ok), cpus, memMb };
  }

  app.get("/api/hosting", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query(
      `SELECT s.id, s.account, s.status, s.suspend_reason, s.billing_cycle, s.paid_until, s.created_at, s.last_error, s.disk_mb, p.name AS plan, p.storage_gb,
              s.last_backup_at, s.job, s.job_error, p.bandwidth_gb, CASE WHEN s.traffic_month = to_char(now(), 'YYYY-MM') THEN s.traffic_mb ELSE 0 END AS traffic_mb,
              c.name AS customer_name, c.email AS customer_email,
              (SELECT string_agg(h.domain, ', ' ORDER BY h.temporary DESC, h.created_at) FROM hosting_sites h WHERE h.service_id = s.id) AS sites
       FROM hosting_services s JOIN hosting_plans p ON p.id = s.plan_id JOIN customers c ON c.id = s.customer_id
       WHERE s.status <> 'terminated' ORDER BY s.created_at DESC LIMIT 500`);
    const { rows: [n] } = await db.query("SELECT count(*)::int AS sites FROM hosting_sites WHERE cdn");
    return { salesOpen: await salesOpen(), ...(await readiness()), accounts: rows, cdn: { ...(await cdn.status()), sitesOn: n.sites } };
  });

  // The switch. Opening sales needs every check green unless the owner explicitly overrides.
  app.post("/api/hosting/sales", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const { open, override } = z.object({ open: z.boolean(), override: z.boolean().default(false) }).parse(req.body);
    if (open) {
      const r = await readiness();
      const failing = r.checks.filter((c) => !c.ok).map((c) => c.label);
      if (failing.length && !override) return reply.code(409).send({ error: `not ready: ${failing.join("; ")}`, failing });
    }
    await db.query("INSERT INTO settings (key, value) VALUES ('hosting_sales_open', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(open)]);
    await audit(db, req, open ? "hosting.sales_open" : "hosting.sales_close", "hosting", { override });
    return { salesOpen: open };
  });

  // Global CDN for every customer at once: off removes the Cloudflare rule (sites keep their own setting for later).
  app.post("/api/hosting/cdn", { config: { perm: "billing.manage" } }, async (req) => {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    await db.query("INSERT INTO settings (key, value) VALUES ('hosting_cdn_enabled', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(enabled)]);
    await audit(db, req, enabled ? "hosting.cdn_on" : "hosting.cdn_off", "hosting", {});
    const r = await cdn.sync();
    if (!enabled) { const hosts = (await db.query("SELECT domain FROM hosting_sites WHERE cdn")).rows.map((x) => x.domain); for (let i = 0; i < hosts.length; i += 30) await cdn.purge(hosts.slice(i, i + 30)).catch(() => {}); }
    return { cdn: { ...(await cdn.status()), sync: r } };
  });
  // Business-in-a-box: on/off and the bundle discount (0–30%).
  app.get("/api/business-box", { config: { perm: "read" } }, async () => (await import("../lib/business-box.js")).boxSummary(db));
  app.post("/api/business-box", { config: { perm: "billing.manage" } }, async (req) => {
    const { MAX_DISCOUNT, boxSummary } = await import("../lib/business-box.js");
    const b = z.object({ enabled: z.boolean(), discountPct: z.number().int().min(0).max(MAX_DISCOUNT) }).parse(req.body);
    await db.query("INSERT INTO settings (key, value) VALUES ('business_box', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(b)]);
    await audit(db, req, "business_box.settings", "settings", b);
    return boxSummary(db);
  });
  // Pay by bank transfer to a personal account number (Korapay Virtual Accounts): the owner's switch.
  app.get("/api/virtual-accounts", { config: { perm: "read" } }, async () => {
    const v = (await db.query("SELECT value FROM settings WHERE key = 'virtual_accounts'")).rows[0]?.value ?? {};
    const { rows: [n] } = await db.query("SELECT count(*)::int AS accounts FROM virtual_accounts");
    return { enabled: v.enabled === true, accounts: n.accounts, korapay: ctx.payments?.kind === "korapay", testMode: !!ctx.payments?.testMode };
  });
  app.post("/api/virtual-accounts", { config: { perm: "billing.manage" } }, async (req) => {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    await db.query("INSERT INTO settings (key, value) VALUES ('virtual_accounts', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ enabled })]);
    await audit(db, req, enabled ? "virtual_accounts.on" : "virtual_accounts.off", "settings", {});
    return { enabled };
  });
  // Agencies (resellers): approve, pause, see their clients and earnings.
  app.get("/api/agencies", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query(`SELECT a.id, a.slug, a.name, a.status, a.markup_pct, a.whatsapp, a.email, a.created_at, c.email AS owner_email,
        (SELECT count(*)::int FROM customers x WHERE x.agency_id = a.id) AS clients,
        (SELECT COALESCE(sum(o.total), 0) FROM orders o WHERE o.agency_id = a.id AND o.paid_at IS NOT NULL) AS sales,
        (SELECT COALESCE(sum(o.agency_commission), 0) FROM orders o WHERE o.agency_id = a.id AND o.paid_at IS NOT NULL) AS commission
      FROM agencies a JOIN customers c ON c.id = a.customer_id ORDER BY a.created_at DESC LIMIT 500`);
    return rows.map((r) => ({ ...r, sales: Number(r.sales), commission: Number(r.commission) }));
  });
  app.post("/api/agencies/:id", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const { status } = z.object({ status: z.enum(["active", "suspended", "pending"]) }).parse(req.body);
    const { rows: [a] } = await db.query("UPDATE agencies SET status = $2 WHERE id = $1 RETURNING customer_id, name, slug", [req.params.id, status]).catch(() => ({ rows: [] }));
    if (!a) return reply.code(404).send({ error: "agency not found" });
    await audit(db, req, `agency.${status}`, "agency", { id: req.params.id });
    if (status === "active") {
      const { rows: [n] } = await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,'agency_approved',$2,$3,$4) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id",
        [a.customer_id, `Your agency ${a.name} is approved`, `Share your link with your clients: ${cfg.portalUrl || ""}/a/${a.slug}

Clients who sign up there are yours. When they pay, your markup goes into your Royalman wallet by itself. See your clients and earnings in Account → Agency.`, `agency_approved:${req.params.id}`]);
      if (n) await ctx.mailer?.deliver?.(n.id).catch(() => {});
    }
    return { ok: true };
  });
  // SSL supplier (GoGetSSL): set up?, balance, and certificates in progress.
  app.get("/api/ssl-supplier", { config: { perm: "read" } }, async () => {
    const g = ctx.ssl?.gogetssl;
    const { rows } = await db.query("SELECT status, count(*)::int AS n FROM ssl_orders GROUP BY status");
    let balance = null, error = null;
    if (g?.configured) { try { balance = (await g.balance()).usd; } catch (e) { error = e.message; } }
    return { configured: !!g?.configured, balance, error, orders: Object.fromEntries(rows.map((r) => [r.status, r.n])) };
  });
  // Money we keep at suppliers, read live (each answer is short-timed and independent): Telnyx (numbers, USD),
  // Termii (SMS, NGN), GoGetSSL (SSL, USD). Falls back to the last reading the alert workers saved.
  app.get("/api/supplier-balances", { config: { perm: "read" } }, async () => {
    const saved = async (k) => (await db.query("SELECT value FROM settings WHERE key = $1", [k])).rows[0]?.value ?? null;
    const read = async (on, fn, fallback) => {
      if (!on) return { configured: false };
      try { return { configured: true, ...(await fn()), live: true }; }
      catch (e) { const f = await fallback?.(); return { configured: true, error: e.message.slice(0, 120), ...(f ?? {}) }; }
    };
    const np = ctx.numberProvider, sp = ctx.smsProvider, g = ctx.ssl?.gogetssl;
    const [telnyx, termii, gogetssl, runware] = await Promise.all([
      read(np && np.name !== "mock" && np.balance, async () => ({ amount: await np.balance(), currency: "USD" }), async () => { const s = await saved("carrier_balance"); return s ? { amount: s.usd, currency: "USD", checkedAt: s.checkedAt } : null; }),
      read(sp && sp.name !== "mock" && sp.balance, async () => sp.balance(), async () => { const s = await saved("sms_balance"); return s ? { amount: s.amount, currency: s.currency, checkedAt: s.checkedAt } : null; }),
      read(g?.configured, async () => { const b = await g.balance(); return { amount: b.usd, currency: b.currency || "USD" }; }),
      read(!!cfg.runware?.apiKey, async () => ({ amount: (await (ctx.runwareBalance ?? runwareBalance)(cfg)).usd, currency: "USD" }), async () => { const s = await saved("runware_balance"); return s ? { amount: s.usd, currency: "USD", checkedAt: s.checkedAt } : null; }),
    ]);
    return {
      telnyx: { ...telnyx, low: telnyx.amount !== undefined && telnyx.amount < 5, topUp: "https://portal.telnyx.com/#/app/account/billing" },
      termii: { ...termii, low: termii.amount !== undefined && termii.amount < 2000, topUp: "https://app.termii.ai/wallet" },
      gogetssl: { ...gogetssl, low: gogetssl.amount !== undefined && gogetssl.amount < 10, topUp: "https://my.gogetssl.com/en/finances/deposit" },
      runware: { ...runware, low: runware.amount !== undefined && runware.amount < 5, topUp: "https://runware.ai/settings/billing" },
    };
  });

  // APIs sold to customers (portal/devapi.js): Domain API, SMS API, Website check API — on/off and prices.
  app.get("/api/customer-apis", { config: { perm: "read" } }, async () => {
    const get = async (k, d) => ({ ...d, ...((await db.query("SELECT value FROM settings WHERE key = $1", [k])).rows[0]?.value ?? {}) });
    const domain = (await db.query("SELECT on_sale FROM dev_products WHERE id = 'domain_api'")).rows[0]?.on_sale === true;
    const sms = await get("sms", { on_sale: false, price_kobo_per_page: 500 });
    const check = await get("check_api", { on_sale: false, price_full_kobo: 5000, price_quick_kobo: 1000 });
    const { rows: [u] } = await db.query(`SELECT (SELECT count(*)::int FROM customer_api_keys WHERE revoked_at IS NULL) AS keys,
      (SELECT count(*)::int FROM wallet_tx WHERE description LIKE 'Website check%' AND kind = 'charge' AND created_at > now() - interval '30 days') AS checks30,
      (SELECT count(*)::int FROM sms_campaigns WHERE idem_key LIKE 'api-%' AND created_at > now() - interval '30 days') AS sms30`).catch(() => ({ rows: [{}] }));
    const otp = await get("otp_api", { on_sale: false, price_sms_kobo: 1200, price_wa_kobo: 2500, sender: "" });
    const wa = await get("wa_api", { on_sale: false, price_kobo: 2500, daily_cap: 1000, lang: "en", templates: {} });
    const rep = await get("agency_reports", { on_sale: false, price_kobo: 50000 });
    const { AI_DEFAULTS } = await import("../lib/ai-api.js");
    const aiS = await get("ai_api", AI_DEFAULTS);
    const rwSaved = (await db.query("SELECT value FROM settings WHERE key = 'runware_balance'")).rows[0]?.value ?? null;
    const { rows: [aiU] } = await db.query(`SELECT count(*)::int AS requests, coalesce(sum(jsonb_array_length(images)), 0)::int AS images,
      coalesce(sum(cost), 0)::bigint AS revenue, coalesce(sum(provider_cost), 0)::float AS provider_usd FROM api_ai_images WHERE mode = 'live' AND created_at > now() - interval '30 days'`).catch(() => ({ rows: [{}] }));
    const { rows: [u2] } = await db.query(`SELECT (SELECT count(*)::int FROM api_otps WHERE mode = 'live' AND status <> 'failed' AND created_at > now() - interval '30 days') AS otp30,
      (SELECT count(*)::int FROM api_wa_messages WHERE status = 'sent' AND created_at > now() - interval '30 days') AS wa30,
      (SELECT count(*)::int FROM agency_reports WHERE created_at > now() - interval '30 days') AS reports30`).catch(() => ({ rows: [{}] }));
    return { domain: { on: domain }, sms: { on: !!sms.on_sale, pricePage: Number(sms.price_kobo_per_page), provider: !!cfg.termii?.apiKey }, check: { on: !!check.on_sale, full: Number(check.price_full_kobo), quick: Number(check.price_quick_kobo) },
      otp: { on: !!otp.on_sale, sms: Number(otp.price_sms_kobo), whatsapp: Number(otp.price_wa_kobo), sender: otp.sender || cfg.termii?.defaultSender || "" },
      wa: { on: !!wa.on_sale, price: Number(wa.price_kobo), dailyCap: Number(wa.daily_cap), templates: wa.templates ?? {}, lang: wa.lang, connected: !!ctx.whatsapp?.configured },
      reports: { on: !!rep.on_sale, price: Number(rep.price_kobo) },
      ai: { on: !!aiS.on_sale, price: Number(aiS.price_kobo), priceLarge: Number(aiS.price_large_kobo), dailyCap: Number(aiS.daily_cap_kobo), platformCap: Number(aiS.platform_daily_kobo), videoOn: !!aiS.video_on, videoPerSecond: Number(aiS.video_kobo_per_second),
        voiceOn: !!aiS.voice_on, voicePer1k: Number(aiS.voice_kobo_per_1k ?? 10000), voiceMin: Number(aiS.voice_min_kobo ?? 500), voiceReady: !!cfg.aiVisibility?.geminiKey,
        voices30: Number((await db.query("SELECT count(*)::int AS n FROM api_ai_voices WHERE mode = 'live' AND status = 'done' AND created_at > now() - interval '30 days'").catch(() => ({ rows: [{ n: 0 }] }))).rows[0].n),
        videos30: Number((await db.query("SELECT count(*)::int AS n FROM api_ai_videos WHERE mode = 'live' AND status IN ('done', 'partial') AND created_at > now() - interval '30 days'").catch(() => ({ rows: [{ n: 0 }] }))).rows[0].n), todayAll: await platformSpentToday(db).catch(() => 0), ready: !!cfg.runware?.apiKey, runwareBalance: rwSaved ? Number(rwSaved.usd) : null, runwareCheckedAt: rwSaved?.checkedAt ?? null,
        images30: Number(aiU.images ?? 0), revenue30: Number(aiU.revenue ?? 0), runwareUsd30: Number(aiU.provider_usd ?? 0) }, usage: { ...u, ...u2 } };
  });
  // Vidora AI video (its own app on this server): a read-only summary for the admin Vidora page (Vidora routes/service.ts).
  app.get("/api/vidora", { config: { perm: "read" } }, async () => {
    const v = cfg.vidora ?? {};
    const site = "https://vidora.royalmancloud.com";
    if (!v.token) return { connected: false, site, why: "VIDORA_SERVICE_TOKEN isn't set on the server yet" };
    try {
      const res = await (ctx.vidoraFetch ?? fetch)(`${v.url}/api/service/summary`, { headers: { "x-royalman-token": v.token }, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) return { connected: false, site, why: `Vidora answered ${res.status}` };
      return { connected: true, site, ...(await res.json()) };
    } catch (e) { return { connected: false, site, why: e.name === "TimeoutError" ? "Vidora didn't answer in time" : "Vidora isn't running" }; }
  });
  // The other products' switches and prices (portal/devapi.js, lib/agency-reports.js). Prices in kobo.
  const kobo = z.number().int().min(100).max(10_000_000);
  const PRODUCT_SETTINGS = {
    // Bulk SMS and the SMS API share one switch and price.
    sms: z.object({ on_sale: z.boolean(), price_kobo_per_page: kobo }),
    otp_api: z.object({ on_sale: z.boolean(), price_sms_kobo: kobo, price_wa_kobo: kobo, sender: z.string().trim().max(11).regex(/^[A-Za-z0-9 ]*$/).default("") }),
    wa_api: z.object({ on_sale: z.boolean(), price_kobo: kobo, daily_cap: z.number().int().min(1).max(100_000), lang: z.string().regex(/^[a-z]{2}(_[A-Z]{2})?$/).default("en"),
      templates: z.object({ notice: z.string().regex(/^[a-z0-9_]{0,512}$/).default(""), otp: z.string().regex(/^[a-z0-9_]{0,512}$/).default("") }) }),
    agency_reports: z.object({ on_sale: z.boolean(), price_kobo: kobo }),
    // AI API (lib/ai-api.js): price per image (up to 1 megapixel, and larger) and the most one account can spend a day.
    // platform_daily_kobo: all accounts together a day (0 = no limit), so a runaway app can't empty our Runware credit.
    ai_api: z.object({ on_sale: z.boolean(), price_kobo: kobo, price_large_kobo: kobo, daily_cap_kobo: z.number().int().min(10_000).max(1_000_000_000),
      platform_daily_kobo: z.number().int().min(0).max(10_000_000_000).default(AI_API_DEFAULTS.platform_daily_kobo),
      // AI video (lib/ai-video.js, filmed by Vidora): its own switch, priced per second at 480p (720p is twice that).
      video_on: z.boolean().optional(), video_kobo_per_second: z.number().int().min(1000).max(1_000_000).optional(),
      // AI voices (lib/ai-voice.js, Gemini): their own switch, per 1,000 characters and the least a request costs.
      voice_on: z.boolean().optional(), voice_kobo_per_1k: z.number().int().min(1000).max(1_000_000).optional(), voice_min_kobo: z.number().int().min(100).max(100_000).optional() }),
    // Payment links (lib/payment-links.js): our fee must stay above Korapay's (≈1.6% card, 1.5% transfer).
    payment_links: z.object({ on_sale: z.boolean(), fee_pct: z.number().min(2).max(15), fee_min_kobo: z.number().int().min(0).max(1_000_000),
      max_payment_kobo: z.number().int().min(100_000).max(500_000_000), withdraw_fee_kobo: z.number().int().min(5000).max(1_000_000), withdraw_min_kobo: z.number().int().min(10000).max(100_000_000) }),
    // School fees (lib/school-fees.js): like payment links, our percentage stays above Korapay's. A cap of 0 = none.
    school_fees: z.object({ on_sale: z.boolean(), fee_pct: z.number().min(2).max(10), fee_min_kobo: z.number().int().min(0).max(1_000_000), fee_cap_kobo: z.number().int().min(0).max(10_000_000) }),
    shop_assistant: z.object({ on_sale: z.boolean(), daily_cap: z.number().int().min(10).max(2000) }),
    content_writer: z.object({ on_sale: z.boolean(), monthly: z.number().int().min(1).max(500), rewrites: z.number().int().min(0).max(2000).optional() }), // drafts (and month plans) and rewrites per account per month
    // CodeFix (lib/codefix.js): free repairs and AI tokens a day per account, and for hosting customers; Student/Pro plans are in Pricing.
    codefix: z.object({ on_sale: z.boolean(), free_daily: z.number().int().min(0).max(100), hosting_daily: z.number().int().min(0).max(200),
      free_tokens: z.number().int().min(0).max(10_000_000).optional(), hosting_tokens: z.number().int().min(0).max(20_000_000).optional(), gift_tokens: z.number().int().min(0).max(10_000_000).optional(),
      // Sessions and weekly limits, like Claude Code (0 = no limit): active minutes per window, the window's hours, tokens a week per plan.
      session_minutes: z.number().int().min(0).max(1440).optional(), paid_session_minutes: z.number().int().min(0).max(1440).optional(), window_hours: z.number().int().min(1).max(24).optional(),
      free_weekly_tokens: z.number().int().min(0).max(100_000_000).optional(), hosting_weekly_tokens: z.number().int().min(0).max(100_000_000).optional(),
      student_weekly_tokens: z.number().int().min(0).max(500_000_000).optional(), pro_weekly_tokens: z.number().int().min(0).max(500_000_000).optional() }), // AI tokens a day, and the one-time sign-up gift
    referrals: z.object({ on: z.boolean(), reward_kobo: z.number().int().min(0).max(5_000_000), min_order_kobo: z.number().int().min(100_000).max(100_000_000) }),
    // Website marketplace (lib/marketplace.js): our fee comes off the seller's side and must cover Korapay's (≈1.5%).
    site_market: z.object({ on_sale: z.boolean(), fee_pct: z.number().min(2).max(20), fee_min_kobo: z.number().int().min(0).max(10_000_000), min_price_kobo: z.number().int().min(100_000).max(100_000_000),
      max_price_kobo: z.number().int().min(1_000_000).max(10_000_000_000), inspect_days: z.number().int().min(1).max(14) }),
  };
  app.post("/api/customer-apis/settings/:key", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const schema = PRODUCT_SETTINGS[req.params.key];
    if (!schema) return reply.code(404).send({ error: "unknown product" });
    const b = schema.parse(req.body);
    // Merged into what's saved, so settings this form doesn't show (the SMS channel) are kept.
    await db.query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = settings.value || EXCLUDED.value", [req.params.key, JSON.stringify(b)]);
    await audit(db, req, `${req.params.key}.settings`, "settings", b);
    // Tutorials for a service appear or hide with it (lib/tutorials.js "needs").
    if (b.on_sale !== undefined) {
      const { syncTutorials } = await import("../lib/tutorials.js");
      const changed = [];
      if (await syncTutorials(db, undefined, changed).catch(() => 0) && changed.length && cfg.env !== "test") {
        const { indexNow } = await import("../lib/seo-engine.js");
        indexNow(ctx, [...changed.map((s) => `/blog/${s}`), "/blog"]).catch(() => {});
      }
    }
    return b;
  });
  app.post("/api/customer-apis/check", { config: { perm: "billing.manage" } }, async (req) => {
    const b = z.object({ on_sale: z.boolean(), price_full_kobo: z.number().int().min(100).max(10_000_000), price_quick_kobo: z.number().int().min(100).max(10_000_000) }).parse(req.body);
    await db.query("INSERT INTO settings (key, value) VALUES ('check_api', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(b)]);
    await audit(db, req, "check_api.settings", "settings", b);
    return b;
  });
  app.post("/api/hosting/cdn/sync", { config: { perm: "billing.manage" } }, async () => ({ cdn: { ...(await cdn.status()), sync: await cdn.sync() } }));

  app.post("/api/hosting/:id/suspend", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const { suspend } = z.object({ suspend: z.boolean() }).parse(req.body);
    const { rows: [s] } = await db.query("SELECT * FROM hosting_services WHERE id = $1", [req.params.id]).catch(() => ({ rows: [] }));
    if (!s?.account) return reply.code(404).send({ error: "hosting account not found" });
    await queue.run({ action: suspend ? "suspend" : "unsuspend", user: s.account });
    await db.query(suspend ? "UPDATE hosting_services SET status = 'suspended', suspend_reason = 'admin', suspended_at = now() WHERE id = $1"
      : "UPDATE hosting_services SET status = 'active', suspend_reason = NULL, suspended_at = NULL WHERE id = $1", [s.id]);
    await audit(db, req, suspend ? "hosting.suspend" : "hosting.unsuspend", s.account, {});
    return { ok: true };
  });

  // A paid order stuck because the server was unavailable: try it again now.
  app.post("/api/hosting/:id/retry", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const { rows: [s] } = await db.query("SELECT * FROM hosting_services WHERE id = $1 AND status = 'pending_provisioning'", [req.params.id]).catch(() => ({ rows: [] }));
    if (!s) return reply.code(404).send({ error: "nothing to retry" });
    const r = await ctx.hosting?.provisionOne(s).catch((e) => ({ error: e.message }));
    return r?.error ? reply.code(502).send({ error: r.error }) : { ok: true, ...r };
  });
}
