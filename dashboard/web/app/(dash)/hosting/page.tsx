"use client";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

// Web hosting (docs/HOSTING.md): server readiness, the switch that opens hosting sales, and every customer account.
type Check = { key: string; label: string; ok: boolean; help?: string };
type Account = { id: string; account: string | null; status: string; suspend_reason: string | null; billing_cycle: string; paid_until: string | null; created_at: string; last_error: string | null;
  disk_mb: number | null; plan: string; storage_gb: number; bandwidth_gb: number; traffic_mb: number; last_backup_at: string | null; job: string | null; job_error: string | null; customer_name: string; customer_email: string; sites: string | null };
type Cdn = { configured: boolean; enabled: boolean; ok?: boolean; hosts?: number; error?: string | null; at?: string; sitesOn: number };
type Data = { salesOpen: boolean; ready: boolean; checks: Check[]; cpus: number; memMb: number; accounts: Account[]; cdn?: Cdn };
const LOOK: Record<string, [string, string]> = { active: ["Live", C.ok], suspended: ["Paused", C.bad], pending_provisioning: ["Setting up…", C.warn], provisioning: ["Setting up…", C.warn], failed: ["Failed", C.bad] };
const date = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—");

export default function Hosting() {
  const can = useCan();
  const { run } = useActions();
  const { data, error, reload } = useApi<Data>("/api/hosting", { interval: 20000 });
  if (!data) return <Loading error={error} />;
  const mayEdit = can("billing.manage");
  const toggle = async (open: boolean, override = false) => {
    if (open && !data.ready && !override) return;
    if (open && !confirm(override ? "Some checks are not green. Open hosting sales anyway? Customers will be able to pay for hosting now." : "Open hosting sales? Customers will be able to buy hosting plans now.")) return;
    if (!open && !confirm("Close hosting sales? Existing customers keep their hosting and can still renew.")) return;
    if (await run(() => api("POST", "/api/hosting/sales", { open, override }), open ? "Hosting is on sale" : "Hosting sales closed")) reload();
  };
  const suspend = async (a: Account, s: boolean) => {
    if (s && !confirm(`Pause ${a.account}? Its websites show "unavailable", PHP and file uploads stop. Nothing is deleted.`)) return;
    if (await run(() => api("POST", `/api/hosting/${a.id}/suspend`, { suspend: s }), s ? "Paused" : "Back online")) reload();
  };
  const retry = async (a: Account) => { if (await run(() => api("POST", `/api/hosting/${a.id}/retry`, {}), "Set up")) reload(); };

  return (
    <div className="screen" style={{ gap: 14 }}>
      <Card title="Hosting sales" note="Customers can buy Starter, Business and Professional hosting only while this is on. Renewals always work.">
        <div style={{ display: "grid", gap: 14 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <span style={{ fontSize: 20, fontWeight: 800, color: data.salesOpen ? C.ok : C.dim }}>{data.salesOpen ? "● ON — hosting is on sale" : "○ OFF — the site shows “Coming soon”"}</span>
            {mayEdit && (data.salesOpen
              ? <button className="btn" onClick={() => toggle(false)}>Turn hosting sales off</button>
              : <button className="btn primary" disabled={!data.ready} onClick={() => toggle(true)} title={data.ready ? "" : "Every check below must be green first"}>Turn hosting sales on</button>)}
          </div>
          <div style={{ display: "grid", gap: 6 }}>
            {data.checks.map((c) => (
              <div key={c.key} style={{ display: "flex", gap: 10, alignItems: "baseline" }}>
                <span style={{ color: c.ok ? C.ok : C.warn, fontWeight: 800 }}>{c.ok ? "✓" : "✗"}</span>
                <span>{c.label}{c.help ? <span className="small" style={{ color: C.dim }}> — {c.help}</span> : null}</span>
              </div>
            ))}
          </div>
          {!data.salesOpen && !data.ready && mayEdit && <div className="small" style={{ color: C.dim }}>The button turns on when every check is green. <button className="btn sm" onClick={() => toggle(true, true)}>Open anyway</button></div>}
        </div>
      </Card>

      {data.cdn && (
        <Card title="Global CDN" note="Customers turn it on per website in their hosting panel. Cloudflare then keeps those websites' pages near visitors worldwide, cleared on every deploy. Turning it off here stops it for everyone at once (their choices are kept for when it's back on).">
          <div style={{ display: "grid", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
              <span style={{ fontSize: 20, fontWeight: 800, color: data.cdn.enabled && data.cdn.configured ? C.ok : C.dim }}>{!data.cdn.configured ? "○ Cloudflare isn't set up" : data.cdn.enabled ? "● ON — customers can use it" : "○ OFF for everyone"}</span>
              {mayEdit && data.cdn.configured && (
                <button className={`btn ${data.cdn.enabled ? "" : "primary"}`} onClick={async () => {
                  if (data.cdn!.enabled && !confirm("Turn the global CDN off for every customer? Their websites keep working, just served from the server again.")) return;
                  if (await run(() => api("POST", "/api/hosting/cdn", { enabled: !data.cdn!.enabled }), data.cdn!.enabled ? "Global CDN off" : "Global CDN on")) reload();
                }}>{data.cdn.enabled ? "Turn off for everyone" : "Turn on"}</button>
              )}
              {mayEdit && data.cdn.configured && <button className="btn sm" onClick={async () => { if (await run(() => api("POST", "/api/hosting/cdn/sync", {}), "Checked with Cloudflare")) reload(); }}>Check now</button>}
            </div>
            <div className="small">Websites with it on: <b>{data.cdn.sitesOn}</b>{data.cdn.hosts != null ? ` · in Cloudflare's rule: ${data.cdn.hosts}` : ""}{data.cdn.at ? ` · last checked ${new Date(data.cdn.at).toLocaleString("en-GB")}` : ""}</div>
            {data.cdn.ok === false && data.cdn.error && <div className="small" style={{ color: C.warn }}>Last check failed: {data.cdn.error}</div>}
          </div>
        </Card>
      )}

      <Card title={`Hosting accounts · ${data.accounts.length}`} note="Each account is a locked-down space on the server with its own PHP, databases and file upload (SFTP). Paused accounts keep all their files.">
        {data.accounts.length === 0 && <div className="small" style={{ color: C.dim }}>No hosting customers yet.</div>}
        <div style={{ display: "grid", gap: 10 }}>
          {data.accounts.map((a) => {
            const [label, color] = LOOK[a.status] ?? [a.status, C.dim];
            return (
              <div key={a.id} className="card" style={{ display: "grid", gap: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                  <b>{a.customer_name} · {a.plan}</b>
                  <span style={{ color, fontSize: 12 }}>{label}{a.suspend_reason ? ` (${a.suspend_reason === "unpaid" ? "not renewed" : "by admin"})` : ""}</span>
                </div>
                <div className="small">{a.sites ?? "—"}</div>
                <div className="small" style={{ color: C.dim }}>{a.account ?? "no account yet"} · {a.customer_email} · {a.billing_cycle} · paid until {date(a.paid_until)} · disk {a.disk_mb != null ? `${(a.disk_mb / 1024).toFixed(1)} of ${a.storage_gb} GB` : "not measured yet"} · traffic {(Number(a.traffic_mb) / 1024).toFixed(1)} of {a.bandwidth_gb} GB this month · last backup {a.last_backup_at ? ago(a.last_backup_at) : "none yet"}{a.job ? ` · busy: ${a.job}` : ""} · since {ago(a.created_at)}</div>
                {a.last_error && <div className="small" style={{ color: C.bad }}>Last problem: {a.last_error}</div>}
                {a.job_error && <div className="small" style={{ color: C.bad }}>Last task failed: {a.job_error}</div>}
                {mayEdit && (
                  <div style={{ display: "flex", gap: 8 }}>
                    {a.status === "active" && <button className="btn sm" style={{ color: C.bad }} onClick={() => suspend(a, true)}>Pause</button>}
                    {a.status === "suspended" && <button className="btn sm" onClick={() => suspend(a, false)}>Put back online</button>}
                    {a.status === "pending_provisioning" && <button className="btn sm" onClick={() => retry(a)}>Set up now</button>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}
