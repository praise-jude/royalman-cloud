"use client";
// Links in LeadFinder autopilot emails: /lf/o/<token> opts the business out, /lf/i/<token> says it's interested.
// The business presses a button (so link scanners in email apps can't opt anyone out or in by opening the link).
import { use, useState } from "react";
import { api } from "@/lib/api";

export default function EmailLink({ params }: { params: Promise<{ kind: string; token: string }> }) {
  const { kind, token } = use(params);
  const [done, setDone] = useState<null | { kind: string; booking?: string | null }>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const optOut = kind === "o";
  if (kind !== "o" && kind !== "i") return <div className="wrap section"><p>This link isn&apos;t valid.</p></div>;
  const press = async () => {
    setBusy(true); setErr(null);
    try { const r = await api<{ kind: string; booking?: string | null }>("POST", "/api/public/leadfinder/link", { token, kind }); setDone(r); if (r.booking) window.location.href = r.booking; }
    catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="wrap section" style={{ maxWidth: 560 }}>
      <div className="card stack" style={{ gap: 12 }}>
        <h1 style={{ fontSize: 24, margin: 0 }}>{optOut ? "Stop these emails" : "Interested?"}</h1>
        {!done ? <>
          <p className="small">{optOut ? "Press the button and you won't get emails like this again — from this sender or anyone else using LeadFinder." : "Press the button and the sender is told at once, so they can get back to you. No more follow-up emails will be sent."}</p>
          <div><button className="btn primary" disabled={busy} onClick={press}>{busy ? "One moment…" : optOut ? "Stop the emails" : "Yes, I'm interested"}</button></div>
        </> : <p>{done.kind === "optout" ? "Done — you won't be emailed again." : done.booking ? "Thanks — taking you to their booking page…" : "Thanks — they've been told and will get back to you soon."}</p>}
        {err && <span className="err">{err}</span>}
        <span className="xs muted">Sent through LeadFinder by Royalman Cloud, on behalf of an independent developer.</span>
      </div>
    </div>
  );
}
