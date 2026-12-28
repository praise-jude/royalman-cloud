"use client";
import { useEffect, useState } from "react";
import { api, useApi } from "@/lib/api";

// "Sign in" from the VS Code extension (or the Chrome extension, or the Windows desktop app) lands here: the signed-in
// customer presses Connect, a CodeFix key is made and handed straight back (vscode://…, royalman-codefix://…), so nobody
// copies or pastes a key.
const SCHEMES = ["vscode", "vscode-insiders", "cursor", "windsurf", "chrome", "royalman-codefix"];
const NAMES: Record<string, string> = { vscode: "VS Code", chrome: "Chrome", "royalman-codefix": "the CodeFix app" };

export default function Connect() {
  const { data } = useApi<{ onSale: boolean; emailVerified: boolean }>("/api/account/codefix");
  const [q, setQ] = useState<{ state: string; scheme: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const state = (p.get("state") ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 64);
    const scheme = SCHEMES.includes(p.get("scheme") ?? "") ? p.get("scheme")! : "vscode";
    setQ({ state, scheme });
  }, []);
  const name = q ? NAMES[q.scheme] ?? "VS Code" : "";
  if (!q || !data) return <p className="muted">Loading…</p>;
  if (!q.state) return <div className="banner warn">Open this page from VS Code, Chrome or the CodeFix app: press <b>Sign in</b> there.</div>;
  const back = (key: string) => `${q.scheme}://royalmancloud.royalman-codefix/auth?state=${q.state}&key=${encodeURIComponent(key)}`;
  const connect = async () => {
    setBusy(true); setErr("");
    try {
      const r = await api<{ token: string }>("POST", "/api/account/codefix/tokens", { name: q.scheme === "royalman-codefix" ? "Desktop app" : q.scheme === "vscode" ? "VS Code" : q.scheme === "chrome" ? "Chrome" : q.scheme });
      if (q.scheme === "chrome") {
        // The CodeFix Chrome extension listens on this page only, and checks the sign-in code it started with.
        window.postMessage({ source: "royalman-codefix", state: q.state, key: r.token }, window.location.origin);
        setDone("chrome");
        return;
      }
      setDone(back(r.token));
      window.location.href = back(r.token);
    } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="card stack" style={{ gap: 12, maxWidth: 560 }}>
      <h1 style={{ fontSize: 26 }}>Connect {name} to CodeFix</h1>
      {!data.onSale ? <p className="muted">CodeFix opens soon.</p> : done === "chrome" ? (
        <p><b>Done.</b> Chrome is connected. Go back to the CodeFix panel (click the CodeFix icon in Chrome&apos;s toolbar). You can close this tab.</p>
      ) : done ? (
        <>
          <p><b>Done.</b> Your browser should now ask to open {q.scheme === "royalman-codefix" ? "Royalman CodeFix" : "Visual Studio Code"}: press <b>Open</b>. You can close this page after that.</p>
          <p className="small soft">Nothing happened? <a href={done}>Open {q.scheme === "royalman-codefix" ? "the CodeFix app" : "VS Code"} again</a>.</p>
        </>
      ) : (
        <>
          <p className="soft">{name === "the CodeFix app" ? "The CodeFix app" : name} will be able to send code to CodeFix for repair{q.scheme === "royalman-codefix" ? " and, on Student and Pro, work your computer when you ask it to" : ""}. It can&apos;t see your account, pay or change anything else. You can disconnect it any time under My account → CodeFix.</p>
          {!data.emailVerified && <div className="banner warn small">Confirm your account email first (check your inbox), then come back.</div>}
          {err && <div className="banner warn small">{err}</div>}
          <div><button className="btn primary" disabled={busy || !data.emailVerified} onClick={connect}>{busy ? "Connecting…" : q.scheme === "royalman-codefix" ? "Connect the CodeFix app" : `Connect ${name}`}</button></div>
        </>
      )}
    </div>
  );
}
