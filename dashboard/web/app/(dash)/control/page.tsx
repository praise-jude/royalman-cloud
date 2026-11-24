"use client";
import Link from "next/link";
import { api, ago, useApi } from "@/lib/api";
import { BADGE, C, Card, Loading, Tag, Toggle, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

const RISK: Record<string, string> = { high: "bad", medium: "warn", low: "dim" };
const LEVEL: Record<string, string> = { bad: C.bad, warn: C.warn, dim: C.dim };
const linkFor = (l: any) => (!l ? "/overview" : l.screen === "app" ? `/apps/${l.appId}` : l.screen === "api" ? "/api-services" : `/${l.screen}`);
const ACTION_TEXT = (a: string) => a.replace(/^approval\./, "").replace(/[._]/g, " ");

export default function ControlCenter() {
  const { data, error, reload } = useApi<any>("/api/control", { interval: 10000 });
  const { data: visits } = useApi<any>("/api/analytics", { interval: 30000 });
  const can = useCan();
  const { run, setModal, modalEl, toast } = useActions();
  if (!data) return <Loading error={error} />;
  const decide = can("approvals.decide");

  const approve = (a: any) => {
    if (a.needsTotp) {
      setModal({
        title: `Approve: ${a.title}`, body: <>{a.summary}<br /><br /><span className="muted">High-risk action — confirm with your authenticator code.</span></>, cta: "Approve & run", totp: true,
        run: async (v) => { const r = await api("POST", `/api/control/approvals/${a.id}/approve`, { totp: v.totp }); toast(r.status === "executed" ? "Approved · done" : `Approved · ${r.status}: ${r.error ?? ""}`, r.status !== "executed"); reload(); },
      });
    } else run(async () => { const r = await api("POST", `/api/control/approvals/${a.id}/approve`, {}); reload(); if (r.status !== "executed") throw new Error(r.error || r.status); return r; }, "Approved · done");
  };
  const reject = (a: any) => setModal({
    title: `Reject: ${a.title}`, body: "The request is closed and nothing runs. The requester sees your reason.", cta: "Reject", danger: true,
    fields: [{ key: "reason", label: "Reason (optional)" }],
    run: async (v) => { await api("POST", `/api/control/approvals/${a.id}/reject`, { reason: v.reason || undefined }); toast("Rejected"); reload(); },
  });
  const setMode = (p: any) => {
    const mode = p.mode === "auto" ? "approval" : "auto";
    if (mode === "auto" && p.risk === "high") {
      setModal({ title: `Make “${p.label}” automatic?`, body: "This is a high-risk action. It will run immediately whenever it's requested, without waiting for approval.", cta: "Make automatic", danger: true, totp: true,
        run: async (v) => { await api("PUT", `/api/control/policy/${p.action}`, { mode, totp: v.totp }); toast("Policy updated"); reload(); } });
    } else run(async () => { await api("PUT", `/api/control/policy/${p.action}`, { mode }); reload(); }, mode === "auto" ? "Now automatic" : "Now needs approval");
  };
  const runNow = () => run(async () => { const r = await api("POST", "/api/control/automation/run"); reload(); return r; }, "Automation pass finished");

  const cats = [...new Set<string>(data.policy.map((p: any) => p.category))];
  const s = data.stats;

  return (
    <div className="screen">
      {visits && (
        <Link href="/analytics" className="card" style={{ display: "flex", gap: 22, flexWrap: "wrap", alignItems: "center", textDecoration: "none" }}>
          <span><span className="label">Online now</span> <b className="mono" style={{ fontSize: 20, color: visits.today.online ? C.ok : C.dim, marginLeft: 6 }}>{visits.today.online}</b></span>
          <span><span className="label">Visitors today</span> <b className="mono" style={{ fontSize: 20, color: C.gold, marginLeft: 6 }}>{visits.today.visitors}</b></span>
          <span><span className="label">VPN connected</span> <b className="mono" style={{ fontSize: 20, color: C.ok, marginLeft: 6 }}>{visits.vpn ? visits.vpn.connected : "—"}</b></span>
          <span className="note" style={{ marginLeft: "auto" }}>Visitors & usage →</span>
        </Link>
      )}
      <HostingSwitch />
      <div className="grid g200">
        {[
          { label: "Waiting for you", value: s.pending, note: s.pending ? "approvals in the queue" : "nothing to approve", c: s.pending ? C.warn : C.ok },
          { label: "Ran automatically", value: s.autoToday, note: "actions in the last 24h", c: C.gold },
          { label: "Approved today", value: s.approvedToday, note: "released from the queue", c: C.ok },
          { label: "Auto-rollbacks", value: s.failedDeploys, note: "failed deploys kept old version", c: s.failedDeploys ? C.warn : C.ok },
        ].map((x) => (
          <div key={x.label} className="card">
            <div className="label">{x.label}</div>
            <div className="mono" style={{ fontSize: 26, fontWeight: 700, letterSpacing: "-.03em", margin: "8px 0 6px", color: x.c }}>{x.value}</div>
            <div className="note">{x.note}</div>
          </div>
        ))}
      </div>

      <Card flush title="Approval queue" note="Risky actions wait here. Everything else runs on its own." action={
        <span className="small muted">{data.lastRun ? `automation checked ${ago(data.lastRun.at)}` : "automation not run yet"}{can("automation.manage") && <> · <button className="btn sm" onClick={runNow}>Run checks now</button></>}</span>}>
        {data.pending.length === 0 && <div className="empty">✓ Nothing waiting for approval.</div>}
        {data.pending.map((a: any) => (
          <div key={a.id} className="row" style={{ alignItems: "flex-start" }}>
            <span style={{ flex: 1, minWidth: 220 }}>
              <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <Tag kind={RISK[a.risk]}>{a.risk.toUpperCase()} RISK</Tag>
                <b style={{ fontSize: 13 }}>{a.title}</b>
              </span>
              <span style={{ display: "block", fontSize: 11.5, color: "rgba(236,237,239,.6)", marginTop: 6, lineHeight: 1.5 }}>{a.summary}</span>
              <span className="note" style={{ display: "block", marginTop: 5 }}>{a.category} · {a.source === "automation" ? "proposed by automation" : `requested by ${a.requestedBy}`} · {ago(a.createdAt)} · expires {new Date(a.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>
            </span>
            {decide
              ? <span style={{ display: "flex", gap: 6, flex: "none" }}>
                  <button className="btn sm danger" onClick={() => reject(a)}>Reject</button>
                  <button className="btn primary" style={{ height: 28, fontSize: 11.5 }} onClick={() => approve(a)}>{a.needsTotp ? "Approve…" : "Approve"}</button>
                </span>
              : <span className="note">Admin approval needed</span>}
          </div>
        ))}
      </Card>

      {data.notices.length > 0 && (
        <Card title="Heads-up" note="Things automation noticed that need a person, not an approval">
          {data.notices.map((n: any, i: number) => (
            <Link key={i} href={linkFor(n.link)} className="li" style={{ color: "var(--text)", alignItems: "flex-start" }}>
              <span className="dot" style={{ background: LEVEL[n.level] ?? C.dim, marginTop: 5, width: 8, height: 8 }} />
              <span style={{ flex: 1 }}><b style={{ fontWeight: 600, fontSize: 12.5 }}>{n.title}</b><span style={{ display: "block", fontSize: 11.5, color: "rgba(236,237,239,.5)", marginTop: 2 }}>{n.body}</span></span>
              <span style={{ fontSize: 11, color: C.gold, fontWeight: 600 }}>Open</span>
            </Link>
          ))}
        </Card>
      )}

      <div className="grid g340">
        <Card flush title="Automation policy" note="Choose what runs on its own. Locked items always need a person.">
          {cats.map((cat) => (
            <div key={cat}>
              <div className="thead" style={{ paddingTop: 12 }}>{cat}</div>
              {data.policy.filter((p: any) => p.category === cat).map((p: any) => (
                <div key={p.action} className="row" style={{ padding: "9px 16px" }}>
                  <span style={{ flex: 1, minWidth: 160 }}>
                    <span style={{ display: "block", fontSize: 12.5, fontWeight: 600 }}>{p.label}</span>
                    <span className="note">{p.mode === "auto" ? "Runs automatically" : "Waits for approval"}{p.locked ? " · locked" : ""}{p.updatedBy ? ` · set by ${p.updatedBy}` : ""}</span>
                  </span>
                  <Tag kind={RISK[p.risk]}>{p.risk.toUpperCase()}</Tag>
                  <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span className="small" style={{ width: 62, textAlign: "right", color: p.mode === "auto" ? C.gold : C.dim }}>{p.mode === "auto" ? "Auto" : "Approve"}</span>
                    <Toggle on={p.mode === "auto"} label={`${p.label} automatic`} disabled={p.locked || !can("automation.manage")} onClick={() => setMode(p)} />
                  </span>
                </div>
              ))}
            </div>
          ))}
        </Card>

        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <Card title="Always automatic" note="Built into the platform — no switch needed">
            {data.builtIn.map((b: any) => (
              <div key={b.name} className="li" style={{ alignItems: "flex-start" }}>
                <span className="dot" style={{ background: C.ok, marginTop: 5 }} />
                <span style={{ flex: 1 }}><b style={{ fontWeight: 600 }}>{b.name}</b><span style={{ display: "block", fontSize: 11.5, color: "rgba(236,237,239,.55)", marginTop: 2 }}>{b.what}</span></span>
                <span className="mono note" style={{ flex: "none" }}>{b.where}</span>
              </div>
            ))}
          </Card>
          <Card title="Ran without you" note="Latest automatic actions">
            {data.activity.length === 0 && <div className="note">Nothing yet.</div>}
            {data.activity.slice(0, 12).map((a: any, i: number) => (
              <div key={i} className="li">
                <span className="mono note" style={{ width: 54, flex: "none" }}>{ago(a.at)}</span>
                <span style={{ flex: 1, lineHeight: 1.45 }}><b style={{ fontWeight: 600 }}>{a.actor}</b> <span className="soft">{ACTION_TEXT(a.action)} · {a.target}</span></span>
              </div>
            ))}
          </Card>
        </div>
      </div>

      <Card flush title="Decision history">
        {data.decided.length === 0 && <div className="empty">No decisions yet.</div>}
        {data.decided.map((d: any) => {
          const k = d.status === "executed" ? "ok" : d.status === "failed" ? "bad" : d.status === "rejected" ? "warn" : "dim";
          return (
            <div key={d.id} className="row">
              <span className="tag" style={{ background: BADGE[k][0], color: BADGE[k][1] }}>{d.status.toUpperCase()}</span>
              <span style={{ flex: 1, minWidth: 180, fontSize: 12.5 }}>{d.title}{d.reason && <span className="muted"> — “{d.reason}”</span>}{d.result?.error && <span style={{ color: "#FF8A7D" }}> — {d.result.error}</span>}</span>
              {d.result?.instructions && <span className="note" style={{ flexBasis: "100%" }}>{d.result.instructions.join(" → ")}</span>}
              <span className="note">{d.decided_by ?? "—"} · {ago(d.decided_at)}</span>
            </div>
          );
        })}
      </Card>
      {modalEl}
    </div>
  );
}

// Hosting sales at a glance, with the switch one click away (Admin → Hosting has the full checklist).
function HostingSwitch() {
  const { data } = useApi<any>("/api/hosting", { interval: 30000 });
  if (!data) return null;
  const missing = data.checks.filter((c: any) => !c.ok).map((c: any) => c.label).join(" · ");
  return (
    <Card title="Web hosting sales" note={data.salesOpen ? "Customers can buy hosting plans now." : data.ready ? "The server is ready — you can open hosting sales." : "Not ready yet: " + missing}>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <b style={{ color: data.salesOpen ? C.ok : data.ready ? C.gold : C.dim }}>{data.salesOpen ? "● ON" : "○ OFF"}</b>
        <Link className={"btn sm " + (!data.salesOpen && data.ready ? "primary" : "")} href="/hosting">{data.salesOpen ? "Manage hosting" : data.ready ? "Turn hosting sales on" : "See what's missing"}</Link>
      </div>
    </Card>
  );
}
