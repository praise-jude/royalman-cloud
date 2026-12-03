"use client";
import Link from "next/link";
import { ago, fmtBytes, short, useApi } from "@/lib/api";
import { Bar, C, Card, Loading, Tag } from "@/components/ui";

const DEP: Record<string, [string, string]> = { live: ["ok", "LIVE"], failed: ["warn", "ROLLED BACK"], staging: ["gold", "STAGING"], running: ["gold", "DEPLOYING"], kept: ["dim", "KEPT"], rolled_back: ["dim", "REPLACED"] };
const LEVEL: Record<string, string> = { warn: C.warn, bad: C.bad, dim: C.dim };
const linkFor = (l: any) => (!l ? "/overview" : l.screen === "app" ? `/apps/${l.appId}` : l.screen === "domains" && l.diag ? `/domains?diag=${l.diag}` : `/${l.screen}`);

export default function Overview() {
  const { data, error } = useApi<any>("/api/overview", { interval: 15000 });
  if (!data) return <Loading error={error} />;
  const h = data.host;
  const gb = (b: number) => (b / 1e9).toFixed(b >= 1e11 ? 0 : 1);
  const stats = h ? [
    { label: "CPU", value: Math.round(h.cpuPct), unit: `% of ${h.cores} cores`, pct: h.cpuPct, note: `Load avg ${h.load.join(" · ")}` },
    { label: "Memory", value: gb(h.memUsed), unit: `/ ${gb(h.memTotal)} GB`, pct: (h.memUsed / h.memTotal) * 100, note: `Swap ${Math.round((h.swapUsed ?? 0) / 2 ** 20)} MB used` },
    { label: "Disk", value: gb(h.diskUsed), unit: `/ ${gb(h.diskTotal)} GB`, pct: (h.diskUsed / h.diskTotal) * 100,
      note: h.diskGrowthPerDay > 0 ? `+${(h.diskGrowthPerDay / 1e9).toFixed(1)} GB/day · ~${Math.round((h.diskTotal * 0.9 - h.diskUsed) / h.diskGrowthPerDay)} days to 90%` : "stable" },
    { label: "Network", value: Math.round(h.netOutBps / 1e6), unit: "Mbps out", pct: Math.min(100, h.netOutBps / 5e6), note: h.netMonthBytes ? `${fmtBytes(h.netMonthBytes)} this month of ${fmtBytes(h.netMonthCap)}` : "outbound, 5-min average" },
  ].filter((s) => !(data.hostSource === "local" && s.label === "Network")) : [];
  const series: { t: number; v: number }[] = h?.cpuSeries ?? [];
  const peak = series.reduce((m, p) => (p.v > m.v ? p : m), { t: 0, v: 0 });

  return (
    <div className="screen" style={{ gap: 20 }}>
      {!h && <div className="banner">No host metrics yet. Set PROMETHEUS_URL for the dashboard API once the monitoring stack is running.</div>}
      {data.hostSource === "demo" && <div className="banner">Showing demo metrics. They switch to live Prometheus data when PROMETHEUS_URL is set.</div>}
      {data.services && (
        <Card flush title="Your services" note={`Checked live just now${data.host?.hostname ? ` · running on ${data.host.hostname}` : ""}${data.host?.uptimeSec ? ` · up ${Math.floor(data.host.uptimeSec / 3600)} h` : ""}`}>
          {data.services.map((s: any) => {
            const c = { ok: C.ok, warn: C.warn, bad: C.bad, off: C.dim }[s.status as "ok" | "warn" | "bad" | "off"] ?? C.dim;
            const label = { ok: "OK", warn: "ATTENTION", bad: "DOWN", off: "NOT SET UP" }[s.status as "ok"] ?? s.status;
            const body = (
              <>
                <span className="dot" style={{ background: c, width: 9, height: 9 }} />
                <span style={{ flex: 1, minWidth: 200 }}><b style={{ fontSize: 13 }}>{s.name}</b><span className="note" style={{ display: "block" }}>{s.detail}</span></span>
                <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: ".04em", color: c }}>{label}</span>
              </>
            );
            return s.link
              ? <a key={s.name} href={s.link} target="_blank" rel="noreferrer" className="row" style={{ color: "var(--text)" }}>{body}</a>
              : s.screen ? <Link key={s.name} href={`/${s.screen}`} className="row" style={{ color: "var(--text)" }}>{body}</Link>
              : <div key={s.name} className="row">{body}</div>;
          })}
        </Card>
      )}
      <div className="grid g200">
        {stats.map((s) => {
          const color = s.pct > 85 ? C.bad : s.pct > 60 ? C.warn : s.label === "Network" ? C.ok : C.gold;
          return (
            <div key={s.label} className="card">
              <div className="label">{s.label}</div>
              <div style={{ display: "flex", alignItems: "baseline", gap: 6, margin: "8px 0 12px" }}><span className="mono" style={{ fontSize: 26, fontWeight: 700, letterSpacing: "-.03em" }}>{s.value}</span><span className="small muted">{s.unit}</span></div>
              <Bar pct={s.pct} color={color} />
              <div className="note" style={{ marginTop: 8 }}>{s.note}</div>
            </div>
          );
        })}
      </div>

      <div className="grid g340">
        <Card title="CPU · last 24h" action={peak.v ? <span className="mono note">peak {Math.round(peak.v)}% · {new Date(peak.t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span> : null}>
          <div style={{ height: 120, display: "flex", alignItems: "flex-end", gap: 3 }} role="img" aria-label="CPU usage over the last 24 hours">
            {series.length < 3 ? <div className="note" style={{ alignSelf: "center", width: "100%", textAlign: "center" }}>Collecting readings — the chart fills in over the next few hours.</div> : series.map((b, i) => <div key={i} title={`${Math.round(b.v)}%`} style={{ flex: 1, borderRadius: "2px 2px 0 0", height: `${Math.max(2, b.v)}%`, background: b.v > 70 ? C.warn : "rgba(233,185,73,.55)" }} />)}
          </div>
          <div className="mono" style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "rgba(236,237,239,.35)", marginTop: 6 }}><span>-24h</span><span>-18h</span><span>-12h</span><span>-6h</span><span>now</span></div>
        </Card>
        <Card title="Needs attention">
          {data.alerts.length === 0 && <div className="note">✓ Nothing needs attention.</div>}
          {data.alerts.map((a: any, i: number) => (
            <Link key={i} href={linkFor(a.link)} style={{ display: "flex", gap: 11, alignItems: "flex-start", padding: "10px 0", borderTop: "1px solid var(--line)", color: "var(--text)" }}>
              <span className="dot" style={{ width: 8, height: 8, marginTop: 5, background: LEVEL[a.level] ?? C.dim }} />
              <span style={{ flex: 1, minWidth: 0 }}><span style={{ display: "block", fontSize: 12.5, fontWeight: 600 }}>{a.title}</span><span style={{ display: "block", fontSize: 11.5, color: "rgba(236,237,239,.5)", marginTop: 2, lineHeight: 1.4 }}>{a.body}</span></span>
              <span style={{ fontSize: 11, color: C.gold, fontWeight: 600, paddingTop: 2 }}>{a.cta}</span>
            </Link>
          ))}
        </Card>
      </div>

      <div className="grid g340">
        <Card title="Recent deployments">
          {data.recentDeploys.map((d: any, i: number) => {
            const [k, label] = DEP[d.status] ?? ["dim", d.status.toUpperCase()];
            return (
              <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 0", borderTop: "1px solid var(--line)", fontSize: 12.5 }}>
                <Tag kind={k}>{d.kind === "rollback" && d.status === "live" ? "ROLLBACK" : label}</Tag>
                <span style={{ flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}><b style={{ fontWeight: 600 }}>{d.app}</b> <span className="mono muted" style={{ fontSize: 11 }}>{short(d.sha)}</span></span>
                <span className="note" style={{ marginTop: 0 }}>{ago(d.started_at)}</span>
              </div>
            );
          })}
        </Card>
        <Card title="Resource use by application">
          {data.appUsage.map((u: any) => {
            const pct = u.memLimit ? (u.memBytes / u.memLimit) * 100 : 0;
            return (
              <Link key={u.id} href={u.href ?? `/apps/${u.id}`} style={{ display: "grid", gridTemplateColumns: "120px 1fr 64px", gap: 10, alignItems: "center", padding: "7px 0", fontSize: 12, color: "var(--text)" }}>
                <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", fontWeight: 600 }}>{u.name}</span>
                <Bar pct={pct} height={6} color={pct > 85 ? C.warn : C.goldDim} />
                <span className="mono" style={{ fontSize: 11, color: "rgba(236,237,239,.55)", textAlign: "right" }}>{fmtBytes(u.memBytes)}</span>
              </Link>
            );
          })}
        </Card>
      </div>
    </div>
  );
}
