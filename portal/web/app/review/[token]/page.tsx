"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { api } from "@/lib/api";

type Invite = { name: string; expired: boolean; review: { rating: number; body: string; displayName: string; business: string | null; status: string } | null };

// royalmancloud.com/review/<token>: the link sent by email or WhatsApp. No sign-in; the review waits for approval.
export default function ReviewInvite() {
  const { token } = useParams<{ token: string }>();
  const [inv, setInv] = useState<Invite | null | undefined>(undefined);
  const [f, setF] = useState({ rating: 0, body: "", displayName: "", business: "" });
  const [state, setState] = useState<"form" | "sent">("form");
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  useEffect(() => {
    api<Invite>("GET", `/api/public/review-invite/${encodeURIComponent(token)}`).then((r) => {
      setInv(r);
      const first = (r.name || "").trim().split(/\s+/)[0] ?? "";
      setF(r.review ? { rating: r.review.rating, body: r.review.body, displayName: r.review.displayName, business: r.review.business ?? "" } : { rating: 0, body: "", displayName: first, business: "" });
    }).catch(() => setInv(null));
  }, [token]);
  const box = (children: React.ReactNode) => <div className="wrap section" style={{ maxWidth: 560 }}><div className="card stack" style={{ gap: 14 }}>{children}</div></div>;
  if (inv === undefined) return box(<span className="muted">Loading…</span>);
  if (inv === null) return box(<><h1 style={{ fontSize: 24, margin: 0 }}>Review link not found</h1><span className="soft">Check the link in the message we sent you, or <Link href="/contact">contact us</Link>.</span></>);
  if (inv.review?.status === "approved") return box(<><h1 style={{ fontSize: 24, margin: 0 }}>Thank you!</h1><span className="soft">Your review is on our website. <Link href="/">See it on the home page</Link>.</span></>);
  if (inv.expired) return box(<><h1 style={{ fontSize: 24, margin: 0 }}>This link has expired</h1><span className="soft">Ask us for a new one on WhatsApp or by email: <Link href="/contact">contact us</Link>.</span></>);
  if (state === "sent") return box(<><h1 style={{ fontSize: 24, margin: 0 }}>Thank you{f.displayName ? `, ${f.displayName}` : ""}!</h1><span className="soft">We&apos;ve received your review. It will appear on our website once we&apos;ve checked it.</span><Link className="btn" href="/">Back to Royalman Cloud</Link></>);
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); setErr("");
    if (!f.rating) return setErr("Tap the stars to choose a rating.");
    setBusy(true);
    try { await api("POST", `/api/public/review-invite/${encodeURIComponent(token)}`, { ...f, business: f.business || undefined }); setState("sent"); }
    catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  return box(
    <form onSubmit={send} className="stack" style={{ gap: 14 }}>
      <h1 style={{ fontSize: 26, margin: 0 }}>{inv.name ? `Hi ${inv.name.split(/\s+/)[0]}, how` : "How"} did we do?</h1>
      <span className="soft">Your review helps other Nigerian businesses choose Royalman Cloud. It takes a minute.{inv.review ? " You can change the review you sent before." : ""}</span>
      <div role="group" aria-label="Your rating" style={{ display: "flex", gap: 4 }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" aria-label={`${n} star${n > 1 ? "s" : ""}`} onClick={() => setF({ ...f, rating: n })}
            style={{ fontSize: 34, background: "none", border: 0, cursor: "pointer", color: "#E9B949", opacity: n <= f.rating ? 1 : 0.3, padding: 2 }}>★</button>
        ))}
      </div>
      <label className="stack" style={{ gap: 6 }}><span>Your review</span>
        <textarea className="input" rows={5} required minLength={10} maxLength={1000} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} placeholder="What did we do for you, and how did it go?" /></label>
      <label className="stack" style={{ gap: 6 }}><span>Name to show</span>
        <input className="input" required minLength={2} maxLength={60} value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} placeholder="e.g. Chidi O." /></label>
      <label className="stack" style={{ gap: 6 }}><span>Business and city (optional)</span>
        <input className="input" maxLength={80} value={f.business} onChange={(e) => setF({ ...f, business: e.target.value })} placeholder="e.g. Chidi Autos, Enugu" /></label>
      {err && <div className="banner">{err}</div>}
      <button className="btn primary" disabled={busy}>{busy ? "Sending…" : "Send my review"}</button>
    </form>
  );
}
