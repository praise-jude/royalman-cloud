"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { ngn } from "@/lib/api";
import { COMPANY } from "@/lib/company";

// Website & app price calculator: what it costs in Nigeria to build and to run, and what an existing site is worth.
// Build prices are typical Nigerian market ranges (Royalman's own packages are the low end); running costs are
// Royalman's real prices. Everything here is an estimate — the CTA leads to a real quote on WhatsApp.
type Kind = { id: string; name: string; base: [number, number]; perPage: number; note: string; ours?: { label: string; href: string } };
const KINDS: Kind[] = [
  { id: "business", name: "Business website", base: [35_000, 150_000], perPage: 15_000, note: "Pages about your business, services, contact and WhatsApp button.", ours: { label: "One-page business website from ₦35,000", href: "/services" } },
  { id: "shop", name: "Online shop", base: [120_000, 450_000], perPage: 10_000, note: "Products, cart, payments with Korapay/Paystack, orders by WhatsApp or email.", ours: { label: "Free website builder with WhatsApp orders", href: "/website-builder" } },
  { id: "school", name: "School website + result portal", base: [150_000, 400_000], perPage: 10_000, note: "News, admissions, gallery, and parents checking results with a PIN.", ours: { label: "School website from ₦150,000", href: "/school-websites" } },
  { id: "blog", name: "Blog / news site", base: [40_000, 180_000], perPage: 5_000, note: "Articles, categories, ads, newsletter (usually WordPress).", ours: { label: "One-click WordPress hosting", href: "/hosting/wordpress" } },
  { id: "booking", name: "Booking / appointment site", base: [150_000, 500_000], perPage: 10_000, note: "Customers book and pay for a time slot; you get alerts." },
  { id: "webapp", name: "Web app / SaaS / portal", base: [600_000, 4_000_000], perPage: 40_000, note: "Logins, dashboards, data, custom features — built to order." },
  { id: "android", name: "Mobile app (Android)", base: [700_000, 3_500_000], perPage: 50_000, note: "An Android app on the Play Store, usually with a web dashboard behind it." },
  { id: "both", name: "Mobile app (Android + iPhone)", base: [1_200_000, 6_000_000], perPage: 80_000, note: "One app for both phones (React Native / Flutter) plus a dashboard." },
];
const FEATURES: { id: string; name: string; cost: [number, number] }[] = [
  { id: "pay", name: "Online payments (cards, transfer, USSD)", cost: [40_000, 150_000] },
  { id: "login", name: "Customer accounts / login", cost: [50_000, 250_000] },
  { id: "admin", name: "Admin dashboard to manage content", cost: [60_000, 300_000] },
  { id: "wa", name: "WhatsApp chat & order button", cost: [5_000, 20_000] },
  { id: "sms", name: "SMS / email notifications", cost: [20_000, 80_000] },
  { id: "delivery", name: "Delivery / order tracking", cost: [80_000, 400_000] },
  { id: "chat", name: "AI chat assistant", cost: [50_000, 250_000] },
  { id: "lang", name: "More languages (Yoruba, Igbo, Hausa, French…)", cost: [30_000, 150_000] },
  { id: "seo", name: "Google ranking setup (SEO) + Maps listing", cost: [20_000, 100_000] },
];
const DESIGN = { template: [1, 1], custom: [1.4, 1.9], premium: [2.2, 3] } as const;
const SPEED = { normal: 1, fast: 1.3 } as const;

