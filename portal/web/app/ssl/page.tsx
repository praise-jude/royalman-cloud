"use client";
import { useState } from "react";
import Link from "next/link";
import { ngn } from "@/lib/api";
import { useServices } from "@/lib/services";
import { ServiceOrderForm } from "@/components/service-order";

// SSL certificates: free Let's Encrypt with our hosting; paid DV / wildcard / OV / EV certificates (service packages
// with category 'ssl') for sites hosted anywhere and for businesses that need a verified company name.
const LEVEL: Record<string, { tag: string; check: string }> = {
  "ssl-dv": { tag: "DV", check: "Domain checked automatically" },
  "ssl-wildcard": { tag: "DV · Wildcard", check: "Domain checked automatically" },
  "ssl-ov": { tag: "OV", check: "Business checked with CAC documents" },
  "ssl-ev": { tag: "EV", check: "Strictest business check + call" },
};

export default function Ssl() {
  const { data } = useServices();
  const [open, setOpen] = useState<string | null>(null);
  const certs = (data?.packages ?? []).filter((p) => p.category === "ssl");
  return (
    <div className="wrap section stack" style={{ gap: 24 }}>
      <div className="stack" style={{ gap: 8, maxWidth: 780 }}>
        <h1 style={{ fontSize: 36 }}>SSL certificates</h1>
        <p className="soft" style={{ fontSize: 18 }}>The padlock in the browser. It encrypts traffic between your visitors and your site — and with OV and EV, it proves your business is real.</p>
      </div>

      <div className="card stack" style={{ gap: 6 }}>
        <h2 style={{ fontSize: 20, margin: 0 }}>Free with our hosting</h2>
        <p className="soft small" style={{ margin: 0 }}>Every site we host gets a Let’s Encrypt certificate, issued and renewed automatically — nothing to buy or install. <Link href="/hosting">See hosting plans</Link>.</p>
      </div>

      <h2 style={{ fontSize: 24, marginBottom: -8 }}>Paid certificates, paid in naira</h2>
      <p className="soft" style={{ margin: 0 }}>For sites hosted anywhere, servers and apps, and for businesses whose banks, payment partners or customers want a verified company name.</p>
      {data && certs.length === 0 && (
        <div className="banner"><b>Paid certificates launch soon.</b> Need OV or EV now? <Link href="/contact?topic=sales">Tell us</Link> and we’ll contact you.</div>
      )}
      <div className="grid g2" style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(min(260px, 100%), 1fr))" }}>
        {certs.map((p) => (
          <div key={p.id} className={`card stack ${p.id === "ssl-ov" ? "hl" : ""}`} style={{ gap: 10 }}>
            <div className="row between" style={{ alignItems: "flex-start", gap: 8 }}><h3 style={{ margin: 0 }}>{p.name}</h3><span className="tag gold">{LEVEL[p.id]?.tag ?? "SSL"}</span></div>
            <p className="soft small" style={{ margin: 0 }}>{p.tagline}</p>
            <div><span className="price" style={{ fontSize: 28 }}>{ngn(p.price)}</span><span className="muted small"> / year</span></div>
            <p className="small" style={{ margin: 0 }}>{p.description}</p>
            <ul className="small soft" style={{ margin: 0, paddingLeft: 18 }}>{p.features.map((f) => <li key={f}>{f}</li>)}</ul>
            <p className="muted xs" style={{ margin: 0 }}>{LEVEL[p.id]?.check}. Usually issued within {p.delivery_days} working day{p.delivery_days > 1 ? "s" : ""} of receiving your details{p.id === "ssl-ov" || p.id === "ssl-ev" ? " and documents" : ""}.</p>
            {open === p.id ? <ServiceOrderForm pkg={p} onDone={() => setOpen(null)} /> : <button className="btn primary" onClick={() => setOpen(p.id)}>Choose</button>}
          </div>
        ))}
      </div>

      <div className="card stack" style={{ gap: 8 }}>
        <h3 style={{ margin: 0 }}>Which one do I need?</h3>
        <ul className="small soft" style={{ margin: 0, paddingLeft: 18 }}>
          <li><b>Hosted with us?</b> You already have free SSL. Choose OV or EV only if a bank, partner or tender asks for a verified company.</li>
          <li><b>DV</b> — any website or app that just needs the padlock. <b>Wildcard</b> — many subdomains (app., shop., api.).</li>
          <li><b>OV</b> — shows your registered company name in the certificate. Needs your CAC number and address.</li>
          <li><b>EV</b> — the strictest check, for banks, fintechs and payment pages. Takes a few days and a short verification call.</li>
        </ul>
        <h3 style={{ margin: "8px 0 0" }}>How it works</h3>
        <ol className="small soft" style={{ margin: 0, paddingLeft: 18 }}>
          <li>Choose a certificate, enter your domain and business details, and pay with Korapay.</li>
          <li>We order it from the certificate authority and guide you through validation (an email or DNS record; documents for OV/EV).</li>
          <li>We send you the certificate and help install it. Renew yearly from <Link href="/account/services">My account → Services</Link>.</li>
        </ol>
      </div>
    </div>
  );
}
