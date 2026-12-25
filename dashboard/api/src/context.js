// Shared service context for the admin and portal services.
import { createDb, migrate } from "./db.js";
import { createSealer } from "./lib/crypto.js";
import { createLimiter } from "./lib/ratelimit.js";
import { createDocker } from "./docker/index.js";
import { createDeployer } from "./deploy/pipeline.js";
import { createGitSource, createMockSource } from "./deploy/source.js";
import { createProviders } from "./adapters/vps.js";
import { createAutomation } from "./lib/automation.js";
import { createRegistrar } from "./lib/registrar.js";
import { createPayments } from "./lib/payments.js";
import { createMailer } from "./lib/mailer.js";
import { createUptime } from "./lib/uptime.js";
import { createDevPlans } from "./lib/dev-plans.js";
import { createCron } from "./lib/cron.js";
import { createCustomerPg } from "./lib/customer-pg.js";
import { createSitePro } from "./lib/site-pro.js";
import { createHostQueue, createHosting } from "./lib/hosting.js";
import { createCustomDomains } from "./lib/custom-domains.js";
import { createBroadcasts } from "./lib/broadcasts.js";
import { createBilling } from "./lib/billing.js";
import { createAppAlerts } from "./lib/app-alerts.js";
import { createJobRunner } from "./lib/app-jobs.js";
import { createSupportAI } from "./lib/support-ai.js";
import { setAiUsageDb } from "./lib/ai-usage.js";
import { createSupportChat } from "./lib/support-chat.js";
import { createWhatsApp, whatsappActions } from "./lib/whatsapp.js";
import { createTelegramBot } from "./lib/telegram-bot.js";
import { createCdn } from "./lib/cdn.js";
import { createHostQueue as hostQueueFor } from "./lib/hosting.js";
import { createSslOrders } from "./lib/ssl-orders.js";
import { notifier } from "./lib/virtual-accounts.js";
import { createDoctor } from "./lib/doctor/index.js";
import { createHostingJobs } from "./lib/hosting.js";

