"use client";
import { useState } from "react";
import Link from "next/link";
import { ngn, useApi } from "@/lib/api";
import { cart } from "@/lib/cart";
import { useToast } from "@/components/site";

type Plan = { id: string; name: string; vcpu: number; ramGb: number; diskGb: number; transferTb: number; price: number; location?: string | null; manual?: boolean };
type Data = { plans: Plan[]; oses: string[]; locations: { id: string; label: string }[] };
const MONTHS = [1, 3, 6, 12];

export default function VpsOrder() {
  const { data } = useApi<Data>("/api/vps/plans");
  const toast = useToast();
  const [os, setOs] = useState("Ubuntu 24.04");
  const [location, setLocation] = useState("nbg1");
  const [months, setMonths] = useState(1);
  const [sshKey, setSshKey] = useState("");
  if (!data) return <p className="muted">Loading plans…</p>;
  if (!data.plans.length) return (
    <div className="banner" style={{ margin: "18px 0" }}><b>New servers are briefly unavailable.</b> <Link href="/contact?topic=sales">Tell us what you need</Link> and we'll set it up for you.</div>
  );
  const lagos = data.plans.filter((p) => p.manual);
  const europe = data.plans.filter((p) => !p.manual);
  const add = (p: Plan) => {
    const loc = p.manual ? (p.location ?? "lagos") : location;
    const where = p.manual ? "Lagos, Nigeria" : data.locations.find((l) => l.id === location)?.label ?? location;
    cart.add({ kind: "vps", planId: p.id, os, location: loc, months, ...(sshKey.trim() ? { sshKey: sshKey.trim() } : {}), price: p.price * months,
      label: `${p.name} · ${os} · ${where} · ${months} month${months > 1 ? "s" : ""}` });
    toast("Added to cart");
  };
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="grid" style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
        <label className="stack" style={{ gap: 4 }}><span className="small muted">Operating system</span>
          <select className="input" value={os} onChange={(e) => setOs(e.target.value)}>{data.oses.map((o) => <option key={o}>{o}</option>)}</select></label>
        <label className="stack" style={{ gap: 4 }}><span className="small muted">Pay for</span>
          <select className="input" value={months} onChange={(e) => setMonths(Number(e.target.value))}>{MONTHS.map((m) => <option key={m} value={m}>{m} month{m > 1 ? "s" : ""}</option>)}</select></label>
      </div>
      <details>
        <summary className="small">Add my SSH key (optional)</summary>
        <textarea className="input" rows={3} placeholder="ssh-ed25519 AAAA… you@laptop" value={sshKey} onChange={(e) => setSshKey(e.target.value)} style={{ width: "100%", marginTop: 8, fontFamily: "monospace", fontSize: 12 }} />
        <p className="muted xs">Paste your <b>public</b> key. You also get a root password in your account either way.</p>
      </details>
      {lagos.length > 0 && <>
        <h3 style={{ margin: "8px 0 0" }}>🇳🇬 Lagos, Nigeria</h3>
        <p className="muted small" style={{ margin: 0 }}>Hosted in Lagos — the fastest for visitors and customers in Nigeria. Our team sets it up for you within 24 hours of payment on weekdays (up to 48 hours at weekends and on public holidays).</p>
        {lagos.map((p) => <PlanRow key={p.id} p={p} months={months} onAdd={add} />)}
      </>}
      {europe.length > 0 && <>
        <h3 style={{ margin: "8px 0 0" }}>🇪🇺 Europe</h3>
        <div className="row" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <span className="muted small">Ready about 2 minutes after payment, in</span>
          <select className="input" style={{ width: "auto" }} aria-label="Location" value={location} onChange={(e) => setLocation(e.target.value)}>{data.locations.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</select>
        </div>
        {europe.map((p) => <PlanRow key={p.id} p={p} months={months} onAdd={add} />)}
      </>}
      <p className="muted small">Pay in naira from your Royalman wallet, by card or by bank transfer. <Link href="/cart">Go to cart</Link></p>
    </div>
  );
}

function PlanRow({ p, months, onAdd }: { p: Plan; months: number; onAdd: (p: Plan) => void }) {
  return (
    <div className="card row between" style={{ gap: 12, flexWrap: "wrap", alignItems: "center" }}>
      <div>
        <b style={{ fontSize: 20 }}>{p.name}</b>
        <div className="soft">{p.vcpu} vCPU · {p.ramGb} GB RAM · {p.diskGb} GB SSD{p.transferTb ? ` · ${p.transferTb} TB traffic` : ""} · 1 IPv4</div>
      </div>
      <div className="row" style={{ gap: 12, alignItems: "center" }}>
        <div style={{ textAlign: "right" }}><b style={{ fontSize: 24 }}>{ngn(p.price)}</b><div className="muted xs">per month</div></div>
        <button className="btn primary" onClick={() => onAdd(p)}>Order — {ngn(p.price * months)}</button>
      </div>
    </div>
  );
}
