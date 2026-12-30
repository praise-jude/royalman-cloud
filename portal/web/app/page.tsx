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
      </section>

      <section className="section wrap" id="leadfinder">
        <div className="card" style={{ display: "grid", gap: 22, gridTemplateColumns: "repeat(auto-fit, minmax(min(300px, 100%), 1fr))", alignItems: "center" }}>
          <div className="stack">
            <span className="tag gold" style={{ alignSelf: "flex-start" }}>New · 20 free leads a month</span>
            <h2 style={{ margin: 0 }}>Need clients? <span className="grad">LeadFinder AI</span> finds them.</h2>
            <p className="soft" style={{ margin: 0 }}>For web developers, app developers, SEO specialists and agencies in Nigeria and across Africa. We find businesses that need a website, SEO, an app or a fix, check them, and can email them for you with follow-ups until they reply.</p>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <Link className="btn primary" href="/leadfinder">See your leads first</Link>
              <Link className="btn" href="/register?next=%2Faccount%2Fleadfinder">Start free</Link>
            </div>
            <p className="muted xs" style={{ margin: 0 }}>Plans in naira, paid from your Royalman Cloud wallet. No dollar card needed.</p>
          </div>
          <ul className="soft" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 8 }}>
            <li><b>Nigeria first</b>, then Ghana, Kenya, South Africa, Rwanda, Uganda, Egypt and more.</li>
            <li><b>Search in plain English</b>: &ldquo;law firms in Lekki without SSL, with phone&rdquo;.</li>
            <li><b>Checked and scored</b>: speed, SSL, mobile view, Google visibility and broken pages, with the reasons shown.</li>
            <li><b>Autopilot</b>: a personal email in your name and follow-ups; replies come to your own inbox.</li>
            <li><b>WhatsApp ready</b>: one tap to send a ready message to any lead with a phone number.</li>
          </ul>
        </div>
      </section>

      <section className="section wrap" id="vidora">
        <div className="card" style={{ display: "grid", gap: 22, gridTemplateColumns: "repeat(auto-fit, minmax(min(300px, 100%), 1fr))", alignItems: "center" }}>
          <div className="stack">
            <span className="tag gold" style={{ alignSelf: "flex-start" }}>New · AI video in naira</span>
            <h2 style={{ margin: 0 }}>Video adverts from a prompt: <span className="grad">Vidora AI</span></h2>
            <p className="soft" style={{ margin: 0 }}>Type what you sell, and Vidora makes a real video advert: AI-filmed scenes, a voice-over, music, captions and your logo, ready for TikTok, Reels, Shorts and YouTube.</p>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <Link className="btn primary" href="/vidora">See how it works</Link>
              <a className="btn" href="https://vidora.royalmancloud.com">Open Vidora AI</a>
            </div>
            <p className="muted xs" style={{ margin: 0 }}>Credits from ₦3,000. No subscription, no dollar card.</p>
          </div>
          <ul className="soft" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 8 }}>
            <li><b>Real AI video</b>, not a slideshow, from 10 seconds to 2 minutes.</li>
            <li><b>Voice-over and music</b> added for you, with captions.</li>
            <li><b>You on camera</b>: your photo says your line.</li>
            <li><b>Your brand</b>: logo and colour on every advert.</li>
            <li><b>Web and Android app.</b></li>
          </ul>
        </div>
      </section>

      <section className="section wrap" id="codefix">
        <div className="card" style={{ display: "grid", gap: 22, gridTemplateColumns: "repeat(auto-fit, minmax(min(300px, 100%), 1fr))", alignItems: "center" }}>
          <div className="stack">
            <span className="tag gold" style={{ alignSelf: "flex-start" }}>New · free to start</span>
            <h2 style={{ margin: 0 }}>Code broken? <span className="grad">CodeFix</span> fixes it.</h2>
            <p className="soft" style={{ margin: 0 }}>Our AI coding assistant for developers, students and business owners. Paste the code and the error: CodeFix finds the real cause, shows exactly what it changed, and checks its own work. It also builds new features, pages and whole apps step by step.</p>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <Link className="btn primary" href="/account/codefix">Fix my code free</Link>
              <Link className="btn" href="/codefix">See what it does</Link>
            </div>
            <p className="muted xs" style={{ margin: 0 }}>Free every day with a Royalman Cloud account, plus a welcome gift of extra AI tokens. No card needed.</p>
          </div>
          <ul className="soft" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 8 }}>
            <li><b>Every language</b>: PHP, JavaScript, Python, React, Laravel, WordPress, Flutter and more.</li>
            <li><b>In VS Code</b>: chats beside your code, edits your files, runs your commands and shows each step as it works.</li>
            <li><b>In Chrome</b>: fixes the website you&apos;re looking at, and does browser jobs you ask in plain words.</li>
            <li><b>On GitHub</b>: opens a pull request with the fix, never touching your main branch.</li>
            <li><b>Safe</b>: passwords and keys in your code are hidden from the AI.</li>
          </ul>
        </div>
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
