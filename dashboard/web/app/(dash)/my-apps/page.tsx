"use client";
// Admin → My apps: the owner's own apps on this server (Forex AI, Wealthora, Royal Chat), laid out like a Railway service:
// Deployments (history, redeploy, roll back, auto-deploy switch), Logs, Metrics and Variables.
import { useEffect, useMemo, useRef, useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, Status, Toggle, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";
import { VariablesPanel } from "@/components/owner-variables";

type App = { id: string; name: string; buildTime: boolean; deploys: boolean; db: boolean };
const TABS = ["performance", "deployments", "logs", "metrics", "variables"] as const;
type Tab = (typeof TABS)[number];
const TAB_NAME: Record<Tab, string> = { performance: "Performance", deployments: "Deployments", logs: "Logs", metrics: "Metrics", variables: "Variables" };

export default function MyApps() {
  const can = useCan();
  const { data: list, error } = useApi<{ apps: App[] }>("/api/owner-apps");
  const [appId, setAppId] = useState("forex-ai");
  const [tab, setTab] = useState<Tab | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("app")) setAppId(q.get("app")!);
    if (TABS.includes(q.get("tab") as Tab)) setTab(q.get("tab") as Tab);
  }, []);
  if (!can("app.settings")) return <div className="screen"><Card title="My apps">Only an Admin can open this.</Card></div>;
  if (!list) return <Loading error={error} />;
  const app = list.apps.find((a) => a.id === appId) ?? list.apps[0];
  const tabs = TABS.filter((t) => (t !== "deployments" || app.deploys) && (t !== "performance" || app.db));
  const shown: Tab = tab && tabs.includes(tab) ? tab : tabs[0];
  const go = (a: string, t: Tab = shown) => { setAppId(a); setTab(t); window.history.replaceState(null, "", `?app=${a}&tab=${t}`); };

  return (
    <div className="screen">
      <div className="tabs">{list.apps.map((a) => <button key={a.id} className={a.id === app.id ? "on" : ""} onClick={() => go(a.id)}>{a.name}</button>)}</div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {tabs.map((t) => <button key={t} className={`btn sm ${t === shown ? "on" : ""}`} style={t === shown ? { borderColor: "var(--gold)", color: "var(--gold)" } : undefined} onClick={() => go(app.id, t)}>{TAB_NAME[t]}</button>)}
      </div>
      {shown === "performance" && <Performance key={app.id} app={app} />}
      {shown === "deployments" && <Deployments key={app.id} app={app} />}
      {shown === "logs" && <Logs key={app.id} app={app} />}
      {shown === "metrics" && <Metrics key={app.id} app={app} />}
      {shown === "variables" && <VariablesPanel key={app.id} appId={app.id} buildTime={app.buildTime} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Performance: Forex AI's closed trades, read live from its database each time (and every minute while open).
type Perf = {
  at: string; limits: Record<string, string | null>; lastTrade: Record<string, string>;
  summary: { account: string; trades: number; net: number; wins: number; losses: number; avg_win: number | null; avg_loss: number | null; gross_win: number; gross_loss: number; first: string; last: string }[];
  months: { account: string; month: string; trades: number; wins: number; net: number }[];
  pairs: { account: string; pair: string; trades: number; wins: number; net: number; avg_r: number | null }[];
  reasons: { account: string; reason: string; trades: number; net: number }[];
  curve: { account: string; t: number; pair: string; p: number; cum: number }[];
};
const usd = (v: number | null | undefined) => (v == null ? "—" : `${v < 0 ? "−" : v > 0 ? "+" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
const day = (d: string | number) => new Date(d).toLocaleDateString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short", year: "numeric" });
const REASON: Record<string, string> = { take_profit: "Reached take-profit", stop_loss: "Hit stop-loss", manual: "Closed by hand", other: "Closed early by the app (break-even / trailing)", invalidation: "Setup no longer valid" };
const LIMIT: Record<string, string> = { MAX_CONSECUTIVE_LOSSES: "Stop after losses in a row", MAX_CONCURRENT_POSITIONS: "Most trades open at once", MAX_DAILY_LOSS_PCT: "Daily loss limit (%)" };

function Performance({ app }: { app: App }) {
  const { data, error, reload } = useApi<Perf>(`/api/owner-apps/${app.id}/performance`, { interval: 60000 });
  const [acct, setAcct] = useState("live");
  if (!data) return <Loading error={error} />;
  const accounts = data.summary.map((s) => s.account).sort((a, b) => (a === "live" ? -1 : b === "live" ? 1 : a.localeCompare(b)));
  const a = accounts.includes(acct) ? acct : accounts[0];
  const s = data.summary.find((x) => x.account === a);
  if (!s) return <Card title="Performance">No closed trades yet.</Card>;
  const pf = s.gross_loss ? s.gross_win / s.gross_loss : null;
  const aw = s.avg_win ?? 0, al = Math.abs(s.avg_loss ?? 0);
  const breakEven = aw + al ? al / (aw + al) : null; // win rate needed with these average sizes
  const winRate = s.trades ? s.wins / s.trades : 0;
  const lossesPerWin = aw ? al / aw : null;
  const verdict = s.net >= 0 && (pf ?? 0) >= 1
    ? { c: C.ok, t: `Making money on ${a}: gains are ${pf?.toFixed(2)}× the losses.` }
    : { c: C.bad, t: `Losing money on ${a}: it wins ${Math.round(winRate * 100)}% of trades, but ${lossesPerWin && lossesPerWin > 1 ? `one average loss wipes out ${lossesPerWin.toFixed(1)} average wins` : "the losses are bigger than the wins"}. With these sizes it needs ${breakEven ? Math.round(breakEven * 100) : "—"}% winning trades just to break even.` };
  const tiles: [string, string, string, string?][] = [
    ["Total profit / loss", usd(s.net), `${day(s.first)} – ${day(s.last)}`, s.net < 0 ? C.bad : s.net > 0 ? C.ok : undefined],
    ["Closed trades", String(s.trades), `${s.wins} won · ${s.losses} lost`],
    ["Winning trades", pct(s.wins, s.trades), breakEven ? `needs ${Math.round(breakEven * 100)}% to break even` : ""],
    ["Average win / loss", `${usd(s.avg_win)} / ${usd(s.avg_loss)}`, lossesPerWin ? `1 loss = ${lossesPerWin.toFixed(1)} wins` : ""],
    ["Profit factor", pf ? pf.toFixed(2) : "—", "gains ÷ losses · above 1.3 is good", pf == null ? undefined : pf >= 1 ? C.ok : C.bad],
    ["Last trade placed", data.lastTrade[a] ? ago(data.lastTrade[a]) : "—", data.lastTrade[a] ? day(data.lastTrade[a]) : "none yet"],
  ];
  const months = data.months.filter((m) => m.account === a).slice().reverse();
  const pairs = data.pairs.filter((p) => p.account === a);
  const reasons = data.reasons.filter((r) => r.account === a);
  const curve = data.curve.filter((c) => c.account === a);
  const money = (v: number) => <span style={{ color: v < 0 ? C.bad : v > 0 ? C.ok : undefined, fontWeight: 600 }}>{usd(v)}</span>;
  return (
    <>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <div className="tabs" style={{ margin: 0 }}>{accounts.map((x) => <button key={x} className={x === a ? "on" : ""} onClick={() => setAcct(x)}>{x === "live" ? "Live account" : x === "demo" ? "Demo account" : x}</button>)}</div>
        <span style={{ flex: 1 }} />
        <span className="note" style={{ marginTop: 0 }}>Updated {new Date(data.at).toLocaleTimeString("en-GB", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit", second: "2-digit" })} · refreshes every minute</span>
        <button className="btn sm" onClick={reload}>Refresh</button>
      </div>
      <div className="card" style={{ padding: "12px 16px", borderColor: verdict.c }}><b style={{ color: verdict.c }}>{s.net >= 0 && (pf ?? 0) >= 1 ? "✓ " : "⚠ "}</b>{verdict.t}</div>
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))" }}>
        {tiles.map(([k, v, n, c]) => <div key={k} className="card" style={{ padding: "12px 14px" }}><div className="note" style={{ marginTop: 0 }}>{k}</div><div style={{ fontSize: 20, fontWeight: 700, color: c }}>{v}</div>{n && <div className="note">{n}</div>}</div>)}
      </div>
      <Card title="Profit / loss over time" note="Running total after each closed trade (US$). Hover to see each trade."><PnlLine points={curve} /></Card>
      <div className="grid g340">
        <Card flush title="By month">
          <div className="row note" style={{ marginTop: 0 }}><span style={{ flex: 1 }}>Month</span><span style={{ width: 60 }}>Trades</span><span style={{ width: 60 }}>Won</span><span style={{ width: 90, textAlign: "right" }}>Profit</span></div>
          {months.map((m) => <div key={m.month} className="row"><span style={{ flex: 1 }}>{new Date(`${m.month}-15`).toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</span><span style={{ width: 60 }}>{m.trades}</span><span style={{ width: 60 }}>{pct(m.wins, m.trades)}</span><span style={{ width: 90, textAlign: "right" }}>{money(m.net)}</span></div>)}
        </Card>
        <Card flush title="How trades closed" note="Where the money was made and lost">
          {reasons.map((r) => <div key={r.reason} className="row"><span style={{ flex: 1 }}>{REASON[r.reason] ?? r.reason}</span><span style={{ width: 70 }} className="small">{r.trades} trades</span><span style={{ width: 90, textAlign: "right" }}>{money(r.net)}</span></div>)}
        </Card>
      </div>
      <Card flush title="By pair" note="Worst first">
        <div className="row note" style={{ marginTop: 0 }}><span style={{ flex: 1 }}>Pair</span><span style={{ width: 60 }}>Trades</span><span style={{ width: 60 }}>Won</span><span style={{ width: 80 }}>Avg R</span><span style={{ width: 90, textAlign: "right" }}>Profit</span></div>
        {pairs.map((p) => <div key={p.pair} className="row"><span style={{ flex: 1 }} className="mono">{p.pair}</span><span style={{ width: 60 }}>{p.trades}</span><span style={{ width: 60 }}>{pct(p.wins, p.trades)}</span><span style={{ width: 80 }}>{p.avg_r == null ? "—" : p.avg_r.toFixed(2)}</span><span style={{ width: 90, textAlign: "right" }}>{money(p.net)}</span></div>)}
      </Card>
      <Card title="Safety limits now" note="Change them under Variables (then Save and restart).">
        <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>{Object.entries(data.limits).map(([k, v]) => <div key={k}><div className="note" style={{ marginTop: 0 }}>{LIMIT[k] ?? k}</div><div style={{ fontWeight: 700, fontSize: 18 }}>{v ?? "not set"}</div></div>)}</div>
      </Card>
    </>
  );
}

// Running profit/loss: one series, one axis, a zero line; hover shows the trade.
function PnlLine({ points }: { points: Perf["curve"] }) {
  const [hover, setHover] = useState<number | null>(null);
  if (points.length < 2) return <div className="note">Not enough trades yet.</div>;
  const W = 900, H = 220, L = 64, R = 12, T = 12, B = 26;
  const t0 = points[0].t, t1 = points[points.length - 1].t || t0 + 1;
  const vals = [0, ...points.map((p) => p.cum)], lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo) * 0.1 || 1;
  const min = lo - pad, max = hi + pad;
  const x = (t: number) => L + ((t - t0) / Math.max(1, t1 - t0)) * (W - L - R), y = (v: number) => T + (1 - (v - min) / (max - min)) * (H - T - B);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.cum).toFixed(1)}`).join("");
  const ticks = [min + pad, 0, max - pad].filter((v, i, arr) => arr.indexOf(v) === i);
  const dates = [...Array(5)].map((_, i) => t0 + ((t1 - t0) * i) / 4);
  const h = hover == null ? null : points[hover];
  const fmt = (v: number) => usd(Math.round(v));
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect(), tx = t0 + (((e.clientX - r.left) / r.width) * W - L) / (W - L - R) * (t1 - t0);
    let best = 0; points.forEach((pt, i) => { if (Math.abs(pt.t - tx) < Math.abs(points[best].t - tx)) best = i; }); setHover(best);
  };
  const last = points[points.length - 1];
  return (
    <div style={{ position: "relative" }}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", display: "block" }} onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img" aria-label={`Running profit and loss, now ${usd(last.cum)}, highest ${usd(hi)}, lowest ${usd(lo)}`}>
        {ticks.map((v, i) => <g key={i}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={v === 0 ? "rgba(236,237,239,.3)" : "rgba(255,255,255,.06)"} /><text x={L - 8} y={y(v) + 4} textAnchor="end" fontSize="11" fill="rgba(236,237,239,.45)">{v === 0 ? "$0" : fmt(v)}</text></g>)}
        {dates.map((t, i) => <text key={i} x={x(t)} y={H - 6} textAnchor={i === 0 ? "start" : i === 4 ? "end" : "middle"} fontSize="11" fill="rgba(236,237,239,.45)">{new Date(t).toLocaleDateString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short" })}</text>)}
        <path d={d} fill="none" stroke="var(--gold)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {h && <line x1={x(h.t)} x2={x(h.t)} y1={T} y2={H - B} stroke="rgba(236,237,239,.35)" strokeDasharray="3 3" />}
        {h && <circle cx={x(h.t)} cy={y(h.cum)} r="4.5" fill="var(--gold)" stroke="var(--surface)" strokeWidth="2" />}
      </svg>
      {h && <div className="small" style={{ position: "absolute", top: 0, left: `${Math.min(72, (x(h.t) / W) * 100)}%`, background: "var(--surface)", border: "1px solid var(--border-strong)", borderRadius: 8, padding: "5px 9px", pointerEvents: "none" }}>
        <b>{usd(h.cum)}</b> total · {day(h.t)}<br /><span className="mono">{h.pair}</span> {usd(h.p)}
      </div>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
type Deploys = {
  releases: { name: string; sha: string; live: boolean }[]; commits: { sha: string; at: string; message: string }[]; updating: boolean; forced: boolean;
  state: { live: string | null; liveAt: string | null; message: string | null; failed: string | null; failedAt: string | null; error: string | null; paused: boolean; hold: string | null;
    history: { at: string; sha: string; message: string; ok: boolean; kind: string; by?: string; error?: string; db?: string[] }[] };
};
const relDate = (name: string) => { const d = name.slice(0, 14); return new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${d.slice(8, 10)}:${d.slice(10, 12)}:${d.slice(12, 14)}Z`); };
const when = (d: string | Date) => new Date(d).toLocaleString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function Deployments({ app }: { app: App }) {
  const { data, error, reload } = useApi<Deploys>(`/api/owner-apps/${app.id}/deploys`, { interval: 15000 });
  const { run, setModal, modalEl } = useActions();
  if (!data) return <Loading error={error} />;
  const s = data.state, head = data.commits[0];
  const waiting = head && head.sha !== s.live && head.sha !== s.failed;
  const busy = data.updating || data.forced;

  const redeploy = () => setModal({
    title: `Redeploy ${app.name}?`, cta: "Redeploy",
    body: <>Builds the newest commit from GitHub{head ? <> (<span className="mono">{head.sha.slice(0, 7)}</span> “{head.message}”)</> : null} and installs it. It takes about 5–10 minutes; the current version keeps running until the new one is ready, and comes back by itself if the new one doesn't start.</>,
    run: async () => { await api("POST", `/api/owner-apps/${app.id}/redeploy`); reload(); },
  });
  const rollback = (r: Deploys["releases"][number]) => setModal({
    title: `Roll back ${app.name} to ${r.sha}?`, cta: "Roll back", danger: true,
    body: <>Switches to the version built on {when(relDate(r.name))}. The app restarts (about 20 seconds; open trades at the broker stay open). If that version doesn't start, the current one comes back. Auto-deploy then waits for a newer commit than the one you're leaving.</>,
    run: async () => { await run(() => api("POST", `/api/owner-apps/${app.id}/rollback`, { release: r.name }), `${app.name} is now on ${r.sha}`); reload(); },
  });
  const autodeploy = () => run(async () => { await api("POST", `/api/owner-apps/${app.id}/autodeploy`, { on: s.paused }); reload(); }, s.paused ? "Auto-deploy on" : "Auto-deploy paused");

  return (
    <>
      <Card title="Live now" action={<span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <Toggle on={!s.paused} onClick={autodeploy} label="Auto-deploy from GitHub" />
        <button className="btn primary" disabled={busy} onClick={redeploy}>{busy ? "Updating…" : "Redeploy"}</button></span>}
        note={<>Every 5 minutes the server checks GitHub (main) and installs new commits by itself, keeping the last 3 versions.{s.paused ? " Auto-deploy is paused: nothing new is installed until you switch it on or press Redeploy." : ""}</>}>
        {s.live ? <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
          <Status color={C.ok} size={11}>LIVE</Status><span className="mono" style={{ fontWeight: 700 }}>{s.live.slice(0, 7)}</span>
          <span style={{ flex: 1, minWidth: 200 }}>{s.message}</span><span className="note" style={{ marginTop: 0 }}>since {s.liveAt ? when(s.liveAt) : "—"}</span>
        </div> : <span className="note">Not recorded yet.</span>}
        {busy && <div className="small" style={{ color: C.warn, marginTop: 10 }}>An update is being built and installed now — this page updates by itself.</div>}
        {!busy && waiting && !s.paused && s.hold !== head.sha && <div className="small" style={{ color: C.gold, marginTop: 10 }}>New commit <span className="mono">{head.sha.slice(0, 7)}</span> on GitHub — it's installed within 5 minutes.</div>}
        {s.hold && s.hold === head?.sha && <div className="small" style={{ color: C.warn, marginTop: 10 }}>You rolled back from <span className="mono">{s.hold.slice(0, 7)}</span>; it won't be installed again unless you press Redeploy or push a newer commit.</div>}
        {s.failed && s.failed === head?.sha && <div className="small" style={{ color: C.bad, marginTop: 10, whiteSpace: "pre-wrap" }}><b>Commit {s.failed.slice(0, 7)} wasn't installed</b> ({s.failedAt ? when(s.failedAt) : ""}) — the previous version kept running.{"\n"}<span className="mono" style={{ fontSize: 11 }}>{s.error}</span></div>}
      </Card>
      {app.db && <Database app={app} busy={busy} onDone={reload} />}
      <div className="grid g340">
        <Card flush title="Versions on the server" note="Roll back to one of these at once — no rebuild needed.">
          {data.releases.map((r) => (
            <div key={r.name} className="row">
              <span className="mono" style={{ fontWeight: 600 }}>{r.sha}</span>
              <span style={{ flex: 1, minWidth: 120 }} className="small">{data.commits.find((c) => c.sha.startsWith(r.sha))?.message ?? "—"}</span>
              <span className="note" style={{ marginTop: 0 }}>{when(relDate(r.name))}</span>
              {r.live ? <Status color={C.ok} size={11}>LIVE</Status> : <button className="btn sm" disabled={busy} onClick={() => rollback(r)}>Roll back</button>}
            </div>
          ))}
        </Card>
        <Card flush title="History" note="Updates and roll-backs, newest first">
          {s.history.length ? s.history.map((h, i) => (
            <div key={i} className="row">
              <Status color={h.ok ? C.ok : C.bad} size={11}>{h.kind === "rollback" ? "ROLLED BACK" : h.ok ? "DEPLOYED" : "FAILED"}</Status>
              <span className="mono">{h.sha.slice(0, 7)}</span>
              <span className="small" style={{ flex: 1, minWidth: 120 }}>{h.message}{h.db?.length ? <span className="note"> · database: {h.db.join(", ")}</span> : null}{h.error ? <span style={{ color: C.bad }}> — {h.error}</span> : null}</span>
              <span className="note" style={{ marginTop: 0 }}>{when(h.at)}{h.by && h.by !== "auto" ? ` · ${h.by === "admin" ? "from admin" : h.by}` : ""}</span>
            </div>
          )) : <div className="row note">History starts with the next update or roll-back.</div>}
        </Card>
      </div>
      <Card flush title="Recent commits on GitHub (main)">
        {data.commits.map((c) => (
          <div key={c.sha} className="row">
            <span className="mono" style={{ fontWeight: 600 }}>{c.sha.slice(0, 7)}</span>
            <span className="small" style={{ flex: 1, minWidth: 160 }}>{c.message}</span>
            <span className="note" style={{ marginTop: 0 }}>{ago(c.at)}</span>
            {c.sha === s.live && <Status color={C.ok} size={11}>LIVE</Status>}
            {c.sha === s.failed && <Status color={C.bad} size={11}>FAILED</Status>}
          </div>
        ))}
      </Card>
      {modalEl}
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------
type DbStatus = { done: number; total: number; waitingFor: { sha: string; message: string | null; at: string | null } | null;
  pending: { tag: string; at: string; sql: string; there: boolean; safe: boolean; why: string | null }[] };

function Database({ app, busy, onDone }: { app: App; busy: boolean; onDone: () => void }) {
  const { data, error, reload } = useApi<DbStatus>(`/api/owner-apps/${app.id}/database`, { interval: 60000 });
  const { run, setModal, modalEl } = useActions();
  const [open, setOpen] = useState<string | null>(null);
  const update = (d: DbStatus) => setModal({
    title: d.pending.length ? `Run ${d.pending.length} database update${d.pending.length > 1 ? "s" : ""} for ${app.name}?` : `Install ${d.waitingFor?.sha.slice(0, 7)}?`,
    cta: d.waitingFor ? "Run and install" : "Run database update", danger: true, word: "UPDATE",
    body: <>{d.pending.length ? <>A full backup of the database is made first. Then each update runs in order, all-or-nothing: if one fails, it changes nothing and the ones after it don't run.
      {d.pending.some((u) => u.there) ? " Updates whose tables are already in the database are only recorded as done, not run again." : ""} </> : null}
      {d.waitingFor ? <>Then version <span className="mono">{d.waitingFor.sha.slice(0, 7)}</span> is built and installed (5–10 minutes). </> : null}
      {d.pending.some((u) => !u.safe && !u.there) ? <b>Some of this removes or changes things in the database: rolling back to an older version afterwards may not work. Make sure you've read “What it changes”. </b> : null}
      The app keeps running.</>,
    run: async () => {
      await run(() => api("POST", `/api/owner-apps/${app.id}/database/update`, { tags: d.pending.map((u) => u.tag) }), d.waitingFor ? "Done — the update is being installed" : "Database is up to date");
      reload(); onDone();
    },
  });
  if (!data) return error ? <Card title="Database updates"><span className="small" style={{ color: C.bad }}>{error}</span></Card> : null;
  const n = data.pending.length, w = data.waitingFor;
  return (
    <Card flush title="Database updates" action={n || w ? <button className="btn primary" disabled={busy} onClick={() => update(data)}>{w ? "Run and install" : "Run database update"}</button> : <Status color={C.ok} size={11}>UP TO DATE</Status>}
      note={<>Updates that only add things (new tables, columns, indexes, links) run by themselves while a new version is installed, after a backup. Anything that removes or changes something waits here for you. {data.done} of {data.total} recorded as done.</>}>
      {w && <div className="row small" style={{ color: C.warn }}>Version <span className="mono">{w.sha.slice(0, 7)}</span>{w.message ? <> “{w.message}”</> : null} is waiting: it needs the database change below. Check it, then press Run and install.</div>}
      {n ? data.pending.map((u) => (
        <div key={u.tag}>
          <div className="row">
            <Status color={u.there ? C.gold : u.safe ? C.ok : C.bad} size={11}>{u.there ? "ALREADY THERE" : u.safe ? "ADDS ONLY" : "CHANGES DATA"}</Status>
            <span className="mono" style={{ flex: 1, minWidth: 160 }}>{u.tag}</span>
            <span className="note" style={{ marginTop: 0 }}>{when(u.at)}</span>
            <button className="btn sm" onClick={() => setOpen(open === u.tag ? null : u.tag)}>{open === u.tag ? "Hide" : "What it changes"}</button>
          </div>
          {u.there && <div className="small note" style={{ padding: "0 16px 8px" }}>Its tables are already in the database (put there by hand), so it will only be recorded as done.</div>}
          {!u.there && !u.safe && u.why && <div className="small" style={{ padding: "0 16px 8px", color: C.bad }}>Held back because {u.why}.</div>}
          {open === u.tag && <pre className="mono" style={{ margin: "0 16px 12px", padding: 12, fontSize: 11, maxHeight: 280, overflow: "auto", background: "rgba(0,0,0,.25)", borderRadius: 8, whiteSpace: "pre-wrap" }}>{u.sql}</pre>}
        </div>
      )) : !w && <div className="row note">Nothing waiting — the database matches the live version.</div>}
      {modalEl}
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------------------------
const ERRORISH = /\b(error|err!|fail(ed|ure)?|exception|fatal|unhandled|crash|warn(ing)?)\b/i;
function Logs({ app }: { app: App }) {
  const [lines, setLines] = useState(300), [live, setLive] = useState(true), [find, setFind] = useState(""), [errorsOnly, setErrorsOnly] = useState(false);
  const { data, error, reload } = useApi<{ lines: string[] }>(`/api/owner-apps/${app.id}/logs?lines=${lines}`, { interval: live ? 5000 : undefined });
  const box = useRef<HTMLDivElement>(null), stick = useRef(true);
  const shown = useMemo(() => {
    const q = find.trim().toLowerCase();
    return (data?.lines ?? []).filter((l) => (!errorsOnly || ERRORISH.test(l)) && (!q || l.toLowerCase().includes(q)));
  }, [data, find, errorsOnly]);
  useEffect(() => { if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight; }, [shown]);
  return (
    <Card flush title={`${app.name} · logs`} note="The app's own output, newest at the bottom. Keys, tokens and passwords from its settings are blanked out."
      action={<span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <input className="input" style={{ width: 170 }} placeholder="Search" value={find} onChange={(e) => setFind(e.target.value)} />
        <Toggle on={errorsOnly} onClick={() => setErrorsOnly(!errorsOnly)} label="Errors only" />
        <Toggle on={live} onClick={() => setLive(!live)} label="Live" />
        <select className="input" style={{ width: 110 }} value={lines} onChange={(e) => setLines(Number(e.target.value))}>{[300, 1000, 2000].map((n) => <option key={n} value={n}>last {n}</option>)}</select>
        {!live && <button className="btn sm" onClick={() => reload()}>Refresh</button>}
      </span>}>
      {!data ? <div style={{ padding: 16 }}><Loading error={error} /></div> : (
        <div ref={box} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}
          className="mono" style={{ maxHeight: "65vh", overflow: "auto", padding: "10px 14px", fontSize: 11.5, lineHeight: 1.55, background: "rgba(0,0,0,.25)" }}>
          {shown.length ? shown.map((l, i) => {
            const m = /^(\S+)\s+\S+\s+[^:]+:\s?(.*)$/.exec(l);
            return <div key={i} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", color: ERRORISH.test(l) ? "#FF8A7D" : "rgba(236,237,239,.85)" }}>
              {m ? <><span style={{ color: "rgba(236,237,239,.4)" }}>{when(m[1])} </span>{m[2]}</> : l}</div>;
          }) : <span className="note">{find || errorsOnly ? "No lines match." : "No output yet."}</span>}
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------------------------
type Point = { t: number; up: boolean; cpu: number | null; mem: number | null; restarts: number };
function Metrics({ app }: { app: App }) {
  const { data, error } = useApi<{ points: Point[]; since: string | null }>(`/api/owner-apps/${app.id}/metrics`, { interval: 60000 });
  if (!data) return <Loading error={error} />;
  const p = data.points, last = p[p.length - 1];
  if (!last) return <Card title="Metrics">The first readings arrive within 2 minutes of this update going live, then every 2 minutes.</Card>;
  const restarts24 = p.length > 1 ? Math.max(0, last.restarts - p[0].restarts) : 0;
  const upPct = Math.round((p.filter((x) => x.up).length / p.length) * 1000) / 10;
  const mb = (b: number | null) => (b == null ? "—" : `${Math.round(b / 1048576)} MB`);
  const tiles: [string, string, string?][] = [
    ["Status", last.up ? "Running" : "Stopped", data.since ? `since ${when(data.since)}` : undefined],
    ["CPU now", last.cpu == null ? "—" : `${last.cpu}%`, "of one core"],
    ["Memory now", mb(last.mem), app.id === "forex-ai" ? "limit 1,200 MB" : undefined],
    ["Up, last 24 h", `${upPct}%`, `${restarts24} restart${restarts24 === 1 ? "" : "s"}`],
  ];
  return (
    <>
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))" }}>
        {tiles.map(([k, v, n]) => <div key={k} className="card" style={{ padding: "12px 14px" }}><div className="note" style={{ marginTop: 0 }}>{k}</div><div style={{ fontSize: 20, fontWeight: 700, color: k === "Status" ? (last.up ? C.ok : C.bad) : undefined }}>{v}</div>{n && <div className="note">{n}</div>}</div>)}
      </div>
      <Card title="CPU, last 24 hours" note="% of one processor core, every 2 minutes"><Line points={p} pick={(x) => x.cpu} fmt={(v) => `${v}%`} /></Card>
      <Card title="Memory, last 24 hours" note="Every 2 minutes"><Line points={p} pick={(x) => (x.mem == null ? null : x.mem / 1048576)} fmt={(v) => `${Math.round(v)} MB`} /></Card>
    </>
  );
}

// One series, one axis: a 2px line with a hover crosshair and tooltip; gaps where the app was down.
function Line({ points, pick, fmt }: { points: Point[]; pick: (p: Point) => number | null; fmt: (v: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 900, H = 180, L = 52, R = 10, T = 10, B = 24;
  const vals = points.map(pick), nums = vals.filter((v): v is number => v != null);
  if (nums.length < 2) return <div className="note">Not enough readings yet.</div>;
  const t0 = points[0].t, t1 = points[points.length - 1].t || t0 + 1;
  const max = Math.max(...nums) * 1.15 || 1;
  const x = (t: number) => L + ((t - t0) / Math.max(1, t1 - t0)) * (W - L - R), y = (v: number) => T + (1 - v / max) * (H - T - B);
  let d = "", pen = false;
  points.forEach((pt, i) => { const v = vals[i]; if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(pt.t).toFixed(1)},${y(v).toFixed(1)}`; pen = true; });
  const ticks = [0, max / 2, max];
  const hours = [...Array(5)].map((_, i) => t0 + ((t1 - t0) * i) / 4);
  const h = hover == null ? null : points[hover];
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect(), tx = t0 + (((e.clientX - r.left) / r.width) * W - L) / (W - L - R) * (t1 - t0);
    let best = 0; points.forEach((pt, i) => { if (Math.abs(pt.t - tx) < Math.abs(points[best].t - tx)) best = i; }); setHover(best);
  };
  return (
    <div style={{ position: "relative" }}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", display: "block" }} onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img" aria-label={`Line chart, latest ${fmt(nums[nums.length - 1])}, highest ${fmt(Math.max(...nums))}`}>
        {ticks.map((v, i) => <g key={i}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="rgba(255,255,255,.06)" /><text x={L - 8} y={y(v) + 4} textAnchor="end" fontSize="11" fill="rgba(236,237,239,.45)">{fmt(v)}</text></g>)}
        {hours.map((t, i) => <text key={i} x={x(t)} y={H - 6} textAnchor={i === 0 ? "start" : i === 4 ? "end" : "middle"} fontSize="11" fill="rgba(236,237,239,.45)">{new Date(t).toLocaleTimeString("en-GB", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit" })}</text>)}
        <path d={d} fill="none" stroke="var(--gold)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {h && <line x1={x(h.t)} x2={x(h.t)} y1={T} y2={H - B} stroke="rgba(236,237,239,.35)" strokeDasharray="3 3" />}
        {h && vals[hover!] != null && <circle cx={x(h.t)} cy={y(vals[hover!]!)} r="4.5" fill="var(--gold)" stroke="var(--surface)" strokeWidth="2" />}
      </svg>
      {h && <div className="small" style={{ position: "absolute", top: 0, left: `${Math.min(80, (x(h.t) / W) * 100)}%`, background: "var(--surface)", border: "1px solid var(--border-strong)", borderRadius: 8, padding: "5px 9px", pointerEvents: "none" }}>
        <b>{vals[hover!] == null ? (h.up ? "—" : "Stopped") : fmt(vals[hover!]!)}</b> · {new Date(h.t).toLocaleTimeString("en-GB", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit" })}
      </div>}
    </div>
  );
}
