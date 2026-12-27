"use client";
import { useState } from "react";
import { api, useApi } from "@/lib/api";

// Shown on every My account page while the customer's email isn't confirmed: a new link with one press.
// The server sends at most one link an hour.
export function ConfirmEmailBanner() {
  const { data: me } = useApi<any>("/api/account/me");
  const c = me?.customer;
  if (!c || c.emailVerified) return null;
  return (
    <div className="banner warn small" role="status" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
      <span style={{ flex: 1, minWidth: 220 }}>Please confirm your email <b>{c.email}</b>. Checkout and some tools stay closed until you click the link we emailed you.</span>
      <ResendConfirmationButton />
    </div>
  );
}

export function ResendConfirmationButton() {
  const [state, setState] = useState<{ busy?: boolean; msg?: string; bad?: boolean }>({});
  const send = async () => {
    setState({ busy: true });
    try { await api("POST", "/api/account/resend-confirmation", {}); setState({ msg: "Sent. Check your inbox (and the spam folder). The link works for 48 hours." }); }
    catch (x: any) { setState({ msg: x.message, bad: true }); }
  };
  if (state.msg) return <span className="small" style={{ color: state.bad ? "var(--red, #c0392b)" : undefined }}>{state.msg.charAt(0).toUpperCase() + state.msg.slice(1)}</span>;
  return <button className="btn sm" disabled={state.busy} onClick={send}>{state.busy ? "Sending…" : "Send me a new link"}</button>;
}
