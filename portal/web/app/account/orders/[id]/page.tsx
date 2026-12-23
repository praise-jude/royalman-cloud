"use client";
import { use, useEffect, useState } from "react";
import { api, date, ngn, useApi } from "@/lib/api";
import { Status } from "@/components/site";

export default function Order({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: o, error, reload } = useApi<any>(`/api/account/orders/${id}`, 8000);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wallet, setWallet] = useState<number | null>(null);
  const loadWallet = () => api<{ balance: number }>("GET", "/api/account/wallet").then((w) => setWallet(Number(w.balance))).catch(() => setWallet(null));
  useEffect(() => { void loadWallet(); }, []);
  // Coming from the cart after choosing "Pay from wallet".
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("paid") === "wallet") setNote("Paid from your wallet. Thank you!");
    if (q.get("paid") === "owner") setNote("Owner account: no payment needed. It is being set up now.");
    if (q.get("walletError")) setErr(`Your order is placed but not paid yet: ${q.get("walletError")}`);
  }, []);
  if (error) return <div className="banner warn">{error}</div>;
  if (!o) return <p className="muted">Loading…</p>;
  const topup = o.items.some((i: any) => i.kind === "wallet_topup");
  const canWallet = o.invoice?.status === "pending" && !topup && wallet !== null && wallet >= Number(o.invoice.amount_kobo);
  const payWallet = async () => {
    setErr(null); setBusy(true);
    try { await api("POST", `/api/account/invoices/${o.invoice.id}/pay-wallet`, {}); setNote("Paid from your wallet. Thank you!"); reload?.(); void loadWallet(); }
    catch (x: any) { setErr(x.message); }
    finally { setBusy(false); }
  };
  const pay = async () => { setErr(null); try { window.location.href = (await api("POST", `/api/account/invoices/${o.invoice.id}/pay`, {})).authorizationUrl; } catch (x: any) { setErr(x.message); } };
  return (
    <>
      <div className="row between"><h1 style={{ fontSize: 30 }}>Order <span className="mono">{o.number}</span></h1><Status s={o.status} /></div>
      <div className="muted small">Placed {date(o.created_at)}{o.paid_at && ` · paid ${date(o.paid_at)}`}</div>
      {o.invoice?.status === "pending" && <div className="banner row between"><span>This order isn't paid yet.{wallet !== null && !topup && !canWallet && wallet > 0 && <span className="muted small"> Your wallet has {ngn(wallet)} — not enough for this order.</span>}</span>
        <span className="row">
          {canWallet && <button className="btn sm" disabled={busy} onClick={payWallet}>{busy ? "Paying…" : `Pay from wallet (balance ${ngn(wallet!)})`}</button>}
          <button className="btn primary sm" disabled={busy} onClick={pay}>Pay {ngn(o.invoice.amount_kobo)}</button>
        </span></div>}
      {note && <div className="banner">{note}</div>}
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
