"use client";
// Paystack sends the customer back here. The redirect proves nothing: we ask our server to verify with Paystack.
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { api } from "@/lib/api";

function Return() {
  const p = useSearchParams();
  const reference = p.get("reference") || p.get("trxref") || "";
  const [state, setState] = useState<{ status: string; orderId?: string; note?: string; error?: string }>({ status: "checking" });
  useEffect(() => {
    let tries = 0, stop = false;
    const check = async () => {
      try {
        const r = await api("POST", "/api/account/payments/verify", { reference });
        if (stop) return;
        setState(r);
        if (r.status !== "paid" && ++tries < 6) setTimeout(check, 4000);
      } catch (e: any) { if (!stop) setState({ status: "error", error: e.message }); }
    };
    if (reference) check(); else setState({ status: "error", error: "No payment reference in the link." });
    return () => { stop = true; };
  }, [reference]);
  return (
    <div className="card stack" style={{ maxWidth: 560 }}>
      <h1 style={{ fontSize: 28 }}>{state.status === "paid" ? "Payment confirmed ✓" : state.status === "checking" ? "Confirming your payment…" : state.status === "not_paid" ? "Payment not received yet" : "We couldn't confirm the payment"}</h1>
      {state.status === "paid" && <p className="soft">Thank you. We're now setting up your order — domains show “Registration pending” until the registrar confirms, usually within minutes.</p>}
      {state.status === "not_paid" && <p className="soft">{state.note}</p>}
      {state.error && <p className="err">{state.error}</p>}
      <p className="mono xs muted">Reference: {reference}</p>
      {state.orderId && <Link href={`/account/orders/${state.orderId}`} className="btn primary" style={{ alignSelf: "flex-start" }}>View order</Link>}
    </div>
  );
}
export default function Page() { return <Suspense><Return /></Suspense>; }
