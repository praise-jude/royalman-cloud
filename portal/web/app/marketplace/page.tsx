"use client";
import Link from "next/link";
import { useState } from "react";
import { useApi } from "@/lib/api";
import { ListingCard, type Listing } from "@/components/market";

// royalmancloud.com/marketplace: websites for sale. Every listing is checked by our team, and buyers' money is held by
// Royalman until they confirm they have the website.
export default function Marketplace() {
  const [cat, setCat] = useState(""), [q, setQ] = useState("");
  const { data } = useApi<{ open: boolean; feePct: number; categories: string[]; listings: Listing[] }>(`/api/public/market?${new URLSearchParams({ ...(cat ? { category: cat } : {}), ...(q.trim() ? { q: q.trim() } : {}) })}`);
  return (
    <div className="wrap section stack" style={{ gap: 20 }}>
      <div className="stack" style={{ gap: 8, maxWidth: 760 }}>
        <h1 style={{ margin: 0 }}>Buy and sell websites</h1>
        <p className="soft" style={{ margin: 0 }}>Online shops, blogs, apps and business websites for sale in Nigeria. Every listing is checked by our team, and your money is held safely by Royalman until you confirm you have the website.</p>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}><Link className="btn primary" href="/account/marketplace">Sell your website</Link><a className="btn ghost" href="#how">How it works</a></div>
      </div>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <input className="input" style={{ flex: "1 1 220px" }} placeholder="Search websites" value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} />
        <select className="input" style={{ flex: "0 1 220px" }} value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">All categories</option>{(data?.categories ?? []).map((c) => <option key={c}>{c}</option>)}
        </select>
      </div>
      {!data ? <div className="card muted">Loading…</div>
        : !data.listings.length ? <div className="card stack"><b>No websites listed{cat || q ? " that match" : " yet"}.</b><span className="soft small">{data.open ? "Be the first: list yours from your account." : "The marketplace opens soon."}</span></div>
        : <div className="grid g3" style={{ gap: 14 }}>{data.listings.map((l) => <ListingCard key={l.slug} l={l} />)}</div>}
      <div id="how" className="card stack" style={{ gap: 10 }}>
        <h2 style={{ margin: 0, fontSize: 20 }}>How buying works</h2>
        <ol className="soft" style={{ margin: 0, paddingLeft: 20, lineHeight: 1.7 }}>
          <li>Make an offer, or buy at the asking price. The seller accepts.</li>
          <li>You pay by card, bank transfer or USSD. <b>Royalman holds the money</b>; the seller doesn&apos;t get it yet.</li>
          <li>The seller hands the website over: domain, code, hosting and logins, as the listing says.</li>
          <li>You check everything and confirm. Only then is the seller paid. Something wrong? Open a dispute and our team decides.</li>
        </ol>
        <span className="xs muted">Sellers pay a {data?.feePct ?? 5}% fee when the sale completes. Buyers pay nothing extra. Figures like visitors and income come from the seller; ask for proof before you pay.</span>
      </div>
    </div>
  );
}
