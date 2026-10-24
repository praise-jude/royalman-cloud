"use client";
import Link from "next/link";
import { date, useApi } from "@/lib/api";
import { Status } from "@/components/site";

export default function Services() {
  const { data, error } = useApi<any[]>("/api/account/services");
  return (
    <>
      <div className="row between"><h1 style={{ fontSize: 30 }}>Hosting</h1><Link href="/hosting" className="btn sm">View plans</Link></div>
      {error && <div className="banner warn">{error}</div>}
      <div className="card flush tscroll">
        <table className="t">
          <thead><tr><th>Plan</th><th>Domain</th><th>Status</th><th>Billing</th><th>Since</th></tr></thead>
          <tbody>
            {data?.length === 0 && <tr><td colSpan={5} className="muted">No hosting yet.</td></tr>}
            {data?.map((s) => <tr key={s.id}><td><b>{s.plan}</b><div className="muted xs">{s.sites} site(s) · {s.storage_gb} GB</div></td><td className="small">{s.domain_name ?? "—"}</td><td><Status s={s.status} /></td><td className="small">{s.billing_cycle}</td><td className="small">{date(s.created_at)}</td></tr>)}
          </tbody>
        </table>
      </div>
      <p className="muted xs">“Pending provisioning” means we've been paid and are setting up your space. It becomes Active only after your site passes a health check.</p>
    </>
  );
}
