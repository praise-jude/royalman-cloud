"use client";
import Link from "next/link";
import { date, daysUntil, useApi } from "@/lib/api";
import { Status } from "@/components/site";

export default function Domains() {
  const { data, error } = useApi<any[]>("/api/account/domains", 15000);
  return (
    <>
      <div className="row between"><h1 style={{ fontSize: 30 }}>Domains</h1><Link href="/domains" className="btn primary sm">Register a domain</Link></div>
      {error && <div className="banner warn">{error}</div>}
      <div className="card flush tscroll">
        <table className="t">
          <thead><tr><th>Domain</th><th>Status</th><th>Expires</th><th>Lock</th><th></th></tr></thead>
          <tbody>
            {data?.length === 0 && <tr><td colSpan={5} className="muted">No domains yet.</td></tr>}
            {data?.map((d) => (
              <tr key={d.id}>
                <td><b>{d.name}</b></td>
                <td><Status s={d.status} /></td>
                <td className="small">{date(d.expires_at)}{d.expires_at && (daysUntil(d.expires_at) ?? 999) <= 30 && <div className="xs" style={{ color: "var(--warn)" }}>{daysUntil(d.expires_at)! > 0 ? `${daysUntil(d.expires_at)} days left` : "expired"}</div>}</td>
                <td className="small">{d.status === "active" || d.status === "renewal_due" ? (d.locked ? "🔒 Locked" : "Unlocked") : "—"}</td>
                <td><Link href={`/account/domains/${d.name}`} className="btn sm">Manage</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted xs">“Registration pending” means we've been paid and are waiting for the registrar to confirm. It changes to Active only after the registrar confirms.</p>
    </>
  );
}
