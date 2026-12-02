"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api, ngn, useApi } from "@/lib/api";
import { cart, topupLabel, topupTotal } from "@/lib/cart";
import { useToast } from "@/components/site";

type Mine = { balance: number; defaultSender: string; senders: { senderId: string; status: string }[];
  campaigns: { id: string; sender: string; message: string; recipients: number; pages: number; cost: number; sent: number; failed: number; refunded: number; status: string; at: string; sendAt: string | null; note: string | null }[] };
type Info = { onSale: boolean; pricePerPage: number };
type Quote = { recipients: number; invalid: number; pages: number; cost: number };
const key = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const TOPUPS = [1000, 2000, 5000, 10000, 20000, 50000, 100000];

export default function BulkSms() {
  const { data: info } = useApi<Info>("/api/sms/info");
  const { data, reload } = useApi<Mine>("/api/account/sms", 30000);
  const toast = useToast();
  const [sender, setSender] = useState("");
  const [message, setMessage] = useState("");
  const [numbers, setNumbers] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const [newSender, setNewSender] = useState("");
  const [usecase, setUsecase] = useState("");
  const [topup, setTopup] = useState(5000);

  const approved = [...(data?.defaultSender ? [data.defaultSender] : []), ...(data?.senders.filter((s) => s.status === "approved").map((s) => s.senderId) ?? [])];
  useEffect(() => { if (!sender && approved[0]) setSender(approved[0]); }, [approved, sender]);
  useEffect(() => {
    if (!message && !numbers) return setQuote(null);
    const id = setTimeout(() => { api<Quote>("POST", "/api/account/sms/quote", { message, numbers }).then(setQuote).catch(() => {}); }, 400);
    return () => clearTimeout(id);
  }, [message, numbers]);

  if (!info || !data) return <p className="muted">Loading…</p>;
  if (!info.onSale) return (<><h1 style={{ fontSize: 30 }}>Bulk SMS</h1><div className="card"><span className="tag gold">Coming soon</span> Bulk SMS with your own sender name is launching soon.</div></>);

  const fromFile = async (f?: File) => { if (!f) return; const t = await f.text(); setNumbers((n) => (n ? `${n}\n` : "") + t); };
  const requestSender = async (e: React.FormEvent) => {
    e.preventDefault();
    try { const r = await api<{ note: string }>("POST", "/api/account/sms/senders", { senderId: newSender.trim(), usecase }); toast(r.note); setNewSender(""); setUsecase(""); await reload(); } catch (x: any) { toast(x.message); }
  };
  const send = async () => {
    if (!quote?.recipients) return toast("Add phone numbers first");
    if (!confirm(`Send to ${quote.recipients} number${quote.recipients === 1 ? "" : "s"} for ${ngn(quote.cost)}?`)) return;
    setBusy(true);
    try {
      const r = await api<{ sent: number; failed: number; refunded: number; status: string; sendAt: string | null }>("POST", "/api/account/sms/send", { idempotencyKey: key(), sender, message, numbers });
      toast(r.status === "scheduled" && r.sendAt ? `Networks don't deliver bulk SMS between 8pm and 8am — scheduled for ${when(r.sendAt)}. You'll be charged then; cancel any time before.` : r.failed ? `Sent ${r.sent}; ${r.failed} failed and ${ngn(r.refunded)} was refunded` : `Sent to ${r.sent} numbers ✓`);
      setMessage(""); setNumbers(""); await reload();
    } catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };

  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 30 }}>Bulk SMS</h1>
        <p className="soft small">Send one message to many phones with your own sender name. {ngn(info.pricePerPage)} per message page per number, paid from your wallet.</p>
      </div>

      <div className="card row between" style={{ gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <div><div className="muted small">Wallet balance</div><b style={{ fontSize: 26 }}>{ngn(data.balance)}</b></div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <select className="input" value={topup} onChange={(e) => setTopup(Number(e.target.value))} aria-label="Top-up amount" style={{ width: 140 }}>{TOPUPS.map((t) => <option key={t} value={t}>{ngn(t * 100)}</option>)}</select>
          <button className="btn primary" onClick={() => { cart.add({ kind: "wallet_topup", amount: topup * 100, price: topupTotal(topup * 100), label: topupLabel(topup * 100) }); toast("Added to cart"); }}>Fund wallet</button>
          <Link className="btn ghost" href="/cart">Cart</Link>
        </div>
      </div>

      <div className="card stack" style={{ gap: 10 }}>
        <h2 style={{ fontSize: 18, margin: 0 }}>Send a message</h2>
        {approved.length ? (
          <select className="input" value={sender} onChange={(e) => setSender(e.target.value)} aria-label="Sender name">{approved.map((s) => <option key={s}>{s}</option>)}</select>
        ) : <div className="banner warn">Register a sender name below first. The networks approve it in 1–3 working days.</div>}
        <textarea className="input" rows={4} maxLength={900} placeholder="Your message" value={message} onChange={(e) => setMessage(e.target.value)} />
        <div className="muted xs">{message.length} characters{quote ? ` · ${quote.pages} page${quote.pages === 1 ? "" : "s"}` : ""}. One page is 160 plain characters (70 if you use emoji or special symbols like “—”).</div>
        <textarea className="input" rows={5} placeholder={"Phone numbers — one per line or separated by commas\n08031234567\n08051234567"} value={numbers} onChange={(e) => setNumbers(e.target.value)} />
        <label className="btn sm ghost" style={{ alignSelf: "flex-start" }}>Add numbers from a file (CSV or TXT)<input type="file" accept=".csv,.txt,text/plain,text/csv" hidden onChange={(e) => { void fromFile(e.target.files?.[0]); e.target.value = ""; }} /></label>
        <div className="row between" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <span className="small">{quote ? <><b>{quote.recipients}</b> number{quote.recipients === 1 ? "" : "s"}{quote.invalid ? <span className="muted"> ({quote.invalid} not valid, skipped)</span> : null} · cost <b>{ngn(quote.cost)}</b></> : " "}</span>
          <button className="btn primary" disabled={busy || !approved.length || !message.trim() || !quote?.recipients} onClick={send}>{busy ? "Sending…" : "Send"}</button>
        </div>
      </div>

      <form onSubmit={requestSender} className="card stack" style={{ gap: 8 }}>
        <h2 style={{ fontSize: 18, margin: 0 }}>Sender names</h2>
        {data.senders.map((s) => <div key={s.senderId} className="row between small"><b>{s.senderId}</b><span className={`tag ${s.status === "approved" ? "ok" : s.status === "rejected" ? "bad" : "gold"}`}>{s.status === "pending" ? "Waiting for approval" : s.status}</span></div>)}
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <input className="input" style={{ width: 180 }} required maxLength={11} placeholder="e.g. GraceSchool" value={newSender} onChange={(e) => setNewSender(e.target.value)} />
          <input className="input" style={{ flex: "1 1 260px" }} required minLength={20} maxLength={300} placeholder="What you'll send, e.g. fee reminders and news to our parents" value={usecase} onChange={(e) => setUsecase(e.target.value)} />
          <button className="btn">Register name</button>
        </div>
        <p className="muted xs" style={{ margin: 0 }}>3–11 letters or numbers. Names that copy banks, networks or government bodies are refused.</p>
      </form>

      {data.campaigns.length > 0 && (
        <div className="card stack" style={{ gap: 6 }}>
          <h2 style={{ fontSize: 18, margin: 0 }}>Sent</h2>
          {data.campaigns.map((c) => (
            <div key={c.id} className="row between small" style={{ gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 6 }}>
              <span style={{ flex: "1 1 260px", minWidth: 0 }}><b>{c.sender}</b> · {c.message.slice(0, 80)}{c.message.length > 80 ? "…" : ""}<div className="muted xs">{when(c.at)} · {c.status === "scheduled" ? `${c.recipients} numbers · scheduled for ${when(c.sendAt!)} (8pm–8am is closed by the networks) · charged when sent`
                : c.status === "cancelled" ? "cancelled — nothing charged" : c.note ? c.note : `${c.sent} sent${c.failed ? ` · ${c.failed} failed (${ngn(c.refunded)} refunded)` : ""}`}</div></span>
              {c.status === "scheduled" ? <span className="row" style={{ gap: 6 }}><b>{ngn(c.cost)}</b><button className="btn sm" onClick={async () => { try { await api("POST", `/api/account/sms/${c.id}/cancel`, {}); toast("Cancelled — nothing charged"); await reload(); } catch (x: any) { toast(x.message); } }}>Cancel</button></span>
                : <b>{["cancelled"].includes(c.status) || c.note ? ngn(0) : ngn(c.cost - c.refunded)}</b>}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

const when = (d: string) => new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });
