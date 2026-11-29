"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { api } from "@/lib/api";

type Brand = { slug: string; name: string; logoUrl: string | null; color: string | null; whatsapp: string | null; email: string | null };

// An agency's own page (royalmancloud.com/a/<slug>): its brand, its contact, and sign-up — clients who create an account
// from here are the agency's (remembered in the browser until they register).
export default function AgencyPage() {
  const { slug } = useParams<{ slug: string }>();
  const [a, setA] = useState<Brand | null | undefined>(undefined);
  useEffect(() => {
    api("GET", `/api/public/agency/${encodeURIComponent(slug)}`).then((b: Brand) => { setA(b); try { localStorage.setItem("rc_agency", b.slug); } catch { /* private mode */ } }).catch(() => setA(null));
  }, [slug]);
  if (a === undefined) return <div className="wrap section muted">Loading…</div>;
  if (a === null) return <div className="wrap section stack"><h1>Not found</h1><p className="soft">This agency link isn't active. <Link href="/">Go to Royalman Cloud</Link></p></div>;
  const color = a.color || "#0b1d51";
  const wa = a.whatsapp ? `https://wa.me/${a.whatsapp.replace(/\D/g, "").replace(/^0/, "234")}` : null;
  return (
    <div className="stack" style={{ gap: 0 }}>
      <div style={{ background: color, color: "#fff", padding: "48px 16px" }}>
        <div className="wrap stack" style={{ gap: 14, alignItems: "flex-start" }}>
          {a.logoUrl ? <img src={a.logoUrl} alt={a.name} style={{ maxHeight: 64, maxWidth: 220, objectFit: "contain", background: "#fff", borderRadius: 8, padding: 6 }} /> : null}
          <h1 style={{ fontSize: 36, color: "#fff", margin: 0 }}>{a.name}</h1>
          <p style={{ fontSize: 18, opacity: 0.9, margin: 0, maxWidth: 640 }}>Your website, domain, business email and hosting — set up and looked after by {a.name}.</p>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <Link className="btn" style={{ background: "#fff", color }} href="/register?next=/account">Create your account</Link>
            {wa && <a className="btn ghost" style={{ color: "#fff", borderColor: "#fff" }} href={wa} target="_blank" rel="noopener noreferrer">Chat on WhatsApp</a>}
          </div>
        </div>
      </div>
      <div className="wrap section stack" style={{ gap: 16 }}>
        <div className="grid g3">
          <Link href="/domains" className="card stack"><b>Domains</b><span className="small soft">.com.ng, .ng, .com and more.</span></Link>
          <Link href="/hosting" className="card stack"><b>Hosting</b><span className="small soft">Fast hosting with free HTTPS, a global CDN and a 99.9% uptime promise.</span></Link>
          <Link href="/business-in-a-box" className="card stack"><b>Business-in-a-box</b><span className="small soft">CAC registration, domain, website, email and a US number in one go.</span></Link>
        </div>
        <p className="small muted">{a.name} works with Royalman Cloud for hosting and domains. Prices include {a.name}&apos;s service.{a.email ? <> Questions? <a href={`mailto:${a.email}`}>{a.email}</a></> : null}</p>
      </div>
    </div>
  );
}
