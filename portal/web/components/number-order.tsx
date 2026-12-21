"use client";
import { useState } from "react";
import Link from "next/link";
import { ngn, useApi } from "@/lib/api";
import { cart } from "@/lib/cart";
import { useToast } from "@/components/site";

type Product = { id: string; name: string; country: string; description: string; price: number; areaCodes?: boolean; needsDocs?: boolean };
const FLAG: Record<string, string> = { US: "🇺🇸", CA: "🇨🇦", GB: "🇬🇧" };
const MONTHS = [1, 3, 6, 12];

// `only` shows one country's number (e.g. the UK page); empty → a "coming soon" note for that country.
export default function NumberOrder({ only }: { only?: string } = {}) {
  const { data } = useApi<{ products: Product[]; calls: { perMinute: number } | null }>("/api/numbers/products");
  const toast = useToast();
  const [areaCodes, setAreaCodes] = useState<Record<string, string>>({});
  const [months, setMonths] = useState(1);
  if (!data) return <p className="muted">Loading…</p>;
  const products = only ? data.products.filter((p) => p.id === only) : data.products;
  if (only && !products.length) return (
    <div className="banner" style={{ margin: "18px 0" }}><b>UK numbers are opening soon.</b> <Link href="/contact?topic=sales">Tell us you&apos;re interested</Link> and we&apos;ll let you know first, or see our <Link href="/numbers">US and Canada numbers</Link>, available now.</div>
  );
  if (!products.length) return (
    <div className="banner" style={{ margin: "18px 0" }}><b>Virtual numbers are launching soon.</b> <Link href="/contact?topic=sales">Tell us you&apos;re interested</Link> and we&apos;ll let you know first.</div>
  );
  const add = (p: Product) => {
    const ac = p.areaCodes ? (areaCodes[p.id] ?? "").trim() : "";
    if (ac && !/^[2-9]\d{2}$/.test(ac)) return toast("An area code is 3 digits, e.g. 212 (New York) or 305 (Miami) — or leave it empty");
    cart.add({ kind: "number", productId: p.id, months, ...(ac ? { areaCode: ac } : {}), price: p.price * months,
      label: `${p.name}${ac ? ` (area ${ac})` : ""} · ${months} month${months > 1 ? "s" : ""}` });
    toast("Added to cart");
  };
  return (
    <div className="stack" style={{ gap: 14 }}>
      {products.map((p) => (
        <div key={p.id} className="card stack" style={{ gap: 12 }}>
          <div className="row between" style={{ gap: 12, flexWrap: "wrap", alignItems: "center" }}>
            <div><b style={{ fontSize: 20 }}>{FLAG[p.country] ?? "🌐"} {p.name}</b><div className="soft small">{p.description}</div></div>
            <div style={{ textAlign: "right" }}><b style={{ fontSize: 24 }}>{ngn(p.price)}</b><div className="muted xs">per month</div></div>
          </div>
          <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
            {p.areaCodes && <label className="stack" style={{ gap: 4 }}><span className="small muted">Area code (optional)</span>
              <input className="input" inputMode="numeric" maxLength={3} placeholder={p.country === "CA" ? "e.g. 416" : "e.g. 212"} value={areaCodes[p.id] ?? ""} onChange={(e) => setAreaCodes({ ...areaCodes, [p.id]: e.target.value.replace(/\D/g, "") })} style={{ width: 130 }} /></label>}
            <label className="stack" style={{ gap: 4 }}><span className="small muted">Pay for</span>
              <select className="input" value={months} onChange={(e) => setMonths(Number(e.target.value))}>{MONTHS.map((m) => <option key={m} value={m}>{m} month{m > 1 ? "s" : ""}</option>)}</select></label>
            <button className="btn primary" onClick={() => add(p)}>Get a number — {ngn(p.price * months)}</button>
          </div>
          {p.needsDocs && <p className="small soft" style={{ margin: 0 }}>🪪 UK rules: after payment you send your ID (passport, national ID, driver&apos;s licence or voter&apos;s card, or CAC certificate for a business) and a proof of address from the last 3 months. The number is set up once the UK carrier approves them, which can take a few working days; your paid month starts then. Changed your mind before then? Cancel and the money goes back to your wallet.</p>}
        </div>
      ))}
      {data.calls && <p className="small">📞 <b>Calls too:</b> switch on call forwarding and calls to your number ring your Nigerian phone — {ngn(data.calls.perMinute)} per minute from your wallet.</p>}
      <p className="muted small">US and Canada numbers are ready a few minutes after payment. Pay by card or bank transfer in naira. <Link href="/cart">Go to cart</Link></p>
    </div>
  );
}
