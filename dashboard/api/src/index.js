// SERVICE=admin  → VPN-only dashboard API (:PORT, default 8080) + automation and provisioning worker
// SERVICE=portal → public customer API (:PORTAL_PORT, default 8090)
// SERVICE=all    → both in one process sharing one database (local development; default without DATABASE_URL)
import { loadConfig } from "./config.js";
import { buildApp } from "./app.js";
import { buildPortalApp } from "./portal/app.js";
import { createContext } from "./context.js";
import { seedDemo, seedMockContainers, seedCatalog, DEMO_PASSWORD } from "./seed.js";

if (!process.env.SERVER_DESCRIPTION && !process.env.DATABASE_URL) process.env.SERVER_DESCRIPTION = "Hetzner AX52 · 8 cores · 32 GB · 1 TB NVMe (demo data)";
const cfg = loadConfig();
const apps = [];

if (cfg.service === "portal") {
  const portal = await buildPortalApp(cfg);
  await portal.listen({ port: cfg.portalPort, host: cfg.host });
  apps.push(portal);
} else {
  const admin = await buildApp(cfg);
  apps.push(admin);
  const { db, sealer, docker } = admin.ctx;
  if (cfg.demo) {
    if (await seedDemo(db, sealer)) {
      admin.log.warn(`DEMO MODE: sample data loaded. Sign in as praise@royalman.ng (admin), tobi@royalman.ng (developer) or ada@royalman.ng (read-only) with password "${DEMO_PASSWORD}". Admins enrol TOTP on first login.`);
    }
    await seedCatalog(db, cfg.registrar.provider);
    await seedMockContainers(db, docker);
    if (cfg.registrar.provider !== "simulator" && admin.ctx.registrar && cfg.pricing.fx && cfg.pricing.markupPct !== null) {
      const { applyPricingPolicy } = await import("./lib/pricing-policy.js");
      const r = await applyPricingPolicy(db, admin.ctx.registrar, cfg.registrar.provider, cfg.pricing, "startup").catch((e) => ({ error: e.message }));
      admin.log.warn({ pricing: r }, `Pricing policy: cost × ₦${cfg.pricing.fx}/USD × ${1 + cfg.pricing.markupPct / 100}`);
    }
    // Local test admin from .env.local (demo mode only — production uses src/cli/create-admin.js).
    if (process.env.LOCAL_ADMIN_EMAIL && process.env.LOCAL_ADMIN_PASSWORD) {
      const { hashPassword } = await import("./lib/crypto.js");
      await db.query(
        `INSERT INTO users (email, name, password_hash, role, scope_label) VALUES ($1, $2, $3, 'admin', 'All applications')
         ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = 'admin', disabled = false`,
        [process.env.LOCAL_ADMIN_EMAIL.toLowerCase(), process.env.LOCAL_ADMIN_NAME || "Local Admin", await hashPassword(process.env.LOCAL_ADMIN_PASSWORD)]);
      admin.log.warn(`Local admin ready: ${process.env.LOCAL_ADMIN_EMAIL}`);
    }
  }
  await admin.listen({ port: cfg.port, host: cfg.host });
  await admin.ctx.automation.tick().catch((e) => admin.log.warn(e, "first automation pass failed"));
  admin.ctx.automation.start(cfg.service === "all" ? 15_000 : cfg.automationIntervalMs);
  admin.ctx.uptime?.start(); // customers' website uptime checks, every minute (lib/uptime.js)
  admin.ctx.hosting?.start(); // sets up paid hosting orders (lib/hosting.js), when the server has hosting installed
  admin.ctx.doctor?.start();
  { // Bank transfers into customers' own account numbers (lib/virtual-accounts.js), every 2 minutes.
    const { syncTransfers, notifier } = await import("./lib/virtual-accounts.js");
    const t = setInterval(() => syncTransfers({ db: admin.ctx.db, payments: admin.ctx.payments, notify: notifier(admin.ctx), log: admin.ctx.log }).catch(() => {}), 120_000); t.unref?.();
  } // AI Website Doctor: checks every minute, repairs (lib/doctor)
  admin.ctx.ssl?.start(); // SSL certificates from GoGetSSL, every minute, once GOGETSSL_* is set (lib/ssl-orders.js)
  admin.ctx.whatsapp?.start(); // WhatsApp alerts, every 20 s, once WHATSAPP_* is set (lib/whatsapp.js)
  admin.ctx.telegramBot?.start(); // Telegram alerts + webhook self-repair, once TELEGRAM_CUSTOMER_BOT_TOKEN is set (lib/telegram-bot.js)
  admin.ctx.cron?.start(); // customers' cron jobs + webhook forwarding, every 20 s (lib/cron.js)
  admin.ctx.devPlans?.start(); // developer plans: renewal reminders, back to free limits (lib/dev-plans.js)
  admin.ctx.sitePro?.start(); // Website Pro reminders + own-domain checks, every 10 minutes (lib/site-pro.js)

  // Native runtime: bring hosted apps back up, route <app>.<base domain> to them, deploy new GitHub commits.
  if (admin.ctx.docker.kind === "native") {
    const { createRouter } = await import("./runtime/router.js");
    const { startAutoDeploy } = await import("./deploy/autodeploy.js");
    await admin.ctx.docker.boot();
    await createRouter(cfg, { db, runtime: admin.ctx.docker, log: admin.log, mailer: () => admin.ctx.mailer }).listen();
    startAutoDeploy({ ...admin.ctx, log: admin.log });
    admin.ctx.jobs?.start(); // scheduled jobs of hosted apps (lib/app-jobs.js)
  }

  if (cfg.service === "all") {
    // Same database and payment simulator; registrar calls still go through the admin service over HTTP.
    const portalCtx = await createContext({ ...cfg, service: "portal", adminInternalUrl: `http://127.0.0.1:${cfg.port}` },
      { db, sealer, payments: admin.ctx.payments, skipMigrate: true });
    portalCtx.ownsDb = false;
    const portal = await buildPortalApp(cfg, { ctx: portalCtx });
    await portal.listen({ port: cfg.portalPort, host: cfg.host });
    apps.push(portal);
    admin.log.warn(`Customer portal API on :${cfg.portalPort}`);
  }
}

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => Promise.all(apps.map((a) => a.close())).then(() => process.exit(0)));
