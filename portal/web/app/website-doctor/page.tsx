"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api, ngn } from "@/lib/api";
import { cart } from "@/lib/cart";
import { useToast } from "@/components/site";

type P = { id: string; name: string; description: string; monthly: number; annual: number; limits: { sites: number; minInterval: number; autoRepairs: boolean; whatsapp: boolean; scansPerDay: number } };

// AI Website Doctor — the public page: what it does, and the plans (free with Royalman hosting; Basic and Pro).
export default function WebsiteDoctor() {
  const toast = useToast();
  const [plans, setPlans] = useState<P[] | null>(null);
  const [cycle, setCycle] = useState<"monthly" | "annual">("monthly");
  useEffect(() => { api<P[]>("GET", "/api/public/doctor-plans").then(setPlans).catch(() => setPlans([])); }, []);
  const buy = (p: P) => { cart.add({ kind: "dev_plan", productId: p.id, cycle, price: cycle === "annual" ? p.annual : p.monthly, label: `${p.name} · ${cycle === "annual" ? "1 year" : "1 month"}` }); toast("Added to cart"); window.location.href = "/cart"; };
  const feat = [
    ["Watches around the clock", "Checks your website every few minutes and tells you the moment it goes down — and when it's back."],
    ["Finds real problems", "Expiring SSL, broken links, missing images, exposed private files, slow pages, missing Google settings, server errors."],
    ["Explains in plain words", "Every problem comes with what it means for your visitors and what to do — written by AI from the actual evidence."],
    ["Repairs in one click", "On websites hosted with us: restart, security headers, block private files, sitemaps and more — with a restore point and a check after."],
    ["Spots a hack early", "Hidden spam links, spam in your Google title, hidden or crypto-mining code, a \"hacked by\" page, phone visitors sent to other websites, and Google's danger list."],
    ["Steps for your platform", "Fix guides written for what your website runs on: WordPress, Shopify, Wix, Cloudflare or hosting with us."],
    ["Ask the Doctor", "Ask \"Is my website safe?\" or \"Why is it slow?\" and get a plain answer from your website's latest scan (Basic and Pro)."],
    ["Weekly health email", "Every Monday: health score, uptime, problems found and fixed, and what's still open, for each website."],
  ];
  return (
    <div className="wrap section stack" style={{ gap: 24 }}>
      <div className="stack" style={{ gap: 8, maxWidth: 760 }}>
        <span className="tag gold" style={{ width: "fit-content" }}>New</span>
        <h1 style={{ fontSize: 36 }}>AI Website Doctor</h1>
        <p className="soft" style={{ fontSize: 18 }}>Your website checked day and night, problems explained in plain English, and fixed in one click — before your customers notice.</p>
      </div>
      <div className="grid g2">{feat.map(([t, d]) => <div key={t} className="card stack"><b>{t}</b><span className="small soft">{d}</span></div>)}</div>
      <div className="row" style={{ gap: 8 }}>
        <button className={`btn sm ${cycle === "monthly" ? "primary" : ""}`} onClick={() => setCycle("monthly")}>Monthly</button>
        <button className={`btn sm ${cycle === "annual" ? "primary" : ""}`} onClick={() => setCycle("annual")}>Yearly (2 months free)</button>
      </div>
      <div className="grid g3">
        <div className="card stack">
          <h3>Free with hosting</h3>
          <span className="price" style={{ fontSize: 28 }}>₦0</span>
          <ul className="small soft" style={{ margin: 0, paddingLeft: 18 }}><li>Every website hosted with Royalman Cloud</li><li>Checked every hour, full scan daily</li><li>AI explanations and one-click repairs</li><li>Restarted automatically if it stops</li></ul>
          <Link className="btn" href="/hosting">See hosting</Link>
        </div>
        {(plans ?? []).map((p, i) => (
          <div key={p.id} className={`card stack ${i === 1 ? "hl" : ""}`}>
            <div className="row between"><h3>{p.name.replace("Website Doctor ", "")}</h3>{i === 1 && <span className="tag gold">Best value</span>}</div>
            <div><span className="price" style={{ fontSize: 28 }}>{ngn(cycle === "annual" ? p.annual : p.monthly)}</span><span className="muted small"> / {cycle === "annual" ? "year" : "month"}</span></div>
            <ul className="small soft" style={{ margin: 0, paddingLeft: 18 }}>
              <li>Up to {p.limits.sites} websites hosted anywhere</li>
              <li>Checks every {p.limits.minInterval} minutes</li>
              <li>{p.limits.scansPerDay} on-demand scans a day</li>
              <li>{p.limits.autoRepairs ? "Automatic repairs" : "One-click repairs"}</li>
              <li>{p.limits.whatsapp ? "Email, dashboard and WhatsApp alerts" : "Email and dashboard alerts"}</li>
            </ul>
            <button className="btn primary" onClick={() => buy(p)}>Get {p.name.replace("Website Doctor ", "")}</button>
          </div>
        ))}
      </div>
      <p className="small muted">Pay by card, bank transfer or wallet, in naira. Plans renew when you choose — never charged automatically. Repairs run only on websites hosted with Royalman Cloud; websites hosted elsewhere get checks, explanations and alerts.</p>
    </div>
  );
}
