"use client";
import { useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, useActions } from "@/components/ui";

// Invoices (routes/invoices-admin.js): bill any client for any service, email the PDF, mark it paid.
type Invoice = { id: string; number: string; client: string; email: string; total: number; items: string[]; at: string; sentAt: string | null; paidAt: string | null };
type Data = { services: { name: string; price: number }[]; payNote: string; invoices: Invoice[] };
type Line = { description: string; amount: string };

const money = (n: number) => "₦" + n.toLocaleString("en-NG");
const blank: Line = { description: "", amount: "" };

export default function Invoices() {
  const { run } = useActions();
  const { data, error, reload } = useApi<Data>("/api/invoices-desk");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [lines, setLines] = useState<Line[]>([blank]);
  const [payNote, setPayNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  if (!data) return <Loading error={error} />;

  const how = payNote ?? data.payNote;
  const filled = lines.filter((l) => l.description.trim() && Number(l.amount) > 0);
  const total = filled.reduce((n, l) => n + Number(l.amount), 0);
  const ready = name.trim().length >= 2 && email.includes("@") && filled.length > 0;
  const set = (k: number, patch: Partial<Line>) => setLines(lines.map((l, n) => (n === k ? { ...l, ...patch } : l)));
  const pick = (service: string) => {
    const s = data.services.find((x) => x.name === service);
    if (!s) return;
    setLines([...lines.filter((l) => l.description || l.amount), { description: s.name, amount: String(s.price) }]);
  };
  const create = async (send: boolean) => {
    setBusy(true); setResult("");
    const r: any = await run(() => api("POST", "/api/invoices-desk", { clientName: name.trim(), clientEmail: email.trim(), payNote: how.trim(), send,
      items: filled.map((l) => ({ description: l.description.trim(), amount: Number(l.amount) })) }), "Invoice saved");
    setBusy(false);
    if (!r) return;
    setResult(r.sent ? `${r.number} was emailed to ${email.trim()}.` : r.error ? `${r.number} was saved, but the email wasn't sent: ${r.error}` : `${r.number} was saved. Download it below.`);
    setName(""); setEmail(""); setLines([blank]);
    reload();
  };
  const act = async (path: string, ok: string) => { if (await run(() => api("POST", path, {}), ok)) reload(); };

  return (
    <div className="screen" style={{ gap: 14 }}>
      <Card title="New invoice" note="For SEO, Website Doctor, websites or anything else. The client doesn't need an account. It is emailed as a PDF from info@royalmancloud.com.">
        <div style={{ display: "grid", gap: 8, maxWidth: 640 }}>
          <input className="input" placeholder="Client's name or business" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          <input className="input" type="email" placeholder="Client's email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <select className="input" value="" onChange={(e) => pick(e.target.value)} aria-label="Add a service">
            <option value="">Add a service…</option>
            {data.services.map((s) => <option key={s.name} value={s.name}>{s.name} — {money(s.price)}</option>)}
          </select>
          {lines.map((l, k) => (
            <div key={k} style={{ display: "flex", gap: 6 }}>
              <input className="input" style={{ flex: "1 1 auto" }} placeholder="What it is for" value={l.description} onChange={(e) => set(k, { description: e.target.value })} maxLength={80} />
              <input className="input" style={{ width: 130 }} type="number" min={0} placeholder="Price ₦" value={l.amount} onChange={(e) => set(k, { amount: e.target.value })} />
              {lines.length > 1 && <button className="btn sm" aria-label="Remove this line" onClick={() => setLines(lines.filter((_, n) => n !== k))}>✕</button>}
            </div>
          ))}
          <div><button className="btn sm" disabled={lines.length >= 15} onClick={() => setLines([...lines, blank])}>Add another line</button></div>
          <textarea className="input" rows={3} placeholder="How to pay, e.g. your bank name, account number and account name" value={how} onChange={(e) => setPayNote(e.target.value)} maxLength={400} style={{ height: "auto", padding: "8px 12px", fontFamily: "inherit" }} />
          <b style={{ fontSize: 20 }}>Total: {money(total)}</b>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn sm primary" disabled={busy || !ready} onClick={() => create(true)}>{busy ? "Working…" : "Send to client"}</button>
            <button className="btn sm" disabled={busy || !ready} onClick={() => create(false)}>Save without sending</button>
          </div>
          {result && <div className="small" style={{ color: C.ok }}>{result}</div>}
        </div>
      </Card>

      <Card title={`Invoices · ${data.invoices.length}`} note="Press 'Mark paid' when the money arrives: the PDF becomes a receipt you can send.">
        {!data.invoices.length && <div className="small" style={{ color: C.dim }}>None yet.</div>}
        <div style={{ display: "grid", gap: 10 }}>{data.invoices.map((i) => (
          <div key={i.id} style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "space-between", alignItems: "center" }}>
            <span><b>{i.number}</b> · {i.client} · <b>{money(i.total)}</b> <span className="small" style={{ color: i.paidAt ? C.ok : C.warn }}>{i.paidAt ? "paid" : "not paid"}</span>
              <span className="small" style={{ color: C.dim }}> · {i.items.join(", ")} · {ago(i.at)} · {i.sentAt ? `sent to ${i.email}` : "not sent"}</span></span>
            <span style={{ display: "flex", gap: 6 }}>
              <a className="btn sm" href={`/api/invoices-desk/${i.id}/pdf`}>Download</a>
              <button className="btn sm" onClick={() => act(`/api/invoices-desk/${i.id}/send`, `Sent to ${i.email}`)}>{i.paidAt ? "Send receipt" : "Send again"}</button>
              {!i.paidAt && <button className="btn sm primary" onClick={() => { if (confirm(`Mark ${i.number} as paid?`)) act(`/api/invoices-desk/${i.id}/paid`, "Marked paid"); }}>Mark paid</button>}
            </span>
          </div>
        ))}</div>
      </Card>
    </div>
  );
}
