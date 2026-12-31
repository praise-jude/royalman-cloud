"use client";
import { useState } from "react";
import Link from "next/link";
import { api, ngn, useApi } from "@/lib/api";
import { cart, topupLabel, topupTotal } from "@/lib/cart";
import { useToast } from "@/components/site";

type Data = { open: boolean; emailVerified: boolean; hasContact: boolean;
  keys: { id: string; name: string; prefix: string; mode: "live" | "test"; createdAt: string; lastUsedAt: string | null }[];
  sandbox: { balance: number; domains: number };
  wallet: { balance: number; tx: { amount: number; kind: string; description: string; balanceAfter: number; at: string }[] } };

type AiUsage = { today: number; thisMonth: number; limits: { daily: number; monthly: number | null; yourDaily: number | null; maxDaily: number } };
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "never");
const AMOUNTS = [5000, 10000, 25000, 50000, 100000];

export default function Developer() {
  const { data, error, reload } = useApi<Data>("/api/account/developer");
  const toast = useToast();
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"live" | "test">("test");
  const [fresh, setFresh] = useState<{ name: string; key: string } | null>(null);
  const [amount, setAmount] = useState(10000);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    try { const r = await api<{ key: string; name: string }>("POST", "/api/account/api-keys", { name: name.trim(), mode }); setFresh({ name: r.name, key: r.key }); setName(""); await reload(); }
    catch (x: any) { toast(x.message); }
  };
  const revoke = async (k: Data["keys"][number]) => {
    if (!confirm(`Revoke the key “${k.name}”? Apps using it stop working at once.`)) return;
    try { await api("DELETE", `/api/account/api-keys/${k.id}`); toast("Key revoked"); await reload(); } catch (x: any) { toast(x.message); }
  };
  const resetSandbox = async () => { try { await api("POST", "/api/account/developer/sandbox/reset"); toast("Sandbox reset: ₦1,000,000 test balance, no test domains"); await reload(); } catch (x: any) { toast(x.message); } };
  const copy = async (s: string) => { try { await navigator.clipboard.writeText(s); toast("Copied"); } catch { toast("Select the key and copy it"); } };
  const topUp = () => { cart.add({ kind: "wallet_topup", amount: amount * 100, price: topupTotal(amount * 100), label: topupLabel(amount * 100) }); toast("Added to cart — pay to add the money to your wallet"); };

  if (error && !data) return <div className="banner warn">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  if (!data.open && !data.keys.length && !data.wallet.tx.length) return (
    <div className="stack" style={{ gap: 10 }}>
      <h1 style={{ fontSize: 30 }}>Developer</h1>
      <div className="card">The Domain & DNS API is coming soon. <Link href="/developers">See the developer tools</Link>.</div>
    </div>
  );
  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 30 }}>Developer</h1>
        <p className="soft small">API keys and wallet for the Domain & DNS API. <Link href="/developers/api">Read the API docs</Link>.</p>
      </div>
      {!data.emailVerified && <div className="banner warn">Confirm your email address before using the API.</div>}
      {!data.hasContact && <div className="banner warn">Add your registrant contact (name, address, phone) under <Link href="/account/domains">Domains</Link> before registering domains — NiRA and ICANN require it.</div>}

      <div className="card stack" style={{ gap: 10 }}>
        <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}><h2 style={{ fontSize: 18, margin: 0 }}>Wallet</h2><b style={{ fontSize: 26 }}>{ngn(data.wallet.balance)}</b></div>
        <p className="muted small" style={{ margin: 0 }}>Domains bought through the API are paid from this balance at our normal prices. Top up by card or bank transfer.</p>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <select className="input" value={amount} onChange={(e) => setAmount(Number(e.target.value))} aria-label="Top-up amount" style={{ width: 160 }}>
            {AMOUNTS.map((a) => <option key={a} value={a}>{ngn(a * 100)}</option>)}
          </select>
          <button className="btn primary" onClick={topUp}>Top up</button>
          <Link className="btn ghost" href="/cart">Go to cart</Link>
        </div>
        {data.wallet.tx.length > 0 && (
          <table className="t" style={{ marginTop: 6 }}>
            <thead><tr><th>Date</th><th>What</th><th style={{ textAlign: "right" }}>Amount</th><th style={{ textAlign: "right" }}>Balance</th></tr></thead>
            <tbody>{data.wallet.tx.map((t, i) => (
              <tr key={i}><td className="small">{when(t.at)}</td><td className="small">{t.description}</td>
                <td style={{ textAlign: "right", color: t.amount < 0 ? "var(--bad)" : "var(--ok)" }}>{t.amount < 0 ? "−" : "+"}{ngn(Math.abs(t.amount))}</td><td style={{ textAlign: "right" }}>{ngn(t.balanceAfter)}</td></tr>))}</tbody>
          </table>
        )}
      </div>

      <AiLimits />

      <div className="card stack" style={{ gap: 10 }}>
        <h2 style={{ fontSize: 18, margin: 0 }}>API keys</h2>
        {fresh && (
          <div className="banner" style={{ display: "grid", gap: 8 }}>
            <b>Your new key “{fresh.name}” — copy it now, it won’t be shown again.</b>
            <code style={{ overflowWrap: "anywhere", padding: 8, background: "var(--surface-2)", borderRadius: 8 }}>{fresh.key}</code>
            <div className="row" style={{ gap: 8 }}><button className="btn sm primary" onClick={() => copy(fresh.key)}>Copy key</button><button className="btn sm ghost" onClick={() => setFresh(null)}>I’ve saved it</button></div>
          </div>
        )}
        {data.keys.map((k) => (
          <div key={k.id} className="row between" style={{ gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 8 }}>
            <div><b>{k.name}</b> <span className={`tag ${k.mode === "test" ? "gold" : "ok"}`}>{k.mode === "test" ? "Test (sandbox)" : "Live"}</span> <code className="small">{k.prefix}…</code><div className="muted xs">Created {when(k.createdAt)} · last used {when(k.lastUsedAt)}</div></div>
            <button className="btn sm ghost" onClick={() => revoke(k)}>Revoke</button>
          </div>
        ))}
        {data.keys.length < 5 && (
          <form onSubmit={create} className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <input className="input" required minLength={2} maxLength={40} placeholder="Key name, e.g. My shop app" value={name} onChange={(e) => setName(e.target.value)} style={{ flex: "1 1 220px" }} />
            <select className="input" value={mode} onChange={(e) => setMode(e.target.value as "live" | "test")} aria-label="Key type" style={{ width: 200 }}>
              <option value="test">Test key (sandbox)</option><option value="live">Live key (real domains)</option>
            </select>
            <button className="btn primary">Create key</button>
          </form>
        )}
        <p className="muted xs" style={{ margin: 0 }}>Start with a <b>test key</b>: same API, pretend domains and money. Keep live keys secret — anyone with one can spend your wallet. Never put a key in website code visitors can see.</p>
        <div className="row between" style={{ gap: 8, flexWrap: "wrap", borderTop: "1px dashed var(--border)", paddingTop: 8 }}>
          <span className="small">Sandbox: test balance <b>{ngn(data.sandbox.balance)}</b> · {data.sandbox.domains} test domain{data.sandbox.domains === 1 ? "" : "s"}</span>
          <button className="btn sm ghost" onClick={resetSandbox}>Reset sandbox</button>
        </div>
      </div>
    </>
  );
}

