"use client";
import { useState } from "react";
import Link from "next/link";
import { api, ngn, useApi } from "@/lib/api";
import { cart } from "@/lib/cart";
import { useToast } from "@/components/site";

type Term = { id: string; session: string; term: number; published: boolean; nextTermBegins: string; students: number };
type Batch = { batch: string; total: number; used: number; created_at: string };
type School = { id: string; slug: string; name: string; address: string; motto: string; phone: string; principal: string; pinUses: number; url: string; terms: Term[]; batches: Batch[] };
type Data = { schools: School[]; pinPrice: number; minPins: number; onSale: boolean };

const TERM = ["", "1st", "2nd", "3rd"];
const SAMPLE = "admission_no,name,class,subject,ca,exam,teacher_comment,principal_comment\nFT/001,Ada Obi,JSS1A,Mathematics,30,55,Brilliant girl,Keep it up\nFT/001,Ada Obi,JSS1A,English,25,50,,\n";

function NewSchool({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: "", address: "", motto: "", phone: "", principal: "" });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const save = async (e: React.FormEvent) => { e.preventDefault(); try { await api("POST", "/api/account/results/schools", f); toast("School added"); onDone(); } catch (x: any) { toast(x.message); } };
  return (
    <form onSubmit={save} className="card stack" style={{ gap: 8 }}>
      <h2 style={{ fontSize: 18, margin: 0 }}>Add your school</h2>
      <input className="input" required minLength={3} placeholder="School name, e.g. F and Triple D Academy" value={f.name} onChange={set("name")} />
      <input className="input" placeholder="Address (shown on result sheets)" value={f.address} onChange={set("address")} />
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <input className="input" style={{ flex: "1 1 200px" }} placeholder="Motto" value={f.motto} onChange={set("motto")} />
        <input className="input" style={{ flex: "1 1 160px" }} placeholder="Phone" value={f.phone} onChange={set("phone")} />
        <input className="input" style={{ flex: "1 1 200px" }} placeholder="Principal / head teacher" value={f.principal} onChange={set("principal")} />
      </div>
      <button className="btn primary" style={{ alignSelf: "flex-start" }}>Create result portal</button>
    </form>
  );
}

