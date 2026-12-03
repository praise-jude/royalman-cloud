"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { api, date, ngn } from "@/lib/api";
import { INCLUDE_LABEL, type Listing } from "@/components/market";

type Detail = Listing & { id: string; url: string; description: string; tech: string | null; seller: string; sellerSince: string; sellerSales: number; open: boolean; inspectDays: number; minOffer: number };

// One website for sale: details, and Buy now / Make an offer (signed-in customers).
export default function ListingPage() {
  const { slug } = useParams<{ slug: string }>();
  const [l, setL] = useState<Detail | null | undefined>(undefined);
  const [amount, setAmount] = useState(""), [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false), [err, setErr] = useState(""), [done, setDone] = useState("");
  useEffect(() => { api<Detail>("GET", `/api/public/market/${encodeURIComponent(slug)}`).then(setL).catch(() => setL(null)); }, [slug]);
  if (l === undefined) return <div className="wrap section"><div className="card muted">Loading…</div></div>;
  if (l === null) return <div className="wrap section"><div className="card stack"><h1 style={{ fontSize: 24 }}>This website isn&apos;t listed</h1><Link href="/marketplace">See websites for sale</Link></div></div>;
  const send = async (buyNow: boolean) => {
    setErr(""); setBusy(true);
    try {
      await api("POST", "/api/account/market/offers", { listingId: l.id, buyNow, ...(buyNow ? {} : { amountNaira: Number(amount), message: msg || undefined }) });
      setDone(buyNow ? "Done. Go to your account to pay; we hold the money until you confirm you have the website." : "Offer sent. We'll email you when the seller answers.");
    } catch (x: any) {
      if (x?.status === 401) window.location.href = `/login?next=${encodeURIComponent(`/marketplace/${slug}`)}`;
      else setErr(x.message);
    } finally { setBusy(false); }
  };
  return (
    <div className="wrap section" style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start" }}>
      <div className="card stack" style={{ gap: 12, flex: "999 1 480px", minWidth: 0 }}>
        <Link href="/marketplace" className="small">← All websites</Link>
        {l.image && <img src={l.image} alt={l.title} style={{ width: "100%", maxHeight: 520, objectFit: "contain", borderRadius: 12, background: "var(--surface-2)" }} />}
        <span className="xs muted">{l.category}</span>
        <h1 style={{ margin: 0, fontSize: 28 }}>{l.title}</h1>
        <p className="soft" style={{ margin: 0 }}>{l.summary}</p>
        <a href={l.url} target="_blank" rel="noopener noreferrer nofollow" style={{ overflowWrap: "anywhere" }}>{l.url}</a>
        <div className="grid g3" style={{ gap: 10 }}>
          <div className="card stack" style={{ gap: 2 }}><span className="xs muted">Income / month</span><b>{l.monthlyRevenue ? ngn(l.monthlyRevenue) : "None yet"}</b></div>
          <div className="card stack" style={{ gap: 2 }}><span className="xs muted">Visitors / month</span><b>{l.monthlyVisitors != null ? l.monthlyVisitors.toLocaleString("en-NG") : "Not given"}</b></div>
          <div className="card stack" style={{ gap: 2 }}><span className="xs muted">Built with</span><b>{l.tech || "Not given"}</b></div>
        </div>
        <div className="stack" style={{ gap: 6 }}><b className="small">What you get</b><div className="row" style={{ gap: 6, flexWrap: "wrap" }}>{l.includes.length ? l.includes.map((i) => <span key={i} className="tag ok">{INCLUDE_LABEL[i] ?? i}</span>) : <span className="small muted">Ask the seller</span>}</div></div>
        <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.6 }}>{l.description}</div>
        <span className="xs muted">Income and visitor figures come from the seller. Ask for proof (analytics, bank statements) before you pay.</span>
      </div>
      <div className="card stack" style={{ gap: 12, flex: "1 1 300px", minWidth: 0 }}>
        <span className="price" style={{ fontSize: 30 }}>{ngn(l.price)}</span>
        <span className="small soft">Sold by {l.seller} · member since {date(l.sellerSince)}{l.sellerSales ? ` · ${l.sellerSales} website${l.sellerSales > 1 ? "s" : ""} sold` : ""}</span>
        {l.status !== "live" ? <div className="banner">{l.status === "sold" ? "This website has been sold." : "Someone is buying this website right now."}</div>
          : !l.open ? <div className="banner">The marketplace opens soon.</div>
          : done ? <><div className="banner">{done}</div><Link className="btn primary" href="/account/marketplace">Go to my marketplace</Link></>
          : <>
            <button className="btn primary" disabled={busy} onClick={() => send(true)}>Buy now for {ngn(l.price)}</button>
            {l.acceptsOffers && <form className="stack" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); send(false); }}>
              <span className="small muted">or make an offer</span>
              <input className="input" inputMode="numeric" required placeholder={`Your offer in ₦ (from ${ngn(l.minOffer)})`} value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} />
              <textarea className="input" rows={3} maxLength={500} placeholder="Message to the seller (optional)" value={msg} onChange={(e) => setMsg(e.target.value)} />
              <button className="btn" disabled={busy}>Send offer</button>
            </form>}
            {err && <div className="banner">{err}</div>}
          </>}
        <div className="stack small soft" style={{ gap: 4, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
          <b style={{ color: "var(--text)" }}>Your money is protected</b>
          <span>We hold your payment until you confirm you have the website. You get {l.inspectDays} days after the handover to check it, and our team steps in if there&apos;s a problem.</span>
        </div>
      </div>
    </div>
  );
}
