"use client";
import { useEffect, useState } from "react";
import { api, ngn, useApi } from "@/lib/api";
import { useToast } from "@/components/site";

type Data = { onSale: boolean; feePct: number; feeMin: number; maxPayment: number; withdrawFee: number; withdrawMin: number; withdrawable: number; emailVerified: boolean;
  links: { id: string; slug: string; link: string; title: string; description: string | null; amount: number | null; active: boolean; received: number; payments: number }[];
  payments: { id: string; title: string; amount: number; fee: number; name: string; email: string; phone: string | null; note: string | null; at: string }[];
  withdrawals: { id: string; amount: number; fee: number; bank: string; account: string; name: string; status: string; note: string | null; at: string }[] };

const WD: Record<string, [string, string]> = { pending: ["Waiting for approval", "gold"], sending: ["Sending to your bank", "gold"], paid: ["Sent", "ok"], rejected: ["Not approved — money back in wallet", "bad"], failed: ["Didn't go through — money back in wallet", "bad"] };
const when = (d: string) => new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });

// Account → Payment links: sell with a link, get paid into your wallet, withdraw to your bank.
export default function PaymentLinks() {
  const toast = useToast();
  const { data, reload } = useApi<Data>("/api/account/payment-links");
  const [f, setF] = useState({ title: "", amount: "", description: "", fixed: true });
  const [busy, setBusy] = useState(false);
  if (!data) return <div className="card muted">Loading…</div>;
  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      const r = await api<{ link: string }>("POST", "/api/account/payment-links", { title: f.title, description: f.description || undefined, amountNaira: f.fixed ? Number(f.amount) : null });
      await navigator.clipboard?.writeText(r.link).catch(() => {});
      toast("Link created and copied — send it to your customer"); setF({ title: "", amount: "", description: "", fixed: true }); reload();
    } catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  const toggle = async (id: string, active: boolean) => { try { await api("PATCH", `/api/account/payment-links/${id}`, { active }); reload(); } catch (x: any) { toast(x.message); } };
  const share = (l: Data["links"][number]) => `https://wa.me/?text=${encodeURIComponent(`Pay for "${l.title}"${l.amount != null ? ` (${ngn(l.amount)})` : ""} here: ${l.link}`)}`;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="card stack" style={{ gap: 6 }}>
        <h2 style={{ fontSize: 18, margin: 0 }}>Payment links</h2>
        <span className="small soft">Get paid by card, bank transfer or USSD — just send a link on WhatsApp, Instagram or SMS. The money lands in your wallet; spend it on our services or withdraw it to your bank. Fee: {data.feePct}% per payment (at least {ngn(data.feeMin)}), nothing else.</span>
        {!data.onSale && <span className="small muted">Payment links open soon.</span>}
        {data.onSale && !data.emailVerified && <span className="small muted">Confirm your email to create links.</span>}
      </div>

      {data.onSale && (
        <form className="card stack" style={{ gap: 10 }} onSubmit={create}>
          <h3 style={{ margin: 0 }}>New link</h3>
          <div className="grid g2" style={{ gap: 10 }}>
            <label className="field">What is it for?<input className="input" required minLength={3} maxLength={80} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="2 bags of rice · Logo design · School fees" /></label>
            <label className="field">Price
              <span className="row" style={{ gap: 8 }}>
                <select className="input" style={{ width: "auto" }} value={f.fixed ? "fixed" : "open"} onChange={(e) => setF({ ...f, fixed: e.target.value === "fixed" })}><option value="fixed">Fixed ₦</option><option value="open">Customer types it</option></select>
                {f.fixed && <input className="input" inputMode="numeric" required value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/\D/g, "") })} placeholder="25000" />}
              </span>
            </label>
          </div>
          <label className="field">Details for your customer (optional)<input className="input" maxLength={500} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Delivery in Lagos within 2 days" /></label>
          {f.fixed && Number(f.amount) >= 100 && <span className="xs muted">Your customer pays {ngn(Number(f.amount) * 100)}; you receive {ngn(Number(f.amount) * 100 - Math.max(data.feeMin, Math.ceil((Number(f.amount) * data.feePct) / 100) * 100))}.</span>}
          <div><button className="btn primary" disabled={busy || !data.emailVerified}>{busy ? "Creating…" : "Create link"}</button></div>
        </form>
      )}

      {data.links.length > 0 && (
        <div className="card stack" style={{ gap: 6 }}>
          <h3 style={{ margin: 0 }}>Your links</h3>
          {data.links.map((l) => (
            <div key={l.id} className="row between small" style={{ gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 8, opacity: l.active ? 1 : 0.6 }}>
              <span style={{ minWidth: 0, flex: "1 1 240px", overflowWrap: "anywhere" }}><b>{l.title}</b> · {l.amount != null ? ngn(l.amount) : "any amount"}
                <span className="xs muted" style={{ display: "block" }}>{l.link} · {l.payments} paid · {ngn(l.received)} received{l.active ? "" : " · switched off"}</span></span>
              <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                <button className="btn sm" onClick={() => navigator.clipboard?.writeText(l.link).then(() => toast("Copied")).catch(() => {})}>Copy</button>
                <a className="btn sm ghost" href={share(l)} target="_blank" rel="noopener noreferrer">WhatsApp</a>
                <button className="btn sm ghost" onClick={() => toggle(l.id, !l.active)}>{l.active ? "Switch off" : "Switch on"}</button>
              </span>
            </div>
          ))}
        </div>
      )}

      <Withdraw data={data} reload={reload} />

      {data.payments.length > 0 && (
        <div className="card stack" style={{ gap: 6 }}>
          <h3 style={{ margin: 0 }}>Payments received</h3>
          {data.payments.map((p) => (
            <div key={p.id} className="row between small" style={{ gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 6 }}>
              <span style={{ minWidth: 0, flex: "1 1 240px", overflowWrap: "anywhere" }}><b>{p.name}</b> · {p.title}<span className="xs muted" style={{ display: "block" }}>{when(p.at)} · {p.email}{p.phone ? ` · ${p.phone}` : ""}{p.note ? ` · "${p.note}"` : ""}</span></span>
              <span><b>{ngn(p.amount - p.fee)}</b> <span className="xs muted">of {ngn(p.amount)}</span></span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Withdraw({ data, reload }: { data: Data; reload: () => void }) {
  const toast = useToast();
  const [banks, setBanks] = useState<{ code: string; name: string }[]>([]);
  const [w, setW] = useState({ bankCode: "", accountNumber: "", amount: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data.onSale || data.withdrawable > 0) api<{ banks: { code: string; name: string }[] }>("GET", "/api/account/banks").then((r) => setBanks(r.banks)).catch(() => {}); }, [data.onSale, data.withdrawable]);
  if (!data.onSale && !data.withdrawals.length && !data.withdrawable) return null;
  const max = Math.max(0, data.withdrawable - data.withdrawFee);
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirm(`Withdraw ${ngn(Number(w.amount) * 100)} to your bank? A ${ngn(data.withdrawFee)} fee comes from your wallet.`)) return;
    setBusy(true);
    try { const r = await api<{ accountName: string; bank: string }>("POST", "/api/account/withdrawals", { bankCode: w.bankCode, accountNumber: w.accountNumber, amountNaira: Number(w.amount) }); toast(`Sent for approval: ${r.bank} · ${r.accountName}`); setW({ ...w, amount: "" }); reload(); }
    catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}><h3 style={{ margin: 0 }}>Withdraw to your bank</h3><span className="small">You can withdraw <b>{ngn(max)}</b></span></div>
      <span className="xs muted">Money received through payment links can go to your own bank account. Each withdrawal is checked by our team first (usually the same day) and costs {ngn(data.withdrawFee)}. Smallest: {ngn(data.withdrawMin)}. Wallet top-ups can be spent on our services but not withdrawn.</span>
      {data.onSale && max >= data.withdrawMin && (
        <form className="row" style={{ gap: 8, flexWrap: "wrap" }} onSubmit={go}>
          <select className="input" style={{ flex: "1 1 180px" }} required value={w.bankCode} onChange={(e) => setW({ ...w, bankCode: e.target.value })}><option value="">Choose your bank</option>{banks.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}</select>
          <input className="input" style={{ flex: "1 1 150px" }} inputMode="numeric" required pattern="\d{10}" maxLength={10} placeholder="10-digit account number" value={w.accountNumber} onChange={(e) => setW({ ...w, accountNumber: e.target.value.replace(/\D/g, "") })} />
          <input className="input" style={{ flex: "0 1 130px" }} inputMode="numeric" required placeholder="Amount ₦" value={w.amount} onChange={(e) => setW({ ...w, amount: e.target.value.replace(/\D/g, "") })} />
          <button className="btn primary" disabled={busy}>{busy ? "Checking account…" : "Withdraw"}</button>
        </form>
      )}
      {data.withdrawals.map((x) => { const [label, tone] = WD[x.status] ?? [x.status, ""]; return (
        <div key={x.id} className="row between small" style={{ gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 6 }}>
          <span>{ngn(x.amount)} → {x.bank} {x.account} ({x.name})<span className="xs muted" style={{ display: "block" }}>{when(x.at)}{x.note ? ` · ${x.note}` : ""}</span></span>
          <span className={`tag ${tone}`}>{label}</span>
        </div>
      ); })}
    </div>
  );
}
