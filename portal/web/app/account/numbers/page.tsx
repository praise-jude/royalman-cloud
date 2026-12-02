"use client";
import { useState } from "react";
import Link from "next/link";
import { api, date, daysUntil, ngn, useApi } from "@/lib/api";
import { cart, topupLabel, topupTotal } from "@/lib/cart";
import { useToast } from "@/components/site";

type Num = { id: string; number: string | null; pretty: string; product: string; status: string; paidUntil: string | null; emailSms: boolean; texts: number; price: number; areaCode: string | null; forwardTo: string | null; forwarding: boolean };
type Call = { from: string | null; at: string | null; minutes: number; charged: number };
type Text = { from: string; body: string; at: string };

const STATUS: Record<string, [string, string]> = {
  queued: ["Setting up…", "gold"], provisioning: ["Setting up…", "gold"], active: ["Active", "ok"],
  suspended: ["Paused — renew", "bad"], failed: ["Setup problem — we're on it", "bad"],
};
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function Inbox({ id }: { id: string }) {
  const { data } = useApi<{ texts: Text[] }>(`/api/account/numbers/${id}/texts`, 15000);
  if (!data) return <p className="muted small">Loading texts…</p>;
  if (!data.texts.length) return <p className="muted small">No texts yet. They appear here within seconds of arriving.</p>;
  return (
    <div className="stack" style={{ gap: 6 }}>
      {data.texts.map((t, i) => (
        <div key={i} style={{ background: "var(--surface-2)", borderRadius: 10, padding: "8px 12px" }}>
          <div className="row between xs muted" style={{ gap: 8 }}><span>From {t.from}</span><span>{when(t.at)}</span></div>
          <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{t.body}</div>
        </div>
      ))}
    </div>
  );
}

