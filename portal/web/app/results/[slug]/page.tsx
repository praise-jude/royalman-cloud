"use client";
// Parents check a term result with the admission number and a PIN card, then print it.
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { api } from "@/lib/api";

type School = { name: string; address: string; motto: string; logoUrl: string | null };
type Result = {
  school: School & { phone: string; principal: string };
  student: { name: string; admissionNo: string; className: string };
  term: { id: string; session: string; term: number; nextTermBegins: string };
  terms: { id: string; label: string }[];
  scores: { subject: string; ca: number; exam: number; total: number; grade: string }[];
  total: number; average: number; position: string | null; overallGrade: string; remark: string;
  teacherComment: string; principalComment: string; pinUsesLeft: number;
};
const TERM = ["", "First", "Second", "Third"];

export default function CheckResult() {
  const { slug } = useParams<{ slug: string }>();
  const [school, setSchool] = useState<School | null>(null);
  const [missing, setMissing] = useState(false);
  const [adm, setAdm] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<Result | null>(null);

  useEffect(() => { api<School>("GET", `/api/results/${slug}`).then(setSchool).catch(() => setMissing(true)); }, [slug]);

  const check = async (termId?: string) => {
    setBusy(true); setErr(null);
    try { setRes(await api<Result>("POST", `/api/results/${slug}/check`, { admissionNo: adm, pin, ...(termId ? { termId } : {}) })); }
    catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };

  if (missing) return <div className="wrap section"><h1>School not found</h1><p className="muted">Check the web address on your PIN card.</p></div>;
  if (!school) return <div className="wrap section"><p className="muted">Loading…</p></div>;

  if (!res) return (
    <div className="wrap section" style={{ maxWidth: 480 }}>
      <div className="card stack" style={{ gap: 12 }}>
        <div style={{ textAlign: "center" }}>
          <h1 style={{ fontSize: 24, margin: 0 }}>{school.name}</h1>
          {school.motto && <div className="muted small"><i>{school.motto}</i></div>}
          <div className="soft small" style={{ marginTop: 6 }}>Check your child&apos;s result</div>
        </div>
        <form className="stack" style={{ gap: 10 }} onSubmit={(e) => { e.preventDefault(); void check(); }}>
          <input className="input" required placeholder="Admission number, e.g. FT/001" value={adm} onChange={(e) => setAdm(e.target.value)} autoCapitalize="characters" />
          <input className="input" required inputMode="numeric" placeholder="12-digit PIN from the card" value={pin} onChange={(e) => setPin(e.target.value)} />
          {err && <div className="banner warn">{err}</div>}
          <button className="btn primary" disabled={busy}>{busy ? "Checking…" : "Check result"}</button>
        </form>
        <p className="muted xs" style={{ margin: 0, textAlign: "center" }}>Buy PIN cards from the school. Each PIN works for one student, a few times.</p>
      </div>
    </div>
  );

  return (
    <div className="wrap section" style={{ maxWidth: 820 }}>
      <style>{`@media print { header, footer, .no-print, [data-chat], [data-whatsapp] { display: none !important; } body { background: #fff !important; } .sheet { box-shadow: none !important; border: 0 !important; } }`}</style>
      <div className="no-print row" style={{ gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        <button className="btn primary" onClick={() => window.print()}>Print / save as PDF</button>
        {res.terms.length > 1 && (
          <select className="input" style={{ width: 240 }} value={res.term.id} onChange={(e) => check(e.target.value)} aria-label="Term">
            {res.terms.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        )}
        <button className="btn ghost" onClick={() => { setRes(null); setPin(""); }}>Check another</button>
        <span className="muted xs" style={{ alignSelf: "center" }}>{res.pinUsesLeft} check{res.pinUsesLeft === 1 ? "" : "s"} left on this PIN</span>
      </div>
      <div className="sheet" style={{ background: "#fff", color: "#111", borderRadius: 10, padding: "22px 22px 28px", border: "1px solid #ddd" }}>
        <div style={{ textAlign: "center", borderBottom: "2px solid #111", paddingBottom: 10 }}>
          <div style={{ fontWeight: 800, fontSize: 22, textTransform: "uppercase" }}>{res.school.name}</div>
          {res.school.address && <div style={{ fontSize: 12 }}>{res.school.address}{res.school.phone ? ` · ${res.school.phone}` : ""}</div>}
          {res.school.motto && <div style={{ fontSize: 12, fontStyle: "italic" }}>{res.school.motto}</div>}
          <div style={{ fontWeight: 700, marginTop: 8 }}>{TERM[res.term.term].toUpperCase()} TERM REPORT · {res.term.session} SESSION</div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 6, fontSize: 13, margin: "12px 0" }}>
          <div><b>Name:</b> {res.student.name}</div><div><b>Admission no:</b> {res.student.admissionNo}</div><div><b>Class:</b> {res.student.className}</div>
          {res.position && <div><b>Position:</b> {res.position}</div>}
        </div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead><tr style={{ background: "#f1f1f1" }}>{["Subject", "CA", "Exam", "Total", "Grade"].map((h) => <th key={h} style={{ border: "1px solid #ccc", padding: "6px 8px", textAlign: h === "Subject" ? "left" : "center" }}>{h}</th>)}</tr></thead>
            <tbody>{res.scores.map((s) => (
              <tr key={s.subject}><td style={{ border: "1px solid #ccc", padding: "6px 8px" }}>{s.subject}</td>
                {[s.ca, s.exam, s.total, s.grade].map((v, i) => <td key={i} style={{ border: "1px solid #ccc", padding: "6px 8px", textAlign: "center", fontWeight: i >= 2 ? 700 : 400 }}>{v}</td>)}</tr>
            ))}</tbody>
          </table>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 6, fontSize: 13, margin: "12px 0" }}>
          <div><b>Total:</b> {res.total}</div><div><b>Average:</b> {res.average}%</div><div><b>Grade:</b> {res.overallGrade} ({res.remark})</div>
        </div>
        {res.teacherComment && <p style={{ fontSize: 13, margin: "6px 0" }}><b>Class teacher:</b> {res.teacherComment}</p>}
        {res.principalComment && <p style={{ fontSize: 13, margin: "6px 0" }}><b>{res.school.principal ? `Principal (${res.school.principal})` : "Principal"}:</b> {res.principalComment}</p>}
        {res.term.nextTermBegins && <p style={{ fontSize: 13, margin: "6px 0" }}><b>Next term begins:</b> {res.term.nextTermBegins}</p>}
        <p style={{ fontSize: 11, color: "#666", marginTop: 14 }}>Grades: A 70–100 · B 60–69 · C 50–59 · D 45–49 · E 40–44 · F 0–39. Checked online at royalmancloud.com.</p>
      </div>
    </div>
  );
}
