"use client";
import Link from "next/link";
import { ngn } from "@/lib/api";
import { TestModeBanner, useCatalog } from "@/lib/catalog";
import { SearchBox } from "@/components/search";
import { HeroShapes } from "@/components/backdrop";
import { Reviews } from "@/components/reviews";
import { FEATURES } from "@/lib/features";

export default function Home() {
  const { data: cat } = useCatalog();
  return (
    <>
      <TestModeBanner cat={cat} />
      <section className="hero wrap">
        <HeroShapes />
        <span className="tag gold">Royalman Digital Concepts</span>
        <h1 style={{ marginTop: 16 }}>Your Domains. Your Hosting.<br /><span className="grad">Your Cloud.</span></h1>
        <p className="lead">Register .com, .com.ng, .ng, .net and .org names, point them anywhere, and renew on time — with clear prices in naira and the renewal price shown up front.</p>
        <SearchBox autoFocus />
        <div className="tldstrip">
          {cat?.tlds.slice(0, 6).map((t) => <span key={t.tld}><b>.{t.tld}</b> {ngn(t.promo ?? t.register)}{t.promo ? "*" : ""}</span>)}
        </div>
        {cat?.tlds.some((t) => t.promo) && <p className="muted xs" style={{ marginTop: 10 }}>* First-year promotional price. Renewal prices are listed on the <Link href="/domains/pricing">pricing page</Link>.</p>}
      </section>

      <section className="section wrap">
        <div className="grid g3">
          {[
            ["Domains", "Search live availability, register in minutes, manage nameservers and transfer locks yourself.", "/domains/pricing", "See domain prices"],
            ["Web hosting", "Fast, isolated hosting for websites and apps, with free SSL and backups.", "/hosting", "View plans"],
            ["Websites & business email", "We set up your website, info@yourbusiness email and Google Maps listing for you.", "/services", "Done-for-you services"],
          ].map(([t, d, h, cta]) => (
            <div key={t} className="card stack">
              <h3>{t}</h3><p className="soft">{d}</p><Link href={h} className="small" style={{ fontWeight: 650 }}>{cta} →</Link>
            </div>
          ))}
        </div>
      </section>

      <section className="section wrap">
        <div className="card" style={{ display: "grid", gap: 20, gridTemplateColumns: "repeat(auto-fit, minmax(min(240px, 100%), 1fr))" }}>
          {[
            ["Honest pricing", "Registration and renewal prices are always shown side by side. No hidden renewal jumps."],
            ["You own your domain", "Registered in your name with your contact details. Transfer away any time with your code."],
            ["Pay in naira", "Card and bank transfer through Korapay. Receipts and PDF invoices in your account."],
            ["Real status", "Your account shows exactly what the registrar confirms — never a fake “active”."],
          ].map(([t, d]) => <div key={t}><h3 style={{ fontSize: 15 }}>{t}</h3><p className="muted small" style={{ marginTop: 6 }}>{d}</p></div>)}
        </div>
      </section>

      <section className="section wrap">
        <h2>Everything you can do with Royalman Cloud</h2>
        <div className="grid g3" style={{ marginTop: 18 }}>
          {FEATURES.map((f) => (
            <div key={f.title} className="card stack">
              <h3><Link href={f.href}>{f.title}</Link></h3>
              <p className="soft">{f.blurb}</p>
              <ul className="small soft" style={{ margin: 0, paddingLeft: 18 }}>{f.points.map((p) => <li key={p}>{p}</li>)}</ul>
              <span className="small" style={{ fontWeight: 650 }}>{f.price}</span>
            </div>
          ))}
        </div>
      </section>

      <Reviews />
    </>
  );
}
