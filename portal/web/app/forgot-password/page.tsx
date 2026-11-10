"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";

export default function Forgot() {
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { const e = new URLSearchParams(window.location.search).get("email"); if (e) setEmail(e); }, []);
  return (
    <div className="wrap section" style={{ maxWidth: 440 }}>
      <form className="card stack" onSubmit={async (e) => { e.preventDefault(); setErr(null); try { setMsg((await api("POST", "/api/account/password/forgot", { email })).note); } catch (x: any) { setErr(x.message); } }}>
        <h1 style={{ fontSize: 28 }}>Reset your password</h1>
        {msg ? <div className="okmsg" role="status">{msg}</div> : <>
          <label className="field">Email<input className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></label>
          {err && <div className="err">{err}</div>}
          <button className="btn primary">Send reset link</button>
          <p className="muted xs">We'll email you a link to choose a new password. It works once and expires after a short time.</p>
        </>}
        <div className="small"><Link href="/login">Back to sign in</Link></div>
      </form>
    </div>
  );
}
