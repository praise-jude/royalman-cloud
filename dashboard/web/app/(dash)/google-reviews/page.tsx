"use client";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { C, Card, Loading, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

// Google reviews & Maps: who uses the review collector, free access, and a listing check to show a prospect.
type Found = { placeId: string; name: string; address: string | null; phone: string | null; rating: number | null; reviews: number; score: number; fixes: string[]; reviewUrl: string | null };
type Data = {
  pages: { id: string; business: string; link: string; customer: string; email: string; active: boolean; stats: { asked30: number; rated30: number; avg30: number | null; google30: number } }[];
  access: { id: string; name: string; email: string; note: string | null }[];
  packages: { id: string; name: string; price: number; billing: string; active: boolean }[];
  mapsCheck: boolean;
};
const naira = (kobo: number) => `₦${(kobo / 100).toLocaleString("en-NG")}`;

export default function GoogleReviewsAdmin() {
  const can = useCan();
  const { run } = useActions();
  const { data, error, reload } = useApi<Data>("/api/google-reviews", { interval: 60000 });
  const [email, setEmail] = useState("");
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found[] | null>(null);
  if (!data) return <Loading error={error} />;
  const give = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await run(() => api("POST", "/api/google-reviews/access", { email }), "Free access given")) { setEmail(""); reload(); }
  };
  const check = async (e: React.FormEvent) => {
    e.preventDefault(); setFound(null);
    await run(async () => setFound((await api<{ found: Found[] }>("POST", "/api/google-reviews/check", { query })).found), "Checked");
  };
  return (
    <div className="screen" style={{ gap: 14 }}>
      <Card title="What's on sale" note="Switch these on or change the price in Client services.">
        {data.packages.map((p) => (
          <div key={p.id} className="small" style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <span>{p.name} · {naira(p.price)}{p.billing === "monthly" ? " a month" : " once"}</span>
            <span style={{ color: p.active ? C.ok : C.warn }}>{p.active ? "On sale" : "Off"}</span>
          </div>
        ))}
      </Card>

      <Card title="Check a business on Google Maps" note="Show a shop owner what's wrong with their listing, then sell them the setup.">
        {!data.mapsCheck ? <div className="small" style={{ color: C.dim }}>Off until a Google Places API key is added to the server (GOOGLE_PLACES_API_KEY). The review collector works without it.</div> : (
          <form onSubmit={check} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input className="input" style={{ flex: "1 1 240px" }} required minLength={3} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Business name and town" />
            <button className="btn primary sm" disabled={!can("billing.manage")}>Check</button>
          </form>
        )}
        {found?.length === 0 && <div className="small">Not found on Google Maps — a good reason to buy the setup.</div>}
        {found?.map((f) => (
          <div key={f.placeId} className="small" style={{ display: "grid", gap: 3, marginTop: 10 }}>
            <b>{f.name} · {f.score}/100</b>
            <span style={{ color: C.dim }}>{[f.address, f.phone, `${f.rating ?? "no"} ★ (${f.reviews})`].filter(Boolean).join(" · ")}</span>
            {f.fixes.map((x) => <span key={x}>• {x}</span>)}
            {f.reviewUrl && <span style={{ color: C.dim, overflowWrap: "anywhere" }}>Review link: {f.reviewUrl}</span>}
          </div>
        ))}
      </Card>

      <Card title="Free access" note="For your own businesses or a trial. The person must already have an account on royalmancloud.com.">
        {can("billing.manage") && (
          <form onSubmit={give} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input className="input" style={{ flex: "1 1 240px" }} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Customer's account email" />
            <button className="btn primary sm">Give free access</button>
          </form>
        )}
        {data.access.map((a) => (
          <div key={a.id} className="small" style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 8 }}>
            <span>{a.name} · {a.email}</span>
            {can("billing.manage") && <button className="btn sm" onClick={async () => { if (await run(() => api("DELETE", `/api/google-reviews/access/${a.id}`), "Removed")) reload(); }}>Remove</button>}
          </div>
        ))}
      </Card>

      <Card title="Review pages" note="Last 30 days.">
        {data.pages.length === 0 && <div className="small" style={{ color: C.dim }}>None yet.</div>}
        {data.pages.map((p) => (
          <div key={p.id} className="small" style={{ display: "grid", gap: 2, marginTop: 8 }}>
            <span><b>{p.business}</b>{p.active ? "" : " (off)"} · <a href={p.link} target="_blank" rel="noopener noreferrer">open</a></span>
            <span style={{ color: C.dim }}>{p.customer} · {p.email} · {p.stats.asked30} asked · {p.stats.rated30} rated{p.stats.avg30 != null ? ` (${p.stats.avg30}★)` : ""} · {p.stats.google30} to Google</span>
          </div>
        ))}
      </Card>
    </div>
  );
}
