"use client";
import { useCallback, useEffect, useState } from "react";
import { api, ngn, useApi } from "@/lib/api";
import { useToast } from "@/components/site";

type Bill = { id: string; session: string; term: number; title: string; amount: number; due: string | null; lockResults: boolean; students: number; fullPaid: number; billed: number; paid: number; owing: number };
type Data = { onSale: boolean; feePct: number; feeMin: number; feeCap: number; schools: { id: string; name: string; bills: Bill[] }[] };
type Student = { id: string; name: string; admissionNo: string; className: string; amount: number; paid: number; owing: number; link: string; whatsapp: string | null; parentName: string;
  payments: { id: string; amount: number; method: "online" | "cash"; at: string }[] };

const TERM = ["", "1st", "2nd", "3rd"];
const SAMPLE = "admission_no,name,class,amount,parent_name,parent_phone,parent_email\nBS/001,Chidi Eze,JSS1A,50000,Mrs Eze,08031234567,parent@example.com\nBS/002,Amina Bello,JSS1A,,Mr Bello,08020000000,\n";
const when = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const csvCell = (v: unknown) => `"${String(v ?? "").replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
const save = (name: string, text: string) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + text], { type: "text/csv" })); a.download = name; a.click(); };

function BillCard({ b, reload }: { b: Bill; reload: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [students, setStudents] = useState<Student[] | null>(null);
  const [owingOnly, setOwingOnly] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const load = useCallback(async () => { try { setStudents((await api<{ students: Student[] }>("GET", `/api/account/fees/bills/${b.id}`)).students); } catch (x: any) { toast(x.message); } }, [b.id, toast]);
  useEffect(() => { if (open && !students) void load(); }, [open, students, load]);
  const after = async () => { await load(); reload(); };
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); await after(); } catch (x: any) { toast(x.message); } };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setProblems([]);
    try { const r = await api<{ added: number }>("POST", `/api/account/fees/bills/${b.id}/students`, { csv: await file.text() }); toast(`Saved ${r.added} students`); setOpen(true); await after(); }
    catch (x: any) { toast(x.message); setProblems(x.body?.problems ?? []); }
  };
  const cash = (s: Student) => {
    const v = prompt(`How much did ${s.name}'s parent pay at the school (₦)? Still owed: ${ngn(s.owing)}`, String(s.owing / 100));
    if (v === null) return;
    void act(async () => { await api("POST", `/api/account/fees/items/${s.id}/cash`, { amountNaira: Number(v.replace(/[^\d]/g, "")) }); toast("Payment recorded"); });
  };
  const remind = () => act(async () => { const r = await api<{ sent: number }>("POST", `/api/account/fees/bills/${b.id}/remind`); toast(r.sent ? `Reminder emailed to ${r.sent} parent${r.sent > 1 ? "s" : ""}` : "No one to email: no parent with an email still owes, or they were reminded today"); });
  const download = () => students && save(`fees-${b.title}.csv`, [["admission_no", "name", "class", "fees", "paid", "owing", "pay_link"].join(","),
    ...students.map((s) => [s.admissionNo, s.name, s.className, s.amount / 100, s.paid / 100, s.owing / 100, s.link].map(csvCell).join(","))].join("\n"));
  const shown = (students ?? []).filter((s) => !owingOnly || s.owing > 0);

  return (
    <div className="stack" style={{ gap: 8, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <div><b>{b.title}</b> <span className="muted small">· {b.session} {TERM[b.term]} term{b.due ? ` · due ${when(b.due)}` : ""}</span>
          <div className="small">Paid <b>{ngn(b.paid)}</b> of {ngn(b.billed)} · owing <b>{ngn(b.owing)}</b> · {b.fullPaid} of {b.students} students fully paid</div></div>
        <button className="btn sm" onClick={() => setOpen(!open)}>{open ? "Close" : "Open"}</button>
      </div>
      {open && <>
        <div className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <label className="btn sm primary">Upload students<input type="file" accept=".csv,text/csv" hidden onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} /></label>
          <button className="btn sm ghost" onClick={() => save("fees-template.csv", SAMPLE)}>Download template</button>
          <button className="btn sm" onClick={remind} disabled={!b.students}>Email reminders</button>
          <button className="btn sm ghost" onClick={download} disabled={!students?.length}>Download list</button>
          {!b.students && <button className="btn sm ghost" onClick={() => { if (confirm("Delete this fee?")) void act(() => api("DELETE", `/api/account/fees/bills/${b.id}`)); }}>Delete</button>}
          <label className="small"><input type="checkbox" checked={b.lockResults} onChange={() => act(() => api("PATCH", `/api/account/fees/bills/${b.id}`, { lockResults: !b.lockResults }))} /> Hold this term&apos;s result until paid</label>
          <label className="small"><input type="checkbox" checked={owingOnly} onChange={() => setOwingOnly(!owingOnly)} /> Show owing only</label>
        </div>
        {problems.length > 0 && <div className="banner warn"><b>Fix these and upload again:</b><ul style={{ margin: "6px 0 0" }}>{problems.map((p) => <li key={p} className="small">{p}</li>)}</ul></div>}
        {!students ? <span className="muted small">Loading…</span> : !students.length ? <span className="muted small">No students yet. Download the template, fill it in Excel, save as CSV and upload it.</span> : shown.map((s) => (
          <div key={s.id} className="row between small" style={{ gap: 8, flexWrap: "wrap", borderTop: "1px dashed var(--border)", paddingTop: 6 }}>
            <div><b>{s.name}</b> <span className="muted">{s.admissionNo}{s.className ? ` · ${s.className}` : ""}</span>
              <div>{s.owing ? <span className="tag gold">Owes {ngn(s.owing)}</span> : <span className="tag ok">Paid</span>}
                {s.payments.map((p) => <span key={p.id} className="muted"> · {ngn(p.amount)} {p.method === "online" ? "online" : "at school"} {when(p.at)}
                  {p.method === "cash" && <button className="btn sm ghost" title="Remove this entry" onClick={() => { if (confirm(`Remove the ${ngn(p.amount)} payment you recorded?`)) void act(() => api("DELETE", `/api/account/fees/payments/${p.id}`)); }}>×</button>}</span>)}
              </div></div>
            <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
              {s.whatsapp && <a className="btn sm" href={s.whatsapp} target="_blank" rel="noreferrer">WhatsApp</a>}
              <button className="btn sm ghost" onClick={async () => { await navigator.clipboard?.writeText(s.link).catch(() => {}); toast("Fee link copied"); }}>Copy link</button>
              {s.owing > 0 && <button className="btn sm ghost" onClick={() => cash(s)}>Paid at school</button>}
              {!s.payments.length && <button className="btn sm ghost" onClick={() => { if (confirm(`Remove ${s.name} from this fee?`)) void act(() => api("DELETE", `/api/account/fees/items/${s.id}`)); }}>Remove</button>}
            </div>
          </div>
        ))}
      </>}
    </div>
  );
}

