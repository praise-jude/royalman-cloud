"use client";
import { useState } from "react";
import { api, ngn, useApi } from "@/lib/api";
import { cart, topupLabel, topupTotal } from "@/lib/cart";
import { useToast } from "@/components/site";

type Wallet = { balance: number; minTopup: number; maxTopup: number;
  owed: number; owedHistory: { amount: number; kind: string; description: string; owedAfter: number; at: string }[]; tx: { amount: number; kind: string; description: string; balanceAfter: number; at: string }[];
  bank: { available: boolean; account: { number: string; name: string; bank: string; createdAt: string } | null } };
const KIND: Record<string, string> = { topup: "Added", charge: "Paid", refund: "Refund", adjust: "Adjustment", credit: "Credit from us" };

// Account → Wallet: money for renewals, domains, numbers and more — topped up by card, or by bank transfer to the
// customer's own account number; uptime refunds land here too.
export default function WalletPage() {
  const toast = useToast();
  const { data, reload } = useApi<Wallet>("/api/account/wallet");
  const [amount, setAmount] = useState(5000);
  const [bvn, setBvn] = useState("");
  const [bvnName, setBvnName] = useState("");
  const [busy, setBusy] = useState(false);
  if (!data) return <div className="card muted">Loading…</div>;
  const copy = (t: string) => navigator.clipboard?.writeText(t).then(() => toast("Copied")).catch(() => {});
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="card stack" style={{ gap: 8 }}>
        <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}><h2 style={{ fontSize: 18, margin: 0 }}>Wallet</h2><b style={{ fontSize: 28 }}>{ngn(data.balance)}</b></div>
        <span className="small soft">Pay for renewals, domains, numbers, SMS and more in one tap. Uptime refunds are paid in here by themselves.</span>
      </div>

      {(data.owed > 0 || data.owedHistory.length > 0) && (
        <div className="card stack" style={{ gap: 8, borderColor: data.owed > 0 ? "var(--warn, #d9a400)" : undefined }}>
          <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}><h3 style={{ margin: 0 }}>{data.owed > 0 ? "You owe Royalman" : "Money owed"}</h3><b style={{ fontSize: 24 }}>{ngn(data.owed)}</b></div>
          {data.owed > 0
            ? <span className="small soft">This is the balance still due for a service we are doing for you. It isn't wallet money. Pay it to Royalman in cash or by transfer, and we will mark it paid here.</span>
            : <span className="small soft">You don't owe anything. Thank you!</span>}
          <div className="stack" style={{ gap: 4 }}>
            {data.owedHistory.slice(0, 10).map((t, i) => (
              <div key={i} className="row between small" style={{ gap: 8 }}>
                <span>{t.description}<span className="muted xs"> · {new Date(t.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span></span>
                <span style={{ whiteSpace: "nowrap", color: t.amount < 0 ? "var(--ok)" : undefined }}>{t.amount < 0 ? `−${ngn(-t.amount)} paid` : `+${ngn(t.amount)}`}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="card stack" style={{ gap: 10 }}>
        <h3 style={{ margin: 0 }}>Your own bank account number</h3>
        {data.bank.account ? <>
          <span className="small soft">Send money to this account from any Nigerian bank app, USSD or POS — it&apos;s in your wallet within minutes, any time, any amount. Save it as a beneficiary. The bank charge for receiving (about 1.5%) is taken from each transfer — send ₦1,000, get ₦985.</span>
          <div className="card" style={{ display: "grid", gridTemplateColumns: "auto 1fr auto", gap: "6px 12px", padding: 12, alignItems: "center" }}>
            <span className="muted">Account number</span><b style={{ fontSize: 22, letterSpacing: 1 }}>{data.bank.account.number}</b><button className="btn sm" onClick={() => copy(data.bank.account!.number)}>Copy</button>
            <span className="muted">Bank</span><b>{data.bank.account.bank}</b><span />
            <span className="muted">Name</span><b style={{ overflowWrap: "anywhere" }}>{data.bank.account.name}</b><span />
          </div>
        </> : data.bank.available ? (
          <form className="stack" style={{ gap: 8 }} onSubmit={async (e) => {
            e.preventDefault(); setBusy(true);
            try { await api("POST", "/api/account/wallet/bank-account", { bvn, name: bvnName.trim() }); setBvn(""); toast("Your account number is ready"); reload(); }
            catch (x: any) { toast(x.message); } finally { setBusy(false); }
          }}>
            <span className="small soft">Get a permanent bank account in your name. Money you send to it tops up your wallet by itself — no card needed. Banks need your BVN to open it (a CBN rule); we pass it straight to our payment partner Korapay and never keep it.</span>
            <input className="input" value={bvnName} onChange={(e) => setBvnName(e.target.value)} maxLength={80} autoComplete="name" placeholder="Your full name exactly as on your BVN (e.g. Jude Omini Ewah)" aria-label="Full name as on your BVN" />
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <input className="input" style={{ flex: "1 1 200px", minWidth: 0 }} inputMode="numeric" autoComplete="off" value={bvn} onChange={(e) => setBvn(e.target.value.replace(/\D/g, "").slice(0, 11))} placeholder="Your BVN (11 digits — dial *565*0#)" aria-label="BVN" />
              <button className="btn primary" disabled={busy || bvn.length !== 11 || bvnName.trim().split(/\s+/).length < 2}>{busy ? "Opening…" : "Get my account number"}</button>
            </div>
          </form>
        ) : <span className="small soft">Coming soon: your own bank account number — transfer from any bank app and your wallet tops up by itself.</span>}
      </div>

      <div className="card stack" style={{ gap: 8 }}>
        <h3 style={{ margin: 0 }}>Top up by card</h3>
        <span className="small soft">The card payment fee (1.6%) is added at checkout, so your wallet gets exactly the amount you choose.</span>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <select className="input" style={{ width: "auto" }} value={amount} onChange={(e) => setAmount(Number(e.target.value))} aria-label="Amount">
            {[1000, 2000, 5000, 10000, 20000, 50000, 100000].filter((n) => n * 100 >= data.minTopup && n * 100 <= data.maxTopup).map((n) => <option key={n} value={n}>{ngn(n * 100)}</option>)}
          </select>
          <button className="btn" onClick={() => { cart.add({ kind: "wallet_topup", amount: amount * 100, price: topupTotal(amount * 100), label: topupLabel(amount * 100) }); toast("Added to cart — pay to add the money to your wallet"); }}>Add to cart</button>
        </div>
      </div>

      <div className="card stack" style={{ gap: 6 }}>
        <h3 style={{ margin: 0 }}>History</h3>
        {!data.tx.length && <span className="small muted">Nothing yet.</span>}
        {data.tx.map((t, i) => (
          <div key={i} className="row between small" style={{ gap: 8, borderTop: i ? "1px solid var(--border)" : undefined, paddingTop: i ? 6 : 0 }}>
            <span style={{ minWidth: 0, overflowWrap: "anywhere" }}><b>{KIND[t.kind] ?? t.kind}</b> · {t.description}<span className="xs muted" style={{ display: "block" }}>{new Date(t.at).toLocaleString("en-GB")}</span></span>
            <span style={{ textAlign: "right", whiteSpace: "nowrap" }}><b style={{ color: t.amount > 0 && t.kind !== "charge" ? "var(--ok)" : undefined }}>{t.kind === "charge" ? "−" : "+"}{ngn(Math.abs(t.amount))}</b><span className="xs muted" style={{ display: "block" }}>{ngn(t.balanceAfter)}</span></span>
          </div>
        ))}
      </div>
    </div>
  );
}
