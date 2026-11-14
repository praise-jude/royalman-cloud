// Watches always-on apps the way their owner would (docs/FOREX_AI_HOSTING.md § Phase C): every few minutes it reads
// the app's own health endpoints on its local port and alerts (Telegram, email, and the app's own alert webhook) when
// something STAYS wrong — and once more when it is fine again. Configured per app in stack_config.monitor:
//   { preset: "forex-ai" }  or  { authEnv, webhookEnv, downAfterMin, checks: [{ name, path, field, ok?, bad?, alertAfterMin, weekdaysOnly, title }] }
// authEnv names the app's own Basic-auth password variable. A 401 pauses the monitor for that app instead of retrying:
// apps like Forex AI alert their owner on every failed sign-in, and a wrong password must not turn into a flood.
// Stopped apps, apps being deployed and apps with no live process are skipped — the crash watchdog covers those.
const MIN = 60_000;
const isWeekend = (d) => d.getUTCDay() === 0 || d.getUTCDay() === 6;
const pick = (obj, field) => String(field || "").split(".").filter(Boolean).reduce((v, k) => (v == null ? v : v[k]), obj);

export const MONITOR_PRESETS = {
  "forex-ai": {
    authEnv: "DASHBOARD_ACCESS_PASSWORD",
    webhookEnv: "ALERT_WEBHOOK_URL",
    downAfterMin: 5,
    checks: [
      { name: "broker", path: "/api/connection-status", field: "status", ok: ["live"], alertAfterMin: 10, weekdaysOnly: true,
        title: "broker disconnected", describe: (b) => `The connection to the broker is "${b?.status ?? "unknown"}" (data from the ${b?.source ?? "live"} account). No new candles or signals while it lasts.` },
      { name: "mode", path: "/api/engine-mode", field: "mode", bad: ["analysis"], alertAfterMin: 15, weekdaysOnly: true,
        title: "stuck in ANALYSIS (not trading)", describe: () => "The engine is in ANALYSIS mode, so it places no trades. After 3 restarts in 30 minutes it stays there until you switch LIVE back on yourself." },
      { name: "alerts", path: "/api/system-alerts", field: "highestSeverity", bad: ["critical"], alertAfterMin: 0,
        title: "critical system alert", describe: (b) => (b?.alerts ?? []).filter((a) => a.severity === "critical").slice(0, 3).map((a) => `• ${a.title}: ${a.detail}`).join("\n") || "The app reports a critical alert." },
    ],
  },
};

export function monitorConfig(app) {
  const m = app?.stack_config?.monitor;
  if (!m) return null;
  const base = m.preset ? MONITOR_PRESETS[m.preset] : null;
  if (m.preset && !base) return null;
  const merged = { downAfterMin: 5, ...base, ...m, checks: m.checks ?? base?.checks ?? [] };
  return merged.checks.length ? merged : null;
}

