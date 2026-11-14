"use client";
import { use, useEffect, useState } from "react";
import { api, ago, hhmm, short, useApi } from "@/lib/api";
import { BADGE, C, Card, Loading, STATUS_COLOR, Status, Tabs, useActions } from "@/components/ui";
import { useCan, useHeader } from "@/components/shell";

const STEP_STYLE: Record<string, [string, string, string]> = {
  done: ["rgba(61,220,151,.3)", "rgba(61,220,151,.06)", C.ok], skipped: ["rgba(255,255,255,.07)", "rgba(255,255,255,.02)", C.dim],
  running: ["rgba(233,185,73,.5)", "rgba(233,185,73,.08)", C.gold], failed: ["rgba(255,107,91,.45)", "rgba(255,107,91,.07)", C.bad],
  queued: ["rgba(255,255,255,.07)", "rgba(255,255,255,.02)", C.dim], cancelled: ["rgba(255,255,255,.07)", "rgba(255,255,255,.02)", C.dim], idle: ["rgba(255,255,255,.07)", "rgba(255,255,255,.02)", C.dim],
};
const HIST: Record<string, string> = { live: "ok", failed: "bad", kept: "dim", rolled_back: "dim", running: "gold", staging: "gold" };

export default function AppDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const can = useCan();
  const [tab, setTab] = useState("logs");
  const [depId, setDepId] = useState<string | null>(null);
  const { data: app, error, reload } = useApi<any>(`/api/apps/${id}`, { interval: 10000 });
  const { data: dep } = useApi<any>(depId ? `/api/apps/${id}/deployments/${depId}` : null, { interval: depId ? 800 : 0 });
  const { data: logs } = useApi<any[]>(tab === "logs" ? `/api/apps/${id}/logs?tail=200` : null, { interval: 5000 });
  const { data: history, reload: reloadHistory } = useApi<any[]>(tab === "history" ? `/api/apps/${id}/deployments` : null);
  const { data: env, reload: reloadEnv } = useApi<any[]>(tab === "env" ? `/api/apps/${id}/env` : null);
  const { data: appDb, reload: reloadDb } = useApi<any>(tab === "env" ? `/api/apps/${id}/database` : null);
  const { data: alertsCfg, reload: reloadAlerts } = useApi<any>(tab === "settings" ? `/api/apps/${id}/alerts` : null);
  const { data: jobsCfg, reload: reloadJobs } = useApi<any>(tab === "settings" ? `/api/apps/${id}/jobs` : null, { interval: tab === "settings" ? 15000 : 0 });
  const { data: aon, reload: reloadAon } = useApi<any>(tab === "settings" ? `/api/apps/${id}/always-on` : null, { interval: tab === "settings" ? 30000 : 0 });
  const { run, setModal, modalEl, toast } = useActions();
  useHeader(app ? [app.name, `${app.repo} · isolated container + network`] : null);

  useEffect(() => { if (!depId && app?.deploying && app.lastDeployment) setDepId(app.lastDeployment.id); }, [app, depId]);
  useEffect(() => {
    if (dep && dep.status !== "running" && depId) {
      toast(dep.status === "live" ? `${dep.kind === "rollback" ? "Rolled back to" : "Deployed"} ${short(dep.sha)} · health check passed · previous version kept for rollback` : `Deploy failed at a step — the old version is still serving`, dep.status !== "live");
      setDepId(null); reload(); reloadHistory();
    }
  }, [dep]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!app) return <Loading error={error} />;
  const shown = dep ?? app.lastDeployment;
  const steps: any[] = shown?.steps?.length ? shown.steps : app.steps.map((label: string) => ({ label, state: "idle" }));
  const pipeNote = !shown ? "Never deployed" : shown.status === "running" ? `${shown.kind === "rollback" ? "Rolling back" : "Deploying"} ${short(shown.sha)} from ${app.branch}…`
    : shown.status === "failed" ? `Last deploy ${short(shown.sha)} failed → old version kept serving`
    : `${short(app.current_sha)} live${app.previous_sha ? ` · ${short(app.previous_sha)} kept as rollback target` : ""}`;

  const start = (path: string, done: string) => run(async () => {
    const r = await api("POST", `/api/apps/${id}/${path}`, {});
    if (r?.deploymentId) { setDepId(r.deploymentId); setTab("logs"); }
    return r;
  }, done);

  const askRollback = () => setModal({ title: `Roll back ${app.name}?`, cta: "Roll back",
    body: `Traffic switches to the previous image (${short(app.previous_sha)}). The current version is kept, databases and uploaded files are untouched.`,
    run: async () => { await start("rollback", "Rollback started"); } });
  const askRestart = () => setModal({ title: `Restart ${app.name}?`, cta: "Restart",
    body: "Containers restart one at a time. Expect a few seconds of reconnects on WebSockets.",
    run: async () => { await run(() => api("POST", `/api/apps/${id}/restart`, {}), "Restart complete"); } });
  const askStop = () => setModal({ title: `Stop ${app.name}?`, cta: "Stop app", danger: true, word: app.id,
    body: `This takes ${app.domain ?? app.id} offline until started again. Data is not deleted.`,
    run: async (v) => { await run(() => api("POST", `/api/apps/${id}/stop`, { confirm: v.confirm }), `${app.name} stopped`); reload(); } });
  const setEnv = () => setModal({ title: "Set environment variable", cta: "Save (encrypted)",
    body: "Values are encrypted with age and never shown again. Changes take effect on next deploy.",
    fields: [{ key: "key", label: "Key", placeholder: "API_SECRET" }, { key: "value", label: "Value", type: "password" }, { key: "scope", label: "Scope", options: ["secret", "runtime", "build"] }],
    run: async (v) => { await api("PUT", `/api/apps/${id}/env`, { key: v.key, value: v.value, scope: v.scope || "secret" }); toast(`${v.key} saved · applies on next deploy`); reloadEnv(); } });
  const setAlertEmail = () => setModal({ title: "Who should we tell when this app breaks?", cta: "Save",
    body: "If a deploy fails (the previous version keeps serving) or the app keeps crashing, this address gets an email asking them to fix it and deploy again. Leave empty to only alert the platform owner.",
    fields: [{ key: "email", label: "Owner's email", placeholder: "developer@example.com" }],
    run: async (v) => { await api("PUT", `/api/apps/${id}/alerts`, { email: (v.email || "").trim() }); toast(v.email ? `Alerts go to ${v.email}` : "Owner alerts off"); reloadAlerts(); } });
  const aonOn = !!aon && (aon.singleInstance || aon.noDeployHours.length > 0 || !!aon.monitor);
  const setTradingBot = () => setModal({ title: `Run ${app.name} as an always-on trading bot?`, cta: "Turn on",
    body: "Deploys stop the old copy completely before the new one starts (two copies would place every trade twice) — expect a few minutes offline per deploy. The new version gets 5 minutes to pass its health check. No deploys, rollbacks or restarts Mon–Fri 07:00–11:00 UTC (London breakout); a push in that window deploys after it. Every 5 minutes the broker connection, engine mode and system alerts are checked; you're alerted on Telegram if something stays wrong. Needs DASHBOARD_ACCESS_PASSWORD in the environment.",
    run: async () => { await api("PUT", `/api/apps/${id}/always-on`, { preset: "forex-ai" }); toast("Always-on settings on"); reloadAon(); reload(); } });
  const clearAlwaysOn = () => setModal({ title: "Turn the always-on settings off?", cta: "Turn off", danger: true,
    body: "Deploys go back to starting the new version next to the old one, the no-deploy hours are removed and the health monitor stops.",
    run: async () => { await api("PUT", `/api/apps/${id}/always-on`, { singleInstance: false, healthGraceSec: null, noDeployHours: [], monitor: null }); toast("Always-on settings off"); reloadAon(); reload(); } });
  const saveJobs = (jobs: any[]) => api("PUT", `/api/apps/${id}/jobs`, { jobs: jobs.map(({ id: jid, name, schedule, command }: any) => ({ id: jid, name, schedule, command })) });
  const addJob = () => setModal({ title: "Add a scheduled job", cta: "Add job",
    body: "Runs a command in this app's live version, with its environment, on a schedule (server time, Lagos). Schedule = minute hour day month weekday — e.g. \"0 2 * * *\" every day at 02:00, \"*/15 * * * *\" every 15 minutes, \"0 8 * * 1\" Mondays at 08:00. Output goes to the app's logs; a failure alerts the owner.",
    fields: [{ key: "name", label: "Name", placeholder: "Nightly cleanup" }, { key: "schedule", label: "Schedule", placeholder: "0 2 * * *" }, { key: "command", label: "Command", placeholder: "node scripts/cleanup.js" }],
    run: async (v) => { await saveJobs([...(jobsCfg?.jobs ?? []), { name: v.name, schedule: v.schedule, command: v.command }]); toast(`Job "${v.name}" scheduled`); reloadJobs(); } });
  const removeJob = (j: any) => setModal({ title: `Remove the job "${j.name}"?`, cta: "Remove", danger: true, body: `It stops running (${j.schedule}: ${j.command}).`,
    run: async () => { await saveJobs((jobsCfg?.jobs ?? []).filter((x: any) => x.id !== j.id)); toast(`Job "${j.name}" removed`); reloadJobs(); } });
  const runJobNow = (j: any) => run(async () => { await api("POST", `/api/apps/${id}/jobs/${j.id}/run`, {}); setTimeout(reloadJobs, 3000); }, `"${j.name}" started — its output appears in Logs`);
  const addDatabase = () => setModal({ title: `Add a PostgreSQL database to ${app.name}?`, cta: "Create database",
    body: "Creates a private PostgreSQL 16 database only this app can use, and saves its DATABASE_URL (encrypted) in the app's environment. It is included in the nightly encrypted backups and the weekly restore test. Redeploy the app to start using it.",
    run: async () => { const r = await api("POST", `/api/apps/${id}/database`, {}); toast(`${r.database} created · DATABASE_URL added · redeploy to use it`); reloadEnv(); reloadDb(); } });

  const deployLog: string[] = dep?.log ? dep.log.trim().split("\n").reverse() : [];

  return (
    <div className="screen">
      <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 14, flexWrap: "wrap" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}><span style={{ fontSize: 19, fontWeight: 700, letterSpacing: "-.02em" }}>{app.name}</span><Status color={STATUS_COLOR[app.status] ?? C.dim}>{app.statusLabel}</Status></div>
          <div className="mono" style={{ fontSize: 12, color: "rgba(236,237,239,.5)", marginTop: 5 }}>{app.repo} · {app.branch} · {app.domain ?? "no domain"}</div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {can("app.restart", id) && <button className="btn" onClick={askRestart}>Restart</button>}
          {can("app.stop") && (app.status === "stopped"
            ? <button className="btn" onClick={() => run(async () => { const r = await api("POST", `/api/apps/${id}/start`, {}); reload(); return r; }, "Started")}>Start</button>
            : <button className="btn danger" onClick={askStop}>Stop</button>)}
          {can("app.rollback", id) && <button className="btn" onClick={askRollback} disabled={!app.previous_sha || !!depId}>Roll back</button>}
          {can("app.deploy", id) && <button className="btn primary" disabled={!!depId} onClick={() => start("deploy", "Deploy started")}>{depId ? "Deploying…" : `Deploy ${app.branch}`}</button>}
        </div>
      </div>

      <Card title="Deployment pipeline" action={<span className="small" style={{ color: "rgba(236,237,239,.5)" }}>{pipeNote}</span>}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(110px,100%),1fr))", gap: 8, marginTop: 4 }}>
          {steps.map((p, i) => {
            const st = STEP_STYLE[p.state] ?? STEP_STYLE.idle;
            return (
              <div key={i} style={{ padding: 10, borderRadius: 9, border: `1px solid ${st[0]}`, background: st[1] }}>
                <div className="mono" style={{ fontSize: 10, color: st[2] }}>{String(i + 1).padStart(2, "0")} · {p.state}</div>
                <div style={{ fontSize: 12, fontWeight: 600, marginTop: 4 }}>{p.label}</div>
              </div>
            );
          })}
        </div>
        {shown?.error && <div className="small" style={{ color: "#FF8A7D", marginTop: 10 }}>{shown.error}</div>}
      </Card>

      <Tabs value={tab} onChange={setTab} tabs={[["logs", "Logs"], ["history", "Deployments"], ["env", "Environment"], ["settings", "Settings"]]} />

      {tab === "logs" && (
        <div className="code" style={{ border: "1px solid var(--border)", borderRadius: 12, padding: "14px 16px" }}>
          {deployLog.map((l, i) => <div key={"d" + i} style={{ color: /FAILED/.test(l) ? C.bad : /✓/.test(l) ? C.ok : C.gold }}>{l}</div>)}
          {!logs && <div className="muted">Loading…</div>}
          {logs?.length === 0 && !deployLog.length && <div className="muted">No log lines yet.</div>}
          {logs?.map((l, i) => <div key={i} style={{ color: l.stream === "stderr" ? C.warn : "rgba(236,237,239,.8)" }}><span style={{ color: "rgba(236,237,239,.3)" }}>{hhmm(l.at)}</span>  {l.text}</div>)}
        </div>
      )}

      {tab === "history" && (
        <div className="card flush">
          {!history && <Loading />}
          {history?.length === 0 && <div className="empty">No deployments yet.</div>}
          {history?.map((h) => {
            const k = HIST[h.status] ?? "dim";
            const current = h.sha === app.current_sha;
            return (
              <div key={h.id} className="row">
                <span className="tag" style={{ background: BADGE[k][0], color: BADGE[k][1] }}>{current ? "LIVE" : h.status === "failed" ? "FAILED" : h.status === "running" ? "RUNNING" : h.kind === "rollback" ? "ROLLBACK" : "KEPT"}</span>
                <span className="mono" style={{ fontSize: 11.5, color: C.gold }}>{short(h.sha)}</span>
                <span style={{ flex: 1, minWidth: 160, fontSize: 12.5 }}>{h.message}{h.error && <span className="note" style={{ display: "block" }}>{h.error}</span>}</span>
                <span className="note" style={{ marginTop: 0 }}>{ago(h.started_at)} · {h.finished_at ? `${Math.max(1, Math.round((+new Date(h.finished_at) - +new Date(h.started_at)) / 1000))}s` : "…"} · {h.triggered_by}</span>
                {h.status === "failed" ? <button className="btn sm" onClick={() => { setDepId(null); setTab("logs"); }}>Logs</button>
                  : current ? <button className="btn sm" disabled>Current</button>
                  : <button className="btn sm" disabled={h.sha !== app.previous_sha || !can("app.rollback", id)} onClick={askRollback} title={h.sha !== app.previous_sha ? "Only the :previous image is kept for instant rollback" : ""}>Roll back</button>}
              </div>
            );
          })}
        </div>
      )}

      {tab === "env" && appDb && (
        <div className="card" style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <div className="label">Database</div>
            {appDb.database
              ? <div className="small" style={{ marginTop: 6, lineHeight: 1.5 }}><b>{appDb.database.engine}</b> · <span className="mono">{appDb.database.name}</span><br /><span style={{ color: C.dim }}>{appDb.database.backup_time}. Its address is DATABASE_URL below.</span></div>
              : <div className="small" style={{ marginTop: 6, color: C.dim, lineHeight: 1.5 }}>{appDb.available ? "No database yet. Add a private PostgreSQL database; its DATABASE_URL is saved here for you." : "Databases can't be created on this server."}</div>}
          </div>
          {!appDb.database && appDb.available && can("app.env.write", id) && <button className="btn sm" onClick={addDatabase}>+ Add PostgreSQL</button>}
        </div>
      )}
      {tab === "env" && (
        <div className="card flush">
          <div className="card-h"><span className="small" style={{ color: "rgba(236,237,239,.5)", lineHeight: 1.5 }}>Encrypted at rest (age). Values are write-only — never shown again after saving. Changes take effect on next deploy.</span>
            {can("app.env.write", id) && <button className="btn sm" onClick={setEnv}>+ Set variable</button>}</div>
          {env?.length === 0 && <div className="empty">No variables yet.</div>}
          {env?.map((e) => (
            <div key={e.key} className="trow mono collapse" style={{ gridTemplateColumns: "minmax(160px,1fr) minmax(140px,1.4fr) 90px 60px", fontSize: 12 }}>
              <span>{e.key}</span><span style={{ color: "rgba(236,237,239,.4)", overflow: "hidden", textOverflow: "ellipsis" }}>{e.preview}</span>
              <span style={{ fontFamily: "inherit", fontSize: 10.5, color: e.scope === "secret" ? C.gold : C.dim }}>{e.scope}</span>
              {can("app.env.write", id) ? <button className="btn sm danger" onClick={() => setModal({ title: `Delete ${e.key}?`, body: "Removed from the next deploy.", cta: "Delete", danger: true, run: async () => { await api("DELETE", `/api/apps/${id}/env/${e.key}`); reloadEnv(); } })}>✕</button> : <span />}
            </div>
          ))}
        </div>
      )}

      {tab === "settings" && (
        <div className="grid g280" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(260px,100%),1fr))" }}>
          {alertsCfg && (
            <div className="card" style={{ padding: "14px 16px" }}>
              <div className="label" style={{ marginBottom: 10 }}>Problem alerts</div>
              <div className="small" style={{ lineHeight: 1.55 }}>
                Failed deploys and crash loops are emailed to <b>{alertsCfg.email ?? "nobody yet"}</b>
                {alertsCfg.staffCopy || alertsCfg.telegram ? <span style={{ color: C.dim }}> · you also get a copy{alertsCfg.telegram ? " on Telegram" : ""}</span> : null}.
                <br /><span style={{ color: C.dim }}>Crashes are restarted automatically; the message asks the owner to fix and deploy again.</span>
              </div>
              {can("app.settings") && <button className="btn sm" style={{ marginTop: 10 }} onClick={setAlertEmail}>{alertsCfg.email ? "Change email" : "Set owner email"}</button>}
            </div>
          )}
          {aon && (
            <div className="card" style={{ padding: "14px 16px" }}>
              <div className="label" style={{ marginBottom: 10 }}>Always on</div>
              <div className="small" style={{ lineHeight: 1.55 }}>
                {!aonOn && <span style={{ color: C.dim }}>Off. For long-running apps like a trading bot: one copy only, no deploys during trading hours, health monitor.</span>}
                {aon.singleInstance && <div>Single instance: the old copy stops before the new one starts{aon.healthGraceSec ? ` · ${Math.round(aon.healthGraceSec / 60)} min to pass the health check` : ""}.</div>}
                {aon.noDeployHours.length > 0 && <div>No deploys: {aon.noDeployHours.map((w: any) => `${w.days} ${w.from}–${w.to} UTC`).join("; ")}{aon.blockedNow && <b style={{ color: C.gold }}> · paused now, until {hhmm(aon.blockedNow.until)}</b>}</div>}
                {aon.monitor && <div>Monitor: {!aon.monitorAvailable ? <span style={{ color: C.dim }}>runs only on a server with the native app runtime</span>
                  : aon.monitorState?.paused ? <span style={{ color: C.bad }}>paused — {aon.monitorState.paused}</span>
                  : !aon.monitorState?.lastRun ? <span style={{ color: C.dim }}>first check within 5 minutes</span>
                  : <>checked {ago(aon.monitorState.lastRun)}{aon.monitorState.checks.filter((c: any) => c.name !== "down").map((c: any) => <span key={c.name} className="mono" style={{ color: c.failingSince ? C.bad : C.ok, marginLeft: 8 }}>{c.name}: {String(c.value ?? "—")}</span>)}</>}</div>}
              </div>
              {can("app.settings") && (
                <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                  {!aonOn && <button className="btn sm" onClick={setTradingBot}>Set up as trading bot</button>}
                  {aon.monitorState?.paused && <button className="btn sm" onClick={() => run(async () => { await api("POST", `/api/apps/${id}/always-on/resume-monitor`, {}); reloadAon(); }, "Monitor resumed")}>Resume monitor</button>}
                  {aonOn && <button className="btn sm danger" onClick={clearAlwaysOn}>Turn off</button>}
                </div>
              )}
            </div>
          )}
          {jobsCfg?.available && (
            <div className="card" style={{ padding: "14px 16px", gridColumn: "1 / -1" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
                <div className="label" style={{ flex: 1 }}>Scheduled jobs</div>
                {can("app.settings") && (jobsCfg.jobs.length < 10) && <button className="btn sm" onClick={addJob}>+ Add job</button>}
              </div>
              {jobsCfg.jobs.length === 0 && <div className="small" style={{ color: C.dim }}>No scheduled jobs. Add one to run a command on a schedule, like Railway cron.</div>}
              {jobsCfg.jobs.map((j: any) => {
                const r = jobsCfg.runs?.[j.id];
                return (
                  <div key={j.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderTop: "1px solid var(--line)", flexWrap: "wrap" }}>
                    <span style={{ flex: "1 1 220px", minWidth: 0 }}>
                      <span style={{ display: "block", fontWeight: 600, fontSize: 12.5 }}>{j.name} <span className="mono small" style={{ color: C.gold, marginLeft: 6 }}>{j.schedule}</span></span>
                      <span className="mono small" style={{ color: C.dim, overflowWrap: "anywhere" }}>{j.command}</span>
                    </span>
                    <span className="small" style={{ color: !r ? C.dim : r.ok ? C.ok : C.bad, minWidth: 140 }} title={r?.error ?? ""}>{!r ? "Not run yet" : `${r.ok ? "OK" : "Failed"} · ${ago(r.at)} · ${r.seconds}s`}</span>
                    {can("app.settings") && <button className="btn sm" onClick={() => runJobNow(j)}>Run now</button>}
                    {can("app.settings") && <button className="btn sm danger" onClick={() => removeJob(j)}>Remove</button>}
                  </div>
                );
              })}
            </div>
          )}
          {app.settings.map((s: any) => (
            <div key={s.group} className="card" style={{ padding: "14px 16px" }}>
              <div className="label" style={{ marginBottom: 10 }}>{s.group}</div>
              {s.rows.map((r: any) => <div key={r.k} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "7px 0", borderTop: "1px solid var(--line)", fontSize: 12.5 }}><span className="soft">{r.k}</span><span className="mono" style={{ fontSize: 12, textAlign: "right" }}>{r.v}</span></div>)}
            </div>
          ))}
        </div>
      )}
      {modalEl}
    </div>
  );
}
