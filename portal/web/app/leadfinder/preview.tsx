"use client";
// Website-first: a developer types their website and sees, before signing up, what we think they offer and the open
// leads that fit (what each business needs, never who it is), plus a sample message.
import { useState } from "react";
import Link from "next/link";
import { api, ngn, useApi } from "@/lib/api";

type Lead = { id: string; industry: string; city: string; state: string; countryName: string; score: number; band: string; findings: { code: string; title: string }[]; opportunities: string[] };
type Preview = { site: string; name: string | null; skills: Record<string, string>; detected: boolean; country: string; countryName: string; city: string | null; open: number; matching: number; leads: Lead[]; sample: string | null; freeLeads: number };

export function LeadPreview() {
  const [site, setSite] = useState("");
  const [p, setP] = useState<Preview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      const r = await api<Preview>("POST", "/api/public/leadfinder/preview", { website: site });
      setP(r);
      // Fills in the developer application after sign-up.
      try { localStorage.setItem("lf-onboard", JSON.stringify({ skills: Object.keys(r.skills), portfolio: r.site, country: r.country, city: r.city ?? "" })); } catch { /* private mode */ }
    } catch (x: any) { setErr(x.message); setP(null); } finally { setBusy(false); }
  };
  const next = encodeURIComponent("/account/leadfinder");
  return (
    <div className="card stack" style={{ gap: 12, margin: "20px 0" }}>
      <b style={{ fontSize: 17 }}>See your leads first — type your website</b>
      <form className="row" onSubmit={go}>
        <input className="input" style={{ flex: 1, minWidth: 220 }} placeholder="yourstudio.com.ng" value={site} onChange={(e) => setSite(e.target.value)} />
        <button className="btn primary" disabled={busy || site.trim().length < 4}>{busy ? "Looking…" : "Show my leads"}</button>
      </form>
      <span className="xs muted">We read your home page to see what you build and where you are. No sign-up needed.</span>
      {err && <span className="err">{err}</span>}
      {p && <div className="stack" style={{ gap: 10 }}>
        <div className="small">{p.name ? <b>{p.name}</b> : p.site}: {p.detected ? <>you offer <b>{Object.values(p.skills).join(", ")}</b></> : <>we couldn&apos;t tell what you offer, so we matched website work</>} · {p.city ? `${p.city.replace(/\b\w/g, (x) => x.toUpperCase())}, ` : ""}{p.countryName}</div>
        <div className="small"><b>{p.matching}</b> of <b>{p.open}</b> open leads in {p.countryName} fit what you do.</div>
        {p.leads.map((l) => (
          <div key={l.id} className="card" style={{ padding: 12 }}>
            <div className="row" style={{ gap: 8 }}><span className="tag gold">{l.score} · {l.band}</span><b style={{ textTransform: "capitalize" }}>{l.industry || "Business"}</b><span className="small soft">{[l.city, l.state].filter(Boolean).join(", ")}</span></div>
            <div className="xs muted" style={{ marginTop: 4 }}>{l.findings.map((f) => f.title).join(" · ")}</div>
          </div>
        ))}
        {!p.leads.length && <div className="small muted">No open leads match yet — new ones come every 3 days. Sign up and we&apos;ll alert you.</div>}
        {p.sample && <div className="stack" style={{ gap: 4 }}><span className="small"><b>A message we&apos;d write for the first one</b> (you see the business&apos;s name after you claim it):</span>
          <div className="card small" style={{ whiteSpace: "pre-wrap", padding: 12 }}>{p.sample}</div></div>}
        <div className="row"><Link className="btn primary" href={`/register?next=${next}`}>Get {p.freeLeads} free leads a month</Link><Link className="btn" href={`/login?next=${next}`}>I have an account</Link></div>
      </div>}
    </div>
  );
}

type Plan = { key: string; name: string; price: number; leads: number; emails: number };
export function Plans() {
  const { data } = useApi<{ plans: Plan[] }>("/api/public/leadfinder/results");
  if (!data) return null;
  return (
    <div className="grid g4" style={{ margin: "14px 0" }}>
      {data.plans.map((p) => (
        <div key={p.key} className="card stack" style={{ gap: 6 }}>
          <b>{p.name}</b>
          <div className="stat">{p.price ? ngn(p.price) : "₦0"}<span className="xs muted">{p.price ? " / month" : ""}</span></div>
          <div className="small">{p.leads.toLocaleString()} leads a month</div>
          <div className="small">{p.emails.toLocaleString()} autopilot emails a month</div>
        </div>
      ))}
    </div>
  );
}
