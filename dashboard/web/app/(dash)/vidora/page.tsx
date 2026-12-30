"use client";
// Vidora AI video (vidora.royalmancloud.com, its own app on the same server): sales, users, videos and the fal.ai
// balance, read-only (GET /api/vidora → Vidora's /api/service/summary). Changes are made in Vidora's own control center.
import { useApi } from "@/lib/api";
import { Card, Loading } from "@/components/ui";

type Sales = { naira: number; count: number };
type Use = { videos: number; failed: number; creditsUsed: number; falDollars: number };
type V = {
  connected: boolean; site: string; why?: string;
  users?: { total: number; saved: number; verified: number; new1: number; new7: number; new30: number; payers: number };
  sales?: { today: Sales; week: Sales; month: Sales; all: Sales; notPaid7: number };
  usage?: { week: Use; month: Use; running: number };
  days?: { day: string; naira: number; payments: number; newUsers: number; videos: number; failed: number; falDollars: number }[];
  services?: Record<string, boolean>;
  fal?: { ok?: boolean; balance?: number; low?: boolean; lowAt?: number; keySet?: boolean; topUpUrl?: string } | null;
  payments?: { naira: number; purpose: string; at: string; email: string }[];
};
const N = (n?: number) => "₦" + Number(n ?? 0).toLocaleString("en-NG");
const Box = ({ label, value, note }: { label: string; value: string; note?: string }) => (
  <div className="card" style={{ padding: 14 }}><div className="note">{label}</div><div style={{ fontSize: 22, fontWeight: 700 }}>{value}</div>{note && <div className="note">{note}</div>}</div>
);

export default function VidoraAdmin() {
  const { data, error } = useApi<V>("/api/vidora", { interval: 120000 });
  if (!data) return <Loading error={error} />;
  const open = <a className="btn sm primary" href={`${data.site}`} target="_blank" rel="noreferrer">Open Vidora&apos;s control center</a>;
  if (!data.connected) return (
    <Card title="Vidora AI video" action={open} note="Vidora runs as its own app at vidora.royalmancloud.com.">
      <p>Not connected: {data.why}.</p>
    </Card>
  );
  const s = data.sales!, u = data.users!, use = data.usage!, fal = data.fal;
  const svc = data.services ?? {};
  return (
    <div className="stack" style={{ gap: 16 }}>
      <Card title="Vidora AI video" action={open} note="Read-only here. Give credits, change the fal key or auto-posting in Vidora's own control center (sign in with your owner account, then Admin).">
        <div className="grid g200">
          <Box label="Sales today" value={N(s.today.naira)} note={`${s.today.count} payment(s)`} />
          <Box label="Last 7 days" value={N(s.week.naira)} note={`${s.week.count} payment(s)`} />
          <Box label="Last 30 days" value={N(s.month.naira)} note={`${s.month.count} payment(s)`} />
          <Box label="All time" value={N(s.all.naira)} note={`${u.payers} paying customer(s)`} />
        </div>
      </Card>
      <Card title="fal.ai balance" note="Vidora pays fal.ai for every video it films. When this reaches $0, videos stop.">
        {fal?.ok ? (
          <p style={{ margin: 0 }}><b style={{ fontSize: 22, color: fal.low ? "var(--red, #e5484d)" : undefined }}>${Number(fal.balance).toFixed(2)}</b>
            {fal.low ? <> · <b>LOW</b> (under ${fal.lowAt})</> : null} · <a href={fal.topUpUrl} target="_blank" rel="noreferrer">Top up at fal.ai</a></p>
        ) : <p style={{ margin: 0 }} className="note">{fal?.keySet === false ? "No fal billing key saved in Vidora yet, so the balance can't be read. Add one in Vidora's control center → fal.ai." : "The balance couldn't be read just now."}</p>}
      </Card>
      <Card title="Videos and users">
        <div className="grid g200">
          <Box label="Videos, 7 days" value={String(use.week.videos)} note={`${use.week.failed} failed · fal ≈ $${use.week.falDollars.toFixed(2)}`} />
          <Box label="Videos, 30 days" value={String(use.month.videos)} note={`${use.month.failed} failed · fal ≈ $${use.month.falDollars.toFixed(2)}`} />
          <Box label="Making now" value={String(use.running)} />
          <Box label="Accounts" value={String(u.saved)} note={`${u.new7} new this week · ${u.verified} confirmed email`} />
        </div>
        <p className="note" style={{ marginTop: 10 }}>Services: {Object.entries(svc).map(([k, on]) => `${k} ${on ? "✓" : "✗"}`).join(" · ")}{s.notPaid7 ? ` · ${s.notPaid7} unfinished payment(s) this week` : ""}</p>
      </Card>
      <Card title="Last 14 days">
        <table className="table" style={{ width: "100%", fontSize: 12.5 }}>
          <thead><tr><th>Day</th><th>Sales</th><th>New users</th><th>Videos</th><th>Failed</th><th>fal cost</th></tr></thead>
          <tbody>{(data.days ?? []).map((d) => <tr key={d.day}><td>{d.day}</td><td>{N(d.naira)}</td><td>{d.newUsers}</td><td>{d.videos}</td><td>{d.failed}</td><td>${d.falDollars.toFixed(2)}</td></tr>)}</tbody>
        </table>
      </Card>
      <Card title="Recent payments">
        {!data.payments?.length ? <div className="empty">No payments yet.</div> : (
          <table className="table" style={{ width: "100%", fontSize: 12.5 }}><tbody>{data.payments.map((p, i) => (
            <tr key={i}><td>{new Date(p.at).toLocaleString("en-NG")}</td><td>{p.email}</td><td>{p.purpose}</td><td>{N(p.naira)}</td></tr>))}</tbody></table>
        )}
      </Card>
    </div>
  );
}
