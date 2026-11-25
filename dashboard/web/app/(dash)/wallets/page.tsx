"use client";
// Customer wallets: look a customer up, see balance and history, and credit or deduct by hand
// (e.g. they paid by bank transfer). The customer is emailed and the change is in the audit log.
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { C, Card, Loading, useToast } from "@/components/ui";

const naira = (kobo: number) => (kobo < 0 ? "−" : "") + "₦" + (Math.abs(kobo) / 100).toLocaleString("en-NG");
type Cust = { id: string; email: string; name: string; balance: number; updatedAt: string | null };
type Tx = { amount: number; kind: string; description: string; balanceAfter: number; at: string };

function Detail({ c, reload }: { c: Cust; reload: () => void }) {
  const toast = useToast();
  const { data, reload: reloadTx } = useApi<{ history: Tx[] }>(`/api/wallets/${c.id}`);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async (sign: 1 | -1) => {
    const n = Number(amount);
    if (!n || n <= 0) return toast("Enter an amount in naira", true);
    if (!confirm(`${sign > 0 ? "Add" : "Deduct"} ₦${n.toLocaleString("en-NG")} ${sign > 0 ? "to" : "from"} ${c.email}'s wallet?`)) return;
    setBusy(true);
    try {
      const r = await api<{ balance: number }>("POST", `/api/wallets/${c.id}/adjust`, { amountNaira: sign * n, reason });
      toast(`Done — balance now ${naira(r.balance)}. The customer has been emailed.`);
      setAmount(""); setReason(""); reload(); reloadTx();
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };
  return (
    <Card title={`${c.name || c.email} · ${naira(c.balance)}`} note={c.email}>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        <input className="input" inputMode="decimal" placeholder="Amount (₦)" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} style={{ width: 140 }} />
        <input className="input" placeholder="Reason the customer sees, e.g. Bank transfer received 25 Nov" value={reason} onChange={(e) => setReason(e.target.value)} style={{ flex: 1, minWidth: 220 }} />
        <button className="btn sm primary" disabled={busy} onClick={() => go(1)}>Add to wallet</button>
        <button className="btn sm danger" disabled={busy} onClick={() => go(-1)}>Deduct</button>
      </div>
      {!data ? <Loading /> : !data.history.length ? <div className="empty">No wallet activity yet.</div> : (
        <table className="table" style={{ width: "100%", fontSize: 12.5 }}>
          <thead><tr><th style={{ textAlign: "left" }}>When</th><th style={{ textAlign: "left" }}>What</th><th>Amount</th><th>Balance after</th></tr></thead>
          <tbody>{data.history.map((t, i) => (
            <tr key={i}>
              <td>{new Date(t.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
              <td>{t.description}</td>
              <td className="mono" style={{ textAlign: "right", color: t.amount >= 0 ? C.ok : C.bad }}>{t.amount >= 0 ? "+" : ""}{naira(t.amount)}</td>
              <td className="mono" style={{ textAlign: "right" }}>{naira(t.balanceAfter)}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </Card>
  );
}

export default function Wallets() {
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const { data, error, reload } = useApi<{ totalKobo: number; funded: number; customers: Cust[] }>(`/api/wallets?q=${encodeURIComponent(q.trim())}`);
  if (!data) return <Loading error={error} />;
  const sel = data.customers.find((c) => c.id === picked);
  return (
    <div className="screen">
      <div className="note">Customers&apos; money held in wallets: <b className="mono">{naira(data.totalKobo)}</b> across {data.funded} wallet{data.funded === 1 ? "" : "s"}. Customers fund their own wallet by card or bank transfer at checkout; use this page only for money paid to you directly or corrections.</div>
      <Card flush title={q ? "Search results" : "Customers with a wallet"} action={<input className="input" style={{ width: 260, height: 32 }} placeholder="Find any customer by name or email" value={q} onChange={(e) => setQ(e.target.value)} />}>
        {!data.customers.length ? <div className="empty">{q ? "No customer matches." : "No wallets yet — search for a customer to credit one."}</div> : (
          <table className="table" style={{ width: "100%", fontSize: 13 }}>
            <tbody>{data.customers.map((c) => (
              <tr key={c.id} onClick={() => setPicked(c.id)} style={{ cursor: "pointer", background: c.id === picked ? "rgba(233,185,73,.08)" : undefined }}>
                <td>{c.name}</td><td className="note">{c.email}</td><td className="mono" style={{ textAlign: "right" }}>{naira(c.balance)}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
      {sel && <Detail key={sel.id} c={sel} reload={reload} />}
    </div>
  );
}
