"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, date, useApi } from "@/lib/api";
import { Status } from "@/components/site";

export default function Tickets() {
  const { data, error } = useApi<any[]>("/api/account/tickets");
  const router = useRouter();
  const [f, setF] = useState({ subject: "", body: "", priority: "normal" });
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    try { const t = await api("POST", "/api/account/tickets", f); router.push(`/account/tickets/${t.id}`); } catch (x: any) { setErr(x.message); }
  };
  return (
    <>
      <div className="row between"><h1 style={{ fontSize: 30 }}>Support</h1><button className="btn primary sm" onClick={() => setOpen(!open)}>New ticket</button></div>
      {open && (
        <form className="card stack" onSubmit={submit}>
          <label className="field">Subject<input className="input" required minLength={4} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></label>
          <label className="field">How can we help?<textarea className="input" required minLength={10} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></label>
          <label className="field">Priority<select className="input" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High — something is down</option></select></label>
          {err && <div className="err">{err}</div>}
          <div><button className="btn primary">Send</button></div>
        </form>
      )}
      {error && <div className="banner warn">{error}</div>}
      <div className="card flush tscroll">
        <table className="t">
          <thead><tr><th>Ticket</th><th>Subject</th><th>Status</th><th>Updated</th></tr></thead>
          <tbody>
            {data?.length === 0 && <tr><td colSpan={4} className="muted">No tickets yet.</td></tr>}
            {data?.map((t) => <tr key={t.id}><td className="mono"><Link href={`/account/tickets/${t.id}`}>{t.number}</Link></td><td>{t.subject}</td><td><Status s={t.status} /></td><td className="small">{date(t.updated_at)}</td></tr>)}
          </tbody>
        </table>
      </div>
    </>
  );
}
