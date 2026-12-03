"use client";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { api, ngn } from "@/lib/api";

type Link = { title: string; description: string | null; amount: number | null; seller: string; open: boolean; maxPayment: number };

// A seller's payment link (royalmancloud.com/pay/<slug>): the buyer enters their details and pays by card or bank
// transfer on Korapay's secure page. The money goes to the seller's Royalman wallet.
export default function PayPage() {
  const { slug } = useParams<{ slug: string }>();
  const [l, setL] = useState<Link | null | undefined>(undefined);
  const [f, setF] = useState({ name: "", email: "", phone: "", note: "", amount: "" });
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  useEffect(() => { api<Link>("GET", `/api/public/pay/${encodeURIComponent(slug)}`).then(setL).catch(() => setL(null)); }, [slug]);
  if (l === undefined) return <div className="wrap section"><div className="card muted">Loading…</div></div>;
  if (l === null) return <div className="wrap section"><div className="card stack"><h1 style={{ fontSize: 24 }}>Payment link not found</h1><span className="soft">Check the link with the person who sent it.</span></div></div>;
  const pay = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try {
      const r = await api<{ checkoutUrl: string }>("POST", `/api/public/pay/${encodeURIComponent(slug)}`, {
        name: f.name, email: f.email, phone: f.phone || undefined, note: f.note || undefined, ...(l.amount == null ? { amountNaira: Number(f.amount) } : {}) });
      window.location.href = r.checkoutUrl;
    } catch (x: any) { setErr(x.message); setBusy(false); }
  };
  return (
    <div className="wrap section" style={{ maxWidth: 560 }}>
      <form className="card stack" style={{ gap: 12 }} onSubmit={pay}>
        <span className="small muted">Payment to <b>{l.seller}</b></span>
        <h1 style={{ fontSize: 26, margin: 0 }}>{l.title}</h1>
        {l.description && <p className="soft" style={{ margin: 0, whiteSpace: "pre-wrap" }}>{l.description}</p>}
        {l.amount != null ? <div className="price" style={{ fontSize: 32 }}>{ngn(l.amount)}</div>
          : <label className="field">Amount (₦)<input className="input" inputMode="numeric" required value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/\D/g, "") })} placeholder="e.g. 15000" /></label>}
        {!l.open ? <div className="banner">This payment link isn&apos;t taking payments right now.</div> : <>
          <label className="field">Your name<input className="input" required minLength={2} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="field">Your email (for the receipt)<input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
          <label className="field">Phone (optional)<input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} maxLength={30} /></label>
          <label className="field">Note to {l.seller.split(" ")[0]} (optional)<input className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} maxLength={300} placeholder="e.g. order number, delivery address" /></label>
          {err && <div className="banner">{err}</div>}
          <button className="btn primary" disabled={busy}>{busy ? "Opening secure payment…" : `Pay ${l.amount != null ? ngn(l.amount) : f.amount ? ngn(Number(f.amount) * 100) : ""}`}</button>
          <span className="xs muted">Card, bank transfer or USSD on Korapay&apos;s secure page. Royalman Cloud processes this payment for {l.seller}; your card details are never seen by the seller.</span>
        </>}
      </form>
    </div>
  );
}
