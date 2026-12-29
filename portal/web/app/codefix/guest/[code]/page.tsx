"use client";
// A guest pass (royalmancloud.com/codefix/guest/<code>): a CodeFix Pro customer shared it; the friend signs in
// (or makes an account) and gets CodeFix Pro free for a few days. One guest pass per person.
import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { api, getMe } from "@/lib/api";

type Pass = { from: string; days: number; used: boolean };

export default function GuestPass() {
  const { code } = useParams<{ code: string }>();
  const router = useRouter();
  const [pass, setPass] = useState<Pass | null>(null);
  const [error, setError] = useState("");
  const [me, setMe] = useState<any | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  useEffect(() => {
    api<Pass>("GET", `/api/public/codefix/guest/${encodeURIComponent(code)}`).then(setPass).catch((x) => setError(x.message));
    getMe().then(setMe);
  }, [code]);
  const here = `/codefix/guest/${encodeURIComponent(code)}`;

  return (
    <main className="wrap" style={{ maxWidth: 560, padding: "48px 16px" }}>
      <div className="card stack" style={{ gap: 14 }}>
        <h1 style={{ fontSize: 28, margin: 0 }}>CodeFix Pro, free for a week</h1>
        {error ? <div className="banner warn">{error}</div>
          : !pass ? <p className="muted">Loading…</p>
          : done ? <>
              <div className="banner">{done}</div>
              <Link className="btn primary" href="/account/codefix">Open CodeFix</Link>
            </>
          : pass.used ? <div className="banner warn">This guest pass has already been used. Ask {pass.from} for another, or see <Link href="/codefix">CodeFix plans</Link>.</div>
          : <>
              <p style={{ margin: 0 }}><b>{pass.from}</b> sent you a guest pass: <b>CodeFix Pro free for {pass.days} days</b> — the strongest AI, big projects, and the most tokens. It works on the website, in VS Code, in Chrome and in the Windows app.</p>
              <p className="small soft" style={{ margin: 0 }}>No card needed. When the {pass.days} days end you go back to the free plan unless you choose to pay. One guest pass per person.</p>
              {me === undefined ? null : me ? (
                <button className="btn primary" disabled={busy} onClick={async () => {
                  setBusy(true); setError("");
                  try { const r = await api<{ until: string }>("POST", `/api/account/codefix/guest/${encodeURIComponent(code)}`); setDone(`You're on CodeFix Pro until ${new Date(r.until).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}. Enjoy!`); }
                  catch (x: any) { setError(x.message); } finally { setBusy(false); }
                }}>{busy ? "Starting…" : "Start my free week"}</button>
              ) : (
                <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                  <button className="btn primary" onClick={() => router.push(`/register?next=${encodeURIComponent(here)}`)}>Create a free account</button>
                  <button className="btn ghost" onClick={() => router.push(`/login?next=${encodeURIComponent(here)}`)}>I have an account — sign in</button>
                </div>
              )}
            </>}
        <p className="xs muted" style={{ margin: 0 }}><Link href="/codefix">What is CodeFix?</Link></p>
      </div>
    </main>
  );
}
