"use client";
import { useState } from "react";
import { useApi } from "@/lib/api";
import { C, Card, Loading } from "@/components/ui";

const naira = (kobo: number) => "₦" + (kobo / 100).toLocaleString("en-NG");
const FLAG = (cc: string) => (/^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : "🌐");

function Tile({ label, value, note, color = C.gold }: { label: string; value: string | number; note?: string; color?: string }) {
  return (
    <div className="card">
      <div className="label">{label}</div>
      <div className="mono" style={{ fontSize: 26, fontWeight: 700, letterSpacing: "-.03em", margin: "8px 0 6px", color }}>{value}</div>
      {note && <div className="note">{note}</div>}
    </div>
  );
}

function List({ rows }: { rows: [string, number][] }) {
  const max = Math.max(1, ...rows.map((r) => r[1]));
  if (!rows.length) return <div className="empty">No visits yet today.</div>;
  return (
    <div>
      {rows.map(([k, n]) => (
        <div key={k} className="row" style={{ gap: 10 }}>
          <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 12.5 }}>{k}</span>
          <span style={{ width: 90, height: 6, background: "rgba(255,255,255,.06)", borderRadius: 3 }}><span style={{ display: "block", height: 6, width: `${(n / max) * 100}%`, background: C.goldDim, borderRadius: 3 }} /></span>
          <span className="mono" style={{ width: 40, textAlign: "right", fontSize: 12 }}>{n}</span>
        </div>
      ))}
    </div>
  );
}

type Step = { key: string; label: string; n: number };
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

