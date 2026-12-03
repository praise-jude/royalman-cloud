import { hostMetrics } from "../adapters/metrics.js";
import { localHostMetrics, startLocalSampler } from "../adapters/localhost.js";
import { appStats } from "./apps.js";
import { maintenanceAlerts } from "./maintenance.js";
import { execFile } from "node:child_process";

// [systemd unit, name shown, app row it stands for]
const OWNER_UNITS = [["forex-ai", "Forex AI", "forex", "/forex"], ["wealthora", "Wealthora", null, "/maintenance"], ["royal-vpn-agent", "Royal VPN agent", null, "/vpn"]];
const unitMemory = (unit) => new Promise((resolve) => {
  execFile("systemctl", ["show", unit, "-p", "ActiveState", "-p", "MemoryCurrent", "-p", "MemoryMax"], { timeout: 4000 }, (err, out) => {
    if (err) return resolve(null);
    const v = Object.fromEntries(String(out).trim().split("\n").map((l) => l.split("=")));
    const mem = Number(v.MemoryCurrent), max = Number(v.MemoryMax);
    resolve(v.ActiveState === "active" && Number.isFinite(mem) ? { running: 1, memBytes: mem, memLimit: Number.isFinite(max) ? max : 0, cpuPct: 0 } : null);
  });
});

export async function getSetting(db, key, fallback = null) {
  const { rows: [r] } = await db.query("SELECT value FROM settings WHERE key = $1", [key]);
  return r ? r.value : fallback;
}
export async function setSetting(db, key, value) {
  await db.query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [key, JSON.stringify(value)]);
}

// Builds "Needs attention" from live state; each item links to the screen that fixes it.
export async function computeAlerts(ctx, appsWithStats) {
  const { db } = ctx;
  const alerts = [];
  for (const a of appsWithStats) {
    if (a.memLimit && a.memBytes / a.memLimit > 0.85) {
      alerts.push({ level: "warn", title: `${a.name} at ${Math.round((a.memBytes / a.memLimit) * 100)}% of its RAM limit`, body: "Jobs may queue or the container may be OOM-killed. Raise the limit or move the worker to another node.", cta: "Open", link: { screen: "app", appId: a.id, tab: "settings" } });
    }
  }
  const { rows: doms } = await db.query("SELECT host, private, last_check FROM domains WHERE last_check IS NOT NULL");
  for (const d of doms) {
    const c = d.last_check;
    if (d.private) continue;
    if (c.ssl?.daysLeft !== undefined && c.ssl.daysLeft <= 14) alerts.push({ level: "warn", title: `${d.host} SSL renews in ${c.ssl.daysLeft} days`, body: c.dns !== "OK" ? `Auto-renew is on; DNS check reports "${c.dns}".` : "Auto-renew is on; Caddy will retry.", cta: "Diagnose", link: { screen: "domains", diag: d.host } });
    else if (!["OK", "Private"].includes(c.dns)) alerts.push({ level: "warn", title: `${d.host}: DNS ${c.dns}`, body: c.summary, cta: "Diagnose", link: { screen: "domains", diag: d.host } });
  }
  const { rows: [lastBad] } = await db.query("SELECT what, finished_at FROM backup_runs WHERE NOT ok AND finished_at > now() - interval '2 days' ORDER BY finished_at DESC LIMIT 1");
  if (lastBad) alerts.push({ level: "bad", title: `Backup failed: ${lastBad.what}`, body: "Check /var/log/royalman-backup.log on the server.", cta: "Open", link: { screen: "backups" } });
  const host = await getSetting(db, "host_report");
  if (host?.fail2ban?.recentBans) {
    const b = host.fail2ban.recentBans;
    alerts.push({ level: "dim", title: `${b.attempts} failed SSH attempts from ${b.source}`, body: "Blocked by fail2ban. SSH is only reachable over WireGuard.", cta: "Review", link: { screen: "security" } });
  }
  alerts.push(...(await maintenanceAlerts(db)));
  return alerts;
}

