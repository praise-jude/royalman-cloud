"use client";
import Link from "next/link";
import { date, daysUntil, ngn, useApi } from "@/lib/api";
import { Status } from "@/components/site";

export default function Overview() {
  const { data: me } = useApi<any>("/api/account/me");
  const { data, error } = useApi<any>("/api/account/overview");
  if (error) return <div className="banner warn">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <>
      <h1 style={{ fontSize: 30 }}>Welcome{me ? `, ${me.customer.name.split(" ")[0]}` : ""}</h1>
      {!data.emailVerified && <div className="banner warn">Please confirm your email address — check your inbox for the link.</div>}
      {data.unpaid > 0 && <div className="banner">You have {data.unpaid} unpaid invoice{data.unpaid > 1 ? "s" : ""}. <Link href="/account/invoices">Pay now</Link></div>}
      <div className="grid g4">
        {[["Active domains", data.domains, "/account/domains"], ["Hosting services", data.hosting, "/account/services"], ["Unpaid invoices", data.unpaid, "/account/invoices"], ["Open tickets", data.tickets, "/account/tickets"]].map(([l, v, h]) => (
          <Link key={l} href={h} className="card" style={{ color: "var(--text)", textDecoration: "none" }}><div className="muted xs">{l}</div><div className="stat">{v}</div></Link>
        ))}
      </div>
      <div className="grid g3">
        <div className="card stack" style={{ gridColumn: "span 2" }}>
          <div className="row between"><h3>Recent orders</h3><Link href="/account/orders" className="small">All orders</Link></div>
          {data.recentOrders.length === 0 ? <p className="muted small">No orders yet. <Link href="/domains">Find a domain</Link></p> : data.recentOrders.map((o: any) => (
            <Link key={o.id} href={`/account/orders/${o.id}`} className="row between" style={{ color: "var(--text)", padding: "8px 0", borderTop: "1px solid var(--border)", textDecoration: "none" }}>
              <span className="mono small">{o.number}</span><span className="muted small">{date(o.created_at)}</span><span className="price small">{ngn(o.total)}</span><Status s={o.status} />
            </Link>
          ))}
        </div>
        <a className="card stack" href="https://vidora.royalmancloud.com" target="_blank" rel="noreferrer" style={{ color: "var(--text)", textDecoration: "none" }}>
          <h3>Vidora AI video</h3>
          <p className="muted small" style={{ margin: 0 }}>Make video adverts from a prompt, with voice-over and music. Credits from ₦3,000.</p>
          <span className="small" style={{ color: "var(--gold, inherit)", fontWeight: 600 }}>Open Vidora →</span>
        </a>
        <div className="card stack">
          <h3>Coming up for renewal</h3>
          {data.renewals.length === 0 ? <p className="muted small">Nothing in the next 60 days.</p> : data.renewals.map((r: any) => (
            <Link key={r.name} href={`/account/domains/${r.name}`} className="row between" style={{ color: "var(--text)", textDecoration: "none" }}>
              <span className="small" style={{ fontWeight: 600 }}>{r.name}</span><span className="xs" style={{ color: (daysUntil(r.expires_at) ?? 99) < 8 ? "var(--bad)" : "var(--warn)" }}>{(daysUntil(r.expires_at) ?? 0) > 0 ? `in ${daysUntil(r.expires_at)} days` : "expired"}</span>
            </Link>
          ))}
        </div>
      </div>
    </>
  );
}
