"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";

// One-click unsubscribe from news and offers (the link at the bottom of those emails). A button, not an automatic
// action on page load, so email scanners that open links don't unsubscribe people by accident.
export default function Unsubscribe() {
  const [token, setToken] = useState("");
  const [state, setState] = useState<"ready" | "busy" | "done" | "error">("ready");
  const [err, setErr] = useState("");
  useEffect(() => { setToken(new URLSearchParams(window.location.search).get("t") ?? ""); }, []);
  const go = async () => {
    setState("busy");
    try { await api("POST", "/api/public/unsubscribe", { token }); setState("done"); }
    catch (x: any) { setErr(x.message); setState("error"); }
  };
  return (
    <div className="wrap section" style={{ maxWidth: 480 }}>
      <div className="card stack">
        <h1 style={{ fontSize: 28 }}>Unsubscribe</h1>
        {state === "done" ? <>
          <div className="okmsg" role="status">Done — you won't get news and offers from Royalman Cloud any more.</div>
          <p className="muted small">You'll still get emails about your own orders, payments and domains. Changed your mind? Switch news back on in <Link href="/account/settings">My account → Settings</Link>.</p>
        </> : <>
          <p className="soft">Stop receiving news and offers from Royalman Cloud? Emails about your own orders, payments and domains will still arrive.</p>
          {state === "error" && <div className="err" role="alert">{err}</div>}
          <div><button className="btn primary" disabled={!token || state === "busy"} onClick={go}>{state === "busy" ? "…" : "Unsubscribe from news and offers"}</button></div>
          {!token && <p className="muted xs">This page needs the link from the email.</p>}
        </>}
      </div>
    </div>
  );
}