export default async function overviewRoutes(app, { ctx }) {
  const { db, docker, cfg } = ctx;

  if (!cfg.demo && !cfg.prometheusUrl) startLocalSampler();

  // One row per thing the business depends on, checked live. Shown at the top of Overview.
  async function servicesStatus() {
    const get = (url) => fetch(url, { signal: AbortSignal.timeout(6000) }).then((r) => r.ok, () => false);
    const [site, portalApi, dbSize, lastBackup, bal, auto] = await Promise.all([
      cfg.portalUrl.startsWith("https://") ? get(`${cfg.portalUrl}/api/public/status`) : Promise.resolve(null),
      get(`http://127.0.0.1:${cfg.portalPort}/api/health`),
      db.query("SELECT pg_size_pretty(pg_database_size(current_database())) AS s").then((r) => r.rows[0].s, () => null),
      db.query("SELECT what, ok, finished_at FROM backup_runs ORDER BY finished_at DESC LIMIT 1").then((r) => r.rows[0] ?? null),
      getSetting(db, "registrar_balance"),
      getSetting(db, "automation_last_run"),
    ]);
    const reg = ctx.registrar, pay = ctx.payments;
    const ago = (iso) => { const m = Math.round((Date.now() - new Date(iso)) / 60000); return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };
    return [
      { name: "Website", detail: site === null ? "public address not set (PORTAL_URL)" : site ? `${cfg.portalUrl.replace("https://", "")} is reachable from the internet` : `${cfg.portalUrl.replace("https://", "")} is NOT reachable — check the PC's internet and the Cloudflare Tunnel`, status: site === null ? "off" : site ? "ok" : "bad", link: cfg.portalUrl },
      { name: "Customer accounts & checkout API", detail: portalApi ? "running" : "not responding", status: portalApi ? "ok" : "bad" },
      { name: "Admin dashboard", detail: "running (you're using it)", status: "ok" },
      { name: "Database", detail: dbSize ? `PostgreSQL · ${dbSize}` : "not responding", status: dbSize ? "ok" : "bad", screen: "databases" },
      { name: "Domain registrar", detail: !reg ? "not connected" : `${cfg.registrar.provider === "resellerclub" ? "ResellerClub" : cfg.registrar.provider} · ${cfg.registrar.mode === "live" ? "LIVE" : "test mode"}${bal?.error ? ` · ${bal.error}` : bal?.available !== undefined ? ` · balance ${Number(bal.available).toLocaleString()} ${bal.currency}` : ""}`,
        status: !reg ? "off" : bal?.error ? "warn" : bal?.paused ? "bad" : cfg.registrar.mode === "live" ? "ok" : "warn", screen: "pricing" },
      { name: "Payments", detail: !pay ? "not connected — add KORAPAY_SECRET_KEY" : pay.kind === "korapay" ? `Korapay · ${pay.testMode ? "test mode" : "LIVE"}` : "simulator (development only)", status: !pay ? "off" : pay.testMode ? "warn" : "ok", screen: "api-services" },
      { name: "Email to customers", detail: ctx.mailer.configured ? `sending (${ctx.mailer.provider === "mailgun" ? "Mailgun" : "Resend"})` : "not connected — emails are recorded but not sent (add MAILGUN_API_KEY + MAILGUN_DOMAIN, or RESEND_API_KEY)", status: ctx.mailer.configured ? "ok" : "off" },
      { name: "Backups", detail: lastBackup ? `${lastBackup.what} · ${lastBackup.ok ? "OK" : "FAILED"} · ${ago(lastBackup.finished_at)}` : "not set up yet — the database only exists on this machine", status: !lastBackup ? "warn" : lastBackup.ok ? "ok" : "bad", screen: "backups" },
      { name: "Automation", detail: auto?.at ? `last check ${ago(auto.at)}` : "not run yet", status: auto?.at && Date.now() - new Date(auto.at) < 5 * 60000 ? "ok" : "warn", screen: "control" },
    ];
  }

  app.get("/api/overview", { config: { perm: "read" } }, async () => {
    const live = cfg.prometheusUrl ? await hostMetrics(cfg.prometheusUrl).catch(() => null) : null;
    const local = !live && !cfg.demo ? await localHostMetrics().catch(() => null) : null;
    const host = live ?? local ?? (await getSetting(db, "demo_host"));
    const services = cfg.demo ? null : await servicesStatus();
    const { rows: apps } = await db.query("SELECT id, name FROM apps ORDER BY created_at, id");
    const withStats = await Promise.all(apps.map(async (a) => ({ ...a, ...(await appStats(docker, a.id)) })));
    // The owner's own apps run as systemd services, not containers: take their memory from systemd (an app row from
    // the old container plan with no container, e.g. Forex AI, would otherwise read 0 KB).
    if (!cfg.demo) {
      for (const [unit, name, appId, href] of OWNER_UNITS) {
        const s = await unitMemory(unit);
        if (!s) continue;
        const row = withStats.find((a) => a.id === appId);
        if (row && !row.running) Object.assign(row, s, { href });
        else if (!row) withStats.push({ id: unit, name, href, ...s });
      }
    }
    const { rows: recent } = await db.query(
      `SELECT d.sha, d.status, d.kind, d.started_at, a.name AS app FROM deployments d JOIN apps a ON a.id = d.app_id
       ORDER BY d.started_at DESC LIMIT 5`);
    return {
      host, hostSource: live ? "prometheus" : local ? "local" : host ? "demo" : null, services,
      server: { name: cfg.server.name, description: cfg.server.description, os: cfg.server.os },
      alerts: await computeAlerts(ctx, withStats),
      recentDeploys: recent,
      appUsage: withStats.map((a) => ({ id: a.id, name: a.name, href: a.href, memBytes: a.memBytes, memLimit: a.memLimit, cpuPct: a.cpuPct })),
    };
  });

  app.get("/api/nav", { config: { perm: "read" } }, async () => {
    const counts = (await db.query(`SELECT
      (SELECT count(*) FROM apps)::int AS apps, (SELECT count(*) FROM domains)::int AS domains,
      (SELECT count(*) FROM databases)::int AS databases, (SELECT count(*) FROM users WHERE NOT disabled)::int AS users,
      (SELECT count(*) FROM vps WHERE deleted_at IS NULL)::int AS vps, (SELECT count(*) FROM vpn_nodes WHERE status = 'LIVE')::int AS vpn,
      (SELECT count(*) FROM integrations)::int AS api, (SELECT count(*) FROM chat_conversations WHERE status = 'waiting')::int AS chat,
      (SELECT count(*) FROM service_requests WHERE status = 'new')::int AS client_services,
      (SELECT count(*) FROM reviews WHERE status = 'pending')::int AS reviews`)).rows[0];
    const host = await getSetting(db, "host_report");
    const security = host?.checks ? host.checks.filter((c) => !c.ok).length : 0;
    const homeApps = (await getSetting(db, "home", { apps: [] })).apps;
    const aiModels = await getSetting(db, "ai_models", []);
    return { ...counts, security, home: homeApps.length, ai: aiModels.length };
  });
}
