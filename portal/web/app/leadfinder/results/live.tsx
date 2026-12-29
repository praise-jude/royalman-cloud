"use client";
import { ngn, useApi } from "@/lib/api";

type R = { claimed: number; contacted: number; replies: number; won: number; lost: number; spent: number; revenue: number; replyRate: number | null; winRate: number | null; costPerLead: number | null; costPerReply: number | null; costPerWin: number | null };
type Data = { leads: { checked: number; released: number; countries: number }; emails: number; developers: number; allTime: R; last30: R; countries: { code: string; name: string; leads: number }[]; updatedAt: string };

const pct = (v: number | null) => (v == null ? "not enough yet" : `${v}%`);
const money = (v: number | null) => (v == null ? "—" : ngn(v));

export function LiveResults() {
  const { data: d, error } = useApi<Data>("/api/public/leadfinder/results", 60_000);
  if (error) return <div className="banner warn">{error}</div>;
  if (!d) return <p className="muted">Loading…</p>;
  const Block = ({ title, r }: { title: string; r: R }) => (
    <div className="stack" style={{ gap: 8 }}>
      <h2 style={{ margin: "18px 0 0" }}>{title}</h2>
      <div className="grid g4">
        {([["Leads claimed", r.claimed.toLocaleString()], ["Contacted", r.contacted.toLocaleString()], ["Replies", r.replies.toLocaleString()], ["Jobs won", r.won.toLocaleString()],
          ["Reply rate", pct(r.replyRate)], ["Win rate", pct(r.winRate)], ["Cost per lead", money(r.costPerLead)], ["Cost per reply", money(r.costPerReply)]] as [string, string][]).map(([l, v]) => (
          <div key={l} className="card"><div className="xs muted">{l}</div><div className="stat" style={{ fontSize: 22 }}>{v}</div></div>
        ))}
      </div>
      <div className="small soft">Reported revenue from won jobs: <b>{ngn(r.revenue)}</b>{r.costPerWin != null && <> · cost per job won: <b>{ngn(r.costPerWin)}</b></>}</div>
    </div>
  );
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="grid g4" style={{ marginTop: 10 }}>
        {([["Businesses checked", d.leads.checked], ["Leads released", d.leads.released], ["Emails sent", d.emails], ["Developers", d.developers]] as [string, number][]).map(([l, v]) => (
          <div key={l} className="card"><div className="xs muted">{l}</div><div className="stat">{v.toLocaleString()}</div></div>
        ))}
      </div>
      <Block title="Last 30 days" r={d.last30} />
      <Block title="All time" r={d.allTime} />
      {!!d.countries.length && <div className="small" style={{ marginTop: 12 }}><b>Leads by country:</b> {d.countries.map((c) => `${c.name} ${c.leads.toLocaleString()}`).join(" · ")}</div>}
      <div className="xs muted">Updated {new Date(d.updatedAt).toLocaleString("en-GB", { timeZone: "Africa/Lagos" })} (Lagos time)</div>
    </div>
  );
}
