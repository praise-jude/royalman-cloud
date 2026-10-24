"use client";
// Local development stand-in for the Paystack checkout page. The API refuses this outside the simulator.
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { api, ngn } from "@/lib/api";

function Simulated() {
  const p = useSearchParams();
  const reference = p.get("reference") ?? "";
  const amount = Number(p.get("amount") ?? 0);
  const next = p.get("next") ?? "/account/payment-return";
  const [err, setErr] = useState<string | null>(null);
  const back = () => { const u = new URL(next, window.location.origin); u.searchParams.set("reference", reference); window.location.href = u.pathname + u.search; };
  return (
    <div className="wrap section" style={{ maxWidth: 460 }}>
      <div className="card stack">
        <span className="tag warn">SIMULATED CHECKOUT · NO REAL MONEY</span>
        <h1 style={{ fontSize: 26 }}>Pay {ngn(amount)}</h1>
        <p className="soft small">This page stands in for Paystack on a development machine. With real Paystack test keys you'd see Paystack's own checkout here.</p>
        <p className="mono xs muted">Reference: {reference}</p>
        {err && <div className="err">{err}</div>}
        <button className="btn primary" onClick={async () => { try { await api("POST", "/api/dev/simulate-payment", { reference }); back(); } catch (x: any) { setErr(x.message); } }}>Simulate successful payment</button>
        <button className="btn" onClick={back}>Cancel (don't pay)</button>
      </div>
    </div>
  );
}
export default function Page() { return <Suspense><Simulated /></Suspense>; }
