"use client";
import { useState } from "react";
import { api } from "@/lib/api";

export default function Forgot() {
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="wrap section" style={{ maxWidth: 440 }}>
      <form className="card stack" onSubmit={async (e) => { e.preventDefault(); setErr(null); try { setMsg((await api("POST", "/api/account/password/forgot", { email })).note); } catch (x: any) { setErr(x.message); } }}>
        <h1 style={{ fontSize: 28 }}>Reset your password</h1>
        {msg ? <div className="okmsg" role="status">{msg}</div> : <>
          <label className="field">Email<input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></label>
          {err && <div className="err">{err}</div>}
          <button className="btn primary">Send reset link</button>
        </>}
      </form>
    </div>
  );
}
