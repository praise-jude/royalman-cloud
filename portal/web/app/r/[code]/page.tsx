"use client";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { api } from "@/lib/api";

type Page = { business: string; googleUrl: string | null; open: boolean; name: string | null; rating: number | null };

// A business's review page (royalmancloud.com/r/<code>). Google's rules: EVERY visitor gets the Google button, whatever
// stars they tap; the private message is offered beside it, never instead of it.
export default function ReviewPage() {
  const { code } = useParams<{ code: string }>();
  const [p, setP] = useState<Page | null | undefined>(undefined);
  const [t, setT] = useState("");
  const [rating, setRating] = useState(0);
  const [msg, setMsg] = useState({ feedback: "", contact: "" });
  const [sent, setSent] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("t") ?? "";
    setT(token);
    api<Page>("GET", `/api/public/review/${encodeURIComponent(code)}${token ? `?t=${encodeURIComponent(token)}` : ""}`).then((r) => { setP(r); setRating(r.rating ?? 0); }).catch(() => setP(null));
  }, [code]);
  if (p === undefined) return <div className="wrap section"><div className="card muted">Loading…</div></div>;
  if (p === null) return <div className="wrap section"><div className="card stack"><h1 style={{ fontSize: 24 }}>Review page not found</h1><span className="soft">Check the link with the business that sent it.</span></div></div>;
  const send = async (body: object) => {
    const r = await api<{ t: string }>("POST", `/api/public/review/${encodeURIComponent(code)}`, { ...(t ? { t } : {}), ...body });
    setT(r.t);
  };
  const star = async (n: number) => { setRating(n); setErr(""); try { await send({ rating: n }); } catch (x: any) { setErr(x.message); } };
  const tell = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try { await send({ feedback: msg.feedback, contact: msg.contact || undefined }); setSent(true); } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="wrap section" style={{ maxWidth: 520 }}>
      <div className="card stack" style={{ gap: 14, textAlign: "center" }}>
        <h1 style={{ fontSize: 26, margin: 0 }}>{p.business}</h1>
        {!p.open ? <div className="banner">This review page is closed right now.</div> : <>
          <span className="soft">{p.name ? `Hi ${p.name}, how` : "How"} did we do?</span>
          <div role="group" aria-label="Your rating" style={{ display: "flex", justifyContent: "center", gap: 4 }}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" onClick={() => star(n)} aria-label={`${n} star${n > 1 ? "s" : ""}`} aria-pressed={rating === n}
                style={{ background: "none", border: 0, cursor: "pointer", fontSize: 44, lineHeight: 1, padding: 4, color: n <= rating ? "#f5b301" : "var(--border)" }}>★</button>
            ))}
          </div>
          {p.googleUrl && <>
            <a className="btn primary" href={p.googleUrl} target="_blank" rel="noopener noreferrer" onClick={() => { send({ google: true }).catch(() => {}); }}>Post your review on Google</a>
            <span className="xs muted">It takes 30 seconds and helps other people find us.</span>
          </>}
          {sent ? <div className="banner">Thank you — your message went straight to {p.business}.</div> : (
            <form className="stack" style={{ gap: 8, textAlign: "left", borderTop: "1px solid var(--border)", paddingTop: 12 }} onSubmit={tell}>
              <label className="field">Or tell us privately<textarea className="input" rows={3} required minLength={3} maxLength={1000} value={msg.feedback} onChange={(e) => setMsg({ ...msg, feedback: e.target.value })} placeholder={rating && rating < 4 ? "What went wrong? We want to make it right." : "Anything you'd like us to know?"} /></label>
              <label className="field">Your phone or email, if you want a reply (optional)<input className="input" maxLength={100} value={msg.contact} onChange={(e) => setMsg({ ...msg, contact: e.target.value })} /></label>
              <button className="btn" disabled={busy}>{busy ? "Sending…" : "Send private message"}</button>
            </form>
          )}
          {err && <div className="banner">{err}</div>}
        </>}
        <span className="xs muted">Review page by <a href="/">Royalman Cloud</a></span>
      </div>
    </div>
  );
}
