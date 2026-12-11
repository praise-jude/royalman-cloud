"use client";
import { useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";
import { EmailClient } from "@/components/email-client";
import { EmailedTag, OutreachHistory, useOutreach } from "@/components/outreach";
import { OwnerScans } from "@/components/owner-scans";

// AI Website Doctor — the owner's control centre (routes/doctor-admin.js): every watched website, system-wide incidents,
// repair jobs (approve / cancel / roll back), which repairs may run by themselves, quotas, worker health, AI provider.
type Site = { id: string; domain: string; status: string; health: number | null; response_ms: number | null; last_full_at: string | null; last_quick_at: string | null; interval_min: number;
  checks_ok: number; checks_total: number; hosted: boolean; verified: boolean; customer: string; open_issues: number };
type Incident = { id: string; code: string; severity: string; title: string; first_seen: string; domain: string; customer: string };
type Repair = { id: string; code: string; title: string; status: string; stage: string | null; verified: boolean | null; error: string | null; approved_by: string | null; created_at: string; finished_at: string | null;
  steps: { at: string; stage: string; text: string; ok: boolean }[]; backup: unknown; domain: string; customer: string };
type Data = { portalUrl: string; sites: Site[]; incidents: Incident[]; repairs: Repair[]; counts: { scans_today: number; scans_failed: number; repaired: number; undone: number }; worker: { at: string; quick: number; full: number } | null;
  aiProvider: string; settings: { enabled: boolean; repairs: Record<string, "auto" | "approval" | "off">; maxSites: number; scansPerDay: number; defaultInterval: number };
  catalog: Record<string, { title: string; risk: string; plan: string; defaultMode: string }> };

// A ready-written message about one website. It says how many problems, never what they are: that's what the plan unlocks.
const about = (s: Site, portal: string) => {
  const n = s.open_issues;
  const found = s.status === "offline" ? `${s.domain} is not opening at the moment.` : n ? `We checked ${s.domain} and found ${n} problem${n === 1 ? "" : "s"} that can cost you visitors and customers.` : `We checked ${s.domain}.`;
  return `Hello,\n\n${found}\n\nWe can fix this for you. Create a free account or sign in, then choose a Website Doctor plan to see the full report and have it repaired:\n${portal}/account/doctor\n\nRoyalman Cloud\ninfo@royalmancloud.com`;
};

export default function DoctorAdmin() {
  const can = useCan();
  const { run } = useActions();
  const { data, error, reload } = useApi<Data>("/api/doctor", { interval: 15000 });
  const [q, setQ] = useState("");
  const [msgFor, setMsgFor] = useState<string | null>(null);
  const outreach = useOutreach();
  if (!data) return <Loading error={error} />;
  const mayEdit = can("billing.manage");
  const save = async (patch: Record<string, unknown>) => { if (await run(() => api("POST", "/api/doctor/settings", patch), "Saved")) reload(); };
  const act = async (path: string, ok: string) => { if (await run(() => api("POST", path, {}), ok)) reload(); };
  const online = data.sites.filter((s) => s.status === "online" || s.status === "degraded").length, offline = data.sites.filter((s) => s.status === "offline").length;
  const ok = data.sites.reduce((n, s) => n + s.checks_ok, 0), total = data.sites.reduce((n, s) => n + s.checks_total, 0);
  const pending = data.repairs.filter((r) => r.status === "needs_approval");
  const workerAge = data.worker ? (Date.now() - Date.parse(data.worker.at)) / 60000 : null;
  const shown = data.sites.filter((s) => !q || `${s.domain} ${s.customer}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="screen" style={{ gap: 14 }}>
      <Card title="AI Website Doctor" note="Watches every hosted website (and the ones customers add), finds real problems, explains them and repairs what's allowed — each repair with a restore point and a check after, undone by itself if the check fails. Repairs are a fixed list of safe actions; AI never runs commands.">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
          {[["Websites", data.sites.length], ["Online", online], ["Offline", offline], ["Uptime", total ? `${Math.round((ok / total) * 10000) / 100}%` : "—"], ["Open incidents", data.incidents.length], ["Waiting for approval", pending.length],
            ["Scans today", data.counts.scans_today], ["Scans failed today", data.counts.scans_failed], ["Repaired", data.counts.repaired], ["Undone / failed", data.counts.undone]].map(([k, v]) => (
            <div key={String(k)} style={{ display: "grid", gap: 2 }}><span className="small" style={{ color: C.dim }}>{k}</span><b style={{ fontSize: 22 }}>{v}</b></div>
          ))}
        </div>
        <div className="small" style={{ marginTop: 10 }}>
          Worker: <b style={{ color: workerAge !== null && workerAge < 5 ? C.ok : C.warn }}>{data.worker ? `ran ${ago(data.worker.at)} (${data.worker.quick} quick checks, ${data.worker.full} full scans)` : "not run yet"}</b> · AI explanations: <b>{data.aiProvider}</b>
          {mayEdit && <> · <button className="btn sm" onClick={() => save({ enabled: !data.settings.enabled })}>{data.settings.enabled ? "Pause the Doctor" : "Turn the Doctor on"}</button></>}
        </div>
      </Card>

      {mayEdit && <OwnerScans onEmailed={outreach.reload} />}

      {pending.length > 0 && (
        <Card title={`Waiting for approval · ${pending.length}`} note="Repairs customers haven't approved yet. You can approve on their behalf (it's logged) or cancel.">
          <div style={{ display: "grid", gap: 8 }}>{pending.map((r) => (
            <div key={r.id} style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "space-between", alignItems: "center" }}>
              <span><b>{r.title}</b> · {r.domain} · {r.customer} · {ago(r.created_at)}</span>
              {mayEdit && <span style={{ display: "flex", gap: 6 }}><button className="btn sm primary" onClick={() => act(`/api/doctor/repairs/${r.id}/approve`, "Approved")}>Approve</button><button className="btn sm" onClick={() => act(`/api/doctor/repairs/${r.id}/cancel`, "Cancelled")}>Cancel</button></span>}
            </div>
          ))}</div>
        </Card>
      )}

      <Card title={`Incidents · ${data.incidents.length}`} note="Open critical and high problems across all websites.">
        {!data.incidents.length && <div className="small" style={{ color: C.dim }}>Nothing serious open.</div>}
        <div style={{ display: "grid", gap: 6 }}>{data.incidents.map((i) => (
          <div key={i.id} className="small"><b style={{ color: i.severity === "critical" ? C.bad : C.warn }}>{i.severity}</b> · <b>{i.domain}</b> — {i.title} <span style={{ color: C.dim }}>· {i.customer} · since {ago(i.first_seen)}</span></div>
        ))}</div>
      </Card>

      <Card title="Repair permissions" note="Auto: may run by itself when a scan finds the problem. Approval: the customer (or you) must approve. Off: never offered. DNS, billing, customer data, logins, payments and databases have no repair at all.">
        <div style={{ display: "grid", gap: 8 }}>{Object.entries(data.catalog).map(([k, c]) => (
          <div key={k} style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "space-between", alignItems: "center" }}>
            <span><b>{c.title}</b> <span className="small" style={{ color: C.dim }}>· risk {c.risk} — {c.plan}</span></span>
            <select className="input" style={{ width: "auto" }} disabled={!mayEdit} value={data.settings.repairs[k] ?? c.defaultMode} onChange={(e) => save({ repairs: { [k]: e.target.value } })}>
              <option value="auto">Auto</option><option value="approval">Needs approval</option><option value="off">Off</option>
            </select>
          </div>
        ))}</div>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginTop: 12 }} className="small">
          <label>Websites per customer (hosted elsewhere) <input className="input" style={{ width: 80 }} type="number" min={1} max={500} disabled={!mayEdit} defaultValue={data.settings.maxSites} onBlur={(e) => Number(e.target.value) !== data.settings.maxSites && save({ maxSites: Number(e.target.value) })} /></label>
          <label>Full scans per customer per day <input className="input" style={{ width: 80 }} type="number" min={1} max={1000} disabled={!mayEdit} defaultValue={data.settings.scansPerDay} onBlur={(e) => Number(e.target.value) !== data.settings.scansPerDay && save({ scansPerDay: Number(e.target.value) })} /></label>
          <label>Default check interval <select className="input" style={{ width: "auto" }} disabled={!mayEdit} value={data.settings.defaultInterval} onChange={(e) => save({ defaultInterval: Number(e.target.value) })}>{[5, 15, 30, 60, 1440].map((n) => <option key={n} value={n}>{n === 1440 ? "daily" : `${n} min`}</option>)}</select></label>
        </div>
      </Card>

      {mayEdit && <OutreachHistory {...outreach} />}

      <Card title={`Websites · ${data.sites.length}`} note="Hosted = on Royalman Cloud (server checks and repairs possible). External = public checks; verified ones also get private-file checks.">
        <input className="input" style={{ marginBottom: 10, maxWidth: 360 }} placeholder="Search domain or customer" value={q} onChange={(e) => setQ(e.target.value)} />
        <div style={{ display: "grid", gap: 6 }}>{shown.map((s) => (
          <div key={s.id} style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "space-between", alignItems: "center" }}>
            <span><b style={{ color: s.status === "offline" ? C.bad : undefined }}>{s.domain}</b> <span className="small" style={{ color: C.dim }}>· {s.customer} · {s.hosted ? "hosted" : s.verified ? "external, verified" : "external"} · health {s.health ?? "—"} · {s.open_issues} open · {s.response_ms != null ? `${(s.response_ms / 1000).toFixed(1)} s` : "—"} · scanned {s.last_full_at ? ago(s.last_full_at) : "never"}</span> <EmailedTag emails={outreach.emails} domain={s.domain} /></span>
            {mayEdit && <span style={{ display: "flex", gap: 6 }}>
              <button className="btn sm" onClick={() => setMsgFor(msgFor === s.id ? null : s.id)}>{msgFor === s.id ? "Close message" : "Email client"}</button>
              {s.hosted && s.open_issues > 0 && <button className="btn sm primary" onClick={() => act(`/api/doctor/sites/${s.id}/fix`, `Repairing ${s.domain}`)}>Fix now</button>}
              <button className="btn sm" onClick={() => act(`/api/doctor/sites/${s.id}/scan`, `Scanned ${s.domain}`)}>Scan now</button>
            </span>}
            {msgFor === s.id && <div style={{ flexBasis: "100%", paddingBottom: 10 }}><EmailClient key={s.id} defaultTo={s.customer} defaultSubject={`Your website ${s.domain}`} defaultBody={about(s, data.portalUrl)} domain={s.domain} onSent={outreach.reload} /></div>}
          </div>
        ))}</div>
      </Card>

      <Card title="Repair jobs and audit trail" note="Every repair with each step, its restore point and the check result. Finished repairs with a restore point can be rolled back.">
        {!data.repairs.length && <div className="small" style={{ color: C.dim }}>No repairs yet.</div>}
        <div style={{ display: "grid", gap: 8 }}>{data.repairs.map((r) => (
          <details key={r.id}>
            <summary style={{ cursor: "pointer" }}><b>{r.title}</b> · {r.domain} · <span style={{ color: r.status === "done" ? C.ok : r.status === "failed" || r.status === "rolled_back" ? C.bad : C.warn }}>{r.status}{r.status === "running" && r.stage ? ` (${r.stage})` : ""}</span> · {ago(r.created_at)}{r.approved_by ? ` · approved by ${r.approved_by}` : ""}</summary>
            <div className="small" style={{ display: "grid", gap: 2, margin: "6px 0 0 14px" }}>
              {r.steps.map((x, k) => <span key={k} style={{ color: x.ok ? undefined : C.warn }}>{new Date(x.at).toLocaleTimeString("en-GB")} · <b>{x.stage}</b> — {x.text}</span>)}
              {r.error && <span style={{ color: C.bad }}>{r.error}</span>}
              {r.backup ? <span style={{ color: C.dim }}>Restore point: {JSON.stringify(r.backup).slice(0, 200)}</span> : null}
              {mayEdit && r.status === "done" && r.backup ? <span><button className="btn sm" onClick={() => { if (confirm("Undo this repair from its restore point?")) act(`/api/doctor/repairs/${r.id}/rollback`, "Rolled back"); }}>Roll back</button></span> : null}
            </div>
          </details>
        ))}</div>
      </Card>
    </div>
  );
}
