"use client";
// Money in: every payment that reaches the business (card, bank transfer, payment links, school fees, marketplace,
// your own invoices, credits added by hand) in one history, with totals by source and a CSV download.
import { useState } from "react";
import { useApi } from "@/lib/api";
import { C, Card, Loading } from "@/components/ui";

const naira = (kobo: number) => (kobo < 0 ? "−" : "") + "₦" + (Math.abs(kobo) / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 });
type Row = { at: string; source: string; sourceLabel: string; amount: number; fee: number; customer: string | null; email: string | null; payer: string | null; what: string; reference: string | null; provider: string | null };
type Data = {
  rows: Row[]; total: { count: number; amount: number; fee: number };
  bySource: { source: string; label: string; count: number; amount: number; fee: number }[];
  summary: { today: number; month: number; allTime: number; payments: number; walletsHeld: number; walletsFunded: number; paidOut: number; payouts: number };
  sources: Record<string, string>;
};

const lagosToday = () => new Date(Date.now() + 3600_000).toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() + 3600_000 - n * 86400_000).toISOString().slice(0, 10);
const PERIODS: [string, string, () => [string, string]][] = [
  ["today", "Today", () => [lagosToday(), lagosToday()]],
  ["7d", "Last 7 days", () => [daysAgo(6), lagosToday()]],
  ["month", "This month", () => [lagosToday().slice(0, 8) + "01", lagosToday()]],
  ["30d", "Last 30 days", () => [daysAgo(29), lagosToday()]],
  ["all", "All time", () => ["", ""]],
];
const PAGE = 100;

export default function MoneyIn() {
  const [period, setPeriod] = useState("month");
  const [from, setFrom] = useState(PERIODS[2][2]()[0]);
  const [to, setTo] = useState(PERIODS[2][2]()[1]);
  const [source, setSource] = useState("");
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(PAGE);
  const qs = new URLSearchParams({ from, to, source, q: q.trim(), limit: String(shown) }).toString();
  const { data, error } = useApi<Data>(`/api/money?${qs}`, { interval: 60000 });
  const pick = (p: string) => { const [f, t] = PERIODS.find((x) => x[0] === p)![2](); setPeriod(p); setFrom(f); setTo(t); setShown(PAGE); };
  if (!data) return <Loading error={error} />;
  const s = data.summary;
  const max = Math.max(1, ...data.bySource.map((b) => b.amount));

  return (
    <div className="screen">
      <div className="grid g200">
        {([
          ["Received today", naira(s.today), "Lagos time"],
          ["Received this month", naira(s.month), new Date().toLocaleString("en-GB", { month: "long", year: "numeric" })],
          ["Received all time", naira(s.allTime), `${s.payments} payment${s.payments === 1 ? "" : "s"}`],
          ["Held in customer wallets", naira(s.walletsHeld), `${s.walletsFunded} wallet${s.walletsFunded === 1 ? "" : "s"} · customers' money, not yet spent`],
          ["Paid out to banks", naira(s.paidOut), `${s.payouts} customer withdrawal${s.payouts === 1 ? "" : "s"}`],
        ] as [string, string, string][]).map(([l, v, n]) => (
          <div key={l} className="card"><div className="label">{l}</div><div className="mono" style={{ fontSize: 24, fontWeight: 700, margin: "8px 0 4px" }}>{v}</div><div className="note">{n}</div></div>
        ))}
      </div>

      <Card title="Show" action={<a className="btn sm" href={`/api/money.csv?${new URLSearchParams({ from, to, source, q: q.trim() })}`}>Download CSV</a>}>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {PERIODS.map(([k, label]) => <button key={k} className={`btn sm${period === k ? " primary" : ""}`} onClick={() => pick(k)}>{label}</button>)}
          <input className="input" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPeriod(""); setShown(PAGE); }} style={{ height: 32 }} />
          <span className="note">to</span>
          <input className="input" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPeriod(""); setShown(PAGE); }} style={{ height: 32 }} />
          <select className="input" value={source} onChange={(e) => { setSource(e.target.value); setShown(PAGE); }} style={{ height: 32 }}>
            <option value="">Every source</option>
            {Object.entries(data.sources).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          <input className="input" placeholder="Customer, payer, email or reference" value={q} onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} style={{ flex: 1, minWidth: 220, height: 32 }} />
        </div>
      </Card>

      <Card title={`${naira(data.total.amount)} received`} note={`${data.total.count} payment${data.total.count === 1 ? "" : "s"} in this view${data.total.fee ? ` · our fees ${naira(data.total.fee)}` : ""}`}>
        {!data.bySource.length ? <div className="empty">No money in this period.</div> : (
          <div style={{ display: "grid", gap: 8 }}>
            {data.bySource.map((b) => (
              <div key={b.source} onClick={() => { setSource(source === b.source ? "" : b.source); setShown(PAGE); }} style={{ cursor: "pointer", display: "grid", gridTemplateColumns: "200px 1fr 140px", gap: 12, alignItems: "center" }}>
                <span className="small">{b.label} <span className="note">· {b.count}</span></span>
                <div className="bar" style={{ height: 8 }}><span style={{ width: `${(b.amount / max) * 100}%`, background: source === b.source ? C.ok : C.goldDim }} /></div>
                <span className="mono" style={{ textAlign: "right" }}>{naira(b.amount)}</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card flush title="Every payment" note="Newest first. Bank transfers show the full amount sent (the bank fee is taken from the customer's credit). Payment links, school fees and marketplace sales are paid to the customer's wallet; the fee is ours.">
        {!data.rows.length ? <div className="empty">Nothing matches.</div> : <>
          <div style={{ overflowX: "auto" }}>
            <table className="table" style={{ width: "100%", fontSize: 12.5 }}>
              <thead><tr><th style={{ textAlign: "left" }}>When</th><th style={{ textAlign: "left" }}>Source</th><th style={{ textAlign: "left" }}>Customer</th><th style={{ textAlign: "left" }}>What</th><th style={{ textAlign: "left" }}>Reference</th><th>Amount</th><th>Our fee</th></tr></thead>
              <tbody>{data.rows.map((r, i) => (
                <tr key={`${r.reference}-${i}`}>
                  <td style={{ whiteSpace: "nowrap" }}>{new Date(r.at).toLocaleString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit" })}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{r.sourceLabel}{r.provider ? <span className="note"> · {r.provider}</span> : null}</td>
                  <td>{r.customer ?? "—"}{r.email && r.email !== r.customer ? <div className="note">{r.email}</div> : null}{r.payer ? <div className="note">paid by {r.payer}</div> : null}</td>
                  <td>{r.what}</td>
                  <td className="mono note" style={{ fontSize: 11 }}>{r.reference ?? "—"}</td>
                  <td className="mono" style={{ textAlign: "right", color: C.ok, whiteSpace: "nowrap" }}>+{naira(r.amount)}</td>
                  <td className="mono" style={{ textAlign: "right", whiteSpace: "nowrap" }}>{r.fee ? naira(r.fee) : "—"}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {data.rows.length < data.total.count && <div style={{ padding: 12, textAlign: "center" }}><button className="btn sm" onClick={() => setShown(shown + PAGE)}>Show more ({data.total.count - data.rows.length} left)</button></div>}
        </>}
      </Card>
    </div>
  );
}
