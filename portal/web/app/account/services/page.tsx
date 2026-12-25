"use client";
import Link from "next/link";
import { date, daysUntil, ngn, useApi } from "@/lib/api";
import { cart } from "@/lib/cart";
import { Status, useToast } from "@/components/site";

type Req = { id: string; package_id: string; name: string; billing: "once" | "monthly" | "yearly"; price: number; renewable: boolean; domain_name: string | null; status: string; customer_note: string | null; renews_at: string | null; created_at: string; completed_at: string | null };

export default function Services() {
  const { data: reqs, error: reqErr } = useApi<Req[]>("/api/account/service-requests");
  const { data, error } = useApi<any[]>("/api/account/services");
  const toast = useToast();
  const renew = (r: Req) => { cart.add({ kind: "service", packageId: r.package_id, renewOf: r.id, label: `Renew ${r.name}${r.domain_name ? ` · ${r.domain_name}` : ""}` }); toast("Renewal added to cart"); };
  return (
    <>
      <div className="row between"><h1 style={{ fontSize: 30 }}>Services</h1><Link href="/services" className="btn sm">Browse services</Link></div>
      {(reqErr || error) && <div className="banner warn">{reqErr || error}</div>}
      {reqs?.some((r) => ["website-audit", "competitor-report", "website-care", "offsite-backup"].includes(r.package_id)) && (
        <div className="banner">Your audits, competitor reports, Website Care checks and backups are in <Link href="/account/website-reports">Website reports &amp; backups</Link>.</div>
      )}
      <div className="card flush tscroll">
        <table className="t">
          <thead><tr><th>Service</th><th>Status</th><th>Message from our team</th><th>Ordered</th></tr></thead>
          <tbody>
            {reqs?.length === 0 && <tr><td colSpan={4} className="muted">No services yet. <Link href="/services">Get business email, a website or a Google Maps listing</Link>.</td></tr>}
            {reqs?.map((r) => {
              const left = daysUntil(r.renews_at);
              return (
                <tr key={r.id}>
                  <td><b>{r.name}</b><div className="muted xs">{r.domain_name ?? ""}</div>
                    {r.billing !== "once" && r.renews_at && <div className="muted xs">Renews {date(r.renews_at)}{left !== null && left <= (r.billing === "monthly" ? 7 : 30) && r.renewable && <> · <button className="btn sm ghost" style={{ height: 26, padding: "0 8px" }} onClick={() => renew(r)}>Renew {ngn(r.price)}</button></>}</div>}
                  </td>
                  <td><Status s={r.status} /></td>
                  <td className="small" style={{ whiteSpace: "pre-wrap", maxWidth: 360 }}>{r.customer_note ?? <span className="muted">—</span>}</td>
                  <td className="small">{date(r.created_at)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted xs">“New” means we've received your order and will contact you on WhatsApp. “We need you” means we're waiting for something from you, such as a logo or photos. Questions? Use the Help chat.</p>

      {!!data?.length && <>
        <h2 style={{ fontSize: 22 }}>Hosting</h2>
        <div className="card flush tscroll">
          <table className="t">
            <thead><tr><th>Plan</th><th>Domain</th><th>Status</th><th>Billing</th><th>Since</th></tr></thead>
            <tbody>
              {data.map((s) => <tr key={s.id}><td><b>{s.plan}</b><div className="muted xs">{s.sites} site(s) · {s.storage_gb} GB</div></td><td className="small">{s.domain_name ?? "—"}</td><td><Status s={s.status} /></td><td className="small">{s.billing_cycle}</td><td className="small">{date(s.created_at)}</td></tr>)}
            </tbody>
          </table>
        </div>
        <p className="muted xs">“Pending provisioning” means we've been paid and are setting up your space. It becomes Active only after your site passes a health check.</p>
      </>}
    </>
  );
}