export function createAppMonitor({ db, runtime, deployer, envFor, alerts, cfg, log, fetchImpl = (...a) => fetch(...a) }) {
  const state = new Map(); // appId → { down, checks: { name → { since, alerted, value } }, paused, lastRun }
  const stateOf = (id) => { if (!state.has(id)) state.set(id, { down: null, checks: {}, paused: null, lastRun: null }); return state.get(id); };

  async function get(port, path, headers) {
    try {
      const res = await fetchImpl(`http://127.0.0.1:${port}${path}`, { headers, redirect: "manual", signal: AbortSignal.timeout(10_000) });
      if (res.status === 401 || res.status === 403) return { auth: true };
      if (res.status >= 500) return { error: `HTTP ${res.status}` };
      return { body: await res.json().catch(() => null) };
    } catch (e) { return { error: e.message }; }
  }

  // One condition (a check, or "down"): alert once it has lasted alertAfterMin, say so once it clears.
  async function track(app, s, key, failing, now, { afterMin, title, text, webhookUrl }) {
    const c = (s.checks[key] ??= { since: null, alerted: false });
    if (!failing) {
      if (c.alerted) await alerts?.monitorRecovered(app, key, `${title} — resolved`, { webhookUrl }).catch(() => {});
      c.since = null; c.alerted = false;
      return;
    }
    c.since ??= now.getTime();
    if (!c.alerted && now.getTime() - c.since >= afterMin * MIN) {
      c.alerted = true;
      await alerts?.monitorProblem(app, key, { title, text }, { webhookUrl }).catch(() => {});
    }
  }

  async function checkApp(app, now) {
    const m = monitorConfig(app);
    if (!m) { state.delete(app.id); return; }
    const s = stateOf(app.id);
    if (s.paused) return;
    const port = runtime.portOf(app.id);
    if (!port || deployer?.isRunning(app.id) || runtime.isHeld?.(app.id)) return;
    const env = await envFor(app);
    const webhookUrl = m.webhookEnv ? env[m.webhookEnv] : undefined;
    const headers = {};
    if (m.authEnv) {
      if (!env[m.authEnv]) { s.paused = `${m.authEnv} is not set in the app's environment`; log?.warn({ app: app.id }, `monitor paused: ${s.paused}`); return; }
      headers.authorization = `Basic ${Buffer.from(`royalman-monitor:${env[m.authEnv]}`).toString("base64")}`;
    }
    s.lastRun = now.toISOString();
    const results = [];
    for (const ch of m.checks) {
      const r = await get(port, ch.path, headers);
      if (r.auth) {
        s.paused = `the app refused the monitor's password (${m.authEnv || "no password set"}) — fix it, then press Resume`;
        await alerts?.monitorProblem(app, "auth", { title: "monitor can't sign in", text: `The health monitor was refused by ${ch.path} and has stopped checking, so it doesn't set off the app's failed-login alerts. Check ${m.authEnv} in the app's environment, then resume the monitor on the app's Always-on card.` }, { webhookUrl }).catch(() => {});
        return;
      }
      results.push({ ch, ...r });
    }
    const down = results.every((r) => r.error);
    await track(app, s, "down", down, now, { afterMin: m.downAfterMin, title: "not answering", text: `The app's health endpoints don't answer (${results[0]?.error ?? "no reply"}). Its process is running, so the watchdog won't restart it by itself — check the app's logs.`, webhookUrl });
    if (down) return;
    for (const { ch, body, error } of results) {
      const value = error ? undefined : pick(body, ch.field);
      const bad = !!error || (ch.ok && !ch.ok.includes(value)) || (ch.bad && ch.bad.includes(value));
      s.checks[ch.name] ??= { since: null, alerted: false };
      s.checks[ch.name].value = error ? `error: ${error}` : value ?? null;
      const counts = bad && !(ch.weekdaysOnly && isWeekend(now));
      const text = error ? `${ch.path} failed: ${error}` : ch.describe ? ch.describe(body) : `${ch.path} → ${ch.field} = ${JSON.stringify(value)}`;
      await track(app, s, ch.name, counts, now, { afterMin: ch.alertAfterMin ?? 0, title: ch.title ?? `${ch.name} check failing`, text, webhookUrl });
    }
  }

  async function tick(now = new Date()) {
    const { rows } = await db.query("SELECT * FROM apps WHERE status NOT IN ('draft','stopped') AND stack_config ? 'monitor'");
    for (const a of rows) await checkApp(a, now).catch((e) => log?.warn({ app: a.id, err: e.message }, "monitor check failed"));
  }

  let timer = null;
  return {
    tick,
    start() { timer = setInterval(() => tick().catch(() => {}), cfg.appMonitorMs ?? 5 * MIN); },
    stop() { clearInterval(timer); },
    resume(appId) { const s = state.get(appId); if (s) s.paused = null; },
    snapshot(appId) {
      const s = state.get(appId);
      if (!s) return null;
      return { lastRun: s.lastRun, paused: s.paused, checks: Object.entries(s.checks).map(([name, c]) => ({ name, value: c.value ?? null, failingSince: c.since ? new Date(c.since).toISOString() : null, alerted: c.alerted })) };
    },
  };
}
