"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ngn, useApi } from "@/lib/api";
import { cart } from "@/lib/cart";
import { Site } from "@/lib/sites";

type Info = { prices: { monthly: number; annual: number }; limits: { free: { gallery: number; services: number }; pro: { gallery: number; services: number; pages: number } } };

export const proDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "");

// "Go Pro" / "Renew Pro": pick monthly or yearly, add Website Pro for this site to the cart, go to the cart to pay.
export function GoPro({ site, compact = false }: { site: Site; compact?: boolean }) {
  const router = useRouter();
  const { data } = useApi<Info>("/api/public/sites/templates");
  const [open, setOpen] = useState(false);
  const [cycle, setCycle] = useState<"annual" | "monthly">("annual");
  const pro = site.plan === "pro";
  if (site.status === "suspended" || !data) return null;
  const host = site.url.replace("https://", "");
  const buy = () => {
    cart.add({ kind: "site_pro", siteId: site.id, cycle, price: data.prices[cycle], label: `Website Pro · ${host} · ${cycle === "annual" ? "1 year" : "1 month"}` });
    router.push("/cart");
  };
  if (!open) return <button type="button" className={`btn ${compact ? "sm" : ""} ${pro ? "" : "primary"}`} onClick={() => setOpen(true)}>{pro ? "Renew Pro" : "⭐ Go Pro"}</button>;
  const L = data.limits;
  return (
    <div className="card stack" style={{ gap: 12, flexBasis: "100%" }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}><b>⭐ Website Pro{pro ? ` · active until ${proDate(site.proUntil)}` : ""}</b><button type="button" className="btn sm ghost" onClick={() => setOpen(false)}>Close</button></div>
      <ul className="small soft" style={{ margin: 0, paddingLeft: 18 }}>
        <li>No “Made with Royalman Cloud” badge</li>
        <li>Up to {L.pro.pages} extra pages (e.g. Our work, Price list, About the team)</li>
        <li>Gallery of {L.pro.gallery} photos (free: {L.free.gallery})</li>
        <li>Up to {L.pro.services} items, each with its own photo (free: {L.free.services}, no photos)</li>
      </ul>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className={`btn sm ${cycle === "annual" ? "primary" : ""}`} onClick={() => setCycle("annual")}>Yearly · {ngn(data.prices.annual)}</button>
        <button type="button" className={`btn sm ${cycle === "monthly" ? "primary" : ""}`} onClick={() => setCycle("monthly")}>Monthly · {ngn(data.prices.monthly)}</button>
      </div>
      {cycle === "annual" && <span className="xs" style={{ color: "var(--ok)" }}>Yearly saves {ngn(data.prices.monthly * 12 - data.prices.annual)} compared with paying monthly.</span>}
      <div><button type="button" className="btn primary" onClick={buy}>{pro ? "Add time and pay" : "Continue to payment"}</button></div>
      <span className="muted xs">Pay by card or bank transfer. {pro ? "The time is added after your current end date." : "Pro starts as soon as you've paid."} If it ends, your site stays online as a free site; nothing is deleted.</span>
    </div>
  );
}
