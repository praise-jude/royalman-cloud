"use client";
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

export default function Analytics() {
  const { data, error } = useApi<any>("/api/analytics", { interval: 30000 });
  if (!data) return <Loading error={error} />;
  const t = data.today, s = data.services;
  const maxDay = Math.max(1, ...data.days.map((d: any) => d.visitors));

  return (
    <div className="screen">
      <div className="grid g200">
        <Tile label="Online now" value={t.online} note={`on the website in the last 5 min${t.onlineCustomers ? ` · ${t.onlineCustomers} signed in` : ""}`} color={t.online ? C.ok : C.dim} />
        <Tile label="Visitors today" value={t.visitors} note={`${t.views} page views · ${t.signed_in} signed-in customers`} />
        <Tile label="Royal VPN connected" value={data.vpn ? data.vpn.connected : "—"} note={data.vpn ? data.vpn.servers.map((x: any) => `${x.city} ${x.users}`).join(" · ") : "VPN servers not reachable"} color={C.ok} />
        <Tile label="Sales today" value={naira(s.revenueTodayKobo)} note={`${s.paidOrdersToday} paid order${s.paidOrdersToday === 1 ? "" : "s"} · ${s.newCustomersToday} new customer${s.newCustomersToday === 1 ? "" : "s"}`} />
      </div>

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
