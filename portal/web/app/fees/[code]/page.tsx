"use client";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { api, ngn } from "@/lib/api";

type Fee = { school: { name: string; address: string; phone: string }; student: { name: string; admissionNo: string; className: string }; title: string; term: string; due: string | null;
  amount: number; paid: number; owing: number; open: boolean; least: number; most: number; payments: { reference: string; amount: number; method: string; at: string }[] };

// A student's private fee page (royalmancloud.com/fees/<code>): what is owed, pay online, and the receipts.
function FeePage() {
  const { code } = useParams<{ code: string }>();
  const reference = useSearchParams().get("reference");
  const [fee, setFee] = useState<Fee | null | undefined>(undefined);
  const [f, setF] = useState({ name: "", email: "", amount: "" });
  const [busy, setBusy] = useState(false), [err, setErr] = useState(""), [note, setNote] = useState("");
  const load = useCallback(() => api<Fee>("GET", `/api/public/fees/${encodeURIComponent(code)}`).then((r) => { setFee(r); setF((x) => ({ ...x, amount: String(r.most / 100) })); }).catch(() => setFee(null)), [code]);
  useEffect(() => { void load(); }, [load]);
  // Back from Korapay: we ask Korapay ourselves (a redirect alone proves nothing), a few times.
  useEffect(() => {
    if (!reference) return;
    let n = 0, stop = false;
    const tick = async () => {
      try {
        const r = await api<{ status: string }>("GET", `/api/public/fees/status/${encodeURIComponent(reference)}`);
        if (stop) return;
        if (r.status === "paid") { setNote("✅ Payment received. Thank you — your receipt is below and in your email."); void load(); return; }
        setNote("Waiting for your bank… a transfer can take a minute. You can close this page; the school is told when it arrives.");
        if (r.status === "pending" && ++n <= 20) setTimeout(tick, 3000);
      } catch { /* the page still shows what is owed */ }
    };
    void tick();
    return () => { stop = true; };
  }, [reference, load]);

  if (fee === undefined) return <div className="wrap section"><div className="card muted">Loading…</div></div>;
  if (fee === null) return <div className="wrap section"><div className="card stack"><h1 style={{ fontSize: 24 }}>Fee link not found</h1><span className="soft">Check the link with the school.</span></div></div>;
  const pay = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try { window.location.href = (await api<{ checkoutUrl: string }>("POST", `/api/public/fees/${encodeURIComponent(code)}`, { name: f.name, email: f.email, amountNaira: Number(f.amount) })).checkoutUrl; }
    catch (x: any) { setErr(x.message); setBusy(false); }
  };
  return (
    <div className="wrap section stack" style={{ maxWidth: 560, gap: 14 }}>
      {note && <div className="banner">{note}</div>}
      <div className="card stack" style={{ gap: 8 }}>
        <span className="small muted"><b>{fee.school.name}</b>{fee.school.address ? ` · ${fee.school.address}` : ""}{fee.school.phone ? ` · ${fee.school.phone}` : ""}</span>
        <h1 style={{ fontSize: 24, margin: 0 }}>{fee.student.name}</h1>
        <span className="small muted">{fee.student.admissionNo}{fee.student.className ? ` · ${fee.student.className}` : ""}</span>
        <span>{fee.title} · {fee.term}{fee.due ? ` · pay by ${new Date(fee.due).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}` : ""}</span>
        <div className="small">Fees {ngn(fee.amount)} · paid {ngn(fee.paid)}</div>
        <div className="price" style={{ fontSize: 32 }}>{fee.owing ? `${ngn(fee.owing)} left` : "Fully paid ✅"}</div>
      </div>
      {fee.owing > 0 && (fee.open ? (
        <form className="card stack" style={{ gap: 10 }} onSubmit={pay}>
          <label className="field">Amount to pay now (₦)<input className="input" inputMode="numeric" required value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/\D/g, "") })} /></label>
          <span className="xs muted">You can pay in parts: at least {ngn(fee.least)}{fee.most < fee.owing ? `, at most ${ngn(fee.most)} at a time` : ""}.</span>
          <label className="field">Your name<input className="input" required minLength={2} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="field">Your email (for the receipt)<input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
          {err && <div className="banner">{err}</div>}
          <button className="btn primary" disabled={busy}>{busy ? "Opening secure payment…" : `Pay ${f.amount ? ngn(Number(f.amount) * 100) : ""}`}</button>
          <span className="xs muted">Card, bank transfer or USSD on Korapay&apos;s secure page. Royalman Cloud processes this payment for {fee.school.name}.</span>
        </form>
      ) : <div className="card small soft">Online payment isn&apos;t open yet. Please pay at the school.</div>)}
      {fee.payments.length > 0 && (
        <div className="card stack" style={{ gap: 6 }}>
          <b>Receipts</b>
          {fee.payments.map((p) => <div key={p.reference} className="row between small" style={{ gap: 8, flexWrap: "wrap" }}><span>{new Date(p.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })} · {p.method === "online" ? "online" : "at the school"} · {p.reference}</span><b>{ngn(p.amount)}</b></div>)}
          <button className="btn sm ghost" style={{ alignSelf: "flex-start" }} onClick={() => window.print()}>Print</button>
        </div>
      )}
    </div>
  );
}

export default function Page() { return <Suspense><FeePage /></Suspense>; }
