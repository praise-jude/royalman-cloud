"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, getMe, ngn, useApi } from "@/lib/api";
import { Template, slugify } from "@/lib/sites";
import { HeroShapes } from "@/components/backdrop";

// The public Site Builder page: try a web address, look through the designs, start free.
function Sample({ t }: { t: Template }) {
  const [html, setHtml] = useState("");
  useEffect(() => { fetch(`/api/public/sites/sample/${t.id}`).then((r) => (r.ok ? r.text() : "")).then(setHtml).catch(() => {}); }, [t.id]);
  return (
    <div className="card stack" style={{ gap: 12, padding: 14 }}>
      <div className="sb-frame" style={{ boxShadow: "none" }}>
        <div className="sb-chrome"><span /><span /><span /><em>{t.name.toLowerCase()}-sample</em></div>
        {/* Scaled-down live render of the template; scripts and clicks are off. */}
        <div style={{ height: 340, overflow: "hidden", position: "relative" }}>
          {html && <iframe title={`${t.name} design sample`} sandbox="" srcDoc={html} tabIndex={-1} aria-hidden="true" scrolling="no"
            style={{ width: "250%", height: 850, border: 0, transform: "scale(.4)", transformOrigin: "0 0", pointerEvents: "none", background: "#fff" }} />}
        </div>
      </div>
      <div className="row between" style={{ gap: 8, alignItems: "center" }}>
        <div><h3 style={{ margin: 0 }}>{t.name}</h3><p className="muted small" style={{ margin: "2px 0 0" }}>{t.for}</p></div>
        <Link href={`/account/sites?template=${t.id}`} className="btn sm">Use this</Link>
      </div>
    </div>
  );
}

export default function WebsiteBuilder() {
  const router = useRouter();
  const { data } = useApi<{ base: string; templates: Template[]; prices: { monthly: number; annual: number } }>("/api/public/sites/templates");
  const base = data?.base ?? "royalmancloud.com";
  const [name, setName] = useState("");
  const [check, setCheck] = useState<{ available: boolean; problem: string | null } | null>(null);
  const slug = slugify(name);
  useEffect(() => {
    setCheck(null);
    if (slug.length < 3) return;
    const t = setTimeout(() => api("GET", `/api/public/sites/check?slug=${encodeURIComponent(slug)}`).then(setCheck).catch(() => {}), 350);
    return () => clearTimeout(t);
  }, [slug]);
  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    const next = `/account/sites?slug=${encodeURIComponent(slug)}`;
    router.push((await getMe()) ? next : `/register?next=${encodeURIComponent(next)}`);
  };

  return (
    <>
      <section className="hero wrap" style={{ position: "relative" }}>
        <HeroShapes />
        <div className="stack" style={{ gap: 14, maxWidth: 720, margin: "0 auto", position: "relative" }}>
          <span className="tag gold" style={{ alignSelf: "center" }}>Free</span>
          <h1 style={{ fontSize: "clamp(32px, 6vw, 52px)" }}>Your business website, <span className="grad">ready in 10 minutes</span></h1>
          <p className="soft" style={{ fontSize: 18 }}>Pick a design, add your photos, prices and WhatsApp number, press Publish. No code, no designer, works on every phone. Free at your own web address.</p>
          <form onSubmit={start} className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", padding: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 4, flex: "1 1 260px", minWidth: 0 }}>
              <input className="input" aria-label="Your business name" placeholder="Your business name" value={name} onChange={(e) => setName(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
            </div>
            <button className="btn primary" disabled={!check?.available}>Start free</button>
            <div className="small" aria-live="polite" style={{ flexBasis: "100%", minHeight: 20, overflowWrap: "anywhere" }}>
              {slug.length >= 3 ? (check ? (check.available ? <span style={{ color: "var(--ok)" }}>✓ <b>{slug}.{base}</b> is free</span> : <span style={{ color: "var(--bad)" }}>✗ {slug}.{base}: {check.problem}</span>) : <span className="muted">Checking {slug}.{base}…</span>) : <span className="muted">Your website will be at <b>yourname.{base}</b></span>}
            </div>
          </form>
        </div>
      </section>

      <section className="section wrap stack" style={{ gap: 18 }}>
        <h2 style={{ fontSize: 28 }}>Pick a design</h2>
        <div className="grid g3">{data?.templates.map((t) => <Sample key={t.id} t={t} />)}</div>
        <p className="muted small">These are samples. Your website shows your own name, photos, prices and contact details.</p>
      </section>

      <section className="section wrap">
        <div className="card" style={{ display: "grid", gap: 20, gridTemplateColumns: "repeat(auto-fit, minmax(min(220px, 100%), 1fr))" }}>
          {[
            ["💬 WhatsApp built in", "A chat button on every page, and an Order on WhatsApp button under your prices."],
            ["📱 Made for phones", "Fast on mobile data, easy to read, and one tap to call you."],
            ["📍 On the map", "Add your address and a Google map shows customers how to find you."],
            ["✉️ Messages to your email", "Visitors can write to you; it lands in your email and your account."],
            ["🖼️ Your photos", "Upload from your phone — we shrink them so your site stays fast."],
            ["🔒 Safe and free", "Secure HTTPS address, no hosting bills, change anything any time."],
          ].map(([t, d]) => <div key={t}><h3 style={{ fontSize: 16 }}>{t}</h3><p className="muted small" style={{ marginTop: 6 }}>{d}</p></div>)}
        </div>
      </section>

      <section className="section wrap stack" style={{ gap: 18 }}>
        <h2 style={{ fontSize: 28 }}>Free, or Pro when you're ready</h2>
        <div className="grid" style={{ gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(min(280px, 100%), 1fr))" }}>
          <div className="card stack" style={{ gap: 10 }}>
            <h3 style={{ margin: 0 }}>Free</h3><div><span className="price" style={{ fontSize: 28 }}>₦0</span><span className="muted small"> forever</span></div>
            <ul className="small soft" style={{ margin: 0, paddingLeft: 18 }}><li>One-page website at yourname.{base}</li><li>All 3 designs, WhatsApp, map, contact form</li><li>8 photos, 20 products or services</li><li>Small “Made with Royalman Cloud” link</li></ul>
          </div>
          <div className="card stack hl" style={{ gap: 10 }}>
            <div className="row between"><h3 style={{ margin: 0 }}>⭐ Pro</h3><span className="tag gold">Popular</span></div>
            <div><span className="price" style={{ fontSize: 28 }}>{data ? ngn(data.prices.annual) : "₦25,000"}</span><span className="muted small"> / year</span><span className="muted small"> · or {data ? ngn(data.prices.monthly) : "₦2,500"} / month</span></div>
            <ul className="small soft" style={{ margin: 0, paddingLeft: 18 }}><li>Everything in Free</li><li>Up to 4 extra pages</li><li>24 photos, 60 items each with its own photo</li><li>No badge — fully your brand</li></ul>
          </div>
        </div>
        <p className="muted small">Start free; upgrade from your account any time. Pay by card or bank transfer.</p>
      </section>

      <section className="section wrap stack" style={{ gap: 10 }}>
        <h2 style={{ fontSize: 24 }}>Rather have us build it?</h2>
        <p className="soft">Our team can design it for you, with your own .com.ng domain and business email. <Link href="/services">See done-for-you websites</Link>.</p>
      </section>
    </>
  );
}
