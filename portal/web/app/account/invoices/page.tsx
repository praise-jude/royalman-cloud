"use client";
import Link from "next/link";
import { useState } from "react";
import { api, date, ngn, useApi } from "@/lib/api";
import { Status } from "@/components/site";

export default function Invoices() {
  const { data, error } = useApi<any[]>("/api/account/invoices");
  const [err, setErr] = useState<string | null>(null);
  const pay = async (id: string) => { setErr(null); try { window.location.href = (await api("POST", `/api/account/invoices/${id}/pay`, {})).authorizationUrl; } catch (x: any) { setErr(x.message); } };
  return (
    <>
      <h1 style={{ fontSize: 30 }}>Invoices</h1>
      {(error || err) && <div className="banner warn">{error || err}</div>}
      <div className="card flush tscroll">
        <table className="t">
          <thead><tr><th>Invoice</th><th>Date</th><th>Amount</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {data?.length === 0 && <tr><td colSpan={5} className="muted">No invoices yet.</td></tr>}
            {data?.map((i) => (
              <tr key={i.id}>
                <td className="mono"><Link href={`/account/invoices/${i.id}`}>{i.number}</Link></td><td className="small">{date(i.created_at)}</td><td className="price">{ngn(i.amount_kobo)}</td><td><Status s={i.status} /></td>
                <td className="row" style={{ justifyContent: "flex-end" }}>
                  {i.status === "pending" && <button className="btn sm primary" onClick={() => pay(i.id)}>Pay</button>}
                  <a className="btn sm" href={`/api/account/invoices/${i.id}/pdf`}>PDF</a>
                  <Link className="btn sm ghost" href={`/account/orders/${i.order_id}`}>Order</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted xs">Payments are processed by Korapay. We never see or store your card details.</p>
    </>
  );
}
