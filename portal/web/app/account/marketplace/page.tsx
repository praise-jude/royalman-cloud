"use client";
import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { api, date, ngn, useApi } from "@/lib/api";
import { useToast } from "@/components/site";
import { INCLUDE_LABEL } from "@/components/market";

type MyListing = { id: string; slug: string; title: string; url: string; category: string; summary: string; description: string; price: number; monthlyRevenue: number | null;
  monthlyVisitors: number | null; includes: string[]; tech: string | null; acceptsOffers: boolean; status: string; reviewNote: string | null; fee: number };
type Deal = { id: string; role: "buyer" | "seller"; listing: string; slug: string; url: string; amount: number; fee: number | null; status: string; other: { name: string; email: string } | null;
  deliveryNote: string | null; disputeReason: string | null; disputeBy: string | null; resolution: string | null; paidAt: string | null; deliveredAt: string | null };
type Data = { open: boolean; feePct: number; feeMin: number; minPrice: number; maxPrice: number; inspectDays: number; categories: string[]; includes: string[]; emailVerified: boolean; withdrawable: number;
  listings: MyListing[]; offersReceived: { id: string; listing: string; slug: string; buyer: string; amount: number; message: string | null; status: string; at: string }[];
  offersSent: { id: string; listing: string; slug: string; amount: number; message: string | null; status: string; listingStatus: string; at: string }[]; deals: Deal[] };

const LS: Record<string, [string, string]> = { review: ["Being checked", "gold"], live: ["On sale", "ok"], under_offer: ["Being sold", "gold"], sold: ["Sold", "ok"], hidden: ["Hidden", ""], rejected: ["Not approved", "bad"] };
const DS: Record<string, [string, string]> = { awaiting_payment: ["Waiting for payment", "gold"], paid: ["Paid — waiting for handover", "gold"], delivered: ["Handed over — buyer checking", "gold"],
  completed: ["Complete", "ok"], disputed: ["Dispute — our team is looking", "bad"], refunded: ["Refunded", ""] };
const OS: Record<string, [string, string]> = { open: ["Waiting for seller", "gold"], accepted: ["Accepted — pay now", "ok"], declined: ["Declined", "bad"], withdrawn: ["Withdrawn", ""], closed: ["Closed", ""] };
const Tag = ({ m, s }: { m: Record<string, [string, string]>; s: string }) => { const [l, t] = m[s] ?? [s, ""]; return <span className={`tag ${t}`}>{l}</span>; };
const empty = { title: "", url: "https://", category: "", summary: "", description: "", price: "", revenue: "", visitors: "", tech: "", includes: [] as string[], acceptsOffers: true };

