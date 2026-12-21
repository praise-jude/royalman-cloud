// Maintenance & self-repair for the server. A host script checks the machine, repairs what it may, and reports here:
//   Windows PC: scripts/windows/maintenance.mjs (autostart, watchdog, database, disk, logs, sleep, services, backups,
//               deploys), run by the supervisor; restarting crashed services is the supervisor's own job.
//   Linux VPS:  scripts/linux/maintenance.mjs (services, frozen services, boot, database, website, admin dashboard,
//               tunnel, memory, disk, logs, backups, updates, firewall, alerts), run by royalman-maintenance.timer; systemd restarts crashed services.
// Admins choose which repairs run by themselves (auto-fix) and can ask for a run now.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { getSetting, setSetting } from "./overview.js";
import { moneySummary } from "../lib/money-in.js";
import { brokenPlatforms, marketingSettings } from "../lib/marketing.js";

const PLATFORM = process.platform === "win32" ? "windows" : "linux";

// Repairs the admin can switch off. Keys match the checks in the platform's maintenance script.
const LINUX_REPAIRS = {
  services: "Restart a Royalman service that has stopped",
  boot: "Re-enable start at power-on for a service that lost it",
  database: "Restart PostgreSQL if it stops answering",
  disk: "Free space when the disk is nearly full (system log, package cache)",
  logs: "Shrink the system log when it grows over 500 MB",
  frozen: "Restart a service that is running but has stopped answering (checked every 2 minutes)",
  tunnel: "Restart the Cloudflare tunnel when the site can't be reached from the internet but works on the server",
  memory: "Add a 1 GB swap file if the server has none, so it doesn't run out of memory",
  hostingphp: "Restart a hosting account's PHP when its websites answer 502 (checked every 2 minutes)",
  hostingapps: "Restart a customer's Node.js or Python app that has stopped (checked every 2 minutes)",
  buildtools: "Reinstall Git or Python 3.12 if a system update removed them (GitHub deploys need them)",
  security: "Install security updates within the hour of their release, and switch the firewall, fail2ban and automatic updates back on if they stop",
  forex: "Restart Forex AI's MetaAPI connection to the broker if it has been down over 15 minutes (at most once an hour)",
  kernel: "Restart the server at 3:00am (Lagos) after a new Linux kernel is installed (about 2 minutes offline)",
  leadfinder: "Restart the API if LeadFinder AI's worker stops (releases, claim expiry, reminders, website checks), at most once every 2 hours",
  pages: "Restart the shop website if the Reviews or LeadFinder page stops answering",
};
const WINDOWS_REPAIRS = {
  supervisor: "Start the supervisor again if it stops (watchdog, every 5 minutes)",
  boot_task: "Re-enable the power-on start task",
  startup_shortcut: "Recreate the sign-in start shortcut",
  watchdog: "Reinstall the watchdog task",
  database: "Start PostgreSQL if it stops answering",
  disk: "Free space when the disk is nearly full (old temp files, npm cache, old logs)",
  logs: "Trim log files over 25 MB (keeps the previous copy)",
  sleep: "Turn sleep and hibernate back off on mains power",
};
export const REPAIRS = PLATFORM === "windows" ? WINDOWS_REPAIRS : LINUX_REPAIRS;
const DEFAULTS = Object.fromEntries(Object.keys(REPAIRS).map((k) => [k, true]));
const STALE_MS = 30 * 60 * 1000; // no report for this long = maintenance (or the supervisor) is not running

async function settings(db) {
  const s = await getSetting(db, "maintenance_settings", {});
  return { autoFix: { ...DEFAULTS, ...(s.autoFix || {}) }, runRequestedAt: s.runRequestedAt || null };
}

// For Overview → Needs attention.
export async function maintenanceAlerts(db) {
  const r = await getSetting(db, "maintenance_report");
  if (!r) return [];
  if (Date.now() - new Date(r.at).getTime() > STALE_MS) {
    return [{ level: "warn", title: "Maintenance has not reported for over 30 minutes", body: PLATFORM === "windows" ? "The supervisor may not be running on the server PC, so nothing is being repaired." : "The maintenance timer may have stopped on the server (systemctl status royalman-maintenance.timer), so nothing is being checked.", cta: "Open", link: { screen: "maintenance" } }];
  }
  return r.checks.filter((c) => c.status === "bad" || c.needsYou).map((c) => ({
    level: c.status === "bad" ? "bad" : "warn", title: `Maintenance: ${c.title}`, body: c.needsYou || c.detail, cta: "Open", link: { screen: "maintenance" },
  }));
}

