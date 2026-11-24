"use client";
// CAC registration packages (done for the customer by the team), on their own page so people can find them.
import { useState } from "react";
import Link from "next/link";
import { ngn } from "@/lib/api";
import { useServices } from "@/lib/services";
import { ServiceOrderForm } from "@/components/service-order";
import { COMPANY } from "@/lib/company";

export default function CacRegistration() {
  const { data, error } = useServices();
  const [open, setOpen] = useState<string | null>(null);
  const packages = (data?.packages ?? []).filter((p) => p.id.startsWith("cac-"));
  return (
    <div className="wrap section stack" style={{ gap: 22 }}>
      <div className="stack" style={{ gap: 8, maxWidth: 760 }}>
        <span className="tag gold" style={{ alignSelf: "flex-start" }}>Business registration</span>
        <h1 style={{ fontSize: 36 }}>Register your business with CAC — we do it for you</h1>
        <p className="soft">Get your Business Name or Limited company registered with the Corporate Affairs Commission without queues or travel. Pay once, send your details on WhatsApp, and receive your certificate by email.</p>
      </div>
      {error && <div className="banner warn">{error}</div>}
      {data && !packages.length && <div className="banner"><span className="tag gold" style={{ marginRight: 8 }}>Coming soon</span>CAC registration opens soon. <Link href="/contact?topic=sales">Tell us you&apos;re interested</Link>.</div>}
      <div className="grid g3">
        {packages.map((p) => (
          <div key={p.id} className="card stack" style={{ gap: 12 }}>
            <h3 style={{ margin: 0 }}>{p.name}</h3>
            <p className="soft small" style={{ margin: 0 }}>{p.tagline}</p>
            <div><span className="price" style={{ fontSize: 30 }}>{ngn(p.price)}</span><span className="muted small"> one-off, government fees included</span></div>
            <p className="small" style={{ margin: 0 }}>{p.description}</p>
            <ul className="small soft" style={{ margin: 0, paddingLeft: 18 }}>{p.features.map((f) => <li key={f}>{f}</li>)}</ul>
            <p className="muted xs" style={{ margin: 0 }}>Usually ready in {p.delivery_days} working days after we have your details.</p>
            {open === p.id ? <ServiceOrderForm pkg={p} onDone={() => setOpen(null)} /> : (
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <button className="btn primary" onClick={() => setOpen(p.id)}>Register now</button>
                <a className="btn" href={`${COMPANY.whatsappHref}?text=${encodeURIComponent(`Hello Royalman, I have a question about ${p.name}.`)}`} target="_blank" rel="noopener noreferrer">Ask on WhatsApp</a>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="card stack" style={{ gap: 8 }}>
        <h3 style={{ margin: 0 }}>What we need from you</h3>
        <ul className="small soft" style={{ margin: 0, paddingLeft: 18 }}>
          <li>Two or three name choices, in order of preference.</li>
          <li>What the business does, and its address.</li>
          <li>For each owner/director: full name, phone, email, home address, date of birth, a valid ID (NIN slip, voter&apos;s card, driver&apos;s licence or passport), a passport photo and signature.</li>
        </ul>
        <p className="muted xs" style={{ margin: 0 }}>We message you on WhatsApp after payment to collect these. Follow progress under My account → Services.</p>
      </div>
    </div>
  );
}
