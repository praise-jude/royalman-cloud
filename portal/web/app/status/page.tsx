"use client";
import { useApi } from "@/lib/api";

const S: Record<string, [string, string]> = { operational: ["Operational", "ok"], degraded: ["Degraded", "warn"], outage: ["Outage", "bad"], unavailable: ["Not available yet", ""] };

export default function Status() {
  const { data, error } = useApi<any>("/api/public/status", 30000);
  const all = data?.components.every((c: any) => c.status === "operational");
  return (
    <div className="wrap section stack" style={{ maxWidth: 760 }}>
      <h1 style={{ fontSize: 36 }}>Service status</h1>
      {error && <div className="banner warn">Couldn't load status: {error}</div>}
      {data && <div className={`banner ${all ? "" : "warn"}`}>{all ? "All systems operational." : "Some services are degraded or not yet available."}</div>}
      {data?.notice && <div className="banner">{String(data.notice)}</div>}
      <div className="card flush">
        {data?.components.map((c: any) => {
          const [label, kind] = S[c.status] ?? [c.status, ""];
          return <div key={c.name} className="result"><span className="name" style={{ fontSize: 15 }}>{c.name}</span><span className={`tag ${kind}`}>{label}</span></div>;
        })}
      </div>
      {data && <p className="muted xs">Updated {new Date(data.updatedAt).toLocaleTimeString()} · refreshes every 30 seconds</p>}
    </div>
  );
}
