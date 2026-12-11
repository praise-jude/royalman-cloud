"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { C, useActions } from "@/components/ui";

// Email a client about their website: the owner types any address, and it goes out from the business address.
export function EmailClient({ defaultTo = "", defaultSubject = "", defaultBody = "", domain = "", onSent }: { defaultTo?: string; defaultSubject?: string; defaultBody?: string; domain?: string; onSent?: () => void }) {
  const { run } = useActions();
  const [to, setTo] = useState(defaultTo);
  const [subject, setSubject] = useState(defaultSubject);
  const [body, setBody] = useState(defaultBody);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const ready = to.includes("@") && subject.trim().length >= 2 && !!body.trim();
  const send = async () => {
    setBusy(true);
    const r = await run(() => api("POST", "/api/outreach/email", { to: to.trim(), subject: subject.trim(), body: body.trim(), domain }), `Emailed to ${to.trim()}`);
    setBusy(false);
    if (r) { setSentTo(to.trim()); onSent?.(); }
  };
  return (
    <div style={{ display: "grid", gap: 8, marginTop: 10, maxWidth: 640 }}>
      <label className="small" style={{ display: "grid", gap: 4 }}>Client&apos;s email
        <input className="input" type="email" placeholder="client@example.com" value={to} onChange={(e) => { setTo(e.target.value); setSentTo(""); }} />
      </label>
      <input className="input" aria-label="Subject" placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={150} />
      <textarea className="input" aria-label="Message" rows={10} value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000} style={{ height: "auto", padding: "8px 12px", fontFamily: "inherit" }} />
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <button className="btn sm primary" disabled={busy || !ready} onClick={send}>{busy ? "Sending…" : "Send email"}</button>
        {sentTo && <span className="small" style={{ color: C.ok }}>Sent to {sentTo}</span>}
      </div>
    </div>
  );
}
