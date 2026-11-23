"use client";
import { use } from "react";
import Link from "next/link";
import { useApi } from "@/lib/api";

// A customer's public status page (Monitoring Pro): royalmancloud.com/status/<slug>. Refreshes every minute.
type Status = { title: string; updatedAt: string; overall: "up" | "down" | "pending";
  monitors: { name: string; status: "up" | "down" | "pending" | "paused"; uptime90: number | null; days: { day: string; uptimePct: number | null }[] }[];
  incidents: { monitor: string; startedAt: string; endedAt: string | null }[] };

const LOOK = { up: ["Operational", "ok"], down: ["Down", "bad"], pending: ["Checking", "gold"], paused: ["Paused", ""] } as const;

function Days({ days }: { days: Status["monitors"][number]["days"] }) {
  const by = new Map(days.map((d) => [String(d.day).slice(0, 10), d.uptimePct]));
  const cells = Array.from({ length: 90 }, (_, i) => {
    const d = new Date(Date.now() - (89 - i) * 86400000).toISOString().slice(0, 10);
    return { d, v: by.has(d) ? by.get(d)! : null };
  });
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(90, 1fr)", gap: 2, height: 30 }} role="img" aria-label="Daily uptime for the last 90 days">
      {cells.map(({ d, v }) => <i key={d} title={`${d}: ${v === null ? "no data" : `${v}%`}`} style={{ borderRadius: 2, background: v === null ? "var(--border)" : v >= 99.5 ? "var(--ok)" : v >= 95 ? "var(--warn)" : "var(--bad)" }} />)}
    </div>
  );
}

export default function PublicStatus({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { data, error } = useApi<Status>(`/api/public/status-pages/${encodeURIComponent(slug)}`, 60000);
  if (error && !data) return <div className="wrap section"><h1 style={{ fontSize: 28 }}>Status page not found</h1><p className="muted">This status page doesn’t exist or isn’t published any more.</p></div>;
  if (!data) return <div className="wrap section"><p className="muted">Loading…</p></div>;
  const all = data.overall === "up";
  return (
    <div className="wrap section stack" style={{ gap: 20, maxWidth: 860 }}>
      <h1 style={{ fontSize: 32 }}>{data.title}</h1>
      <div className="card" style={{ display: "flex", gap: 12, alignItems: "center", borderColor: all ? "var(--ok)" : data.overall === "down" ? "var(--bad)" : undefined }}>
        <span style={{ fontSize: 24 }} aria-hidden="true">{all ? "✅" : data.overall === "down" ? "🔴" : "⏳"}</span>
        <b>{all ? "All systems operational" : data.overall === "down" ? "Some services are down" : "Checking services…"}</b>
      </div>
      <div className="stack" style={{ gap: 12 }}>
        {data.monitors.map((m) => {
          const [label, kind] = LOOK[m.status];
          return (
            <div key={m.name} className="card stack" style={{ gap: 8 }}>
              <div className="row between" style={{ gap: 8 }}><b>{m.name}</b><span className={`tag ${kind}`}>{label}</span></div>
              <Days days={m.days} />
              <div className="row between muted xs"><span>90 days ago</span><span>{m.uptime90 !== null ? `${m.uptime90}% uptime` : "No data yet"}</span><span>Today</span></div>
            </div>
          );
        })}
        {!data.monitors.length && <p className="muted">No services listed on this page yet.</p>}
      </div>
      <div className="card stack" style={{ gap: 6 }}>
        <h2 style={{ fontSize: 18, margin: 0 }}>Past incidents (30 days)</h2>
        {data.incidents.length ? <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{data.incidents.map((i) => (
          <li key={i.monitor + i.startedAt}><b>{i.monitor}</b> — {new Date(i.startedAt).toLocaleString("en-GB")}{i.endedAt ? `, resolved after ${Math.max(1, Math.round((new Date(i.endedAt).getTime() - new Date(i.startedAt).getTime()) / 60000))} min` : ", ongoing"}</li>))}</ul>
          : <p className="muted small" style={{ margin: 0 }}>No incidents in the last 30 days.</p>}
      </div>
      <p className="muted xs">Updated {new Date(data.updatedAt).toLocaleTimeString("en-GB")} · Monitoring by <Link href="/monitoring">Royalman Cloud</Link></p>
    </div>
  );
}
