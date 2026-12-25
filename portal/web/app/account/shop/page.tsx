"use client";
import Link from "next/link";
import { cart } from "@/lib/cart";
import { useEffect, useState } from "react";
import { api, ngn, useApi } from "@/lib/api";
import { useToast } from "@/components/site";

type Product = { name: string; priceNaira: number | string; note: string };
type Chatbot = { pro: boolean; paidUntil: string | null; websiteMonthly: number; websiteUsed: number; badge: boolean };
type Data = { chatbot?: Chatbot; onSale: boolean; paymentsOn: boolean; emailVerified: boolean; dailyCap: number;
  assistant: { name: string; slug: string; url: string; about: string; whatsapp: string; active: boolean; used: number; products: Product[] } | null;
  orders: { name: string; phone: string | null; order: string | null; amount: number; at: string }[] };

const NEW: Product = { name: "", priceNaira: "", note: "" };

// Account → Shop assistant: a chat page that answers buyers and takes payment.
export default function Shop() {
  const toast = useToast();
  const { data, error, reload } = useApi<Data>("/api/account/shop");
  const [f, setF] = useState<{ name: string; about: string; whatsapp: string; active: boolean; products: Product[] } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data && !f) setF(data.assistant ? { ...data.assistant, products: data.assistant.products.length ? data.assistant.products : [NEW] } : { name: "", about: "", whatsapp: "", active: true, products: [NEW] });
  }, [data, f]);
  if (error && !data) return <div className="banner warn">{error}</div>;
  if (!data || !f) return <p className="muted">Loading…</p>;
  const a = data.assistant;
  const product = (i: number, patch: Partial<Product>) => setF({ ...f, products: f.products.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      await api("PUT", "/api/account/shop", { name: f.name, about: f.about, whatsapp: f.whatsapp, active: f.active,
        products: f.products.filter((p) => p.name.trim()).map((p) => ({ name: p.name, priceNaira: Number(p.priceNaira), note: p.note })) });
      toast("Saved"); reload();
    } catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 30 }}>Shop assistant</h1>
        <p className="soft small">Your own chat page. Share the link on WhatsApp or your status: the assistant answers buyers&apos; questions from what you write here, works out their order from your prices, and takes payment into your wallet. Free; you pay only the payment link fee on sales.</p>
        {!data.onSale && <p className="muted small" style={{ margin: 0 }}>The shop assistant opens soon.</p>}
        {data.onSale && !data.paymentsOn && <p className="muted small" style={{ margin: 0 }}>Online payment is off for now; buyers can still ask questions.</p>}
      </div>
      {a && data.onSale && (
        <div className="card stack" style={{ gap: 8 }}>
          <b>Your page</b>
          <a href={a.url} target="_blank" rel="noreferrer">{a.url.replace(/^https?:\/\//, "")}</a>
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            <button className="btn sm" onClick={async () => { await navigator.clipboard?.writeText(a.url).catch(() => {}); toast("Link copied"); }}>Copy link</button>
            <a className="btn sm ghost" href={`https://wa.me/?text=${encodeURIComponent(`Chat and order from ${a.name}: ${a.url}`)}`} target="_blank" rel="noreferrer">Share on WhatsApp</a>
          </div>
          <span className="muted xs">{a.used} of {data.dailyCap} assistant replies used today.</span>
        </div>
      )}
      {a && data.onSale && (() => {
        // The same assistant as a chat bubble on the customer's own website: one line to paste before </body>.
        const origin = new URL(a.url).origin;
        const snippet = `<script src="${origin}/chat.js" data-shop="${a.slug}" async></script>`;
        return (
          <div className="card stack" style={{ gap: 8 }}>
            <b>Put it on your website</b>
            <span className="soft small">Add a chat bubble to your own website: visitors ask questions and order, answered by this same assistant. Paste this line just before <code>&lt;/body&gt;</code> on your website (WordPress: Appearance → Theme File Editor → footer.php, or a &quot;header and footer scripts&quot; plugin; Wix and others: &quot;Custom code&quot;).</span>
            <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-all", margin: 0, padding: 10, borderRadius: 8, border: "1px solid var(--border)", fontSize: 13 }}>{snippet}</pre>
            <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
              <button className="btn sm" onClick={async () => { await navigator.clipboard?.writeText(snippet).catch(() => {}); toast("Code copied"); }}>Copy code</button>
              <a className="btn sm ghost" href={`${origin}/embed/chat.html#shop=${encodeURIComponent(a.slug)}`} target="_blank" rel="noreferrer">Preview the chat window</a>
            </div>
            <span className="muted xs">Optional: add data-color=&quot;#0a7d32&quot; for your colour, data-label=&quot;Ask us&quot;, or data-position=&quot;left&quot;. Nothing on your website is read or changed; the chat opens from Royalman Cloud.</span>
            {data.chatbot && (data.chatbot.pro ? (
              <span className="small"><span className="tag ok">Chatbot Pro</span> No monthly limit and no &quot;Powered by&quot; line, until {new Date(data.chatbot.paidUntil!).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}. {data.chatbot.websiteUsed} website messages this month.</span>
            ) : (
              <div className="stack" style={{ gap: 6, paddingTop: 8, borderTop: "1px solid var(--border)" }}>
                <span className="small"><b>Free plan:</b> {Math.min(data.chatbot.websiteUsed, data.chatbot.websiteMonthly)} of {data.chatbot.websiteMonthly} website messages used this month{data.chatbot.websiteUsed >= data.chatbot.websiteMonthly ? ": the chatbot now sends visitors to your WhatsApp until next month." : "."} The chat window shows &quot;Powered by Royalman Cloud&quot;.</span>
                <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                  <button className="btn sm primary" onClick={() => { cart.add({ kind: "dev_plan", productId: "chatbot_pro", cycle: "monthly", price: 500000, label: "Chatbot Pro · 1 month" }); toast("Added to cart"); }}>Chatbot Pro: ₦5,000/month</button>
                  <button className="btn sm" onClick={() => { cart.add({ kind: "dev_plan", productId: "chatbot_pro", cycle: "annual", price: 5000000, label: "Chatbot Pro · 1 year" }); toast("Added to cart"); }}>₦50,000/year (2 months free)</button>
                  <Link className="btn sm ghost" href="/cart">Go to cart</Link>
                </div>
                <span className="muted xs">Chatbot Pro: unlimited website chats (fair use), up to 1,000 replies a day, no &quot;Powered by&quot; line.</span>
              </div>
            ))}
          </div>
        );
      })()}
      {data.onSale && (
        <form onSubmit={save} className="card stack" style={{ gap: 10 }}>
          <label className="field">Shop name<input className="input" required minLength={2} maxLength={60} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="field">What should buyers know?<textarea className="input" rows={5} maxLength={3000} value={f.about} onChange={(e) => setF({ ...f, about: e.target.value })} placeholder="Where you are, delivery areas and cost, opening hours, how long orders take, returns…" /></label>
          <label className="field">Your WhatsApp number (for what the assistant can&apos;t answer)<input className="input" inputMode="tel" maxLength={20} value={f.whatsapp} onChange={(e) => setF({ ...f, whatsapp: e.target.value.replace(/[^0-9+ ]/g, "") })} /></label>
          <b className="small">Products and prices</b>
          {f.products.map((p, i) => (
            <div key={i} className="row" style={{ gap: 6, flexWrap: "wrap" }}>
              <input className="input" style={{ flex: "2 1 160px" }} maxLength={80} placeholder="Product or service" value={p.name} onChange={(e) => product(i, { name: e.target.value })} />
              <input className="input" style={{ width: 120 }} inputMode="numeric" placeholder="Price ₦" required={!!p.name.trim()} value={p.priceNaira} onChange={(e) => product(i, { priceNaira: e.target.value.replace(/\D/g, "") })} />
              <input className="input" style={{ flex: "1 1 130px" }} maxLength={120} placeholder="Note (size, colour…)" value={p.note} onChange={(e) => product(i, { note: e.target.value })} />
              <button type="button" className="btn sm ghost" aria-label="Remove product" onClick={() => setF({ ...f, products: f.products.filter((_, j) => j !== i) })}>×</button>
            </div>
          ))}
          <button type="button" className="btn sm ghost" style={{ alignSelf: "flex-start" }} disabled={f.products.length >= 100} onClick={() => setF({ ...f, products: [...f.products, NEW] })}>+ Add product</button>
          <label className="small"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> My page is open to buyers</label>
          {!data.emailVerified && <span className="small muted">Confirm your email first.</span>}
          <button className="btn primary" style={{ alignSelf: "flex-start" }} disabled={busy}>{a ? "Save" : "Create my shop page"}</button>
        </form>
      )}
      {data.orders.length > 0 && (
        <div className="card stack" style={{ gap: 6 }}>
          <b>Paid orders</b>
          {data.orders.map((o, i) => (
            <div key={i} className="row between small" style={{ gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 6 }}>
              <span><b>{o.order}</b><div className="muted xs">{o.name} · {o.phone} · {new Date(o.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" })}</div></span>
              <b>{ngn(o.amount)}</b>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
