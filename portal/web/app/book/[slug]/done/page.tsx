"use client";
import { Suspense, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { api, ngn } from "@/lib/api";

type S = { status: "pending" | "confirmed" | "expired" | "cancelled" | "completed" | "no_show"; service: string; startsAt: string; endsAt: string; name: string; deposit: number; code: string; businessName: string; address: string | null; phone: string | null; slug: string };

const when = (d: string) => new Date(d).toLocaleString("en-GB", { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Africa/Lagos" });
const z = (d: string) => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const calendar = (s: S) => `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(`${s.service} — ${s.businessName}`)}&dates=${z(s.startsAt)}/${z(s.endsAt)}&location=${encodeURIComponent(s.address ?? "")}&details=${encodeURIComponent(`Booking ${s.code}`)}`;

// After booking (or back from paying the deposit): we ask Korapay ourselves whether the deposit is paid, a few times.
function BookDone() {
  const { slug } = useParams<{ slug: string }>();
  const code = useSearchParams().get("code") ?? "";
  const [s, setS] = useState<S | null>(null), [gone, setGone] = useState(false);
  useEffect(() => {
    let n = 0, stop = false;
    const tick = async () => {
      try { const r = await api<S>("GET", `/api/public/book/status/${encodeURIComponent(code)}`); setS(r); if (r.status !== "pending" || ++n > 20) return; }
      catch { setGone(true); return; }
      if (!stop) setTimeout(tick, 3000);
    };
    tick();
    return () => { stop = true; };
  }, [code]);
  const back = <a className="btn" href={`/book/${slug}`}>Back to the booking page</a>;
  return (
    <div className="wrap section" style={{ maxWidth: 560 }}>
      <div className="card stack" style={{ gap: 10 }}>
        {gone ? <><h1 style={{ fontSize: 24 }}>Booking not found</h1>{back}</>
          : !s ? <span className="muted">Checking your booking…</span>
          : s.status === "confirmed" || s.status === "completed" ? <>
            <h1 style={{ fontSize: 26, margin: 0 }}>✅ You&apos;re booked</h1>
            <span className="soft">Thank you, {s.name.split(" ")[0]}. {s.businessName} is expecting you.</span>
            <div className="stack" style={{ gap: 4 }}>
              <b>{s.service}</b>
              <span>{when(s.startsAt)}</span>
              {s.address && <span className="small soft">{s.address}</span>}
              {s.deposit > 0 && <span className="small">Deposit paid: <b>{ngn(s.deposit)}</b></span>}
              <span className="xs muted">Booking number {s.code}</span>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <a className="btn primary" href={calendar(s)} target="_blank" rel="noopener noreferrer">Add to Google Calendar</a>
              {s.phone && <a className="btn ghost" href={`tel:${s.phone.replace(/[^\d+]/g, "")}`}>Call {s.businessName}</a>}
            </div>
            <span className="xs muted">If you gave your email, a confirmation is on its way and we&apos;ll remind you the day before. To change or cancel, contact {s.businessName}{s.phone ? ` on ${s.phone}` : ""}.</span>
          </>
          : s.status === "pending" ? <>
            <h1 style={{ fontSize: 24, margin: 0 }}>Waiting for your deposit…</h1>
            <span className="soft">We haven&apos;t received the {ngn(s.deposit)} deposit yet. If you paid by bank transfer it can take a few minutes — this page checks again by itself. Your time is held for 30 minutes.</span>
          </>
          : <>
            <h1 style={{ fontSize: 24, margin: 0 }}>{s.status === "cancelled" ? "This booking was cancelled" : "This booking wasn't completed"}</h1>
            <span className="soft">{s.status === "expired" ? "The deposit wasn't paid in time, so the time was released. If money left your account, contact " + s.businessName + (s.phone ? ` on ${s.phone}` : "") + " with booking number " + s.code + "." : `Contact ${s.businessName}${s.phone ? ` on ${s.phone}` : ""} if you have questions.`}</span>
            {back}
          </>}
      </div>
    </div>
  );
}

export default function Page() {
  return <Suspense fallback={<div className="wrap section"><div className="card muted">Loading…</div></div>}><BookDone /></Suspense>;
}