// Account → Marketplace: sell your website, answer offers, pay for one you're buying, hand over, confirm.
function MarketAccount() {
  const toast = useToast();
  const { data, reload } = useApi<Data>("/api/account/market");
  const ref = useSearchParams().get("reference");
  const [checking, setChecking] = useState(!!ref);
  useEffect(() => {
    if (!ref) return;
    let n = 0, stop = false;
    const tick = async () => {
      try { const r = await api<{ status: string }>("GET", `/api/account/market/payment/${encodeURIComponent(ref)}`); if (r.status !== "awaiting_payment" || ++n > 20) { setChecking(false); reload(); if (r.status === "paid") toast("Payment received — we're holding it until you confirm"); return; } }
      catch { setChecking(false); return; }
      if (!stop) setTimeout(tick, 3000);
    };
    tick();
    return () => { stop = true; };
  }, [ref]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <div className="card muted">Loading…</div>;
  const act = async (url: string, body?: object, ok = "Done") => { try { await api("POST", url, body); toast(ok); reload(); } catch (x: any) { toast(x.message); } };
  const pay = async (id: string) => { try { const r = await api<{ checkoutUrl: string }>("POST", `/api/account/market/offers/${id}/pay`); window.location.href = r.checkoutUrl; } catch (x: any) { toast(x.message); } };
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="card stack" style={{ gap: 6 }}>
        <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}><h2 style={{ fontSize: 18, margin: 0 }}>Website marketplace</h2><Link className="btn sm" href="/marketplace">Browse websites for sale</Link></div>
        <span className="small soft">Sell a website you own, or buy one. Buyers&apos; money is held by Royalman until they confirm they have the website. Sellers pay {data.feePct}% (at least {ngn(data.feeMin)}) when the sale completes; buyers pay nothing extra.</span>
        {!data.open && <span className="small muted">The marketplace opens soon.</span>}
        {checking && <div className="banner">Checking your payment…</div>}
      </div>

      {data.deals.length > 0 && <div className="card stack" style={{ gap: 8 }}>
        <h3 style={{ margin: 0 }}>Sales in progress</h3>
        {data.deals.map((d) => <DealRow key={d.id} d={d} days={data.inspectDays} act={act} />)}
      </div>}

      {data.offersReceived.length > 0 && <div className="card stack" style={{ gap: 6 }}>
        <h3 style={{ margin: 0 }}>Offers for your websites</h3>
        {data.offersReceived.map((o) => (
          <div key={o.id} className="row between small" style={{ gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 8 }}>
            <span style={{ flex: "1 1 260px", minWidth: 0 }}><b>{ngn(o.amount)}</b> from {o.buyer} for {o.listing}{o.message && <span className="xs muted" style={{ display: "block" }}>&quot;{o.message}&quot;</span>}</span>
            {o.status === "open" ? <span className="row" style={{ gap: 6 }}>
              <button className="btn sm primary" onClick={() => act(`/api/account/market/offers/${o.id}/accept`, undefined, "Accepted — the buyer has been told to pay")}>Accept</button>
              <button className="btn sm ghost" onClick={() => act(`/api/account/market/offers/${o.id}/decline`, undefined, "Declined")}>Decline</button></span>
              : <Tag m={OS} s={o.status} />}
          </div>))}
      </div>}

      {data.offersSent.length > 0 && <div className="card stack" style={{ gap: 6 }}>
        <h3 style={{ margin: 0 }}>Your offers</h3>
        {data.offersSent.map((o) => (
          <div key={o.id} className="row between small" style={{ gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 8 }}>
            <span style={{ flex: "1 1 260px", minWidth: 0 }}><b>{ngn(o.amount)}</b> for <Link href={`/marketplace/${o.slug}`}>{o.listing}</Link><span className="xs muted" style={{ display: "block" }}>{date(o.at)}</span></span>
            <span className="row" style={{ gap: 6, alignItems: "center" }}>
              <Tag m={OS} s={o.status} />
              {o.status === "accepted" && o.listingStatus === "live" && <button className="btn sm primary" onClick={() => pay(o.id)}>Pay {ngn(o.amount)}</button>}
              {["open", "accepted"].includes(o.status) && <button className="btn sm ghost" onClick={() => act(`/api/account/market/offers/${o.id}/withdraw`, undefined, "Offer withdrawn")}>Withdraw</button>}
            </span>
          </div>))}
      </div>}

      {data.listings.length > 0 && <div className="card stack" style={{ gap: 6 }}>
        <h3 style={{ margin: 0 }}>Your websites for sale</h3>
        {data.listings.map((l) => (
          <div key={l.id} className="row between small" style={{ gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 8 }}>
            <span style={{ flex: "1 1 260px", minWidth: 0, overflowWrap: "anywhere" }}><b>{l.title}</b> · {ngn(l.price)}<span className="xs muted" style={{ display: "block" }}>{l.url} · you&apos;d receive {ngn(l.price - l.fee)} at this price{l.reviewNote ? ` · Our note: ${l.reviewNote}` : ""}</span></span>
            <span className="row" style={{ gap: 6, alignItems: "center" }}>
              <Tag m={LS} s={l.status} />
              {["live", "under_offer", "sold"].includes(l.status) && <Link className="btn sm ghost" href={`/marketplace/${l.slug}`}>View</Link>}
              {["review", "live", "rejected"].includes(l.status) && <button className="btn sm ghost" onClick={() => api("PATCH", `/api/account/market/listings/${l.id}`, { action: "hide" }).then(() => { toast("Hidden"); reload(); }, (x) => toast(x.message))}>Hide</button>}
              {["hidden", "rejected"].includes(l.status) && <button className="btn sm ghost" onClick={() => api("PATCH", `/api/account/market/listings/${l.id}`, { action: "relist" }).then(() => { toast("Sent to our team to check"); reload(); }, (x) => toast(x.message))}>Put back on sale</button>}
            </span>
          </div>))}
      </div>}

      {data.open && <SellForm data={data} reload={reload} />}
      {data.withdrawable > 0 && <div className="card small">You have <b>{ngn(data.withdrawable)}</b> from sales or refunds you can withdraw to your bank in <Link href="/account/payment-links">Payment links → Withdraw</Link>.</div>}
    </div>
  );
}

