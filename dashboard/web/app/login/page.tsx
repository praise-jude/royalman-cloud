"use client";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import QRCode from "qrcode";
import { api } from "@/lib/api";
import { PasswordInput } from "@/components/password-input";

type Step = "password" | "code" | "enrol";

function Login() {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get("next")?.startsWith("/") ? params.get("next")! : "/control";
  const [step, setStep] = useState<Step>("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [enrol, setEnrol] = useState<{ secret: string; qr: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Resume a half-finished sign-in (password done, code pending).
  useEffect(() => {
    api<any>("GET", "/api/auth/me").then((m) => {
      if (m.mfa === "ok") router.replace(next);
      else setStep(m.mfa === "enrol" ? "enrol" : "code");
    }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (step !== "enrol" || enrol) return;
    api<{ secret: string; otpauthUrl: string }>("POST", "/api/auth/totp/setup")
      .then(async (r) => setEnrol({ secret: r.secret, qr: await QRCode.toDataURL(r.otpauthUrl, { margin: 1, width: 220, color: { dark: "#0C0D10", light: "#ECEDEF" } }) }))
      .catch((e) => setErr(e.message));
  }, [step, enrol]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      if (step === "password") {
        const r = await api<{ mfa: string }>("POST", "/api/auth/login", { email, password });
        if (r.mfa === "ok") router.replace(next);
        else setStep(r.mfa === "enrol" ? "enrol" : "code");
      } else if (step === "code") {
        await api("POST", "/api/auth/totp", { code });
        router.replace(next);
      } else {
        await api("POST", "/api/auth/totp/enable", { code });
        router.replace(next);
      }
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <form onSubmit={submit} className="card" style={{ width: 380, maxWidth: "100%", padding: 24, display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
          <img src="/logo-icon.png" alt="" width={32} height={32} style={{ borderRadius: 8, flex: "none" }} />
          <div><div style={{ fontSize: 15, fontWeight: 700 }}>Royalman Cloud</div><div className="note">Private control panel · 2-step sign-in</div></div>
        </div>
        {step === "password" && <>
          <label className="field">Email<input className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
          <label className="field">Password<PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        </>}
        {step === "code" && <label className="field">6-digit code from your authenticator app
          <input className="input mono" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus required /></label>}
        {step === "enrol" && <>
          <div className="small soft" style={{ lineHeight: 1.55 }}>Admins must use two-factor sign-in. Scan this with Google Authenticator, 1Password, Authy or similar, then enter the code it shows.</div>
          {enrol ? <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={enrol.qr} alt="TOTP QR code" width={220} height={220} style={{ borderRadius: 10, alignSelf: "center" }} />
            <div className="mono small muted" style={{ wordBreak: "break-all", textAlign: "center" }}>{enrol.secret}</div>
          </> : <div className="muted small">Generating secret…</div>}
          <label className="field">Code<input className="input mono" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} required /></label>
        </>}
        {err && <div className="small" style={{ color: "#FF8A7D" }}>{err}</div>}
        <button className="btn primary" style={{ height: 38 }} disabled={busy}>{busy ? "…" : step === "password" ? "Sign in" : step === "enrol" ? "Turn on two-factor" : "Verify"}</button>
        {step === "password" && <a href="/forgot" className="small muted" style={{ textAlign: "center" }}>Forgot password?</a>}
        {step !== "password" && <button type="button" className="btn sm" onClick={() => api("POST", "/api/auth/logout").finally(() => { setStep("password"); setCode(""); setEnrol(null); })}>Use a different account</button>}
      </form>
    </div>
  );
}

export default function LoginPage() {
  return <Suspense><Login /></Suspense>;
}
