"use client";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { api, ngn } from "@/lib/api";

type Service = { id: string; name: string; durationMin: number; price: number | null; deposit: number };
type Page = { businessName: string; about: string | null; address: string | null; phone: string | null; open: boolean; depositsOpen: boolean; services: Service[]; days: { date: string; weekday: string; open: boolean }[] };

const dayLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const timeLabel = (t: string) => { const [h, m] = t.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };
const length = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m >= 120 ? "s" : ""}${m % 60 ? ` ${m % 60} min` : ""}`);

// A business's booking page (royalmancloud.com/book/<slug>): the client picks a service, a day and a free time, then
// books — paying the deposit on Korapay's secure page when the business asks for one.
export default function BookPage() {
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();
  const [p, setP] = useState<Page | null | undefined>(undefined);
  const [svc, setSvc] = useState<Service | null>(null);
  const [date, setDate] = useState("");
  const [times, setTimes] = useState<string[] | null>(null);
  const [time, setTime] = useState("");
  const [f, setF] = useState({ name: "", phone: "", email: "", note: "" });
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  useEffect(() => { api<Page>("GET", `/api/public/book/${encodeURIComponent(slug)}`).then((x) => { setP(x); if (x.services.length === 1) setSvc(x.services[0]); }).catch(() => setP(null)); }, [slug]);
  useEffect(() => {
    setTimes(null); setTime("");
    if (!svc || !date) return;
    api<{ times: string[] }>("GET", `/api/public/book/${encodeURIComponent(slug)}/times?service=${svc.id}&date=${date}`).then((r) => setTimes(r.times)).catch(() => setTimes([]));
  }, [slug, svc, date]);

  if (p === undefined) return <div className="wrap section"><div className="card muted">Loading…</div></div>;
  if (p === null) return <div className="wrap section"><div className="card stack"><h1 style={{ fontSize: 24 }}>Booking page not found</h1><span className="soft">Check the link with the business that sent it.</span></div></div>;
  const needsDeposit = !!svc && svc.deposit > 0;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); if (!svc || !date || !time) return;
    setErr(""); setBusy(true);
    try {
      const r = await api<{ code: string; confirmed?: boolean; checkoutUrl?: string }>("POST", `/api/public/book/${encodeURIComponent(slug)}`,
        { serviceId: svc.id, date, time, name: f.name, phone: f.phone, email: f.email || undefined, note: f.note || undefined });
      if (r.checkoutUrl) window.location.href = r.checkoutUrl;
      else router.push(`/book/${encodeURIComponent(slug)}/done?code=${r.code}`);
    } catch (x: any) {
      setErr(x.message); setBusy(false);
      if (/taken|no longer free/i.test(x.message)) { const d = date; setDate(""); setTimeout(() => setDate(d), 0); }
    }
  };
  return (
    <div className="wrap section" style={{ maxWidth: 640 }}>
      <div className="card stack" style={{ gap: 14 }}>
        <span className="small muted">Book an appointment</span>
        <h1 style={{ fontSize: 26, margin: 0 }}>{p.businessName}</h1>
        {p.about && <p className="soft" style={{ margin: 0, whiteSpace: "pre-wrap" }}>{p.about}</p>}
        {(p.address || p.phone) && <span className="small soft">{[p.address, p.phone].filter(Boolean).join(" · ")}</span>}
        {!p.open ? <div className="banner">{p.businessName} isn&apos;t taking online bookings right now.{p.phone ? ` Call ${p.phone}.` : ""}</div>
          : !p.services.length ? <div className="banner">No services to book yet.</div> : <>
            <div className="stack" style={{ gap: 6 }}>
              <b className="small">1. Choose a service</b>
              {p.services.map((s) => (
                <button key={s.id} type="button" className={`btn ${svc?.id === s.id ? "primary" : "ghost"}`} style={{ justifyContent: "space-between", height: "auto", padding: "10px 14px", textAlign: "left" }} onClick={() => setSvc(s)}>
                  <span>{s.name}<span className="xs" style={{ display: "block", opacity: 0.8 }}>{length(s.durationMin)}{s.deposit > 0 ? ` · ${ngn(s.deposit)} deposit to book` : ""}</span></span>
                  {s.price != null && <b>{ngn(s.price)}</b>}
                </button>
              ))}
            </div>
            {svc && (
              <div className="stack" style={{ gap: 6 }}>
                <b className="small">2. Choose a day</b>
                <div className="row" style={{ gap: 6, overflowX: "auto", flexWrap: "nowrap", paddingBottom: 4 }}>
                  {p.days.filter((d) => d.open).map((d) => (
                    <button key={d.date} type="button" className={`btn sm ${date === d.date ? "primary" : "ghost"}`} style={{ flex: "0 0 auto" }} onClick={() => setDate(d.date)}>{dayLabel(d.date)}</button>
                  ))}
                </div>
              </div>
            )}
            {svc && date && (
              <div className="stack" style={{ gap: 6 }}>
                <b className="small">3. Choose a time</b>
                {times === null ? <span className="small muted">Checking free times…</span>
                  : !times.length ? <span className="small muted">No free times that day — try another day.</span>
                  : <div className="row" style={{ gap: 6 }}>{times.map((t) => <button key={t} type="button" className={`btn sm ${time === t ? "primary" : "ghost"}`} onClick={() => setTime(t)}>{timeLabel(t)}</button>)}</div>}
              </div>
            )}
            {svc && date && time && (
              <form className="stack" style={{ gap: 10 }} onSubmit={submit}>
                <b className="small">4. Your details</b>
                <span className="small soft">{svc.name} · {dayLabel(date)} at {timeLabel(time)}</span>
                <label className="field">Your name<input className="input" required minLength={2} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
                <label className="field">Phone (WhatsApp if you have it)<input className="input" type="tel" required minLength={7} maxLength={30} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
                <label className="field">Email {needsDeposit ? "(for your receipt and reminder)" : "(optional, for a reminder)"}<input className="input" type="email" required={needsDeposit} maxLength={160} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
                <label className="field">Note (optional)<input className="input" maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="Anything they should know" /></label>
                {needsDeposit && !p.depositsOpen && <div className="banner">Online deposits are paused right now. Please contact {p.businessName} to book.</div>}
                {err && <div className="banner">{err}</div>}
                <button className="btn primary" disabled={busy || (needsDeposit && !p.depositsOpen)}>{busy ? (needsDeposit ? "Opening secure payment…" : "Booking…") : needsDeposit ? `Pay ${ngn(svc.deposit)} deposit and book` : "Book now"}</button>
                {needsDeposit && <span className="xs muted">Your time is held for 30 minutes while you pay by card, bank transfer or USSD on Korapay&apos;s secure page. The deposit goes to {p.businessName}; your card details are never seen by them. Ask them about refunds if you can&apos;t come.</span>}
              </form>
            )}
          </>}
      </div>
      <p className="xs muted" style={{ textAlign: "center", marginTop: 12 }}>Bookings by <a href="/bookings">Royalman Cloud</a></p>
    </div>
  );
}
