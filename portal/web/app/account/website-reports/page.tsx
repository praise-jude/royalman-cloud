"use client";
import Link from "next/link";
import { date, useApi } from "@/lib/api";
import { Status } from "@/components/site";

type Plan = { id: string; package_id: string; name: string; domain_name: string | null; status: string; renews_at: string | null; created_at: string };
type Report = { id: string; kind: "audit" | "competitor" | "care"; domain: string; status: string; score: number | null; error: string | null; created_at: string };
type Backup = { id: string; domain: string; status: string; size: number | null; error: string | null; created_at: string };
type Site = { domain: string; connected: boolean; lastSeenAt: string | null; plugin: string | null; lastAttempt: { ok: boolean | null; detail: string | null; at: string; waiting: boolean } | null };

const KIND = { audit: "In-depth audit", competitor: "Competitor report", care: "Website Care weekly check" };
const colour = (n: number) => (n >= 80 ? "var(--ok)" : n >= 50 ? "var(--warn)" : "var(--bad)");
const size = (b: number | null) => (b == null ? "—" : b > 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1024 ** 2))} MB`);

// Account → Website reports & backups: audits, competitor reports, Website Care checks and off-site backups.
export default function WebsiteReports() {
  const { data, error } = useApi<{ plans: Plan[]; reports: Report[]; backups: Backup[]; sites: Site[] }>("/api/account/website-reports", 30_000);
  const old = (s: Site) => s.plugin && s.plugin.localeCompare("1.2.0", undefined, { numeric: true }) < 0;
  return (
    <>
      <div className="row between"><h1 style={{ fontSize: 30 }}>Website reports &amp; backups</h1><Link href="/website-report" className="btn sm">Free Website Report</Link></div>
      {error && <div className="banner warn">{error}</div>}
      {data && data.plans.length === 0 && data.reports.length === 0 && (
        <div className="card stack" style={{ gap: 10 }}>
          <b>Nothing here yet</b>
          <span className="soft small">Order an in-depth audit or a competitor report (₦5,000 each, ready within the hour), or let us look after your website every month with Website Care and off-site backups.</span>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <Link className="btn primary" href="/services#website-audit">In-depth audit</Link>
            <Link className="btn" href="/services#competitor-report">Competitor report</Link>
            <Link className="btn" href="/services#website-care">Website Care</Link>
            <Link className="btn" href="/services#offsite-backup">Off-site backups</Link>
          </div>
        </div>
      )}

      {!!data?.plans.length && (
        <div className="card flush tscroll">
          <table className="t">
            <thead><tr><th>Service</th><th>Website</th><th>Status</th><th>Ordered</th></tr></thead>
            <tbody>{data.plans.map((p) => (
              <tr key={p.id}><td><b>{p.name}</b>{p.renews_at && <div className="muted xs">Renews {date(p.renews_at)}</div>}</td><td className="small">{p.domain_name ?? "—"}</td><td><Status s={p.status} /></td><td className="small">{date(p.created_at)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}

      {!!data?.reports.length && <>
        <h2 style={{ fontSize: 22 }}>Reports</h2>
        <div className="card flush tscroll">
          <table className="t">
            <thead><tr><th>Report</th><th>Website</th><th>Score</th><th>Date</th><th></th></tr></thead>
            <tbody>{data.reports.map((r) => (
              <tr key={r.id}>
                <td><b>{KIND[r.kind]}</b>{r.status === "failed" && <div className="muted xs">Couldn&apos;t finish: {r.error}</div>}</td>
                <td className="small">{r.domain}</td>
                <td>{r.status === "running" ? <span className="muted small">Checking…</span> : r.score != null ? <b style={{ color: colour(r.score) }}>{r.score}/100</b> : "—"}</td>
                <td className="small">{date(r.created_at)}</td>
                <td>{r.status === "done" && <Link className="btn sm ghost" href={`/account/website-reports/${r.id}`}>Open</Link>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </>}

      {!!data?.sites.length && <>
        <h2 style={{ fontSize: 22 }}>Backups</h2>
        {data.sites.map((s) => (
          <div key={s.domain} className="card stack" style={{ gap: 6 }}>
            <div className="row between"><b>{s.domain}</b>{s.connected ? <span className="tag ok">Connected</span> : <span className="tag warn">Not connected yet</span>}</div>
            {!s.connected && <span className="soft small">Our team will connect your website with the Royalman Care WordPress plugin and contact you on WhatsApp. Not WordPress? We set the backup up by hand.</span>}
            {old(s) && <span className="small" style={{ color: "var(--warn)" }}>Your website has Royalman Care {s.plugin}. Backups need version 1.2 or newer: our team will update it, or download it from your Royalman contact.</span>}
            {s.lastAttempt && (s.lastAttempt.waiting ? <span className="soft small">Next copy is being made (the plugin checks in every few minutes).</span>
              : s.lastAttempt.ok === false ? <span className="small" style={{ color: "var(--bad)" }}>Last copy failed: {s.lastAttempt.detail}</span>
              : <span className="soft small">Last copy made {date(s.lastAttempt.at)}.</span>)}
          </div>
        ))}
        {data.backups.length > 0 ? (
          <div className="card flush tscroll">
            <table className="t">
              <thead><tr><th>Website</th><th>Made</th><th>Size</th><th>Status</th><th></th></tr></thead>
              <tbody>{data.backups.map((b) => (
                <tr key={b.id}>
                  <td className="small">{b.domain}</td>
                  <td className="small">{new Date(b.created_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                  <td className="small">{size(b.size)}</td>
                  <td>{b.status === "done" ? <span className="tag ok">Saved</span> : b.status === "fetching" ? <span className="tag">Copying…</span> : <span className="tag bad" title={b.error ?? ""}>Failed</span>}{b.status === "failed" && b.error && <div className="muted xs">{b.error}</div>}</td>
                  <td>{b.status === "done" && <a className="btn sm ghost" href={`/api/account/offsite-backups/${b.id}/download`}>Download</a>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="muted small">No copies yet.</p>}
        <p className="muted xs">Each copy holds your website&apos;s files and database (not wp-config.php, which holds passwords). The newest 14 are kept. Need a copy put back? Open a support ticket and we restore it for you.</p>
      </>}
    </>
  );
}
