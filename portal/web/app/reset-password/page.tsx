"use client";
import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { PasswordInput } from "@/components/password-input";

function Reset() {
  const token = useSearchParams().get("token") ?? "";
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="wrap section" style={{ maxWidth: 440 }}>
      <form className="card stack" onSubmit={async (e) => { e.preventDefault(); setErr(null); if (password !== again) { setErr("The two passwords don't match."); return; } try { await api("POST", "/api/account/password/reset", { token, password }); setDone(true); } catch (x: any) { setErr(x.message); } }}>
        <h1 style={{ fontSize: 28 }}>Choose a new password</h1>
        {done ? <div className="okmsg">Password changed. <Link href="/login">Sign in</Link></div> : <>
          <label className="field">New password <span className="hint">at least 10 characters</span><PasswordInput minLength={10} required autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          <label className="field">Type it again<PasswordInput minLength={10} required autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></label>
          {again && password !== again && <div className="muted xs">The passwords don't match yet.</div>}
          {err && <div className="err">{err}</div>}
          <button className="btn primary" disabled={!token}>Save password</button>
        </>}
      </form>
    </div>
  );
}
export default function Page() { return <Suspense><Reset /></Suspense>; }
