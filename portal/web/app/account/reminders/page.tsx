"use client";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { useToast } from "@/components/site";

type Item = { id: string; kind: string; title: string; due: string; repeat: string; notes: string; daysLeft: number };
type Data = { kinds: Record<string, string>; email: string; reminders: Item[]; domains: { name: string; due: string; daysLeft: number }[] };

const REPEAT: Record<string, string> = { none: "Once", monthly: "Every month", quarterly: "Every 3 months", yearly: "Every year" };
const HINT: Record<string, string> = {
  cac: "Business names file their annual return by 30 June each year (not in the year you registered). Companies file within 42 days after their annual general meeting. We can file it for you.",
  tax: "Put the date your accountant or tax office gave you.", licence: "For example NAFDAC, SCUML, a signage or a shop permit.",
};
const show = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const Left = ({ n }: { n: number }) => <span className={`tag ${n < 0 ? "bad" : n <= 7 ? "gold" : ""}`}>{n < 0 ? `${-n} days late` : n === 0 ? "Today" : `${n} days left`}</span>;

// Account → Reminders: the dates a business must not miss, emailed ahead of time.
export default function Reminders() {
  const toast = useToast();
  const { data, error, reload } = useApi<Data>("/api/account/reminders");
  const blank = { kind: "cac", title: "CAC annual return", due: "", repeat: "yearly", notes: "" };
  const [f, setF] = useState(blank);
  if (error && !data) return <div className="banner warn">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  const add = async (e: React.FormEvent) => { e.preventDefault(); try { await api("POST", "/api/account/reminders", f); toast("Reminder saved"); setF(blank); reload(); } catch (x: any) { toast(x.message); } };
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); reload(); } catch (x: any) { toast(x.message); } };
  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 30 }}>Reminders</h1>
        <p className="soft small">Never miss a date your business depends on. We email {data.email} 30, 7 and 1 days before, on the day, and once if it passes. Free.</p>
      </div>
      <form onSubmit={add} className="card stack" style={{ gap: 10 }}>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label className="field">Kind<select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value, title: data.kinds[e.target.value] })}>{Object.entries(data.kinds).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="field">Name<input className="input" required minLength={2} maxLength={100} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
          <label className="field">Due date<input className="input" type="date" required value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></label>
          <label className="field">Repeats<select className="input" value={f.repeat} onChange={(e) => setF({ ...f, repeat: e.target.value })}>{Object.entries(REPEAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        </div>
        <label className="field">Note (optional)<input className="input" maxLength={300} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
        {HINT[f.kind] && <span className="xs muted">{HINT[f.kind]}</span>}
        <button className="btn primary" style={{ alignSelf: "flex-start" }}>Add reminder</button>
      </form>
      <div className="card stack" style={{ gap: 8 }}>
        {!data.reminders.length && <span className="muted small">No reminders yet.</span>}
        {data.reminders.map((r) => (
          <div key={r.id} className="row between" style={{ gap: 8, flexWrap: "wrap", borderBottom: "1px solid var(--border)", paddingBottom: 8 }}>
            <div><b>{r.title}</b> <Left n={r.daysLeft} /><div className="muted xs">{show(r.due)} · {REPEAT[r.repeat]}{r.notes ? ` · ${r.notes}` : ""}</div></div>
            <div className="row" style={{ gap: 6 }}>
              <button className="btn sm" onClick={() => act(() => api("POST", `/api/account/reminders/${r.id}/done`))}>Done</button>
              <button className="btn sm ghost" onClick={() => { if (confirm(`Remove "${r.title}"?`)) void act(() => api("DELETE", `/api/account/reminders/${r.id}`)); }}>Remove</button>
            </div>
          </div>
        ))}
        {data.domains.map((d) => (
          <div key={d.name} className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
            <div><b>{d.name}</b> <Left n={d.daysLeft} /><div className="muted xs">Domain expires {show(d.due)} · reminded automatically</div></div>
            <a className="btn sm ghost" href="/account/domains">Renew</a>
          </div>
        ))}
      </div>
    </>
  );
}