export default function PriceCalculator() {
  const [tab, setTab] = useState<"build" | "worth">("build");
  const [kind, setKind] = useState("business");
  const [pages, setPages] = useState(5);
  const [feats, setFeats] = useState<string[]>(["wa"]);
  const [design, setDesign] = useState<keyof typeof DESIGN>("template");
  const [speed, setSpeed] = useState<keyof typeof SPEED>("normal");
  const k = KINDS.find((x) => x.id === kind)!;
  const app = kind === "webapp" || kind === "android" || kind === "both";
  const est = useMemo(() => {
    const extraPages = Math.max(0, pages - 1);
    let lo = k.base[0] + extraPages * k.perPage * 0.6, hi = k.base[1] + extraPages * k.perPage;
    for (const f of FEATURES.filter((x) => feats.includes(x.id))) { lo += f.cost[0]; hi += f.cost[1]; }
    lo *= DESIGN[design][0] * SPEED[speed]; hi *= DESIGN[design][1] * SPEED[speed];
    const round = (n: number) => Math.round(n / 5000) * 5000;
    const weeks = Math.max(1, Math.round((app ? 6 : 1) + pages * (app ? 0.6 : 0.3) + feats.length * (app ? 1 : 0.5)) / (speed === "fast" ? 1.5 : 1));
    // Running it on Royalman Cloud: domain (.com.ng), hosting, email; apps add a server and store fees.
    const running = [["Domain (.com.ng) per year", 16_000], [app ? "App server (Cloud VPS) per year" : "Hosting per year (Starter)", app ? 216_000 : 25_000], ["Business email per year", 10_000],
      ...(kind === "android" || kind === "both" ? [["Google Play account (once, about $25)", 40_000]] : []), ...(kind === "both" ? [["Apple developer account per year (about $99)", 160_000]] : [])] as [string, number][];
    return { lo: round(lo), hi: round(hi), weeks: Math.ceil(weeks), running, runningTotal: running.reduce((n, [, v]) => n + v, 0) };
  }, [k, pages, feats, design, speed, app, kind]);

  const [w, setW] = useState({ profit: "", visitors: "", age: "1", build: "" });
  const worth = useMemo(() => {
    const profit = Number(w.profit.replace(/\D/g, "")) || 0, visitors = Number(w.visitors.replace(/\D/g, "")) || 0, age = Number(w.age), build = Number(w.build.replace(/\D/g, "")) || 0;
    // Websites that earn sell for about 24–40 months of profit (more when older); one that doesn't earn is worth about
    // what it would cost to build again, plus a little for its visitors.
    const mult = age >= 3 ? [32, 42] : age >= 1 ? [24, 34] : [12, 20];
    const fromProfit = profit > 0 ? [profit * mult[0], profit * mult[1]] : null;
    const fromVisitors = visitors * 30; // ₦ per monthly visitor as audience value
    const base = fromProfit ?? [build * 0.6 + fromVisitors * 0.5, build + fromVisitors];
    return { lo: Math.round(base[0] / 5000) * 5000, hi: Math.round(base[1] / 5000) * 5000, mult, fromProfit: !!fromProfit };
  }, [w]);

  const wa = `${COMPANY.whatsappHref}?text=${encodeURIComponent(`Hello Royalman, I'd like a quote: ${k.name}, ${pages} pages, ${feats.map((f) => FEATURES.find((x) => x.id === f)?.name).join(", ") || "no extras"}, ${design} design. Calculator estimate ${ngn(est.lo)} – ${ngn(est.hi)}.`)}`;
  return (
    <div className="wrap section stack" style={{ gap: 20 }}>
      <div className="stack" style={{ gap: 8, maxWidth: 760 }}>
        <span className="tag gold" style={{ width: "fit-content" }}>Free tool</span>
        <h1 style={{ fontSize: 36 }}>How much does a website or app cost in Nigeria?</h1>
        <p className="soft" style={{ fontSize: 18 }}>Get an instant price in Naira for building it, what it costs to keep running every year — and what an existing website is worth.</p>
      </div>
      <div className="row" style={{ gap: 8 }}>
        <button className={`btn sm ${tab === "build" ? "primary" : ""}`} onClick={() => setTab("build")}>Cost to build</button>
        <button className={`btn sm ${tab === "worth" ? "primary" : ""}`} onClick={() => setTab("worth")}>What is my website worth?</button>
      </div>
      {tab === "build" ? (
        <div className="grid g2" style={{ alignItems: "start" }}>
          <div className="card stack" style={{ gap: 12 }}>
            <b>What do you want?</b>
            <select className="input" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Type">{KINDS.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
            <span className="small soft">{k.note}</span>
            <label className="stack small" style={{ gap: 4 }}><b>{app ? "Screens" : "Pages"}: {pages}</b>
              <input type="range" min={1} max={40} value={pages} onChange={(e) => setPages(Number(e.target.value))} aria-label="Pages" /></label>
            <b>Features</b>
            <div className="stack" style={{ gap: 4 }}>{FEATURES.map((f) => (
              <label key={f.id} className="row small" style={{ gap: 6 }}><input type="checkbox" checked={feats.includes(f.id)} onChange={(e) => setFeats(e.target.checked ? [...feats, f.id] : feats.filter((x) => x !== f.id))} /> {f.name}</label>
            ))}</div>
            <b>Design</b>
            <select className="input" value={design} onChange={(e) => setDesign(e.target.value as any)} aria-label="Design">
              <option value="template">From a template (fastest, cheapest)</option><option value="custom">Custom design for your brand</option><option value="premium">Premium (designer + animations + copywriting)</option>
            </select>
            <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={speed === "fast"} onChange={(e) => setSpeed(e.target.checked ? "fast" : "normal")} /> I need it urgently</label>
          </div>
          <div className="card stack" style={{ gap: 10 }}>
            <span className="muted small">Estimated cost to build</span>
            <span className="price" style={{ fontSize: 32 }}>{ngn(est.lo)} – {ngn(est.hi)}</span>
            <span className="small soft">About {est.weeks} week{est.weeks > 1 ? "s" : ""} to build.</span>
            <b style={{ marginTop: 6 }}>Yearly running cost on Royalman Cloud</b>
            {est.running.map(([n, v]) => <div key={n} className="row between small"><span>{n}</span><span>{ngn(v)}</span></div>)}
            <div className="row between"><b>Per year</b><b>{ngn(est.runningTotal)}</b></div>
            <span className="xs muted">Includes free HTTPS, a global CDN and our 99.9% uptime promise with money back.</span>
            <a className="btn primary" href={wa} target="_blank" rel="noopener noreferrer">Get an exact quote on WhatsApp</a>
            {k.ours && <Link className="btn" href={k.ours.href}>{k.ours.label}</Link>}
            {!app && <Link className="btn ghost" href="/business-in-a-box">New business? CAC + domain + website + email in one box</Link>}
            <span className="xs muted">Typical prices from Nigerian developers and agencies in 2026; the final price depends on your exact needs.</span>
          </div>
        </div>
      ) : (
        <div className="grid g2" style={{ alignItems: "start" }}>
          <div className="card stack" style={{ gap: 12 }}>
            <label className="stack small" style={{ gap: 4 }}><b>Profit it makes per month (₦)</b>
              <input className="input" inputMode="numeric" value={w.profit} onChange={(e) => setW({ ...w, profit: e.target.value })} placeholder="e.g. 150000 (leave empty if none)" /></label>
            <label className="stack small" style={{ gap: 4 }}><b>Visitors per month</b>
              <input className="input" inputMode="numeric" value={w.visitors} onChange={(e) => setW({ ...w, visitors: e.target.value })} placeholder="e.g. 5000" /></label>
            <label className="stack small" style={{ gap: 4 }}><b>How old is it?</b>
              <select className="input" value={w.age} onChange={(e) => setW({ ...w, age: e.target.value })}><option value="0">Under 1 year</option><option value="1">1–3 years</option><option value="3">Over 3 years</option></select></label>
            <label className="stack small" style={{ gap: 4 }}><b>What it cost to build (₦)</b>
              <input className="input" inputMode="numeric" value={w.build} onChange={(e) => setW({ ...w, build: e.target.value })} placeholder="e.g. 300000" /></label>
          </div>
          <div className="card stack" style={{ gap: 10 }}>
            <span className="muted small">Estimated value</span>
            <span className="price" style={{ fontSize: 32 }}>{worth.hi > 0 ? `${ngn(worth.lo)} – ${ngn(worth.hi)}` : "—"}</span>
            <span className="small soft">{worth.fromProfit ? `Websites that make money usually sell for ${worth.mult[0]}–${worth.mult[1]} months of profit.` : "A website that doesn't make money yet is worth about what it would cost to build again, plus its visitors."}</span>
            <span className="small soft">Make it worth more: faster pages on mobile data, steady uptime and a real domain. Check yours free in your hosting panel (3G score).</span>
            <Link className="btn primary" href="/hosting">Host it with us</Link>
          </div>
        </div>
      )}
    </div>
  );
}