function SchoolCard({ s, data, reload }: { s: School; data: Data; reload: () => void }) {
  const toast = useToast();
  const [session, setSession] = useState(() => { const y = new Date().getFullYear(); return new Date().getMonth() >= 8 ? `${y}/${y + 1}` : `${y - 1}/${y}`; });
  const [term, setTerm] = useState(1);
  const [qty, setQty] = useState(data.minPins);
  const [problems, setProblems] = useState<string[]>([]);
  const addTerm = async () => { try { await api("POST", `/api/account/results/schools/${s.id}/terms`, { session, term }); reload(); } catch (x: any) { toast(x.message); } };
  const upload = async (t: Term, file: File | undefined) => {
    if (!file) return;
    setProblems([]);
    try { const r = await api<{ imported: number }>("POST", `/api/account/results/terms/${t.id}/upload`, { csv: await file.text() }); toast(`Saved results for ${r.imported} students`); reload(); }
    catch (x: any) { toast(x.message); setProblems(x.body?.problems ?? []); }
  };
  const publish = async (t: Term) => { try { await api("PATCH", `/api/account/results/terms/${t.id}`, { published: !t.published }); reload(); } catch (x: any) { toast(x.message); } };
  const nextTerm = async (t: Term) => { const v = prompt("Next term begins (shown on the result sheet), e.g. 5 January 2027", t.nextTermBegins); if (v === null) return; try { await api("PATCH", `/api/account/results/terms/${t.id}`, { nextTermBegins: v }); reload(); } catch (x: any) { toast(x.message); } };
  const buy = () => {
    if (qty < data.minPins) return toast(`The smallest batch is ${data.minPins} PINs`);
    cart.add({ kind: "result_pins", schoolId: s.id, quantity: qty, price: data.pinPrice * qty, label: `${qty} result-checker PINs · ${s.name}` });
    toast("Added to cart");
  };
  const sample = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([SAMPLE], { type: "text/csv" })); a.download = "results-template.csv"; a.click(); };

  return (
    <div className="card stack" style={{ gap: 12 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <div><b style={{ fontSize: 20 }}>{s.name}</b><div className="muted small">Parents check results at <a href={s.url} target="_blank" rel="noreferrer">{s.url.replace(/^https?:\/\//, "")}</a> · each PIN works {s.pinUses} times</div></div>
      </div>

      <h3 style={{ fontSize: 15, margin: "4px 0 0" }}>Terms and results</h3>
      <p className="muted xs" style={{ margin: 0 }}>Upload one spreadsheet (CSV) per term: one row per student per subject — <button className="btn sm ghost" onClick={sample}>download the template</button>. Save from Excel as “CSV”. Uploading again replaces that term.</p>
      {s.terms.map((t) => (
        <div key={t.id} className="row between" style={{ gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 8 }}>
          <div><b>{t.session} · {TERM[t.term]} term</b> <span className={`tag ${t.published ? "ok" : ""}`}>{t.published ? "Published" : "Not published"}</span><div className="muted xs">{t.students} students{t.nextTermBegins ? ` · next term ${t.nextTermBegins}` : ""}</div></div>
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            <label className="btn sm">Upload results<input type="file" accept=".csv,text/csv" hidden onChange={(e) => { void upload(t, e.target.files?.[0]); e.target.value = ""; }} /></label>
            <button className="btn sm ghost" onClick={() => nextTerm(t)}>Next term date</button>
            <button className={`btn sm ${t.published ? "ghost" : "primary"}`} disabled={!t.students} onClick={() => publish(t)}>{t.published ? "Unpublish" : "Publish to parents"}</button>
          </div>
        </div>
      ))}
      {problems.length > 0 && <div className="banner warn"><b>Fix these and upload again:</b><ul style={{ margin: "6px 0 0" }}>{problems.map((p) => <li key={p} className="small">{p}</li>)}</ul></div>}
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <input className="input" style={{ width: 130 }} value={session} onChange={(e) => setSession(e.target.value)} placeholder="2026/2027" />
        <select className="input" style={{ width: 120 }} value={term} onChange={(e) => setTerm(Number(e.target.value))}><option value={1}>1st term</option><option value={2}>2nd term</option><option value={3}>3rd term</option></select>
        <button className="btn sm" onClick={addTerm}>Add term</button>
      </div>

      <h3 style={{ fontSize: 15, margin: "8px 0 0" }}>PIN cards</h3>
      {data.onSale ? (
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input className="input" type="number" min={data.minPins} max={5000} step={10} value={qty} onChange={(e) => setQty(Number(e.target.value))} style={{ width: 120 }} />
          <span className="small">PINs × {ngn(data.pinPrice)} = <b>{ngn(data.pinPrice * qty)}</b></span>
          <button className="btn sm primary" onClick={buy}>Buy PINs</button>
          <span className="muted xs">Sell each card to parents at your own price.</span>
        </div>
      ) : <p className="muted small" style={{ margin: 0 }}>PIN cards will be available to buy soon.</p>}
      {s.batches.map((b) => (
        <div key={b.batch} className="row between small" style={{ gap: 8, borderTop: "1px dashed var(--border)", paddingTop: 6 }}>
          <span>{new Date(b.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })} · {b.total} PINs · {b.used} used</span>
          <Link className="btn sm ghost" href={`/account/results/pins?school=${s.id}&batch=${encodeURIComponent(b.batch)}`}>Print cards</Link>
        </div>
      ))}
    </div>
  );
}

export default function ResultPortal() {
  const { data, error, reload } = useApi<Data>("/api/account/results");
  const [adding, setAdding] = useState(false);
  if (error && !data) return <div className="banner warn">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  if (!data.onSale && !data.schools.length) return (<><h1 style={{ fontSize: 30 }}>Result portal</h1><div className="card"><span className="tag gold">Coming soon</span> Online results with scratch-card PINs for your school are launching soon. <Link href="/result-portal">See how it works</Link>.</div></>);
  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 30 }}>Result portal</h1>
        <p className="soft small">Publish term results online. Parents check them with the admission number and a PIN card you sell.</p>
      </div>
      {data.schools.map((s) => <SchoolCard key={s.id} s={s} data={data} reload={reload} />)}
      {(!data.schools.length || adding) ? <NewSchool onDone={() => { setAdding(false); reload(); }} /> : <button className="btn ghost" onClick={() => setAdding(true)}>+ Add another school</button>}
    </>
  );
}
