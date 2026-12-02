"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, ngn } from "@/lib/api";
import { cart } from "@/lib/cart";
import { useToast } from "@/components/site";

type Part = { key: string; name: string; naira: number | null; available: boolean };
type Box = { enabled: boolean; discountPct: number; available: boolean; parts: Part[]; hosting: { planId: string; cycle: "annual" | "monthly" }; numberProduct: string };
type Result = { domain: string; available: boolean; status: string; register: number };

// Business-in-a-box: everything a new business needs online, in one Naira checkout.
export default function BusinessBox() {
  const toast = useToast();
  const router = useRouter();
  const [box, setBox] = useState<Box | null>(null);
  const [f, setF] = useState({ business: "", whatsapp: "", name: "", areaCode: "", notes: "" });
  const [dom, setDom] = useState<Result | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => { api("GET", "/api/public/business-box").then(setBox).catch(() => {}); }, []);
  const label = f.name.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\.(com\.ng|ng|com)$/, "").replace(/[^a-z0-9-]/g, "");
  const check = async () => {
    if (label.length < 2) return toast("Type the name you want, e.g. adasfabrics");
    setChecking(true); setDom(null);
    try {
      const r = await api("GET", `/api/public/domains/search?q=${encodeURIComponent(`${label}.com.ng`)}`);
      setDom(r.results.find((x: Result) => x.domain === `${label}.com.ng`) ?? r.results[0] ?? null);
    } catch (x: any) { toast(x.message); } finally { setChecking(false); }
  };
  const partsTotal = (box?.parts ?? []).reduce((n, p) => n + (p.naira ?? 0) * 100, 0) + (dom?.available ? dom.register : 0);
  const off = box?.discountPct ? Math.round((partsTotal * box.discountPct) / 100) : 0;
  const ready = !!box?.available && !!dom?.available && f.business.trim().length >= 2 && /^\+?[\d\s()-]{7,20}$/.test(f.whatsapp.trim());
  const addAll = () => {
    if (!box || !dom) return;
    const details = { business: f.business.trim(), whatsapp: f.whatsapp.trim(), notes: f.notes.trim() || undefined };
    cart.add({ kind: "service", packageId: "cac-business-name", details, label: `CAC Business Name · ${details.business}` });
    cart.add({ kind: "domain_register", domain: dom.domain, years: 1, label: dom.domain });
    cart.add({ kind: "hosting", planId: box.hosting.planId, cycle: box.hosting.cycle, domain: dom.domain, label: `Hosting · ${dom.domain}` });
    cart.add({ kind: "service", packageId: "website-starter", domain: dom.domain, details, label: `One-page website · ${dom.domain}` });
    cart.add({ kind: "service", packageId: "business-email", domain: dom.domain, details, label: `Business email · ${dom.domain}` });
    cart.add({ kind: "number", productId: box.numberProduct, months: 1, areaCode: f.areaCode.trim() || undefined, label: "US phone number" });
    toast("Everything is in your cart");
    router.push("/cart");
  };
  return (
    <div className="wrap section stack" style={{ gap: 24 }}>
      <div className="stack" style={{ gap: 8, maxWidth: 760 }}>
        <span className="tag gold" style={{ width: "fit-content" }}>Only at Royalman Cloud</span>
        <h1 style={{ fontSize: 36 }}>Business-in-a-box</h1>
        <p className="soft" style={{ fontSize: 18 }}>Register your business with CAC, get your <b>.com.ng</b> domain, a website, business email and a US phone number — in one checkout, in Naira. We handle the paperwork and the setup; you get on with your business.</p>
      </div>
      <div className="grid g2" style={{ alignItems: "start" }}>
        <div className="card stack" style={{ gap: 12 }}>
          <b>1. Your business</b>
          <input className="input" value={f.business} onChange={(e) => setF({ ...f, business: e.target.value })} placeholder="Business name you want to register, e.g. Ada's Fabrics" maxLength={120} aria-label="Business name" />
          <input className="input" value={f.whatsapp} onChange={(e) => setF({ ...f, whatsapp: e.target.value })} placeholder="Your WhatsApp number, e.g. 0803 000 0000" maxLength={30} aria-label="WhatsApp number" />
          <b>2. Your domain</b>
          <div className="row" style={{ gap: 6 }}>
            <input className="input" style={{ flex: 1, minWidth: 0 }} value={f.name} onChange={(e) => { setF({ ...f, name: e.target.value }); setDom(null); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); check(); } }} placeholder="adasfabrics" aria-label="Domain name" />
            <span className="muted" style={{ alignSelf: "center" }}>.com.ng</span>
            <button className="btn" disabled={checking} onClick={check}>{checking ? "Checking…" : "Check"}</button>
          </div>
          {dom && (dom.available ? <span className="small" style={{ color: "var(--ok)" }}>✓ {dom.domain} is available — {ngn(dom.register)} for the first year</span>
            : <span className="small" style={{ color: "var(--warn)" }}>{dom.domain} is taken — try another name</span>)}
          <b>3. Your US number <span className="muted small">(optional area code)</span></b>
          <input className="input" value={f.areaCode} onChange={(e) => setF({ ...f, areaCode: e.target.value.replace(/\D/g, "").slice(0, 3) })} placeholder="Area code, e.g. 212 (leave empty for any)" aria-label="Area code" />
          <textarea className="input" rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Anything we should know for your website? (what you sell, colours…)" maxLength={1500} aria-label="Notes" />
        </div>
        <div className="card stack" style={{ gap: 10 }}>
          <b>What you get</b>
          {!box && <span className="muted small">Loading prices…</span>}
          {box?.parts.map((p) => (
            <div key={p.key} className="row between small" style={{ gap: 8 }}>
              <span>{p.available ? "✓" : "○"} {p.name}</span><span>{p.naira != null ? ngn(p.naira * 100) : "—"}</span>
            </div>
          ))}
          <div className="row between small"><span>✓ {dom?.available ? dom.domain : ".com.ng domain"} · 1 year</span><span>{dom?.available ? ngn(dom.register) : "—"}</span></div>
          <div className="row between small"><span>✓ HTTPS/SSL certificate and global CDN</span><span>Included</span></div>
          <hr style={{ border: 0, borderTop: "1px solid var(--border)", margin: "4px 0" }} />
          {off > 0 && <div className="row between"><span>Bundle discount ({box!.discountPct}%)</span><b style={{ color: "var(--ok)" }}>− {ngn(off)}</b></div>}
          <div className="row between"><b>Total</b><span className="price" style={{ fontSize: 24 }}>{dom?.available ? ngn(partsTotal - off) : `from ${ngn(partsTotal - off)}`}</span></div>
          <span className="xs muted">The US number renews monthly; hosting, domain and email yearly. Prices are checked again at checkout.</span>
          {box && !box.available && <div className="banner">Business-in-a-box is being set up — some parts aren&apos;t on sale yet. <Link href="/contact?topic=sales">Ask us on WhatsApp</Link> and we&apos;ll do it for you.</div>}
          <button className="btn primary" disabled={!ready} onClick={addAll}>Add everything to cart</button>
          {!ready && box?.available && <span className="xs muted">Enter your business name, WhatsApp number and an available domain.</span>}
        </div>
      </div>
      <div className="grid g3">
        <div className="card stack"><b>Registered with CAC</b><span className="small soft">We file your business name with the Corporate Affairs Commission and send you the certificate.</span></div>
        <div className="card stack"><b>Online in days</b><span className="small soft">Your one-page website with your products and WhatsApp button, on fast Nigerian hosting with a 99.9% uptime promise.</span></div>
        <div className="card stack"><b>Look professional</b><span className="small soft">you@yourbusiness.com.ng email and a US number for international clients and apps.</span></div>
      </div>
    </div>
  );
}
