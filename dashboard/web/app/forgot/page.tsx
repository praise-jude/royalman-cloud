"use client";
import { useState } from "react";
import { api } from "@/lib/api";

export default function ForgotPage() {
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { const r = await api<{ message: string }>("POST", "/api/auth/forgot", { email }); setMsg(r.message); }
    catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <form onSubmit={submit} className="card" style={{ width: 380, maxWidth: "100%", padding: 24, display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ fontSize: 15, fontWeight: 700 }}>Forgot your password?</div>
        <div className="small soft" style={{ lineHeight: 1.55 }}>Type your email. We will send you a link to choose a new password.</div>
        {msg ? <div className="small" style={{ lineHeight: 1.55 }}>{msg}</div> : <>
          <label className="field">Email<input className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
          {err && <div className="small" style={{ color: "#FF8A7D" }}>{err}</div>}
          <button className="btn primary" style={{ height: 38 }} disabled={busy}>{busy ? "…" : "Send reset link"}</button>
        </>}
        <a href="/login" className="small muted">← Back to sign in</a>
      </form>
    </div>
  );
}
