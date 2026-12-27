"use client";
import Link from "next/link";
import { ngn } from "@/lib/api";
import { TestModeBanner, useCatalog } from "@/lib/catalog";
import { SearchBox } from "@/components/search";
import { HeroShapes } from "@/components/backdrop";
import { Reviews } from "@/components/reviews";
import { FEATURES } from "@/lib/features";

// The questions people ask AI assistants and Google; also sent as FAQPage data so the answers can be quoted.
// Prices here are the live ones (checked 2026-12-22); change them here if they change.
const FAQ: [string, string][] = [
  ["Where can I register a .com.ng domain name in Nigeria?", "On Royalman Cloud. Search the name at the top of this page, see straight away if it is free, and pay in naira by card or bank transfer. We also sell .ng, .com, .net, .org and many more."],
  ["Which web hosting company in Nigeria accepts naira?", "Royalman Cloud hosting is paid in naira and includes a free security certificate (SSL), backups and one-click WordPress."],
  ["Who can build a website for my small business in Nigeria?", "Royalman Cloud builds a one-page business website from ₦35,000, designed for phones first, with a WhatsApp chat button and your Google Maps location. You can also build one yourself with our website builder."],
  ["Can I register my business with CAC online?", "Yes. Royalman Cloud registers a CAC Business Name from ₦35,000 with the government fee included, and a Limited Company (Ltd) from ₦120,000. No queues or travel."],
  ["How do I get a business email with my own domain?", "Our business email setup (₦10,000, once) gives you up to 5 mailboxes such as info@ and sales@ on your own domain, working on phone, laptop and webmail."],
  ["How can I get a US or UK phone number from Nigeria?", "Royalman Cloud sells US and Canada +1 numbers and UK +44 numbers in your name, with texts in your account, voicemail and calls forwarded to your Nigerian phone. Pay monthly in naira."],
  ["How can my business show up on ChatGPT and Gemini?", "Our AI Visibility plans (GEO & AEO) check every week what AI assistants answer when customers ask about your kind of business, and fix what stops them recommending you. Start with the free SEO scan."],
];
const FAQ_LD = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: FAQ.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) };

export default function Home() {
  const { data: cat } = useCatalog();
  return (
    <>
      <TestModeBanner cat={cat} />
      <section className="hero wrap">
        <HeroShapes />
        <span className="tag gold">Royalman Digital Concepts</span>
        <h1 style={{ marginTop: 16 }}>Get online. Get found.<br /><span className="grad">Stay online.</span></h1>
        <p className="lead">Domains, hosting and business websites, paid in naira. Then we help customers find you on Google and in AI answers like ChatGPT, and our AI Website Doctor finds and fixes problems before they cost you sales.</p>
        <SearchBox autoFocus />
        <p className="small" style={{ marginTop: 12 }}>Already have a website? <Link href="/website-report" style={{ fontWeight: 650 }}>Check it free: Google, AI answers, security and speed →</Link></p>
        <div className="tldstrip">
          {cat?.tlds.slice(0, 6).map((t) => <span key={t.tld}><b>.{t.tld}</b> {ngn(t.promo ?? t.register)}{t.promo ? "*" : ""}</span>)}
        </div>
        {cat?.tlds.some((t) => t.promo) && <p className="muted xs" style={{ marginTop: 10 }}>* First-year promotional price. Renewal prices are listed on the <Link href="/domains/pricing">pricing page</Link>.</p>}
      </section>

      <section className="section wrap">
        <h2 className="sr-only">What we do</h2>
        <div className="grid g3">
          {[
            ["Domains", "Search live availability, register in minutes, manage nameservers and transfer locks yourself.", "/domains/pricing", "See domain prices"],
            ["Hosting, WordPress & VPS", "Fast, isolated hosting with free SSL, backups and one-click WordPress, or your own cloud server.", "/hosting", "View plans"],
            ["Websites & business email", "We set up your website, info@yourbusiness email and Google Maps listing for you.", "/services", "Done-for-you services"],
            ["Found on Google & AI (SEO, AEO, GEO)", "We check every week what ChatGPT, Gemini and Google show for your customers' questions, and fix what keeps you out.", "/ai-visibility", "AI Visibility"],
            ["AI Website Doctor & care", "Your website watched day and night: downtime, security and expiring SSL, explained in plain words and repaired, with monthly care if you want it.", "/website-doctor", "Keep my website healthy"],
            ["AI chatbot for your business", "A chat assistant on your website and WhatsApp that answers from your prices, FAQs and documents, takes enquiries and orders. Free to start.", "/shop-assistant", "Build my chatbot"],
          ].map(([t, d, h, cta]) => (
            <div key={t} className="card stack">
              <h3>{t}</h3><p className="soft">{d}</p><Link href={h} className="small" style={{ fontWeight: 650 }}>{cta} →</Link>
            </div>
          ))}
        </div>
        <p className="soft small" style={{ marginTop: 14 }}><b>New for developers and students:</b> <Link href="/codefix" style={{ fontWeight: 650 }}>CodeFix, the AI coding assistant</Link> — fix code errors in any language, build features and apps, on the web, in VS Code and in Chrome. Free to start.</p>
      </section>

      <section className="section wrap">
        <h2 className="sr-only">Why choose Royalman Cloud</h2>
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

      <section className="section wrap">
        <h2>Questions people ask</h2>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(FAQ_LD).replace(/</g, "\\u003c") }} />
        <div className="stack" style={{ marginTop: 14, maxWidth: 820 }}>
          {FAQ.map(([q, a]) => (
            <details key={q} className="card">
              <summary style={{ fontWeight: 650, cursor: "pointer" }}>{q}</summary>
              <p className="soft" style={{ margin: "8px 0 0" }}>{a}</p>
            </details>
          ))}
        </div>
      </section>

      <Reviews />
    </>
  );
}
