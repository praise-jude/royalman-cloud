"use client";
import { useState } from "react";
import Link from "next/link";
import { ngn } from "@/lib/api";
import { useServices } from "@/lib/services";
import { ServiceOrderForm } from "@/components/service-order";

// Done-for-you services: the customer picks a package, tells us about the business, pays with the rest of the cart,
// and our team does the work. Progress shows under My account → Services. SSL certificates have their own page.

export default function Services() {
  const { data, error } = useServices();
  const [open, setOpen] = useState<string | null>(null);
  const packages = (data?.packages ?? []).filter((p) => p.category !== "ssl");
  return (
    <div className="wrap section stack" style={{ gap: 24 }}>
      <div className="stack" style={{ gap: 8, maxWidth: 760 }}>
        <h1 style={{ fontSize: 36 }}>Get your business online — we do it for you</h1>
        <p className="soft">Business email, a website, and a Google Maps listing, set up by our team on your own domain. Pay once with Korapay, send us your details, and we'll keep you updated on WhatsApp and in your account.</p>
      </div>
      {error && <div className="banner warn">{error}</div>}
      {data && packages.length === 0 && (
        <div className="banner"><b>Our done-for-you services launch soon.</b> Want a website or business email now? <Link href="/contact?topic=sales">Tell us what you need</Link> and we'll get back to you.</div>
      )}
      <div className="grid g3">
        {packages.map((p, i) => (
          <div key={p.id} className={`card stack ${i === 0 && packages.length > 2 ? "hl" : ""}`} style={{ gap: 12 }}>
            <div className="row between" style={{ alignItems: "flex-start" }}><h3>{p.name}</h3>{i === 0 && packages.length > 2 && <span className="tag gold">Best value</span>}</div>
            <p className="soft small" style={{ margin: 0 }}>{p.tagline}</p>
            <div><span className="price" style={{ fontSize: 28 }}>{ngn(p.price)}</span><span className="muted small"> {p.billing === "yearly" ? "/ year" : p.billing === "monthly" ? "/ month" : "one-off"}</span></div>
            <p className="small" style={{ margin: 0 }}>{p.description}</p>
            <ul className="small soft" style={{ margin: 0, paddingLeft: 18 }}>{p.features.map((f) => <li key={f}>{f}</li>)}</ul>
            <p className="muted xs" style={{ margin: 0 }}>Usually ready in {p.delivery_days} working day{p.delivery_days > 1 ? "s" : ""} after we have your details.{p.needs_domain ? " Needs a domain." : ""}</p>
            {open === p.id ? <ServiceOrderForm pkg={p} onDone={() => setOpen(null)} /> : <button className="btn primary" onClick={() => setOpen(p.id)}>Choose</button>}
          </div>
        ))}
        {data && !packages.some((p) => p.id.startsWith("cac-")) && (
          <div className="card stack" style={{ gap: 12, opacity: 0.9 }}>
            <div className="row between" style={{ alignItems: "flex-start" }}><h3>CAC registration</h3><span className="tag gold">Coming soon</span></div>
            <p className="soft small" style={{ margin: 0 }}>Register your business name or limited company with the Corporate Affairs Commission — we do the filing for you, online.</p>
            <ul className="small soft" style={{ margin: 0, paddingLeft: 18 }}><li>Name search and reservation</li><li>Business Name (BN) or Limited company (Ltd)</li><li>Certificate and status report by email</li></ul>
            <Link className="btn" href="/contact?topic=sales">Tell me when it opens</Link>
          </div>
        )}
      </div>

      {packages.length > 0 && (
        <div className="card stack" style={{ gap: 8 }}>
          <h3>How it works</h3>
          <ol className="small soft" style={{ margin: 0, paddingLeft: 18 }}>
            <li>Choose a service and tell us about your business. Add a domain from our shop to the same order if you don't have one.</li>
            <li>Pay securely with Korapay (card or bank transfer).</li>
            <li>We message you on WhatsApp for anything we need, such as your logo, photos or prices.</li>
            <li>Follow progress under <Link href="/account/services">My account → Services</Link>. We email you when it's ready.</li>
          </ol>
        </div>
      )}

      {data && data.partners.length > 0 && (
        <div className="stack" style={{ gap: 12 }}>
          <h2 style={{ fontSize: 24 }}>Recommended tools</h2>
          <p className="muted small" style={{ margin: 0 }}>Services we use and trust. Some links are partner links, which means we may earn a small commission at no extra cost to you.</p>
          <div className="grid g3">
            {data.partners.map((x) => (
              <a key={x.url} className="card stack" style={{ gap: 4, textDecoration: "none", color: "inherit" }} href={x.url} target="_blank" rel="noopener noreferrer sponsored">
                <b>{x.name} ↗</b>{x.note && <span className="soft small">{x.note}</span>}
              </a>
            ))}
          </div>
        </div>
      )}
      <p className="muted small">Questions first? Use the Help chat in your account or <Link href="/contact?topic=sales">contact us</Link>. See our <Link href="/legal/refunds">refund policy</Link>.</p>
    </div>
  );
}
