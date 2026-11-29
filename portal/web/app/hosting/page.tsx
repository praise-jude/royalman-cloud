"use client";
import { useState } from "react";
import Link from "next/link";
import { ngn } from "@/lib/api";
import { cart } from "@/lib/cart";
import { TestModeBanner, useCatalog } from "@/lib/catalog";
import { useToast } from "@/components/site";

export default function Hosting() {
  const { data: cat } = useCatalog();
  const [annual, setAnnual] = useState(true);
  const toast = useToast();
  return (
    <>
      <TestModeBanner cat={cat} />
      <div className="wrap section stack" style={{ gap: 24 }}>
        <div className="stack" style={{ gap: 8 }}>
          <h1 style={{ fontSize: 36 }}>Web hosting</h1>
          <p className="soft">Each site runs in its own isolated container with free SSL and backups. Resource limits are real numbers — nothing “unlimited”.</p>
        </div>
        {cat && !cat.hostingOpen && <div className="banner"><b>Hosting launches soon.</b> Plans and prices are shown for planning. Ordering opens once our servers are verified — <Link href="/contact?topic=sales">ask to be notified</Link>.</div>}
        <div className="row"><button className={`btn sm ${!annual ? "primary" : ""}`} onClick={() => setAnnual(false)}>Monthly</button><button className={`btn sm ${annual ? "primary" : ""}`} onClick={() => setAnnual(true)}>Yearly</button></div>
        <div className="grid g3">
          {cat?.plans.map((p, i) => (
            <div key={p.id} className={`card stack ${i === 1 ? "hl" : ""}`}>
              <div className="row between"><h3>{p.name}</h3>{i === 1 && <span className="tag gold">Popular</span>}</div>
              <p className="soft small">{p.description}</p>
              <div><span className="price" style={{ fontSize: 28 }}>{ngn(annual ? p.price_annual : p.price_monthly)}</span><span className="muted small"> / {annual ? "year" : "month"}</span></div>
              <ul className="small soft" style={{ margin: 0, paddingLeft: 18 }}>
                <li>{p.sites} website{p.sites > 1 ? "s" : ""}</li><li>{p.storage_gb} GB SSD storage</li><li>{p.ram_mb >= 1024 ? `${p.ram_mb / 1024} GB` : `${p.ram_mb} MB`} RAM · {p.cpu} vCPU</li>
                <li>{p.bandwidth_gb} GB monthly traffic</li><li>Backups: {p.backups}</li>{p.features.map((f) => <li key={f}>{f}</li>)}
              </ul>
              <button className="btn primary" disabled={!cat.hostingOpen} onClick={() => { cart.add({ kind: "hosting", planId: p.id, cycle: annual ? "annual" : "monthly", label: `${p.name} hosting` }); toast("Added to cart"); }}>
                {cat.hostingOpen ? "Choose plan" : "Coming soon"}
              </button>
            </div>
          ))}
        </div>
        <div className="grid g3">
          <div className="card stack"><b>99.9% uptime — or money back</b><span className="small soft">If your websites are down longer than we promise in a month, part of your hosting price goes back into your wallet by itself. No forms, no asking.</span></div>
          <div className="card stack"><b>Light on mobile data</b><span className="small soft">Images shrunk for you, and a &ldquo;loads fast on 3G&rdquo; score for every website — your visitors pay for their data.</span></div>
          <div className="card stack"><b>Global CDN, free</b><span className="small soft">Every website is served from Cloudflare servers near your visitors, in Nigeria and abroad.</span></div>
        </div>
        <p className="small">Developers: <Link href="/hosting/github">deploy from GitHub</Link> — we build React, Vue, Next.js, Node.js and Python apps; every push goes live, with logs, rollback and preview links.</p>
        <p className="muted small">Fair use: limits apply per plan. If a site regularly exceeds its plan we'll contact you about upgrading before anything is throttled. See the <Link href="/legal/aup">acceptable use policy</Link>.</p>
      </div>
    </>
  );
}
