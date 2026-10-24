"use client";
import { use, useState } from "react";
import { api, useApi } from "@/lib/api";
import { Status } from "@/components/site";

export default function Ticket({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: t, error, reload } = useApi<any>(`/api/account/tickets/${id}`, 20000);
  const [body, setBody] = useState("");
  const [err, setErr] = useState<string | null>(null);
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
