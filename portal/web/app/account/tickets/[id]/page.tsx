"use client";
import { use, useState } from "react";
import Link from "next/link";
import { api, ngn, useApi } from "@/lib/api";
import { Status } from "@/components/site";

export default function Ticket({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: t, error, reload } = useApi<any>(`/api/account/tickets/${id}`, 20000);
  const [body, setBody] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const answer = async (q: any, accept: boolean) => {
    if (!confirm(accept ? `Accept "${q.title}" and pay ${ngn(q.total)} from your wallet?` : `Decline the quotation "${q.title}"?`)) return;
    setBusy(true); setErr(null);
    try { await api("POST", `/api/account/quotes/${q.id}`, { accept }); reload(); } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  if (error) return <div className="banner warn">{error}</div>;
  if (!t) return <p className="muted">Loading…</p>;
  return (
    <>
      <div className="row between"><h1 style={{ fontSize: 26 }}>{t.subject}</h1><Status s={t.status} /></div>
      <div className="muted small mono">{t.number}</div>
      {t.messages.map((m: any, i: number) => (
        <div key={i} className="card" style={m.author_kind === "staff" ? { borderColor: "var(--gold-strong)" } : undefined}>
          <div className="row between xs muted"><b>{m.author_kind === "staff" ? `${m.author_name} · Royalman support` : m.author_name}</b><span>{new Date(m.created_at).toLocaleString()}</span></div>
          <p style={{ whiteSpace: "pre-wrap", marginTop: 8 }}>{m.body}</p>
        </div>
      ))}
      {t.quotes?.map((q: any) => (
        <div key={q.id} className="card stack" style={{ gap: 6, borderColor: q.status === "sent" ? "var(--gold-strong)" : undefined }}>
          <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}><b>Quotation: {q.title}</b><span className={`tag${["paid", "in_progress", "completed"].includes(q.status) ? " ok" : ""}`}>{q.label}</span></div>
          {q.items.map((i: any, n: number) => <div key={n} className="row between small"><span>{i.label}</span><span>{ngn(i.amount)}</span></div>)}
          <div className="row between"><b>Total</b><b>{ngn(q.total)}</b></div>
          {q.note && <p className="small soft" style={{ margin: 0, whiteSpace: "pre-wrap" }}>{q.note}</p>}
          {q.status === "sent" && <>
            <span className="xs muted">Valid until {new Date(q.validUntil).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}. Paid from your wallet: <Link href="/account/wallet">top up first</Link> if it&apos;s short.</span>
            <div className="row" style={{ gap: 6 }}><button className="btn primary sm" disabled={busy} onClick={() => answer(q, true)}>Accept and pay {ngn(q.total)}</button><button className="btn sm ghost" disabled={busy} onClick={() => answer(q, false)}>Decline</button></div>
          </>}
        </div>
      ))}
      {t.status !== "closed" && (
        <form className="card stack" onSubmit={async (e) => { e.preventDefault(); setErr(null); try { await api("POST", `/api/account/tickets/${id}/messages`, { body }); setBody(""); reload(); } catch (x: any) { setErr(x.message); } }}>
          <label className="field">Reply<textarea className="input" required value={body} onChange={(e) => setBody(e.target.value)} /></label>
          {err && <div className="err">{err}</div>}
          <div><button className="btn primary">Send reply</button></div>
        </form>
      )}
    </>
  );
}
