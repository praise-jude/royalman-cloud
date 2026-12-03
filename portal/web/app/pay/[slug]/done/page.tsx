"use client";
import { Suspense, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { api, ngn } from "@/lib/api";

type S = { status: "pending" | "paid" | "failed" | "expired"; amount: number; title: string; seller: string; name: string };

// Back from Korapay: we ask Korapay ourselves whether it's paid (a redirect alone proves nothing), a few times.
function PayDone() {
  const { slug } = useParams<{ slug: string }>();
  const reference = useSearchParams().get("reference") ?? "";
  const [s, setS] = useState<S | null>(null), [gone, setGone] = useState(false);
  useEffect(() => {
    let n = 0, stop = false;
    const tick = async () => {
      try { const r = await api<S>("GET", `/api/public/pay/status/${encodeURIComponent(reference)}`); setS(r); if (r.status !== "pending" || ++n > 20) return; }
      catch { setGone(true); return; }
      if (!stop) setTimeout(tick, 3000);
    };
    tick();
    return () => { stop = true; };
  }, [reference]);
  return (
    <div className="wrap section" style={{ maxWidth: 560 }}>
      <div className="card stack" style={{ gap: 10 }}>
        {gone ? <><h1 style={{ fontSize: 24 }}>Payment not found</h1><a className="btn" href={`/pay/${slug}`}>Back to the payment page</a></>
          : !s ? <span className="muted">Checking your payment…</span>
          : s.status === "paid" ? <>
            <h1 style={{ fontSize: 26, margin: 0 }}>✅ Payment received</h1>
            <span className="soft">Thank you, {s.name.split(" ")[0]}. {s.seller} has received your payment of <b>{ngn(s.amount)}</b> for &quot;{s.title}&quot;. A receipt from Korapay is in your email.</span>
          </> : s.status === "pending" ? <>
            <h1 style={{ fontSize: 24, margin: 0 }}>Waiting for your bank…</h1>
            <span className="soft">If you paid by transfer it can take a minute. You can close this page — {s.seller} is told as soon as it arrives.</span>
          </> : <>
            <h1 style={{ fontSize: 24, margin: 0 }}>Payment not completed</h1>
            <span className="soft">No money was taken for this attempt.</span>
            <a className="btn primary" href={`/pay/${slug}`}>Try again</a>
          </>}
      </div>
    </div>
  );
}

export default function Page() { return <Suspense><PayDone /></Suspense>; }
