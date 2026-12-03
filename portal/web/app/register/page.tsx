"use client";
import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api, authChanged } from "@/lib/api";
import { PasswordInput } from "@/components/password-input";

function Register() {
  const router = useRouter();
  const raw = useSearchParams().get("next");
  const next = raw?.startsWith("/") && !raw.startsWith("//") ? raw : "/account";
  const [f, setF] = useState({ name: "", email: "", phone: "", password: "", acceptTerms: false });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    // Came through an agency's page (/a/<slug>)? The new account is that agency's client.
    let agency: string | undefined, ref: string | undefined; try { agency = localStorage.getItem("rc_agency") || undefined; ref = localStorage.getItem("rc_ref") || undefined; } catch { /* private mode */ }
    try { await api("POST", "/api/account/register", { ...f, phone: f.phone || undefined, agency, ref }); authChanged(); router.replace(next); }
    catch (x: any) { setErr(x.message); setBusy(false); }
  };
  return (
    <div className="wrap section" style={{ maxWidth: 480 }}>
      <form className="card stack" onSubmit={submit}>
        <h1 style={{ fontSize: 28 }}>Create your account</h1>
        <label className="field">Full name<input className="input" required autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="field">Email<input className="input" type="email" required autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <label className="field">Phone <span className="hint">optional · used for account recovery and registrar contact</span><input className="input" type="tel" autoComplete="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="+234…" /></label>
        <label className="field">Password <span className="hint">at least 10 characters</span><PasswordInput required minLength={10} autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
        <label className="row small" style={{ alignItems: "flex-start", gap: 8 }}>
          <input type="checkbox" checked={f.acceptTerms} onChange={(e) => setF({ ...f, acceptTerms: e.target.checked })} style={{ marginTop: 3 }} />
          <span>I agree to the <Link href="/legal/terms" target="_blank">terms of service</Link>, <Link href="/legal/aup" target="_blank">acceptable use policy</Link> and <Link href="/legal/privacy" target="_blank">privacy policy</Link>.</span>
        </label>
        {err && <div className="err" role="alert">{err}</div>}
        <button className="btn primary" disabled={busy || !f.acceptTerms}>{busy ? "Creating…" : "Create account"}</button>
        <p className="small">Already have an account? <Link href={`/login${raw ? `?next=${encodeURIComponent(raw)}` : ""}`}>Sign in</Link></p>
      </form>
    </div>
  );
}
export default function Page() { return <Suspense><Register /></Suspense>; }