function DealRow({ d, days, act }: { d: Deal; days: number; act: (url: string, body?: object, ok?: string) => Promise<void> }) {
  const [note, setNote] = useState(""), [why, setWhy] = useState(""), [disp, setDisp] = useState(false);
  const held = ["paid", "delivered"].includes(d.status);
  return (
    <div className="stack small" style={{ gap: 8, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <span><b>{d.listing}</b> · {ngn(d.amount)} · you&apos;re the {d.role}{d.role === "seller" && d.fee != null ? ` (you get ${ngn(d.amount - d.fee)})` : ""}</span>
        <Tag m={DS} s={d.status} />
      </div>
      {d.other && <span className="xs muted">{d.role === "buyer" ? "Seller" : "Buyer"}: {d.other.name} · {d.other.email}</span>}
      {d.deliveryNote && <span className="xs muted">Handover note: &quot;{d.deliveryNote}&quot;</span>}
      {d.disputeReason && <span className="xs muted">Dispute ({d.disputeBy}): &quot;{d.disputeReason}&quot;</span>}
      {d.resolution && ["completed", "refunded"].includes(d.status) && <span className="xs muted">{d.resolution}</span>}
      {d.role === "seller" && d.status === "paid" && <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        <input className="input" style={{ flex: "1 1 240px" }} maxLength={1000} placeholder="What you handed over (e.g. domain moved, code sent to their GitHub)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="btn sm primary" onClick={() => confirm("Have you handed over everything the listing promised?") && act(`/api/account/market/deals/${d.id}/delivered`, { note: note || undefined }, "The buyer has been told to check")}>I&apos;ve handed it over</button>
      </div>}
      {d.role === "buyer" && held && <div className="stack" style={{ gap: 4 }}>
        <span className="xs muted">{d.status === "paid" ? "The seller is handing the website over. Only confirm once you have everything." : `Check everything now. If you don't confirm or open a dispute within ${days} days of the handover, the seller is paid.`}</span>
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          <button className="btn sm primary" onClick={() => confirm(`Confirm you have "${d.listing}"? The seller will be paid ${ngn(d.amount)} less our fee, and this can't be undone.`) && act(`/api/account/market/deals/${d.id}/confirm`, undefined, "Sale complete")}>I have the website — pay the seller</button>
          <button className="btn sm ghost" onClick={() => setDisp(!disp)}>Something&apos;s wrong</button>
        </div>
      </div>}
      {d.role === "seller" && held && <button className="btn sm ghost" style={{ alignSelf: "flex-start" }} onClick={() => setDisp(!disp)}>Report a problem</button>}
      {disp && held && <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        <input className="input" style={{ flex: "1 1 260px" }} maxLength={1000} placeholder="What's wrong? (our team reads this)" value={why} onChange={(e) => setWhy(e.target.value)} />
        <button className="btn sm" onClick={() => act(`/api/account/market/deals/${d.id}/dispute`, { reason: why }, "Dispute opened — the money stays held")}>Open dispute</button>
      </div>}
    </div>
  );
}

function SellForm({ data, reload }: { data: Data; reload: () => void }) {
  const toast = useToast();
  const [f, setF] = useState(empty), [busy, setBusy] = useState(false), [open, setOpen] = useState(false);
  if (!open) return <div className="card row between" style={{ gap: 8, flexWrap: "wrap" }}><span className="small">Have a website to sell?</span><button className="btn primary" onClick={() => setOpen(true)} disabled={!data.emailVerified}>{data.emailVerified ? "List a website" : "Confirm your email to sell"}</button></div>;
  const n = (s: string) => (s === "" ? null : Number(s));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      await api("POST", "/api/account/market/listings", { title: f.title, url: f.url, category: f.category, summary: f.summary, description: f.description, priceNaira: Number(f.price),
        monthlyRevenueNaira: n(f.revenue), monthlyVisitors: n(f.visitors), tech: f.tech || null, includes: f.includes, acceptsOffers: f.acceptsOffers });
      toast("Sent — our team checks it, usually the same day"); setF(empty); setOpen(false); reload();
    } catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  const digits = (k: "price" | "revenue" | "visitors") => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value.replace(/\D/g, "") });
  const price = Number(f.price) * 100, fee = Math.min(price, Math.max(data.feeMin, Math.ceil((price * data.feePct) / 100 / 100) * 100));
  return (
    <form className="card stack" style={{ gap: 10 }} onSubmit={submit}>
      <h3 style={{ margin: 0 }}>List a website for sale</h3>
      <div className="grid g2" style={{ gap: 10 }}>
        <label className="field">Name of the website<input className="input" required minLength={3} maxLength={80} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Lagos Shoe Shop" /></label>
        <label className="field">Website address<input className="input" type="url" required maxLength={200} value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></label>
        <label className="field">Category<select className="input" required value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="">Choose…</option>{data.categories.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="field">Asking price (₦)<input className="input" inputMode="numeric" required value={f.price} onChange={digits("price")} placeholder={`from ${(data.minPrice / 100).toLocaleString("en-NG")}`} /></label>
        <label className="field">Income per month (₦, optional)<input className="input" inputMode="numeric" value={f.revenue} onChange={digits("revenue")} placeholder="0 if none yet" /></label>
        <label className="field">Visitors per month (optional)<input className="input" inputMode="numeric" value={f.visitors} onChange={digits("visitors")} /></label>
      </div>
      <label className="field">One-line summary<input className="input" required minLength={10} maxLength={160} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} placeholder="Online shoe shop with 300 past customers and a WhatsApp catalogue" /></label>
      <label className="field">Full description<textarea className="input" required minLength={40} maxLength={5000} rows={5} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="What it does, how it earns, why you're selling, what the buyer needs to run it" /></label>
      <label className="field">Built with (optional)<input className="input" maxLength={120} value={f.tech} onChange={(e) => setF({ ...f, tech: e.target.value })} placeholder="WordPress, Next.js, Shopify…" /></label>
      <div className="stack" style={{ gap: 6 }}><span className="field">What the buyer gets</span>
        <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>{data.includes.map((i) => <label key={i} className="row small" style={{ gap: 6 }}><input type="checkbox" checked={f.includes.includes(i)} onChange={(e) => setF({ ...f, includes: e.target.checked ? [...f.includes, i] : f.includes.filter((x) => x !== i) })} />{INCLUDE_LABEL[i] ?? i}</label>)}</div></div>
      <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={f.acceptsOffers} onChange={(e) => setF({ ...f, acceptsOffers: e.target.checked })} />Buyers can make offers below my price</label>
      {price >= data.minPrice && <span className="xs muted">At {ngn(price)} you receive {ngn(price - fee)} after our {data.feePct}% fee, once the buyer confirms.</span>}
      <span className="xs muted">Only list a website you own. Our team checks every listing before it shows. Be honest about income and visitors; buyers can dispute a sale that doesn&apos;t match.</span>
      <div className="row" style={{ gap: 8 }}><button className="btn primary" disabled={busy}>{busy ? "Sending…" : "Send for checking"}</button><button type="button" className="btn ghost" onClick={() => setOpen(false)}>Cancel</button></div>
    </form>
  );
}

export default function Page() { return <Suspense><MarketAccount /></Suspense>; }
