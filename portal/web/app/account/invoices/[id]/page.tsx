"use client";
import Link from "next/link";
import { use, useState } from "react";
import { api, date, ngn, useApi } from "@/lib/api";
import { Status } from "@/components/site";

// Receipt once paid, invoice before: the page the receipt email links to. Print it, or download the same thing as a PDF.
export default function Receipt({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: d, error } = useApi<any>(`/api/account/invoices/${id}`);
  const [err, setErr] = useState<string | null>(null);
  if (error) return <div className="banner warn">{error}</div>;
  if (!d) return <p className="muted">Loading…</p>;
  const { invoice: inv, customer, items, seller } = d;
  const paid = inv.status === "paid";
  const pay = async () => { setErr(null); try { window.location.href = (await api("POST", `/api/account/invoices/${inv.id}/pay`, {})).authorizationUrl; } catch (x: any) { setErr(x.message); } };
  return (
    <>
      <div className="row between"><h1 style={{ fontSize: 30 }}>{paid ? "Receipt" : "Invoice"} <span className="mono">{inv.number}</span></h1><Status s={inv.status} /></div>
      <div className="muted small">Issued {date(inv.created_at)}{paid ? ` · paid ${date(inv.paid_at)}` : inv.due_at ? ` · due ${date(inv.due_at)}` : ""}{inv.order_number && ` · order ${inv.order_number}`}</div>
      {inv.status === "pending" && <div className="banner row between"><span>This invoice isn't paid yet.</span><button className="btn primary sm" onClick={pay}>Pay {ngn(inv.amount)}</button></div>}
      {err && <div className="err">{err}</div>}
      <div className="card">
        <div className="row between" style={{ alignItems: "flex-start", gap: 24, flexWrap: "wrap" }}>
          <div className="small"><b>{seller.name}</b><br />{seller.registration} · {seller.location}<br />{seller.web}</div>
          <div className="small"><span className="muted xs">BILLED TO</span><br /><b>{customer.name}</b>{customer.company && <><br />{customer.company}</>}<br />{customer.email}</div>
        </div>
      </div>
      <div className="card flush">
        {items.map((i: any, n: number) => (
          <div key={n} className="result"><span className="name">{i.description}</span><span className="price">{ngn(i.amount)}</span></div>
        ))}
        {inv.tax > 0 && <div className="result"><span className="name muted">Tax</span><span className="price">{ngn(inv.tax)}</span></div>}
        <div className="result" style={{ background: "var(--surface-2)" }}><span className="name">{paid ? "Total paid" : "Total due"}</span><span className="price" style={{ fontSize: 18 }}>{ngn(inv.amount)}</span></div>
      </div>
      <div className="muted xs">Payment reference <span className="mono">{inv.reference}</span>{paid && " · paid via Korapay"}</div>
      <div className="row">
        <button className="btn sm" onClick={() => window.print()}>Print</button>
        <a className="btn sm" href={`/api/account/invoices/${inv.id}/pdf`}>Download PDF</a>
        {inv.order_id && <Link className="btn sm ghost" href={`/account/orders/${inv.order_id}`}>Order</Link>}
      </div>
    </>
  );
}
