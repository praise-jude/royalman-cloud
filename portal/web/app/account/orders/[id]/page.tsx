"use client";
import { use, useState } from "react";
import { api, date, ngn, useApi } from "@/lib/api";
import { Status } from "@/components/site";

export default function Order({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: o, error } = useApi<any>(`/api/account/orders/${id}`, 8000);
  const [err, setErr] = useState<string | null>(null);
  if (error) return <div className="banner warn">{error}</div>;
  if (!o) return <p className="muted">Loading…</p>;
  const pay = async () => { setErr(null); try { window.location.href = (await api("POST", `/api/account/invoices/${o.invoice.id}/pay`, {})).authorizationUrl; } catch (x: any) { setErr(x.message); } };
  return (
    <>
      <div className="row between"><h1 style={{ fontSize: 30 }}>Order <span className="mono">{o.number}</span></h1><Status s={o.status} /></div>
      <div className="muted small">Placed {date(o.created_at)}{o.paid_at && ` · paid ${date(o.paid_at)}`}</div>
      {o.invoice?.status === "pending" && <div className="banner row between"><span>This order isn't paid yet.</span><button className="btn primary sm" onClick={pay}>Pay {ngn(o.invoice.amount_kobo)}</button></div>}
      {err && <div className="err">{err}</div>}
      <div className="card flush">
        {o.items.map((i: any) => (
          <div key={i.id} className="result">
            <span className="name">{i.description}{i.result?.error && <span className="err xs" style={{ display: "block", fontWeight: 400 }}>{i.result.error}</span>}{i.result?.note && <span className="muted xs" style={{ display: "block", fontWeight: 400 }}>{i.result.note}</span>}</span>
            <span className="price">{ngn(i.amount)}</span><Status s={o.status === "cancelled" ? "cancelled" : i.status === "pending" && o.status !== "pending_payment" ? "registration_pending" : i.status} />
          </div>
        ))}
        <div className="result" style={{ background: "var(--surface-2)" }}><span className="name">Total{Number(o.tax) > 0 && <span className="muted xs"> (incl. tax {ngn(o.tax)})</span>}</span><span className="price" style={{ fontSize: 18 }}>{ngn(o.total)}</span></div>
      </div>
      {o.invoice && <a className="btn sm" href={`/api/account/invoices/${o.invoice.id}/pdf`} style={{ alignSelf: "flex-start" }}>Download invoice (PDF)</a>}
    </>
  );
}