// Each bar is a step; the line under it says how many of the previous step made it, so the biggest drop is obvious.
function Funnel({ steps }: { steps: Step[] }) {
  const top = Math.max(1, steps[0]?.n ?? 0);
  const drops = steps.map((s, i) => (i ? Math.max(0, steps[i - 1].n - s.n) : 0));
  const worst = drops.indexOf(Math.max(...drops));
  return (
    <div>
      {steps.map((s, i) => (
        <div key={s.key} style={{ marginBottom: 10 }}>
          <div className="row" style={{ gap: 10, alignItems: "center" }}>
            <span style={{ width: 200, fontSize: 12.5 }}>{s.label}</span>
            <span style={{ flex: 1, height: 22, background: "rgba(255,255,255,.05)", borderRadius: 5 }}>
              <span style={{ display: "block", height: 22, width: `${Math.max(s.n ? 2 : 0, (s.n / top) * 100)}%`, background: i === steps.length - 1 ? C.ok : C.goldDim, borderRadius: 5 }} />
            </span>
            <span className="mono" style={{ width: 60, textAlign: "right", fontSize: 13, fontWeight: 700 }}>{s.n}</span>
          </div>
          {i > 0 && (
            <div className="note" style={{ marginLeft: 210, color: i === worst && drops[i] > 0 ? C.bad : undefined }}>
              {pct(s.n, steps[i - 1].n)} of the step before{i === worst && drops[i] > 0 ? ` · biggest drop (${drops[i]} people lost here)` : ""}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

const ADVICE: Record<string, string> = {
  product: "Most visitors leave without opening a product. Make the home page offers clearer and link straight to the best sellers.",
  cart: "People look at products but don't add to cart. Show prices plainly, add reviews and a WhatsApp button on product pages.",
  signups: "People open the cart but don't create an account. Keep sign-up short and remind them it's needed to manage their service.",
  orders: "New accounts aren't ordering. Follow up on WhatsApp or email with an offer.",
  paid: "Orders are placed but not paid. Check payment errors, offer bank transfer, and remind people about unpaid orders.",
};

export default function Analytics() {
  const [range, setRange] = useState(7);
  const { data, error } = useApi<any>(`/api/analytics?funnel=${range}`, { interval: 30000 });
  if (!data) return <Loading error={error} />;
  const t = data.today, s = data.services;
  const maxDay = Math.max(1, ...data.days.map((d: any) => d.visitors));
  const f = data.funnel;
  const steps: Step[] = f?.steps ?? [];
  const lost = steps.map((s, i) => (i ? steps[i - 1].n - s.n : 0));
  const worstKey = steps[lost.indexOf(Math.max(...lost))]?.key;
  const rangeButtons = (
    <div className="row" style={{ gap: 6 }}>
      {[1, 7, 30, 90].map((d) => (
        <button key={d} className={`btn sm${range === d ? " primary" : ""}`} onClick={() => setRange(d)}>{d === 1 ? "Today" : `${d} days`}</button>
      ))}
    </div>
  );

  return (
    <div className="screen">
      <div className="grid g200">
        <Tile label="Online now" value={t.online} note={`on the website in the last 5 min${t.onlineCustomers ? ` · ${t.onlineCustomers} signed in` : ""}`} color={t.online ? C.ok : C.dim} />
        <Tile label="Visitors today" value={t.visitors} note={`${t.views} page views · ${t.signed_in} signed-in customers`} />
        <Tile label="Royal VPN connected" value={data.vpn ? data.vpn.connected : "—"} note={data.vpn ? data.vpn.servers.map((x: any) => `${x.city} ${x.users}`).join(" · ") : "VPN servers not reachable"} color={C.ok} />
        <Tile label="Sales today" value={naira(s.revenueTodayKobo)} note={`${s.paidOrdersToday} paid order${s.paidOrdersToday === 1 ? "" : "s"} · ${s.newCustomersToday} new customer${s.newCustomersToday === 1 ? "" : "s"}`} />
      </div>

      {f && (
        <Card title="Sales funnel" note={`From first visit to payment · ${f.days === 1 ? "today" : `last ${f.days} days`} · ${naira(f.revenueKobo)} paid`} action={rangeButtons}>
          <Funnel steps={steps} />
          {worstKey && ADVICE[worstKey] && steps[0].n > 0 && <div className="note" style={{ marginTop: 6 }}>💡 {ADVICE[worstKey]}</div>}
        </Card>
      )}

      {f && (
        <div className="grid g220">
          <Card title="Royal-VPN app downloads" note="From the royalmancloud.com/royal-vpn page">
            <Funnel steps={f.vpn} />
          </Card>
          <Card title="US & Canada numbers" note="New numbers only (renewals not counted)">
            <Funnel steps={f.numbers} />
          </Card>
          <Card title="Which source brings buyers" note="Visitors from each source (campaign: … is one of our tracked post links), how many reached the cart, and the customers among them who paid in this period">
            {!f.sources.length ? <div className="empty">No visits in this period.</div> : (
              <table className="table" style={{ width: "100%", fontSize: 12.5 }}>
                <thead><tr><th style={{ textAlign: "left" }}>Source</th><th>Visitors</th><th>Product</th><th>Cart</th><th>Signed in</th><th>Paid</th></tr></thead>
                <tbody>{f.sources.map((s: any) => (
                  <tr key={s.source}><td>{s.source}</td><td className="mono" style={{ textAlign: "center" }}>{s.visitors}</td><td className="mono" style={{ textAlign: "center" }}>{s.product}</td>
                    <td className="mono" style={{ textAlign: "center" }}>{s.cart} <span className="note">({pct(s.cart, s.visitors)})</span></td><td className="mono" style={{ textAlign: "center" }}>{s.signed_in}</td><td className="mono" style={{ textAlign: "center" }}>{s.buyers ?? 0}</td></tr>
                ))}</tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      <Card title="Visitors, last 14 days" note="Unique visitors per day (each person counted once a day)">
        <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 150, padding: "8px 2px 0" }}>
          {data.days.map((d: any) => (
            <div key={d.day} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }} title={`${d.day}: ${d.visitors} visitors, ${d.views} page views`}>
              <span className="mono" style={{ fontSize: 10, color: C.dim }}>{d.visitors || ""}</span>
              <div style={{ width: "100%", maxWidth: 34, height: `${Math.max(2, (d.visitors / maxDay) * 110)}px`, background: d.visitors ? C.gold : "rgba(255,255,255,.06)", borderRadius: 4 }} />
              <span style={{ fontSize: 9.5, color: C.dim }}>{new Date(d.day).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>
            </div>
          ))}
        </div>
      </Card>

      <div className="grid g220">
        <Card title="Top pages today"><List rows={data.pages.map((p: any) => [p.path, p.views])} /></Card>
        <Card title="Where they come from"><List rows={data.referrers.map((r: any) => [r.source, r.n])} /></Card>
        <Card title="Countries today"><List rows={data.countries.map((c: any) => [`${FLAG(c.country)} ${c.country}`, c.n])} /></Card>
      </div>

      <Card title="Customers using each service" note="Live counts">
        <div className="grid g200">
          {[
            ["All customers", s.customers], ["Active domains", s.activeDomains], ["Hosting accounts", s.hosting], ["Cloud VPS running", s.vps],
            ["Phone numbers", s.numbers], ["Website Pro sites", s.websitePro], ["Developer plans", s.devPlans], ["Managed databases", s.databases],
          ].map(([k, v]) => <Tile key={k as string} label={k as string} value={v as number} />)}
        </div>
      </Card>
      <p className="note">Visitors are counted anonymously: no names or IP addresses are stored, bots are ignored, and data older than 120 days is deleted.</p>
    </div>
  );
}
