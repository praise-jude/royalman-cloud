// Tells a hosted app's owner when their app needs attention, so they can fix it and deploy again:
//   - a deploy failed (the previous version keeps serving),
//   - the app keeps crashing (the runtime restarts it, backing off, but the code needs a fix).
// The owner is stack_config.alertEmail (set on the app's Settings tab; a hosting customer's email once hosting is
// sold). The platform owner always gets the same alert on Telegram and STAFF_EMAIL. One alert per app and kind per
// 30 minutes, so a crash loop doesn't flood anyone.
const QUIET_MS = 30 * 60 * 1000;

export function createAppAlerts(cfg, { log } = {}) {
  const last = new Map(); // `${appId}|${kind}` → time sent
  const link = (app) => (cfg.adminHost ? `https://${cfg.adminHost}/apps/${app.id}` : cfg.dashboardUrl ? `${cfg.dashboardUrl}/apps/${app.id}` : "");
  const appUrl = (app) => app.domain || (cfg.appsBaseDomain ? `${app.id}.${cfg.appsBaseDomain}` : app.id);

  async function email(to, subject, text) {
    if (!cfg.mail?.resendApiKey || !to.length) return;
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { authorization: `Bearer ${cfg.mail.resendApiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ from: cfg.mail.from, to, subject, text: `${text}\n\n— Royalman Cloud` }), signal: AbortSignal.timeout(15000),
    }).catch((e) => ({ ok: false, statusText: e.message }));
    if (!res.ok) log?.warn({ to, status: res.status, err: res.statusText }, "app alert email failed");
  }
  async function telegram(text) {
    const t = cfg.telegram;
    if (!t?.token || !t.chatId) return;
    await fetch(`https://api.telegram.org/bot${t.token}/sendMessage`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: t.chatId, text }), signal: AbortSignal.timeout(15000),
    }).catch(() => {});
  }

  // The app's own alert channel (e.g. Forex AI's ALERT_WEBHOOK_URL: a Telegram sendMessage URL or a Discord webhook).
  // Same superset body the app itself sends: Telegram reads `text`, Discord reads `content`.
  async function webhook(url, text) {
    if (!/^https:\/\//.test(url || "")) return;
    await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, content: text }), signal: AbortSignal.timeout(15000) }).catch(() => {});
  }

  async function send(app, kind, subject, text, { icon = "⚠️", webhookUrl } = {}) {
    const key = `${app.id}|${kind}`;
    if (Date.now() - (last.get(key) ?? 0) < QUIET_MS) return false;
    last.set(key, Date.now());
    const owner = String(app.stack_config?.alertEmail || "").trim();
    const to = [...new Set([owner, cfg.mail?.staffAddress].filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e || "")))];
    await Promise.all([email(to, subject, text), telegram(`${icon} ${subject}\n${text}`), webhook(webhookUrl, `${icon} ${subject}\n${text}`)]);
    return true;
  }

  return {
    deployFailed(app, { sha, step, error }) {
      return send(app, "deploy", `${app.name}: deploy ${String(sha || "").slice(0, 7)} failed`,
        `Your app ${app.name} (${appUrl(app)}) could not be deployed — it failed at "${step ?? "a step"}":\n${String(error).slice(0, 600)}\n\n`
        + `Nothing is broken for your visitors: the previous version is still running.\n`
        + `To fix it: check the build log${link(app) ? ` at ${link(app)}` : ""}, push a fix to ${app.repo}@${app.branch}, and it deploys again by itself (or press Deploy).`);
    },
    jobFailed(app, job, error) {
      return send(app, `job:${job.id}`, `${app.name}: scheduled job "${job.name}" failed`,
        `The scheduled job "${job.name}" (${job.schedule}: ${job.command}) of ${app.name} failed:\n${String(error).slice(0, 600)}\n\n`
        + `The app itself keeps running. Check the job's output in the app's logs${link(app) ? ` at ${link(app)}` : ""}, push a fix, and it runs again at its next scheduled time (or press Run now).`);
    },
    crashLoop(app, restarts) {
      return send(app, "crash", `${app.name} keeps crashing`,
        `Your app ${app.name} (${appUrl(app)}) has stopped ${restarts} times in a row. We restart it automatically, waiting longer each time, `
        + `but the code needs a fix.\n\nCheck its logs${link(app) ? ` at ${link(app)}` : ""} for the error, push a fix to ${app.repo}@${app.branch}, and deploy again.`);
    },
    // lib/app-monitor.js: a watched condition has stayed wrong (and later: it is fine again).
    monitorProblem(app, check, detail, { webhookUrl } = {}) {
      return send(app, `monitor:${check}`, `${app.name}: ${detail.title}`, `${detail.text}${link(app) ? `\n\nApp: ${link(app)}` : ""}`, { webhookUrl });
    },
    monitorRecovered(app, check, title, { webhookUrl } = {}) {
      return send(app, `monitor-ok:${check}`, `${app.name}: ${title}`, "Back to normal — no action needed.", { icon: "✅", webhookUrl });
    },
  };
}
