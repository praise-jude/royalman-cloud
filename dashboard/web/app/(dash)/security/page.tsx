"use client";
import { ago, hhmm, useApi } from "@/lib/api";
import { BADGE, C, Card, Loading } from "@/components/ui";

const PORT_C: Record<string, string> = { Public: C.gold, "VPN only": C.ok, Private: C.ok, OPEN: C.bad };
const TEXT = (a: any) => {
  const d = a.detail ?? {};
  const t = a.action.replace(/^(\w+)\./, "").replace(/_/g, " ");
  return `${t} ${a.target ?? ""}${d.to ? ` to ${d.to}` : d.key ? ` · ${d.key}` : d.sha ? ` ${d.sha}` : d.role ? ` as ${d.role}` : d.mode ? ` → ${d.mode}` : ""}`;
};
const at = (iso: string) => (Date.now() - +new Date(iso) < 86400000 ? hhmm(iso) : ago(iso).replace(" ago", ""));

export default function Security() {
  const { data, error } = useApi<any>("/api/security", { interval: 30000 });
  if (!data) return <Loading error={error} />;
  return (
    <div className="screen">
      {!data.reportedAt && <div className="banner">Waiting for the first security report — the server's automatic maintenance check sends it within 10 minutes. Nothing to switch on.</div>}
      <div className="grid g340">
        <Card title="Hardening checklist" note={data.reportedAt ? `checked by the server ${ago(data.reportedAt)} · firewall, fail2ban and security updates switch themselves back on` : undefined}>
          {data.checks.map((c: any) => {
            const [bg, fg] = c.ok ? BADGE.ok : BADGE.warn;
            return (
              <div key={c.title} style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "9px 0", borderTop: "1px solid var(--line)" }}>
                <span style={{ width: 18, height: 18, flex: "none", borderRadius: 5, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 800, background: bg, color: fg }}>{c.ok ? "✓" : "!"}</span>
                <span style={{ flex: 1 }}><span style={{ display: "block", fontSize: 12.5, fontWeight: 600 }}>{c.title}</span><span className="mono note">{c.detail}</span></span>
              </div>
            );
          })}
        </Card>
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <Card title="Public exposure">
            {data.ports.map((p: any) => (
              <div key={p.port} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "7px 0", borderTop: "1px solid var(--line)", fontSize: 12 }}>
                <span className="mono">{p.port}</span><span style={{ color: "rgba(236,237,239,.6)", flex: 1 }}>{p.what}</span><span style={{ fontWeight: 600, color: PORT_C[p.state] ?? C.warn }}>{p.state}</span>
              </div>
            ))}
          </Card>
          <Card title="Audit log">
            {data.audit.slice(0, 15).map((a: any, i: number) => (
              <div key={i} className="li" style={{ padding: "8px 0" }}>
                <span className="mono" style={{ fontSize: 11, color: "rgba(236,237,239,.4)", flex: "none", width: 44 }}>{at(a.at)}</span>
                <span style={{ flex: 1, lineHeight: 1.45 }}><b style={{ fontWeight: 600 }}>{a.actor}</b> <span style={{ color: "rgba(236,237,239,.65)" }}>{TEXT(a)}</span></span>
              </div>
            ))}
          </Card>
        </div>
      </div>
    </div>
  );
}
