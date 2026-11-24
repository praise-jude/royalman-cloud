"use client";
// Printable result-checker cards: 10 per A4 page. Print, cut and sell.
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useApi } from "@/lib/api";

type Data = { school: { name: string; slug: string; url: string; pinUses: number }; pins: { pin: string; serial: string; used: boolean }[] };
const fmt = (p: string) => p.replace(/(\d{4})(?=\d)/g, "$1 ");

function Cards() {
  const q = useSearchParams();
  const { data, error } = useApi<Data>(q.get("school") && q.get("batch") ? `/api/account/results/schools/${q.get("school")}/pins/${encodeURIComponent(q.get("batch")!)}` : null);
  if (error) return <div className="banner warn">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  const site = data.school.url.replace(/^https?:\/\//, "");
  return (
    <>
      <style>{`@media print { header, footer, nav, .no-print, .account-nav, [data-chat], [data-whatsapp] { display: none !important; } body { background: #fff !important; } .pin-grid { gap: 0 !important; } .pin-card { break-inside: avoid; } }`}</style>
      <div className="no-print row between" style={{ gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        <div><h1 style={{ fontSize: 26, margin: 0 }}>PIN cards · {data.school.name}</h1><p className="muted small" style={{ margin: 0 }}>{data.pins.length} cards. Print on A4, cut along the borders. Keep this page private — anyone with a PIN can check results.</p></div>
        <button className="btn primary" onClick={() => window.print()}>Print cards</button>
      </div>
      <div className="pin-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(320px, 100%), 1fr))", gap: 10 }}>
        {data.pins.map((p) => (
          <div key={p.pin} className="pin-card" style={{ border: "1.5px dashed #999", borderRadius: 8, padding: "12px 14px", background: "#fff", color: "#111", opacity: p.used ? 0.45 : 1 }}>
            <div style={{ fontWeight: 800, fontSize: 14, textTransform: "uppercase" }}>{data.school.name}</div>
            <div style={{ fontSize: 11, color: "#555" }}>Result checker card · valid for {data.school.pinUses} checks, one student</div>
            <div style={{ fontFamily: "monospace", fontSize: 22, fontWeight: 700, letterSpacing: 2, margin: "8px 0 4px" }}>{fmt(p.pin)}</div>
            <div style={{ fontSize: 11, color: "#333" }}>Check at <b>{site}</b> with your child&apos;s admission number and this PIN.</div>
            <div style={{ fontSize: 10, color: "#777", marginTop: 4 }}>Serial {p.serial}{p.used ? " · already used" : ""}</div>
          </div>
        ))}
      </div>
    </>
  );
}

export default function PinCards() {
  return <Suspense fallback={<p className="muted">Loading…</p>}><Cards /></Suspense>;
}
