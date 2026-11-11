"use client";
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api, authChanged } from "@/lib/api";
import { PasswordInput } from "@/components/password-input";

function Login() {
  const router = useRouter();
  const raw = useSearchParams().get("next");
  const next = raw?.startsWith("/") && !raw.startsWith("//") ? raw : "/account";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"password" | "code">("password");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [remember, setRemember] = useState(true);
  // The email (never the password) is remembered on this device; the browser's password manager does the rest.
  useEffect(() => { try { const e = localStorage.getItem("rc_last_email"); if (e) setEmail(e); } catch {} }, []);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      if (step === "password") {
        const r = await api("POST", "/api/account/login", { email, password, remember });
        try { if (remember) localStorage.setItem("rc_last_email", email); else localStorage.removeItem("rc_last_email"); } catch {}
        if (r.mfa === "required") { setStep("code"); setBusy(false); return; }
      } else await api("POST", "/api/account/login/totp", { code, remember });
      authChanged(); router.replace(next);
    } catch (x: any) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <div className="wrap section" style={{ maxWidth: 440 }}>
      <form className="card stack" onSubmit={submit}>
        <h1 style={{ fontSize: 28 }}>Sign in</h1>
        {step === "password" ? <>
          <label className="field">Email<input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></label>
          <label className="field">Password<PasswordInput autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          <label className="small" style={{ display: "flex", gap: 8, alignItems: "center", color: "var(--soft)" }}><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Keep me signed in on this device</label>
        </> : <label className="field">6-digit code from your authenticator app<input className="input mono" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus /></label>}
        {err && <div className="err" role="alert">{err}</div>}
        <button className="btn primary" disabled={busy}>{busy ? "…" : step === "password" ? "Sign in" : "Verify"}</button>
        <div className="row between small"><Link href={`/forgot-password${email ? `?email=${encodeURIComponent(email)}` : ""}`}>Forgot password?</Link><Link href={`/register${raw ? `?next=${encodeURIComponent(raw)}` : ""}`}>Create an account</Link></div>
      </form>
    </div>
  );
}
export default function Page() { return <Suspense><Login /></Suspense>; }
