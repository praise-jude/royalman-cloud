"use client";
import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { api, ngn } from "@/lib/api";

type Shop = { name: string; whatsapp: string; canPay: boolean; products: { name: string; price: number; note?: string }[] };
type Order = { items: { name: string; price: number; quantity: number }[]; total: number };
type Msg = { role: "user" | "assistant"; text: string };

// A seller's chat page (royalmancloud.com/shop/<slug>).
export default function ShopPage() {
  const { slug } = useParams<{ slug: string }>();
  const [shop, setShop] = useState<Shop | null | undefined>(undefined);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [order, setOrder] = useState<Order | null>(null);
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const [f, setF] = useState({ name: "", email: "", phone: "", address: "" });
  const end = useRef<HTMLDivElement>(null);
  const [chatId] = useState(() => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`); // one conversation for the owner
  useEffect(() => { api<Shop>("GET", `/api/public/shop/${encodeURIComponent(slug)}`).then(setShop).catch(() => setShop(null)); }, [slug]);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [msgs, busy]);

  if (shop === undefined) return <div className="wrap section"><div className="card muted">Loading…</div></div>;
  if (shop === null) return <div className="wrap section"><div className="card stack"><h1 style={{ fontSize: 24 }}>Shop not available</h1><span className="soft">Check the link with the seller.</span></div></div>;

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    const next: Msg[] = [...msgs, { role: "user", text: t }];
    setMsgs(next); setText(""); setBusy(true); setErr("");
    try {
      const r = await api<{ text: string; order: Order | null }>("POST", `/api/public/shop/${encodeURIComponent(slug)}/chat`, { chatId, messages: next.slice(-12).map((m) => ({ ...m, text: m.text.slice(0, 2000) })) });
      setMsgs([...next, { role: "assistant", text: r.text }]);
      if (r.order) setOrder(r.order);
    } catch (x: any) { setErr(x.message); setMsgs(msgs); setText(t); } finally { setBusy(false); }
  };
  const pay = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try {
      const r = await api<{ checkoutUrl: string }>("POST", `/api/public/shop/${encodeURIComponent(slug)}/checkout`, { ...f, items: order!.items.map((i) => ({ name: i.name, quantity: i.quantity })) });
      window.location.href = r.checkoutUrl;
    } catch (x: any) { setErr(x.message); setBusy(false); }
  };
  const bubble = (mine: boolean) => ({ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "85%", padding: "8px 12px", borderRadius: 12, whiteSpace: "pre-wrap" as const, border: "1px solid var(--border)", fontWeight: mine ? 600 : 400 });
  return (
    <div className="wrap section stack" style={{ maxWidth: 600, gap: 14 }}>
      <div className="stack" style={{ gap: 4 }}>
        <h1 style={{ fontSize: 28, margin: 0 }}>{shop.name}</h1>
        <span className="small muted">Ask anything and place your order. You are chatting with an automated assistant; the shop can read this chat.</span>
      </div>
      {shop.products.length > 0 && (
        <details className="card">
          <summary><b>Price list</b></summary>
          {shop.products.map((p) => <div key={p.name} className="row between small" style={{ gap: 8, paddingTop: 6 }}><span>{p.name}{p.note ? <span className="muted"> · {p.note}</span> : ""}</span><b>{ngn(p.price)}</b></div>)}
        </details>
      )}
      <div className="card stack" style={{ gap: 10 }}>
        <div className="stack" style={{ gap: 8, maxHeight: 420, overflowY: "auto" }} aria-live="polite">
          <div style={bubble(false)}>Welcome to {shop.name}! What would you like?</div>
          {msgs.map((m, i) => <div key={i} style={bubble(m.role === "user")}>{m.text}</div>)}
          {busy && !order && <div className="muted small">Typing…</div>}
          <div ref={end} />
        </div>
        <form onSubmit={send} className="row" style={{ gap: 8 }}>
          <input className="input" style={{ flex: 1 }} maxLength={600} value={text} onChange={(e) => setText(e.target.value)} placeholder="Type your message" aria-label="Your message" />
          <button className="btn primary" disabled={busy || !text.trim()}>Send</button>
        </form>
        {err && <div className="banner">{err}</div>}
      </div>
      {order && shop.canPay && (
        <form className="card stack" style={{ gap: 10 }} onSubmit={pay}>
          <b>Your order</b>
          {order.items.map((i) => <div key={i.name} className="row between small"><span>{i.quantity} × {i.name}</span><span>{ngn(i.price * i.quantity)}</span></div>)}
          <div className="price" style={{ fontSize: 26 }}>{ngn(order.total)}</div>
          <label className="field">Your name<input className="input" required minLength={2} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="field">Phone<input className="input" required minLength={7} maxLength={30} inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
          <label className="field">Email (for the receipt)<input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
          <label className="field">Delivery address (optional)<input className="input" maxLength={200} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></label>
          <button className="btn primary" disabled={busy}>{busy ? "Please wait…" : `Pay ${ngn(order.total)}`}</button>
          <span className="xs muted">Card, bank transfer or USSD on Korapay&apos;s secure page.</span>
        </form>
      )}
      {shop.whatsapp && <a className="btn ghost" href={`https://wa.me/${shop.whatsapp.replace(/\D/g, "").replace(/^0/, "234")}`} target="_blank" rel="noreferrer">Talk to the seller on WhatsApp</a>}
    </div>
  );
}
