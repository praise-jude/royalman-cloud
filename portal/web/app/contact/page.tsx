"use client";
import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { COMPANY, followLinks } from "@/lib/company";

function Contact() {
  const initial = useSearchParams().get("topic") ?? "support";
  const [f, setF] = useState({ name: "", email: "", topic: initial, message: "" });
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setState("sending"); setErr(null);
    try { await api("POST", "/api/public/contact", f); setState("sent"); } catch (x: any) { setErr(x.message); setState("idle"); }
  };
  return (
    <div className="wrap section grid g3" style={{ alignItems: "start" }}>
      <div className="stack">
        <h1 style={{ fontSize: 36 }}>Contact & support</h1>
        <p className="soft">Customers get the fastest help from a <Link href="/account/tickets">support ticket</Link> in their account.</p>
        <p className="soft">For abuse (spam, phishing, malware, copyright) choose “Abuse” — those reports are reviewed first.</p>
        <div className="card stack" style={{ gap: 6 }}>
          <div><b>Email</b><br /><a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a></div>
          <div><b>WhatsApp</b><br /><a href={COMPANY.whatsappHref} target="_blank" rel="noopener noreferrer">{COMPANY.whatsapp}</a> · chat with us</div>
          <div><b>Office address</b><br />{COMPANY.location}</div>
          {followLinks().length > 0 && <div><b>Follow us</b><br />{followLinks().map(([name, href], i) => <span key={href}>{i ? " · " : ""}<a href={href} target="_blank" rel="noopener noreferrer me">{name}</a></span>)}</div>}
        </div>
      </div>
      <form className="card stack" onSubmit={submit} style={{ gridColumn: "span 2" }}>
        {state === "sent" ? <div className="okmsg" role="status">Thanks — we've got your message and will reply by email.</div> : <>
          <div className="grid g3" style={{ gap: 12 }}>
            <label className="field">Name<input className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            <label className="field">Email<input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
            <label className="field">Topic<select className="input" value={f.topic} onChange={(e) => setF({ ...f, topic: e.target.value })}><option value="sales">Sales</option><option value="support">Support</option><option value="billing">Billing</option><option value="abuse">Abuse report</option><option value="other">Other</option></select></label>
          </div>
          <label className="field">Message<textarea className="input" required minLength={10} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} /></label>
          {err && <div className="err" role="alert">{err}</div>}
          <button className="btn primary" disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Send message"}</button>
        </>}
      </form>
    </div>
  );
}
// The heading is in the fallback too, so the page Google reads (rendered before the form loads) has it.
export default function Page() { return <Suspense fallback={<div className="wrap section"><h1 style={{ fontSize: 36 }}>Contact & support</h1></div>}><Contact /></Suspense>; }