// AI API spending limits: the developer caps what their live keys can spend on AI images a day and a month.
function AiLimits() {
  const { data, reload } = useApi<AiUsage>("/api/account/developer/ai-limits");
  const toast = useToast();
  const [daily, setDaily] = useState<string | null>(null);
  const [monthly, setMonthly] = useState<string | null>(null);
  if (!data) return null;
  const l = data.limits;
  const d = daily ?? (l.yourDaily != null ? String(l.yourDaily / 100) : "");
  const m = monthly ?? (l.monthly != null ? String(l.monthly / 100) : "");
  const num = (s: string) => (s.trim() === "" ? null : Math.round(Number(s)));
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api("PUT", "/api/account/developer/ai-limits", { daily: num(d), monthly: num(m) }); setDaily(null); setMonthly(null); await reload(); toast("Limits saved"); }
    catch (x: any) { toast(x.message); }
  };
  const bar = (used: number, cap: number) => (
    <div style={{ height: 6, borderRadius: 3, background: "var(--surface-2)", overflow: "hidden", marginTop: 4 }}>
      <div style={{ width: `${Math.min(100, (used / cap) * 100)}%`, height: "100%", background: used >= cap * 0.8 ? "var(--bad)" : "var(--gold)" }} />
    </div>
  );
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <h2 style={{ fontSize: 18, margin: 0 }}>AI spending limits</h2>
      <p className="muted small" style={{ margin: 0 }}>Stop a bug or a leaked key from spending your wallet on AI images. When a limit is reached, new image requests are refused (nothing is charged) until it resets at midnight Lagos time. We email you at 80%.</p>
      <div className="grid" style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        <div className="small">Today: <b>{ngn(data.today)}</b> of {ngn(l.daily)}{bar(data.today, l.daily)}</div>
        <div className="small">This month: <b>{ngn(data.thisMonth)}</b>{l.monthly != null ? <> of {ngn(l.monthly)}{bar(data.thisMonth, l.monthly)}</> : " · no monthly limit"}</div>
      </div>
      <form onSubmit={save} className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        <label className="small" style={{ display: "grid", gap: 2 }}>Daily limit (₦)
          <input className="input" inputMode="numeric" style={{ width: 140 }} placeholder={`up to ${(l.maxDaily / 100).toLocaleString("en-NG")}`} value={d} onChange={(e) => setDaily(e.target.value.replace(/[^\d]/g, ""))} /></label>
        <label className="small" style={{ display: "grid", gap: 2 }}>Monthly limit (₦)
          <input className="input" inputMode="numeric" style={{ width: 140 }} placeholder="none" value={m} onChange={(e) => setMonthly(e.target.value.replace(/[^\d]/g, ""))} /></label>
        <button className="btn primary">Save limits</button>
      </form>
      <p className="muted xs" style={{ margin: 0 }}>Leave a box empty for no limit of your own. The most any account can spend a day is {ngn(l.maxDaily)}. Your apps can read this with <code>GET /api/v1/ai/usage</code>.</p>
    </div>
  );
}
