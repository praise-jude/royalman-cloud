"use client";
import { useEffect, useState } from "react";
import { api, ago } from "@/lib/api";
import { C, useActions } from "@/components/ui";

type Sent = { id: string; subject: string; body: string; sender: string | null; channel: string; sent_at: string | null; read_at: string | null; error: string | null; created_at: string };

// Message a customer: lands under the bell in their account (My account → Messages) and, unless unticked, by email.
export function MessageCustomer({ customerId, name, defaultSubject = "", defaultBody = "", startOpen = false }: { customerId: string; name: string; defaultSubject?: string; defaultBody?: string; startOpen?: boolean }) {
  const { run } = useActions();
  const [open, setOpen] = useState(startOpen);
  const [subject, setSubject] = useState(defaultSubject);
  const [body, setBody] = useState(defaultBody);
  const [email, setEmail] = useState(true);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<Sent[] | null>(null);
  const load = () => api<Sent[]>("GET", `/api/billing/customers/${customerId}/messages`).then(setSent).catch(() => setSent([]));
  useEffect(() => { if (startOpen) load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = () => { if (!open) load(); setOpen(!open); };
  const send = async () => {
    setBusy(true);
    const r = await run(() => api("POST", `/api/billing/customers/${customerId}/message`, { subject: subject.trim(), body: body.trim(), email }), email ? "Sent — in their account and by email" : "Sent to their account");
    setBusy(false);
    if (r) { setBody(""); load(); }
  };
  const field = { height: "auto", padding: "8px 12px", fontFamily: "inherit" } as const;
  return (
    <div>
      {!startOpen && <button className="btn sm" onClick={toggle}>{open ? "Close message" : "Message customer"}</button>}
      {open && (
        <div style={{ display: "grid", gap: 8, marginTop: 10, maxWidth: 640 }}>
          <div className="note" style={{ marginTop: 0 }}>To {name}. It appears under the 🔔 bell in their account{email ? " and is emailed to them" : ""}.</div>
          <input className="input" placeholder="Subject, e.g. We need your logo" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={150} />
          <textarea className="input" rows={4} placeholder="Your message" value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000} style={field} />
          <label className="small" style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} /> Also send by email</label>
          <div><button className="btn sm primary" disabled={busy || subject.trim().length < 2 || !body.trim()} onClick={send}>{busy ? "Sending…" : "Send message"}</button></div>
          {!!sent?.length && (
            <div style={{ display: "grid", gap: 6, marginTop: 4 }}>
              <div className="note" style={{ marginTop: 0 }}>Earlier messages</div>
              {sent.map((m) => (
                <div key={m.id} className="small" style={{ borderLeft: `2px solid ${C.goldDim}`, paddingLeft: 10 }}>
                  <b>{m.subject}</b> <span className="note" style={{ display: "inline" }}>· {m.sender ?? "team"} · {ago(m.created_at)} · {m.read_at ? "read" : "not read yet"}{m.channel === "email" ? (m.sent_at ? " · emailed" : ` · email not sent${m.error ? ` (${m.error})` : ""}`) : ""}</span>
                  <div style={{ whiteSpace: "pre-wrap", color: "rgba(236,237,239,.75)" }}>{m.body}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
