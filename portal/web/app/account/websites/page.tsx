"use client";
import Link from "next/link";
import { useApi } from "@/lib/api";

type Site = { host: string; sources: string[]; attention: string[];
  hosting: { status: string; temporary: boolean; sslReady: boolean } | null; builder: { id: string; status: string; ownDomain: string | null } | null;
  uptime: { status: string; pct30: number | null; outages30: number; responseMs: number | null } | null;
  doctor: { id: string; status: string; health: number | null; openIssues: number | null } | null;
  audit: { id: string; score: number | null; at: string } | null; report: { id: string; score: number | null; at: string } | null };

const SOURCE: Record<string, [string, string]> = { hosting: ["Hosting", "/account/hosting"], builder: ["Website builder", "/account/sites"], monitoring: ["Monitoring", "/account/monitoring"], doctor: ["Website Doctor", "/account/doctor"] };
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

// Account → All my websites: each website's health, uptime and reports in one place (read from the other services).
export default function MyWebsites() {
  const { data, error } = useApi<{ sites: Site[] }>("/api/account/my-websites", 60000);
  if (error && !data) return <div className="banner warn">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 30 }}>All my websites</h1>
        <p className="soft small">Every website on your account — hosted with us, built with the website builder, monitored or looked after by the Website Doctor — with its uptime, health and latest report. Anything that needs a look comes first.</p>
      </div>
      {data.sites.length === 0 ? (
        <div className="card stack" style={{ gap: 8 }}>
          <b>No websites yet</b>
          <span className="small soft">Build a free website, host one, or add yours to Monitoring or the Website Doctor and it shows here.</span>
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            <Link className="btn sm primary" href="/account/sites">Build a website</Link><Link className="btn sm" href="/account/monitoring">Monitor a website</Link><Link className="btn sm ghost" href="/website-report">Free Website Report</Link>
          </div>
        </div>
      ) : data.sites.map((s) => {
        const score = s.audit?.score ?? s.report?.score ?? null;
        const down = s.uptime?.status === "down" || s.doctor?.status === "offline";
        return (
          <div key={s.host} className="card stack" style={{ gap: 8, borderColor: s.attention.length ? "#f79009" : undefined }}>
            <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
              <a href={`https://${s.host}`} target="_blank" rel="noreferrer" style={{ fontWeight: 700, fontSize: 18 }}>{s.host}</a>
              <span className={`tag${!down && !s.attention.length ? " ok" : ""}`}>{down ? "Down" : s.attention.length ? "Needs a look" : "All good"}</span>
            </div>
            {s.attention.length > 0 && <span className="small" style={{ color: "#b54708" }}>{s.attention.join(" · ")}</span>}
            <div className="row" style={{ gap: 18, flexWrap: "wrap" }}>
              <div className="stack" style={{ gap: 0 }}><span style={{ fontSize: 20, fontWeight: 700 }}>{s.uptime?.pct30 != null ? `${s.uptime.pct30}%` : "—"}</span><span className="muted xs">Uptime, 30 days{s.uptime ? ` · ${s.uptime.outages30} outage${s.uptime.outages30 === 1 ? "" : "s"}` : ""}</span></div>
              <div className="stack" style={{ gap: 0 }}><span style={{ fontSize: 20, fontWeight: 700 }}>{s.doctor?.health ?? "—"}</span><span className="muted xs">Doctor health{s.doctor?.openIssues ? ` · ${s.doctor.openIssues} open` : ""}</span></div>
              <div className="stack" style={{ gap: 0 }}><span style={{ fontSize: 20, fontWeight: 700 }}>{score ?? "—"}</span><span className="muted xs">Website score{s.audit ? ` · audit ${day(s.audit.at)}` : s.report ? ` · report ${day(s.report.at)}` : ""}</span></div>
              <div className="stack" style={{ gap: 0 }}><span style={{ fontSize: 20, fontWeight: 700 }}>{s.uptime?.responseMs != null ? `${(s.uptime.responseMs / 1000).toFixed(2)} s` : "—"}</span><span className="muted xs">Response time</span></div>
            </div>
            <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
              {s.sources.map((k) => <Link key={k} className="btn sm ghost" href={SOURCE[k]?.[1] ?? "/account"}>{SOURCE[k]?.[0] ?? k}</Link>)}
              {s.audit && <Link className="btn sm ghost" href={`/account/website-reports/${s.audit.id}`}>Latest audit</Link>}
              <Link className="btn sm ghost" href={s.report ? `/website-report?id=${s.report.id}` : `/website-report?domain=${encodeURIComponent(s.host)}`}>{s.report ? "Website Report" : "Run a free Website Report"}</Link>
              {!s.uptime && <Link className="btn sm ghost" href="/account/monitoring">Add uptime monitoring</Link>}
            </div>
          </div>
        );
      })}
    </>
  );
}
