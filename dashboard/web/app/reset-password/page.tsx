"use client";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { PasswordInput } from "@/components/password-input";

function Reset() {
  const token = useSearchParams().get("token") || "";
  const [pw, setPw] = useState("");
  const [again, setAgain] = useState("");
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.length < 12) return setErr("Use at least 12 characters.");
    if (pw !== again) return setErr("The two passwords are not the same.");
    setBusy(true); setErr(null);
    try { await api("POST", "/api/auth/reset", { token, password: pw }); setDone(true); }
    catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <form onSubmit={submit} className="card" style={{ width: 380, maxWidth: "100%", padding: 24, display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ fontSize: 15, fontWeight: 700 }}>Choose a new password</div>
        {done ? <>
          <div className="small" style={{ lineHeight: 1.55 }}>Done. Your password is changed. Sign in with the new password. You will still need your 6-digit code.</div>
          <a href="/login" className="btn primary" style={{ height: 38, display: "flex", alignItems: "center", justifyContent: "center" }}>Go to sign in</a>
        </> : !token ? <div className="small">This link is not complete. <a href="/forgot">Ask for a new one</a>.</div> : <>
          <label className="field">New password (12 or more characters)<PasswordInput autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} required autoFocus /></label>
          <label className="field">Type it again<PasswordInput autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required /></label>
          {err && <div className="small" style={{ color: "#FF8A7D" }}>{err}</div>}
          <button className="btn primary" style={{ height: 38 }} disabled={busy}>{busy ? "…" : "Save new password"}</button>
        </>}
      </form>
    </div>
  );
}

export default function ResetPage() {
  return <Suspense><Reset /></Suspense>;
}
