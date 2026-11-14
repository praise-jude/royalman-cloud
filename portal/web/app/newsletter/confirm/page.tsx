"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";

// The link in the newsletter confirmation email. A button, not an automatic action on page load, so email scanners
// that open links can't sign someone up who never clicked.
export default function ConfirmNewsletter() {
  const [token, setToken] = useState("");
  const [state, setState] = useState<"ready" | "busy" | "done" | "error">("ready");
  const [err, setErr] = useState("");
  const [email, setEmail] = useState("");
  useEffect(() => { setToken(new URLSearchParams(window.location.search).get("t") ?? ""); }, []);
  const go = async () => {
    setState("busy");
    try { const r = await api<{ email: string }>("POST", "/api/public/newsletter/confirm", { token }); setEmail(r.email); setState("done"); }
    catch (x: any) { setErr(x.message); setState("error"); }
  };
  return (
    <div className="wrap section" style={{ maxWidth: 480 }}>
      <div className="card stack">
        <h1 style={{ fontSize: 28 }}>Confirm your sign-up</h1>
        {state === "done" ? <>
          <div className="okmsg" role="status">You're subscribed — news and offers will come to {email}.</div>
          <p className="muted small">Every email has a one-click unsubscribe link at the bottom. <Link href="/domains">Search for a domain</Link> while you're here.</p>
        </> : <>
          <p className="soft">Get news and offers from Royalman Cloud: deals on domains and hosting, and new services. No spam.</p>
          {state === "error" && <div className="err" role="alert">{err}</div>}
          <div><button className="btn primary" disabled={!token || state === "busy"} onClick={go}>{state === "busy" ? "…" : "Yes, subscribe me"}</button></div>
          {!token && <p className="muted xs">This page needs the link from the email.</p>}
        </>}
      </div>
    </div>
  );
}
