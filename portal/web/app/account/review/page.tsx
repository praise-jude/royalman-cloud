"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api, useApi } from "@/lib/api";

type Mine = { canReview: boolean; review: { rating: number; body: string; display_name: string; business: string | null; status: "pending" | "approved" | "hidden" } | null };

export default function Review() {
  const { data, error, reload } = useApi<Mine>("/api/account/review");
  const [f, setF] = useState({ rating: 5, body: "", displayName: "", business: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    const r = data?.review;
    if (r) setF({ rating: r.rating, body: r.body, displayName: r.display_name, business: r.business ?? "" });
  }, [data?.review]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try { await api("PUT", "/api/account/review", { ...f, business: f.business || undefined }); setMsg({ ok: true, text: "Thank you! Your review will appear on our website once we've checked it." }); await reload(); }
    catch (x: any) { setMsg({ ok: false, text: x.message }); }
    finally { setBusy(false); }
  };

  return (
    <>
      <h1 style={{ fontSize: 30 }}>Review us</h1>
      {error && <div className="banner warn">{error}</div>}
      {data && !data.canReview && <div className="card soft">Reviews open after your first paid order. <Link href="/domains">Find a domain</Link> or see our <Link href="/services">services</Link>.</div>}
      {data?.canReview && (
        <form onSubmit={save} className="card stack" style={{ gap: 14, maxWidth: 620 }}>
          <p className="soft small" style={{ margin: 0 }}>Tell other business owners how we did. Your review shows on our home page with the name you choose below, never your email.</p>
          {data.review && <div className="small">Status: <b>{data.review.status === "approved" ? "Published on our website" : data.review.status === "pending" ? "Waiting for our check" : "Not shown"}</b>{data.review.status === "approved" && " · changing it sends it back for a quick check"}</div>}
          <div role="radiogroup" aria-label="Rating" style={{ display: "flex", gap: 4 }}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button type="button" key={n} role="radio" aria-checked={f.rating === n} aria-label={`${n} star${n > 1 ? "s" : ""}`} onClick={() => setF({ ...f, rating: n })}
                style={{ background: "none", border: 0, cursor: "pointer", fontSize: 30, lineHeight: 1, padding: 2, color: n <= f.rating ? "var(--gold, #E9B949)" : "var(--line, #444)" }}>★</button>
            ))}
          </div>
          <label className="field">Your review<textarea className="input" required minLength={20} maxLength={1000} rows={5} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} style={{ height: "auto", padding: "10px 12px", fontFamily: "inherit" }} placeholder="What did we help you with? How was it?" /></label>
          <label className="field">Name to show<input className="input" required minLength={2} maxLength={60} value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} placeholder="e.g. Ada O." /></label>
          <label className="field">Business and city (optional)<input className="input" maxLength={80} value={f.business} onChange={(e) => setF({ ...f, business: e.target.value })} placeholder="e.g. Ada's Fabrics, Aba" /></label>
          <div><button className="btn primary" disabled={busy}>{busy ? "Sending…" : data.review ? "Update my review" : "Send my review"}</button></div>
          {msg && <div className={msg.ok ? "okmsg" : "err"} role={msg.ok ? "status" : "alert"}>{msg.text}</div>}
        </form>
      )}
    </>
  );
}
