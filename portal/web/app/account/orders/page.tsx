"use client";
import Link from "next/link";
import { date, ngn, useApi } from "@/lib/api";
import { Status } from "@/components/site";

export default function Orders() {
  const { data, error } = useApi<any[]>("/api/account/orders");
  return (
    <>
      <h1 style={{ fontSize: 30 }}>Orders</h1>
      {error && <div className="banner warn">{error}</div>}
      <div className="card flush tscroll">
        <table className="t">
          <thead><tr><th>Order</th><th>Date</th><th>Total</th><th>Payment</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {data?.length === 0 && <tr><td colSpan={6} className="muted">No orders yet.</td></tr>}
            {data?.map((o) => <tr key={o.id}><td className="mono">{o.number}</td><td className="small">{date(o.created_at)}</td><td className="price">{ngn(o.total)}</td><td><Status s={o.invoice_status ?? "pending"} /></td><td><Status s={o.status} /></td><td><Link href={`/account/orders/${o.id}`} className="btn sm">View</Link></td></tr>)}
          </tbody>
        </table>
      </div>
    </>
  );
}