export async function createContext(cfg, deps = {}, log) {
  const db = deps.db ?? (await createDb(cfg));
  if (!deps.skipMigrate) await migrate(db);
  const sealer = deps.sealer ?? (await createSealer(cfg));
  let redis = deps.redis ?? null;
  if (!redis && cfg.redisUrl) {
    const { default: Redis } = await import("ioredis");
    redis = new Redis(cfg.redisUrl, { lazyConnect: false, maxRetriesPerRequest: 2 });
  }
  const ctx = { cfg, db, sealer, redis, log, hooks: {}, ownsDb: !deps.db };
  // Managed PostgreSQL for customers: the separate instance (lib/customer-pg.js); tests pass a fake.
  ctx.customerPg = deps.customerPg ?? createCustomerPg(cfg);
  ctx.limiter = createLimiter(redis);
  ctx.mailer = createMailer(cfg, db);
  ctx.broadcasts = createBroadcasts(ctx);
  ctx.payments = deps.payments !== undefined ? deps.payments : createPayments(cfg);

  if (cfg.service !== "portal") {
    const native = cfg.runtime === "native" && !deps.docker;
    const docker = deps.docker ?? (native ? (await import("./runtime/native.js")).createNativeRuntime(cfg, { db, log }) : createDocker(cfg));
    const source = deps.source ?? (docker.kind === "mock" ? createMockSource() : createGitSource(cfg));
    // Env for one app: its own vars + integration keys whose `apps` list names it. Decrypted only here.
    ctx.envFor = async (a) => {
      const out = {};
      for (const r of (await db.query("SELECT key, value_enc FROM env_vars WHERE app_id = $1", [a.id])).rows) out[r.key] = await sealer.open(r.value_enc);
      const names = [a.id, a.name].map((s) => s.toLowerCase());
      for (const r of (await db.query("SELECT env_key, apps, value_enc FROM integrations WHERE value_enc IS NOT NULL")).rows) {
        if (r.apps.some((x) => x.toLowerCase() === "all apps" || names.includes(x.toLowerCase()))) out[r.env_key] ??= await sealer.open(r.value_enc);
      }
      return out;
    };
    ctx.docker = docker;
    ctx.providers = deps.providers ?? createProviders(cfg);
    if (native) {
      ctx.appAlerts = createAppAlerts(cfg, { log });
      docker.attach({ envFor: ctx.envFor, alerts: ctx.appAlerts });
      const { createNativeDeployer } = await import("./deploy/native-pipeline.js");
      ctx.deployer = createNativeDeployer({ db, runtime: docker, source, cfg, envFor: ctx.envFor, alerts: ctx.appAlerts, log });
      ctx.jobs = createJobRunner({ db, runtime: docker, envFor: ctx.envFor, alerts: ctx.appAlerts, log });
    } else {
      ctx.deployer = createDeployer({ db, docker, source, cfg, envFor: ctx.envFor, log });
    }
    ctx.registrar = deps.registrar !== undefined ? deps.registrar : createRegistrar(cfg, db);
    // Make sure the configured provider exists as a row (domains reference it).
    await db.query("INSERT INTO domain_providers (id, name, kind, mode, enabled) VALUES ($1,$2,$1,$3,true) ON CONFLICT (id) DO UPDATE SET mode = EXCLUDED.mode",
      [cfg.registrar.provider, cfg.registrar.provider === "resellerclub" ? "ResellerClub" : "Local simulator", cfg.registrar.mode]).catch(() => {});
    ctx.automation = createAutomation(ctx);
    // Customers' website uptime checks (lib/uptime.js); started by index.js, not in tests.
    ctx.uptime = createUptime({ db, mailer: () => ctx.mailer, portalUrl: cfg.portalUrl, log });
    // Web hosting accounts (lib/hosting.js); off until scripts/linux/hosting-setup.sh has run on this server.
    ctx.hosting = createHosting({ db, cfg, queue: deps.hostQueue ?? createHostQueue(cfg.hostingJobsDir), mailer: () => ctx.mailer, log, domains: createCustomDomains(cfg), sealer });
    // Developer plans (Monitoring Pro, …): renewal reminders and going back to free limits; started by index.js.
    ctx.devPlans = createDevPlans({ db, portalUrl: cfg.portalUrl, log, customerPg: ctx.customerPg, notify: async (customerId, kind, subject, body, key) => {
      const { rows } = await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id", [customerId, kind, subject, body, key]);
      if (rows.length) await ctx.mailer?.deliver(rows[0].id).catch(() => {});
    } });
    // Customers' cron jobs and webhook forwarding (lib/cron.js); started by index.js.
    ctx.cron = createCron({ db, sealer: ctx.sealer, mailer: () => ctx.mailer, portalUrl: cfg.portalUrl, log });
    ctx.sitePro = createSitePro({ db, mailer: () => ctx.mailer, cfg, log, domains: createCustomDomains(cfg) }); // Website Pro reminders, started by index.js
  } else {
    // The public portal holds no registrar credentials: it asks the admin service over the private network.
    ctx.registrar = deps.registrar !== undefined ? deps.registrar : remoteRegistrar(cfg);
  }
  ctx.billing = createBilling(ctx);
  // WhatsApp (lib/whatsapp.js): the portal answers customers' messages; the admin worker sends alerts (index.js).
  {
    const queue = deps.hostQueue ?? hostQueueFor(cfg.hostingJobsDir), cdn = createCdn(cfg, { db, log });
    ctx.hostQueue = queue; // AI Visibility writes llms.txt on hosted websites through the Doctor's file job
    ctx.whatsapp = createWhatsApp(cfg, { db, log, sealer });
    ctx.whatsappActions = whatsappActions({ db, cfg, hostQueue: queue, cdn });
    ctx.telegramBot = deps.telegramBot ?? createTelegramBot(cfg, { db, log });
    // SSL certificates from GoGetSSL (lib/ssl-orders.js); the admin worker runs it (index.js), once GOGETSSL_* is set.
    // AI Website Doctor (lib/doctor): scans, issues and allow-listed repairs; the admin worker runs it (index.js).
    ctx.doctor = createDoctor({ db, cfg, log, queue, cdn, notify: notifier(ctx), jobs: createHostingJobs({ db, queue, log, sealer, cdn }) });
    ctx.ssl = createSslOrders({ db, cfg, sealer, log, hostQueue: queue, notify: notifier(ctx),
      staff: (subject, body) => db.query("INSERT INTO notifications (kind, subject, body, channel) VALUES ('ssl_supplier', $1, $2, 'staff')", [subject, body]).catch(() => {}) });
  }
  ctx.supportAi = deps.supportAi ?? createSupportAI(cfg, { db, registrar: ctx.registrar, log });
  setAiUsageDb(db); // every AI call logs its tokens and cost (lib/ai-usage.js)
  ctx.supportChat = createSupportChat({ db, cfg, supportAi: ctx.supportAi, log });
  ctx.close = async () => { ctx.automation?.stop(); ctx.uptime?.stop(); ctx.devPlans?.stop(); ctx.cron?.stop(); ctx.sitePro?.stop(); ctx.hosting?.stop(); await redis?.quit?.().catch(() => {}); if (ctx.ownsDb) await db.close(); };
  return ctx;
}

// Registrar facade used by the portal: every call goes to the admin service, which re-checks ownership.
export function remoteRegistrar(cfg) {
  if (!cfg.serviceToken) return null;
  const call = async (op, args, customerId) => {
    const res = await fetch(`${cfg.adminInternalUrl}/api/service/registrar`, {
      method: "POST", headers: { "content-type": "application/json", "x-service-token": cfg.serviceToken },
      body: JSON.stringify({ op, args, customerId }), signal: AbortSignal.timeout(30000),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(j.error || `registrar service ${res.status}`), { statusCode: res.status >= 500 ? 502 : res.status });
    return j.result;
  };
  return {
    kind: "remote",
    check: (label, tlds) => call("check", { label, tlds }),
    forCustomer: (customerId) => ({
      setNameservers: (domain, ns) => call("setNameservers", { domain, ns }, customerId),
      lock: (domain, on) => call("lock", { domain, on }, customerId),
      authCode: (domain) => call("authCode", { domain }, customerId),
      status: (domain) => call("status", { domain }, customerId),
    }),
  };
}
