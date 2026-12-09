"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { api, ngn, useApi } from "@/lib/api";
import { useToast } from "@/components/site";

type Listing = { found: { placeId: string; name: string; address: string | null; rating: number | null; reviews: number; photos: number; score: number; fixes: string[]; reviewUrl: string | null }[] };
type RPage = { id: string; business: string; link: string; googleUrl: string | null; active: boolean; listing: Listing | null;
  stats: { asked30: number; opened30: number; rated30: number; avg30: number | null; google30: number };
  responses: { name: string | null; contact: string | null; rating: number | null; feedback: string | null; at: string }[] };
type Data = { access: boolean; pages: RPage[]; maxPages: number; mapsCheck: boolean;
  packages: { id: string; name: string; tagline: string; price: number; billing: string }[];
  sms: { open: boolean; pricePerPage: number; senders: string[] } };

const when = (d: string) => new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });

// Account → Google reviews: your review link and QR code, ask customers, see what they said.
export default function GoogleReviews() {
  const toast = useToast();
  const { data, reload } = useApi<Data>("/api/account/google-reviews");
  const [f, setF] = useState({ business: "", googleUrl: "" });
  const [busy, setBusy] = useState(false);
  if (!data) return <div className="card muted">Loading…</div>;
  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await api("POST", "/api/account/google-reviews/pages", { business: f.business, googleUrl: f.googleUrl || undefined }); toast("Your review page is ready"); setF({ business: "", googleUrl: "" }); reload(); }
    catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="card stack" style={{ gap: 8 }}>
        <h2 style={{ fontSize: 18, margin: 0 }}>Google reviews</h2>
        <span className="small soft">More good reviews put your business higher on Google Maps. Send each customer your review link by WhatsApp or SMS, or print the QR code for your counter. Anyone unhappy can also message you privately, so you can make it right.</span>
        {!data.access && (data.packages.length === 0 ? <span className="small muted">The review collector opens soon.</span> : <>
          {data.packages.map((p) => (
            <div key={p.id} className="row between small" style={{ gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 8 }}>
              <span style={{ flex: "1 1 220px" }}><b>{p.name}</b><span className="xs muted" style={{ display: "block" }}>{p.tagline}</span></span>
              <b>{ngn(p.price)}{p.billing === "monthly" ? " a month" : ""}</b>
            </div>
          ))}
          <div><Link className="btn primary" href="/services">Get it</Link></div>
        </>)}
      </div>

      {data.pages.map((p) => <ReviewCard key={p.id} p={p} data={data} reload={reload} />)}

      {data.access && data.pages.length < data.maxPages && (
        <form className="card stack" style={{ gap: 10 }} onSubmit={create}>
          <h3 style={{ margin: 0 }}>{data.pages.length ? "Add another business or branch" : "Create your review page"}</h3>
          <label className="field">Business name<input className="input" required minLength={2} maxLength={80} value={f.business} onChange={(e) => setF({ ...f, business: e.target.value })} placeholder="Ada Foods, Ikeja" /></label>
          <label className="field">Your Google review link (you can add it later)<input className="input" type="url" maxLength={500} value={f.googleUrl} onChange={(e) => setF({ ...f, googleUrl: e.target.value })} placeholder="https://g.page/r/…/review" /></label>
          <span className="xs muted">Find it in your Google Business Profile: search your business name on Google while signed in → &quot;Ask for reviews&quot; → copy the link.</span>
          <div><button className="btn primary" disabled={busy}>{busy ? "Creating…" : "Create review page"}</button></div>
        </form>
      )}
    </div>
  );
}

