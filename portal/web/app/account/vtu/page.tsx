"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api, ngn, useApi } from "@/lib/api";
import { cart } from "@/lib/cart";
import { useToast } from "@/components/site";

type Svc = { id: string; name: string };
type Catalog = { onSale: boolean; billFee: number; services: Record<"airtime" | "data" | "tv" | "electricity", Svc[]> };
type Plan = { code: string; name: string; amount: number };
type Order = { id: string; kind: string; service: string; description: string; amount: number; fee: number; status: string; token: string | null; customerName: string | null; at: string };
type Mine = { balance: number; orders: Order[] };
type Tab = "airtime" | "data" | "tv" | "electricity";

const TABS: [Tab, string][] = [["airtime", "Airtime"], ["data", "Data"], ["tv", "TV"], ["electricity", "Electricity"]];
const STATUS: Record<string, [string, string]> = { delivered: ["Delivered", "ok"], pending: ["Processing…", "gold"], refunded: ["Failed · refunded", "bad"], failed: ["Failed", "bad"] };
const TOPUPS = [1000, 2000, 5000, 10000, 20000, 50000];
const key = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export default function Vtu() {
  const { data: cat } = useApi<Catalog>("/api/vtu/catalog");
  const { data: mine, reload } = useApi<Mine>("/api/account/vtu", 20000);
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("airtime");
  const [svc, setSvc] = useState("");
  const [phone, setPhone] = useState("");
  const [amount, setAmount] = useState("");
  const [plans, setPlans] = useState<Plan[]>([]);
  const [plan, setPlan] = useState("");
  const [code, setCode] = useState("");
  const [meterType, setMeterType] = useState<"prepaid" | "postpaid">("prepaid");
  const [verified, setVerified] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [topup, setTopup] = useState(2000);
  const [last, setLast] = useState<Order | null>(null);

  useEffect(() => { if (cat) setSvc(cat.services[tab][0]?.id ?? ""); setPlans([]); setPlan(""); setVerified(null); setCode(""); }, [tab, cat]);
  useEffect(() => {
    if (!svc || (tab !== "data" && tab !== "tv")) return;
    setPlans([]); setPlan("");
    api<{ plans: Plan[] }>("GET", `/api/vtu/plans/${svc}`).then((r) => setPlans(r.plans)).catch((x) => toast(x.message));
  }, [svc, tab, toast]);

  if (!cat || !mine) return <p className="muted">Loading…</p>;
  if (!cat.onSale) return (<><h1 style={{ fontSize: 30 }}>Airtime & bills</h1><div className="card"><span className="tag gold">Coming soon</span> Airtime, data, TV and electricity payments are launching soon.</div></>);

  const price = tab === "data" || tab === "tv" ? plans.find((p) => p.code === plan)?.amount ?? 0 : Math.round(Number(amount || 0) * 100);
  const fee = tab === "tv" || tab === "electricity" ? cat.billFee : 0;
  const verify = async () => {
    setBusy(true);
    try { const r = await api<{ name: string }>("POST", "/api/account/vtu/verify", { serviceId: svc, billersCode: code, ...(tab === "electricity" ? { meterType } : {}) }); setVerified(r.name || "Verified"); }
    catch (x: any) { setVerified(null); toast(x.message); } finally { setBusy(false); }
  };
  const pay = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((tab === "tv" || tab === "electricity") && !verified) return toast("Check the number first");
    setBusy(true);
    try {
      const r = await api<{ order: Order; balance: number }>("POST", "/api/account/vtu/buy", { idempotencyKey: key(), serviceId: svc, phone,
        ...(tab === "airtime" || tab === "electricity" ? { amount: Number(amount) } : {}), ...(tab === "data" || tab === "tv" ? { variationCode: plan } : {}),
        ...(tab === "tv" || tab === "electricity" ? { billersCode: code, customerName: verified ?? undefined } : {}), ...(tab === "electricity" ? { meterType } : {}) });
      setLast(r.order);
      toast(r.order.status === "delivered" ? "Done ✓" : "Processing — it usually completes within a minute");
      setAmount(""); await reload();
    } catch (x: any) { toast(x.message); await reload(); } finally { setBusy(false); }
  };
  const addTopup = () => { cart.add({ kind: "wallet_topup", amount: topup * 100, price: topup * 100, label: `Wallet top-up · ${ngn(topup * 100)}` }); toast("Added to cart — pay to fund your wallet"); };

  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 30 }}>Airtime & bills</h1>
        <p className="soft small">Buy airtime and data, pay DStv/GOtv/StarTimes and electricity instantly from your wallet.</p>
      </div>

      <div className="card row between" style={{ gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <div><div className="muted small">Wallet balance</div><b style={{ fontSize: 26 }}>{ngn(mine.balance)}</b></div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <select className="input" value={topup} onChange={(e) => setTopup(Number(e.target.value))} aria-label="Top-up amount" style={{ width: 130 }}>{TOPUPS.map((t) => <option key={t} value={t}>{ngn(t * 100)}</option>)}</select>
          <button className="btn primary" onClick={addTopup}>Fund wallet</button>
          <Link className="btn ghost" href="/cart">Cart</Link>
        </div>
      </div>

      <form onSubmit={pay} className="card stack" style={{ gap: 10 }}>
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>{TABS.map(([k, l]) => <button type="button" key={k} className={`btn sm ${tab === k ? "primary" : "ghost"}`} onClick={() => setTab(k)}>{l}</button>)}</div>
        <select className="input" value={svc} onChange={(e) => { setSvc(e.target.value); setVerified(null); }} aria-label="Network or biller">{cat.services[tab].map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        {(tab === "tv" || tab === "electricity") && (
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            {tab === "electricity" && <select className="input" style={{ width: 130 }} value={meterType} onChange={(e) => { setMeterType(e.target.value as any); setVerified(null); }}><option value="prepaid">Prepaid</option><option value="postpaid">Postpaid</option></select>}
            <input className="input" style={{ flex: "1 1 200px" }} inputMode="numeric" required placeholder={tab === "tv" ? "Smartcard / IUC number" : "Meter number"} value={code} onChange={(e) => { setCode(e.target.value); setVerified(null); }} />
            <button type="button" className="btn" disabled={busy || code.length < 6} onClick={verify}>Check</button>
          </div>
        )}
        {verified && <div className="banner">✓ {verified}</div>}
        {(tab === "data" || tab === "tv") && (
          <select className="input" required value={plan} onChange={(e) => setPlan(e.target.value)} aria-label="Plan">
            <option value="">{plans.length ? "Choose a plan" : "Loading plans…"}</option>
            {plans.map((p) => <option key={p.code} value={p.code}>{p.name} — {ngn(p.amount)}</option>)}
          </select>
        )}
        {(tab === "airtime" || tab === "electricity") && <input className="input" type="number" required min={tab === "airtime" ? 50 : 1000} max={tab === "airtime" ? 50000 : 500000} placeholder={tab === "airtime" ? "Amount (₦50 – ₦50,000)" : "Amount (from ₦1,000)"} value={amount} onChange={(e) => setAmount(e.target.value)} />}
        <input className="input" type="tel" required placeholder={tab === "airtime" || tab === "data" ? "Phone number to recharge, e.g. 0803…" : "Your phone number (for the receipt)"} value={phone} onChange={(e) => setPhone(e.target.value)} />
        <div className="row between" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <span className="small">{price ? <>Total <b>{ngn(price + fee)}</b>{fee ? <span className="muted"> (incl. {ngn(fee)} fee)</span> : null}</> : " "}</span>
          <button className="btn primary" disabled={busy || !price}>{busy ? "Please wait…" : "Pay from wallet"}</button>
        </div>
      </form>

      {last?.token && <div className="banner" style={{ fontSize: 16 }}>Your electricity token: <b style={{ fontFamily: "monospace", fontSize: 20 }}>{last.token}</b></div>}

      <div className="card stack" style={{ gap: 6 }}>
        <h2 style={{ fontSize: 18, margin: 0 }}>Recent</h2>
        {!mine.orders.length && <p className="muted small" style={{ margin: 0 }}>Nothing yet.</p>}
        {mine.orders.map((o) => {
          const [label, tone] = STATUS[o.status] ?? [o.status, ""];
          return (
            <div key={o.id} className="row between" style={{ gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 6 }}>
              <div className="small">{o.description}{o.token && <div>Token: <b style={{ fontFamily: "monospace" }}>{o.token}</b></div>}<div className="muted xs">{new Date(o.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</div></div>
              <div style={{ textAlign: "right" }}><b>{ngn(o.amount + o.fee)}</b> <span className={`tag ${tone}`}>{label}</span></div>
            </div>
          );
        })}
      </div>
    </>
  );
}