function Forwarding({ n, perMinute, balance, reload }: { n: Num; perMinute: number; balance: number; reload: () => void }) {
  const toast = useToast();
  const [to, setTo] = useState(n.forwardTo ? `0${n.forwardTo.slice(4)}` : "");
  const [busy, setBusy] = useState(false);
  const [topup, setTopup] = useState(2000);
  const fund = () => { cart.add({ kind: "wallet_topup", amount: topup * 100, price: topupTotal(topup * 100), label: topupLabel(topup * 100) }); toast("Added to cart — pay to fund your wallet"); };
  const { data } = useApi<{ calls: Call[] }>(`/api/account/numbers/${n.id}/calls`, 60000);
  const set = async (value: string | null) => {
    setBusy(true);
    try { await api("PUT", `/api/account/numbers/${n.id}/forwarding`, { to: value }); toast(value ? "Calls now ring your phone" : "Forwarding off"); await reload(); }
    catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="stack" style={{ gap: 8, borderTop: "1px dashed var(--border)", paddingTop: 10 }}>
      <b className="small">📞 Call forwarding <span className={`tag ${n.forwarding ? "ok" : ""}`}>{n.forwarding ? "On" : "Off"}</span></b>
      <p className="muted xs" style={{ margin: 0 }}>Calls to {n.pretty} ring your Nigerian phone. {ngn(perMinute)} per minute (rounded up), paid from your wallet ({ngn(balance)} now). It switches off by itself if the wallet runs low.</p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <input className="input" type="tel" style={{ width: 200 }} placeholder="Your phone, e.g. 0803…" value={to} onChange={(e) => setTo(e.target.value)} />
        <button className="btn sm primary" disabled={busy || !to} onClick={() => set(to)}>{n.forwarding ? "Update" : "Switch on"}</button>
        {n.forwarding && <button className="btn sm ghost" disabled={busy} onClick={() => set(null)}>Switch off</button>}
      </div>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <span className="small">Wallet: <b>{ngn(balance)}</b></span>
        <select className="input" style={{ width: 120 }} value={topup} onChange={(e) => setTopup(Number(e.target.value))} aria-label="Top-up amount">{[1000, 2000, 5000, 10000, 20000].map((t) => <option key={t} value={t}>{ngn(t * 100)}</option>)}</select>
        <button className="btn sm" onClick={fund}>Fund wallet</button>
        <Link className="btn sm ghost" href="/cart">Cart</Link>
      </div>
      {!!data?.calls.length && (
        <div className="small">{data.calls.slice(0, 5).map((c, i) => <div key={i} className="muted xs">{c.at ? new Date(c.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""} · from {c.from ?? "unknown"} · {c.minutes} min · {ngn(c.charged)}</div>)}</div>
      )}
    </div>
  );
}

export default function Numbers() {
  const { data, error, reload } = useApi<{ numbers: Num[]; onSale: boolean; calls: { perMinute: number } | null; balance: number }>("/api/account/numbers", 15000);
  const toast = useToast();
  const [open, setOpen] = useState<string | null>(null);
  if (error && !data) return <div className="banner warn">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  const copy = async (s: string) => { try { await navigator.clipboard.writeText(s); toast("Copied"); } catch { toast("Select and copy it"); } };
  const renew = (n: Num, months = 1) => { cart.add({ kind: "number", renewOf: n.id, months, price: n.price * months, label: `Renew ${n.pretty || n.product} · ${months} month${months > 1 ? "s" : ""}` }); toast("Added to cart"); };
  const toggleEmail = async (n: Num) => { try { await api("PATCH", `/api/account/numbers/${n.id}`, { emailSms: !n.emailSms }); await reload(); } catch (x: any) { toast(x.message); } };

  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 30 }}>Phone numbers</h1>
        <p className="soft small">Your virtual numbers and the texts they receive.</p>
      </div>
      {!data.numbers.length && <div className="card">You have no numbers yet. {data.onSale ? <Link href="/numbers">Get a US number</Link> : "Virtual numbers are launching soon."}</div>}
      {data.numbers.map((n) => {
        const [label, tone] = STATUS[n.status] ?? [n.status, ""];
        const left = daysUntil(n.paidUntil);
        return (
          <div key={n.id} className="card stack" style={{ gap: 10 }}>
            <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
              <div>
                <b style={{ fontSize: 22 }}>{n.pretty || "Getting your number…"}</b> <span className={`tag ${tone}`}>{label}</span>
                <div className="muted small">{n.product} · {n.texts} text{n.texts === 1 ? "" : "s"} received</div>
              </div>
              <div style={{ textAlign: "right" }}><div className="small">Paid until <b>{date(n.paidUntil)}</b></div>{left !== null && left <= 5 && <div className="xs" style={{ color: "var(--bad)" }}>{left <= 0 ? "Payment overdue" : `${left} day${left === 1 ? "" : "s"} left`}</div>}</div>
            </div>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              {n.number && <button className="btn sm ghost" onClick={() => copy(n.number!)}>Copy number</button>}
              {n.number && <button className="btn sm" onClick={() => setOpen(open === n.id ? null : n.id)}>{open === n.id ? "Hide texts" : "Show texts"}</button>}
              <label className="row small" style={{ gap: 6, alignItems: "center" }}><input type="checkbox" checked={n.emailSms} onChange={() => toggleEmail(n)} /> Email me each text</label>
            </div>
            {open === n.id && <Inbox id={n.id} />}
            {data.calls && n.status === "active" && <Forwarding n={n} perMinute={data.calls.perMinute} balance={data.balance} reload={reload} />}
            {n.status !== "failed" && (
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <button className="btn sm primary" onClick={() => renew(n)}>Renew 1 month · {ngn(n.price)}</button>
                <button className="btn sm ghost" onClick={() => renew(n, 3)}>3 months · {ngn(n.price * 3)}</button>
              </div>
            )}
            {n.status === "suspended" && <div className="banner warn">Texts to this number are paused because it wasn&apos;t renewed. Renew within 14 days of pausing to keep it — after that the number is given up and usually can&apos;t be got back.</div>}
            {n.status === "failed" && <div className="banner warn">We couldn&apos;t set up this number. Our team has been alerted and will fix it or refund you — <Link href="/account/tickets">contact support</Link> if you need it sooner.</div>}
          </div>
        );
      })}
    </>
  );
}
