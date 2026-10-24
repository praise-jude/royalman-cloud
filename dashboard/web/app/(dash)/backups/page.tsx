"use client";
import { useApi } from "@/lib/api";
import { C, Card, Loading } from "@/components/ui";

const when = (iso: string) => {
  const d = new Date(iso), today = new Date();
  const y = new Date(today); y.setDate(today.getDate() - 1);
  const t = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return `Today ${t}`;
  if (d.toDateString() === y.toDateString()) return `Yesterday ${t}`;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) + " " + t;
};

export default function Backups() {
  const { data, error } = useApi<any>("/api/backups", { interval: 60000 });
  if (!data) return <Loading error={error} />;
  return (
    <div className="screen" style={{ gap: 14 }}>
      <div className="grid g220">
        {data.policies.map((p: any) => (
          <div key={p.label} className="card">
            <div className="label">{p.label}</div>
            <div style={{ fontSize: 18, fontWeight: 700, letterSpacing: "-.02em", margin: "8px 0 4px", color: /FAILED|never/.test(p.value) ? C.warn : undefined }}>{p.value}</div>
            <div className="small" style={{ color: "rgba(236,237,239,.5)", lineHeight: 1.45 }}>{p.note}</div>
          </div>
        ))}
      </div>
      <Card flush title="Recent runs">
        {data.runs.length === 0 && <div className="empty">No backup runs reported yet. scripts/backup.sh reports each run to the dashboard.</div>}
        {data.runs.map((r: any, i: number) => (
          <div key={i} className="trow collapse" style={{ gridTemplateColumns: "minmax(130px,1.4fr) minmax(0,1fr) 72px 90px 96px" }}>
            <span style={{ fontWeight: 600 }}>{r.what}</span>
            <span style={{ color: "rgba(236,237,239,.6)", fontSize: 12 }}>{r.dest}</span>
            <span className="mono small">{r.size ?? "—"}</span>
            <span className="small" style={{ fontWeight: 600, color: !r.ok ? C.bad : /retr/i.test(r.status) ? C.warn : C.ok }}>{r.status}</span>
            <span className="note" style={{ marginTop: 0 }}>{when(r.at)}</span>
          </div>
        ))}
      </Card>
    </div>
  );
}