function NewBill({ schoolId, onDone }: { schoolId: string; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState(() => { const d = new Date(), y = d.getFullYear() - (d.getMonth() >= 8 ? 0 : 1); return { session: `${y}/${y + 1}`, term: 1, title: "School fees", amount: "", due: "" }; });
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api("POST", `/api/account/fees/schools/${schoolId}/bills`, { session: f.session, term: f.term, title: f.title, amountNaira: Number(f.amount), due: f.due || undefined }); toast("Fee added — now upload the students"); setF({ ...f, amount: "" }); onDone(); }
    catch (x: any) { toast(x.message); }
  };
  return (
    <form onSubmit={create} className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end", borderTop: "1px solid var(--border)", paddingTop: 10 }}>
      <label className="field">New fee<input className="input" required minLength={3} maxLength={80} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
      <label className="field">Amount per student (₦)<input className="input" required inputMode="numeric" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/\D/g, "") })} style={{ width: 150 }} /></label>
      <label className="field">Session<input className="input" required value={f.session} onChange={(e) => setF({ ...f, session: e.target.value })} style={{ width: 120 }} /></label>
      <label className="field">Term<select className="input" value={f.term} onChange={(e) => setF({ ...f, term: Number(e.target.value) })}><option value={1}>1st</option><option value={2}>2nd</option><option value={3}>3rd</option></select></label>
      <label className="field">Pay by (optional)<input className="input" type="date" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></label>
      <button className="btn sm primary">Add fee</button>
    </form>
  );
}

// Account → School fees: who has paid, who is owing, reminders, and online payment into the school's wallet.
export default function SchoolFees() {
  const toast = useToast();
  const { data, error, reload } = useApi<Data>("/api/account/fees");
  const [name, setName] = useState("");
  if (error && !data) return <div className="banner warn">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  const addSchool = async (e: React.FormEvent) => { e.preventDefault(); try { await api("POST", "/api/account/results/schools", { name }); setName(""); reload(); } catch (x: any) { toast(x.message); } };
  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 30 }}>School fees</h1>
        <p className="soft small">See who has paid and who is owing, send reminders, and let parents pay online. Online money lands in your wallet; withdraw it from <a href="/account/payment-links">Payment links</a>. Fee on online payments: {data.feePct}% (at least {ngn(data.feeMin)}{data.feeCap ? `, at most ${ngn(data.feeCap)}` : ""}). Money paid at the school is free to record.</p>
        {!data.onSale && <p className="muted small" style={{ margin: 0 }}>Online payment opens soon. You can already keep your fee records and send reminders.</p>}
      </div>
      {data.schools.map((s) => (
        <div key={s.id} className="card stack" style={{ gap: 10 }}>
          <b style={{ fontSize: 20 }}>{s.name}</b>
          {s.bills.map((b) => <BillCard key={b.id} b={b} reload={reload} />)}
          <NewBill schoolId={s.id} onDone={reload} />
        </div>
      ))}
      {!data.schools.length && (
        <form onSubmit={addSchool} className="card stack" style={{ gap: 8 }}>
          <h2 style={{ fontSize: 18, margin: 0 }}>Add your school</h2>
          <input className="input" required minLength={3} maxLength={120} placeholder="School name" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn primary" style={{ alignSelf: "flex-start" }}>Add school</button>
        </form>
      )}
    </>
  );
}