function ReviewCard({ p, data, reload }: { p: RPage; data: Data; reload: () => void }) {
  const toast = useToast();
  const [qr, setQr] = useState("");
  const [a, setA] = useState({ name: "", phone: "" });
  const [url, setUrl] = useState(p.googleUrl ?? "");
  const [query, setQuery] = useState(p.business);
  const [busy, setBusy] = useState(false);
  useEffect(() => { QRCode.toDataURL(p.link, { margin: 2, width: 600 }).then(setQr).catch(() => {}); }, [p.link]);
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); reload(); } catch (x: any) { toast(x.message); } finally { setBusy(false); } };
  const base = `/api/account/google-reviews/pages/${p.id}`;
  const ask = (channel: "whatsapp" | "sms") => {
    // Open the tab during the tap, or phones block it once we've waited for the server.
    const tab = channel === "whatsapp" ? window.open("", "_blank") : null;
    run(async () => {
      try {
        const r = await api<{ whatsapp?: string; cost?: number }>("POST", `${base}/ask`, { name: a.name || undefined, phone: a.phone, channel });
        if (r.whatsapp) { if (tab) tab.location.href = r.whatsapp; else window.location.href = r.whatsapp; }
        else toast(`SMS sent (${ngn(r.cost ?? 0)})`);
        setA({ name: "", phone: "" });
      } catch (x) { tab?.close(); throw x; }
    });
  };
  const s = p.stats;
  return (
    <div className="card stack" style={{ gap: 12, opacity: p.active ? 1 : 0.7 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0 }}>{p.business}{p.active ? "" : " · switched off"}</h3>
        <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          <button className="btn sm" onClick={() => navigator.clipboard?.writeText(p.link).then(() => toast("Copied")).catch(() => {})}>Copy link</button>
          <a className="btn sm ghost" href={p.link} target="_blank" rel="noopener noreferrer">Open</a>
          <button className="btn sm ghost" disabled={busy} onClick={() => run(() => api("PATCH", base, { active: !p.active }))}>{p.active ? "Switch off" : "Switch on"}</button>
        </span>
      </div>
      <span className="xs muted" style={{ overflowWrap: "anywhere" }}>{p.link}</span>
      <span className="small">Last 30 days: <b>{s.asked30}</b> asked · <b>{s.rated30}</b> rated{s.avg30 != null ? ` (average ${s.avg30}★)` : ""} · <b>{s.google30}</b> went to Google</span>

      <form className="row" style={{ gap: 8, flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); ask("whatsapp"); }}>
        <input className="input" style={{ flex: "1 1 130px" }} maxLength={60} placeholder="Customer's name" value={a.name} onChange={(e) => setA({ ...a, name: e.target.value })} />
        <input className="input" style={{ flex: "1 1 150px" }} type="tel" required placeholder="0803 123 4567" value={a.phone} onChange={(e) => setA({ ...a, phone: e.target.value })} />
        <button className="btn primary" disabled={busy || !data.access || !p.active}>Ask on WhatsApp</button>
        {data.sms.open && data.sms.senders.length > 0 && <button type="button" className="btn" disabled={busy || !data.access || !p.active || !a.phone} onClick={() => ask("sms")}>Send SMS</button>}
      </form>

      <form className="row" style={{ gap: 8, flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); run(async () => { await api("PATCH", base, { googleUrl: url }); toast("Saved"); }); }}>
        <input className="input" style={{ flex: "1 1 240px" }} type="url" required maxLength={500} placeholder="Your Google review link" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="btn sm" disabled={busy || url === (p.googleUrl ?? "")}>Save Google link</button>
      </form>
      {!p.googleUrl && <span className="small muted">Add your Google review link so customers get the &quot;Post on Google&quot; button.</span>}

      {data.mapsCheck && data.access && (
        <div className="stack" style={{ gap: 8, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
          <b className="small">How you look on Google Maps</b>
          <form className="row" style={{ gap: 8, flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); run(() => api("POST", `${base}/check`, { query })); }}>
            <input className="input" style={{ flex: "1 1 220px" }} required minLength={3} maxLength={200} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Business name and town" />
            <button className="btn sm" disabled={busy}>Check</button>
          </form>
          {p.listing && p.listing.found.length === 0 && <span className="small muted">Not found on Google Maps. Our Google Maps setup can add you.</span>}
          {p.listing?.found.map((l) => (
            <div key={l.placeId} className="small stack" style={{ gap: 2 }}>
              <span><b>{l.name}</b> · score {l.score}/100 · {l.rating ?? "no"} ★ from {l.reviews} review{l.reviews === 1 ? "" : "s"}</span>
              {l.address && <span className="xs muted">{l.address}</span>}
              {l.fixes.map((x) => <span key={x} className="xs">• {x}</span>)}
              {l.reviewUrl && l.reviewUrl !== p.googleUrl && <div><button className="btn sm ghost" disabled={busy} onClick={() => { setUrl(l.reviewUrl!); run(() => api("PATCH", base, { googleUrl: l.reviewUrl })); }}>This is my business — use its review link</button></div>}
            </div>
          ))}
        </div>
      )}

      {qr && (
        <details>
          <summary className="small" style={{ cursor: "pointer" }}>QR code to print</summary>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt={`QR code for ${p.business}'s review page`} width={200} height={200} style={{ display: "block", margin: "10px 0" }} />
          <a className="btn sm" href={qr} download={`review-qr-${p.business.replace(/\W+/g, "-").toLowerCase()}.png`}>Download</a>
        </details>
      )}

      {p.responses.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          <b className="small">What customers said</b>
          {p.responses.map((r, i) => (
            <div key={i} className="small" style={{ borderTop: "1px solid var(--border)", paddingTop: 6, overflowWrap: "anywhere" }}>
              {r.rating ? <span style={{ color: "#f5b301" }}>{"★".repeat(r.rating)} </span> : null}<b>{r.name ?? "A visitor"}</b>
              {r.feedback && <> — &quot;{r.feedback}&quot;</>}
              <span className="xs muted" style={{ display: "block" }}>{when(r.at)}{r.contact ? ` · ${r.contact}` : ""}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