export default async function maintenanceRoutes(app, { ctx }) {
  const { db } = ctx;

  app.get("/api/maintenance", { config: { perm: "read" } }, async () => {
    const report = await getSetting(db, "maintenance_report");
    return {
      report: report && { ...report, stale: Date.now() - new Date(report.at).getTime() > STALE_MS },
      history: await getSetting(db, "maintenance_history", []),
      repairs: REPAIRS,
      platform: PLATFORM,
      ...(await settings(db)),
    };
  });

  app.put("/api/maintenance/settings", { config: { perm: "automation.manage" } }, async (req) => {
    const b = z.object({ autoFix: z.partialRecord(z.enum(Object.keys(REPAIRS)), z.boolean()) }).parse(req.body);
    const s = await settings(db);
    s.autoFix = { ...s.autoFix, ...b.autoFix };
    await setSetting(db, "maintenance_settings", s);
    await audit(db, req, "maintenance.settings", null, b.autoFix);
    return s;
  });

  app.post("/api/maintenance/run", { config: { perm: "automation.manage" } }, async (req) => {
    const s = await settings(db);
    s.runRequestedAt = new Date().toISOString();
    await setSetting(db, "maintenance_settings", s);
    await audit(db, req, "maintenance.run", null, null);
    return { ok: true, runRequestedAt: s.runRequestedAt };
  });

  // ---- host side (x-internal-token) ----
  // Plus what the maintenance script can't see from the server itself: the CDN's link with Cloudflare, and deploys
  // from GitHub that have been building for over an hour.
  app.get("/api/internal/maintenance-settings", { config: { internal: true } }, async () => {
    const { rows: [stuck] } = await db.query("SELECT count(*)::int AS n FROM hosting_deploys WHERE status = 'building' AND created_at < now() - interval '1 hour'").catch(() => ({ rows: [{ n: 0 }] }));
    const { rows: [failed] } = await db.query("SELECT count(*)::int AS n FROM hosting_deploys WHERE status = 'failed' AND created_at > now() - interval '1 day'").catch(() => ({ rows: [{ n: 0 }] }));
    const enabled = (await db.query("SELECT value FROM settings WHERE key = 'hosting_cdn_enabled'").catch(() => ({ rows: [] }))).rows[0]?.value !== false;
    const status = (await db.query("SELECT value FROM settings WHERE key = 'hosting_cdn_status'").catch(() => ({ rows: [] }))).rows[0]?.value ?? null;
    // The AI Website Doctor: when its worker last ran, and how its repairs went today.
    const worker = (await db.query("SELECT value FROM settings WHERE key = 'doctor_worker'").catch(() => ({ rows: [] }))).rows[0]?.value ?? null;
    const dset = (await db.query("SELECT value FROM settings WHERE key = 'doctor'").catch(() => ({ rows: [] }))).rows[0]?.value ?? {};
    const { rows: [dr] } = await db.query(`SELECT count(*) FILTER (WHERE status = 'done')::int AS done, count(*) FILTER (WHERE status IN ('failed','rolled_back'))::int AS undone,
      (SELECT count(*)::int FROM doctor_sites WHERE status = 'offline') AS offline FROM doctor_repairs WHERE created_at > now() - interval '1 day'`).catch(() => ({ rows: [{}] }));
    // SEO engine, client SEO, search-engine visits and the customers' Telegram bot (checked by scripts/linux/maintenance.mjs).
    const val = async (k) => (await db.query("SELECT value FROM settings WHERE key = $1", [k]).catch(() => ({ rows: [] }))).rows[0]?.value ?? null;
    const seoS = (await val("seo_engine")) ?? {};
    const search = (await val("seo_search_status")) ?? {};
    const { rows: [sq] } = await db.query(`SELECT (SELECT count(*)::int FROM seo_clients WHERE status = 'active' AND created_at < now() - interval '1 day'
        AND (last_check_at IS NULL OR last_check_at < now() - interval '2 days')) AS stale_clients,
      (SELECT count(*)::int FROM seo_clients WHERE status = 'active') AS clients,
      (SELECT coalesce(sum(hits), 0)::int FROM seo_crawls WHERE day > current_date - 3) AS crawls3d,
      (SELECT min(day)::text FROM seo_crawls) AS crawl_since`).catch(() => ({ rows: [{}] }));
    const host = (u) => String(u).replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
    const searchErrors = [["royalmancloud.com", search], ...Object.entries(search.sites ?? {})]
      .flatMap(([site, v]) => ["google", "bing"].map((e) => (v?.[e]?.error ? `${e === "google" ? "Google" : "Bing"} (${host(site)}): ${v[e].error}` : null))).filter(Boolean);
    const seo = { on: Boolean(seoS.on), workerAt: (await val("seo_worker"))?.at ?? null, clientWorkerAt: (await val("seo_client_worker"))?.at ?? null,
      failures: seoS.failures ?? 0, lastError: seoS.lastError ?? null, searchAt: search.google?.at ?? search.bing?.at ?? null, searchErrors,
      clients: sq?.clients ?? 0, staleClients: sq?.stale_clients ?? 0, crawls3d: sq?.crawls3d ?? 0, crawlSince: sq?.crawl_since ?? null };
    const telegramBot = { configured: Boolean(ctx.cfg?.telegramBot?.token), status: await val("telegram_bot_status") };
    // Background jobs inside the API (email fix, customer emails, alerts) and whether messages are getting out.
    const { rows: [mail] } = await db.query("SELECT count(*)::int AS n FROM notifications WHERE sent_at IS NULL AND error IS NOT NULL AND error <> 'sent by Telegram only' AND created_at > now() - interval '1 day'").catch(() => ({ rows: [{ n: 0 }] }));
    const jobs = { workerAt: (await val("jobs_worker"))?.at ?? null, unsentMail: mail?.n ?? 0 };
    // LeadFinder AI: its worker ticks every minute inside the API (releases, expiries, website checks).
    const lfw = await val("leadfinder_worker");
    const { rows: [lfq] } = await db.query(`SELECT count(*) FILTER (WHERE status = 'checking' AND created_at < now() - interval '2 hours')::int AS stuck,
      count(*) FILTER (WHERE status = 'review' AND check_error IS NOT NULL AND checked_at > now() - interval '1 day')::int AS check_errors FROM lf_leads`).catch(() => ({ rows: [{}] }));
    const leadfinder = { on: Boolean(lfw?.on), workerAt: lfw?.at ?? null, error: lfw?.error ?? null, stuck: lfq?.stuck ?? 0, checkErrors: lfq?.check_errors ?? 0 };
    // Reviews: the public list must load, and reviews shouldn't wait for approval for days.
    const { rows: [rv] } = await db.query(`SELECT count(*) FILTER (WHERE status = 'approved')::int AS live, count(*) FILTER (WHERE status = 'pending')::int AS pending,
      count(*) FILTER (WHERE status = 'pending' AND updated_at < now() - interval '3 days')::int AS old FROM reviews`).catch((e) => ({ rows: [{ error: e.message }] }));
    // Money in: the page's sums must still add up (a table change elsewhere would break its query).
    const money = await moneySummary(db).then(() => ({ ok: true }), (e) => ({ ok: false, error: String(e.message).slice(0, 200) }));
    // Social media autopilot: switched-on platforms whose latest post failed (expired key, removed permission).
    const mk = await marketingSettings(db).catch(() => ({}));
    const broken = await brokenPlatforms(db);
    const social = { on: Object.keys(mk).filter((k) => mk[k]?.enabled), broken: Object.entries(broken).filter(([k]) => mk[k]?.enabled).map(([k, v]) => ({ platform: k, error: v.error, at: v.at })) };
    // Phone numbers: UK papers that couldn't be sent to the carrier, or wait on it for over a week; numbers whose setup failed.
    const { rows: [nm] } = await db.query(`SELECT
        (SELECT count(*) FROM number_docs d JOIN phone_numbers n ON n.id = d.number_id WHERE n.status = 'docs_review' AND d.status = 'submitted' AND d.tries >= 3)::int AS unsent,
        (SELECT count(*) FROM number_docs d JOIN phone_numbers n ON n.id = d.number_id WHERE n.status = 'docs_review' AND d.status = 'pending' AND d.sent_at < now() - interval '7 days')::int AS slow,
        (SELECT count(*) FROM phone_numbers WHERE status = 'failed' AND created_at > now() - interval '30 days')::int AS failed,
        (SELECT count(*) FROM phone_numbers WHERE status IN ('active', 'suspended'))::int AS live,
        (SELECT count(*) FROM phone_numbers WHERE status IN ('needs_docs', 'docs_review'))::int AS waiting`).catch((e) => ({ rows: [{ error: e.message }] }));
    return { jobs, leadfinder, reviews: rv ?? {}, money, social, numbers: nm ?? {}, ...(await settings(db)), hosting: { cdn: { enabled, status }, stuckDeploys: stuck?.n ?? 0, failedDeploys24h: failed?.n ?? 0 },
      doctor: { enabled: dset.enabled !== false, workerAt: worker?.at ?? null, done24h: dr?.done ?? 0, undone24h: dr?.undone ?? 0, offline: dr?.offline ?? 0 },
      seo, telegramBot };
  });

  app.post("/api/internal/maintenance-report", { config: { internal: true } }, async (req) => {
    // Over-long text is shortened, never refused: one long line must not throw away the whole report (and make the
    // screen say "Not reporting" while every check is actually running).
    const txt = (n) => z.string().transform((s) => (s.length > n ? `${s.slice(0, n - 1)}…` : s));
    const check = z.object({
      key: z.string().max(40), title: txt(120), status: z.enum(["ok", "warn", "bad", "off"]).catch("warn"), detail: txt(500),
      needsYou: txt(1000).nullable().optional(), autoFix: z.boolean().nullable().optional(),
    });
    const repair = z.object({ at: z.string().max(40), what: txt(200), ok: z.boolean(), detail: txt(500).optional(), by: txt(40) });
    const b = z.object({ checks: z.array(check).transform((a) => a.slice(0, 60)), repairs: z.array(repair).transform((a) => a.slice(-100)).default([]), host: txt(80).optional() }).parse(req.body);
    await setSetting(db, "maintenance_report", { checks: b.checks, host: b.host, at: new Date().toISOString() });
    if (b.repairs.length) {
      const old = await getSetting(db, "maintenance_history", []);
      const seen = new Set(old.map((r) => `${r.at}|${r.what}`));
      const merged = [...b.repairs.filter((r) => !seen.has(`${r.at}|${r.what}`)), ...old].sort((x, y) => y.at.localeCompare(x.at)).slice(0, 100);
      await setSetting(db, "maintenance_history", merged);
    }
    return { ok: true };
  });
}
