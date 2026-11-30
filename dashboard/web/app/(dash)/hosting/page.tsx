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

      <BusinessBoxCard mayEdit={mayEdit} />
      <BankAccountsCard mayEdit={mayEdit} />
      <AgenciesCard mayEdit={mayEdit} />
      <SslSupplierCard />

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

// Business-in-a-box: the bundle page at royalmancloud.com/business-in-a-box. The discount comes off by itself when one
// order has every part (CAC, domain, website, hosting, email, US number).
type BoxPart = { key: string; name: string; naira: number | null; available: boolean };
type Box = { enabled: boolean; discountPct: number; available: boolean; parts: BoxPart[] };
function BusinessBoxCard({ mayEdit }: { mayEdit: boolean }) {
  const { run } = useActions();
  const { data, reload } = useApi<Box>("/api/business-box");
  if (!data) return null;
  const total = data.parts.reduce((n, p) => n + (p.naira ?? 0), 0);
  const save = async (patch: Partial<Box>) => { if (await run(() => api("POST", "/api/business-box", { enabled: data.enabled, discountPct: data.discountPct, ...patch }), "Saved")) reload(); };
  return (
    <Card title="Business-in-a-box" note="royalmancloud.com/business-in-a-box — CAC business name, .com.ng domain, one-page website, Starter hosting, business email and a US number in one checkout. Each part is delivered as usual; the bundle discount comes off by itself when an order has them all.">
      <div style={{ display: "grid", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
          <span style={{ fontSize: 20, fontWeight: 800, color: data.available ? C.ok : C.dim }}>{!data.enabled ? "○ OFF" : data.available ? "● ON — customers can order it" : "◐ ON, but a part isn't on sale"}</span>
          {mayEdit && <button className="btn" onClick={() => save({ enabled: !data.enabled })}>{data.enabled ? "Turn off" : "Turn on"}</button>}
          {mayEdit && (
            <label className="small" style={{ display: "flex", gap: 6, alignItems: "center" }}>Bundle discount
              <select className="input" style={{ width: "auto" }} value={data.discountPct} onChange={(e) => save({ discountPct: Number(e.target.value) })}>
                {[0, 5, 10, 15, 20, 25, 30].map((p) => <option key={p} value={p}>{p}%</option>)}
              </select>
            </label>
          )}
        </div>
        {data.parts.map((p) => <div key={p.key} className="small"><span style={{ color: p.available ? C.ok : C.warn }}>{p.available ? "✓" : "✗ not on sale —"}</span> {p.name} · ₦{(p.naira ?? 0).toLocaleString("en-NG")}</div>)}
        <div className="small">Parts total (plus the domain): <b>₦{total.toLocaleString("en-NG")}</b>{data.discountPct ? ` · customers pay about ₦${Math.round(total * (100 - data.discountPct) / 100).toLocaleString("en-NG")}` : ""}</div>
      </div>
    </Card>
  );
}

// Pay by bank transfer to a personal account number (Korapay Virtual Accounts).
function BankAccountsCard({ mayEdit }: { mayEdit: boolean }) {
  const { run } = useActions();
  const { data, reload } = useApi<{ enabled: boolean; accounts: number; korapay: boolean; testMode: boolean }>("/api/virtual-accounts");
  if (!data) return null;
  return (
    <Card title="Bank-transfer account numbers" note="Each customer can get their own permanent account number (Wema Bank, through Korapay). Money sent to it tops up their wallet by itself — no card needed. Korapay must first enable Virtual Bank Accounts on your Korapay account (ask your Korapay account manager or support), then turn this on.">
      <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
        <span style={{ fontSize: 20, fontWeight: 800, color: data.enabled ? C.ok : C.dim }}>{data.enabled ? "● ON" : "○ OFF"}</span>
        <span className="small">{data.accounts} customer account{data.accounts === 1 ? "" : "s"}{!data.korapay ? " · Korapay isn't set up" : data.testMode ? " · Korapay TEST key" : ""}</span>
        {mayEdit && data.korapay && <button className={`btn ${data.enabled ? "" : "primary"}`} onClick={async () => {
          if (!data.enabled && !confirm("Has Korapay enabled Virtual Bank Accounts on your account? Customers will be able to open account numbers now.")) return;
          if (await run(() => api("POST", "/api/virtual-accounts", { enabled: !data.enabled }), data.enabled ? "Turned off" : "Turned on")) reload();
        }}>{data.enabled ? "Turn off" : "Turn on"}</button>}
      </div>
    </Card>
  );
}

// Agencies (resellers): approve or pause; their clients, sales and the commission they've earned.
type Agency = { id: string; slug: string; name: string; status: "pending" | "active" | "suspended"; markup_pct: number; owner_email: string; whatsapp: string | null; clients: number; sales: number; commission: number; created_at: string };
function AgenciesCard({ mayEdit }: { mayEdit: boolean }) {
  const { run } = useActions();
  const { data, reload } = useApi<Agency[]>("/api/agencies");
  if (!data) return null;
  const set = async (a: Agency, status: Agency["status"]) => { if (await run(() => api("POST", `/api/agencies/${a.id}`, { status }), status === "active" ? `${a.name} approved` : "Saved")) reload(); };
  return (
    <Card title={`Agencies · ${data.length}`} note="Web designers who resell under their own brand (royalmancloud.com/a/<link>). Their clients pay the agency's price to you; the markup is paid into the agency's wallet when each order is paid. Approve only people you trust — the price their clients pay includes their markup.">
      {!data.length && <div className="small" style={{ color: C.dim }}>No agencies yet. Designers apply in Account → Agency.</div>}
      <div style={{ display: "grid", gap: 8 }}>
        {data.map((a) => (
          <div key={a.id} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
            <span><b>{a.name}</b> · /a/{a.slug} · {a.owner_email} · {a.markup_pct}% markup<span className="small" style={{ color: C.dim, display: "block" }}>{a.clients} clients · sales ₦{(a.sales / 100).toLocaleString("en-NG")} · earned ₦{(a.commission / 100).toLocaleString("en-NG")}</span></span>
            <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <span style={{ color: a.status === "active" ? C.ok : a.status === "pending" ? C.warn : C.dim, fontWeight: 700 }}>{a.status}</span>
              {mayEdit && a.status !== "active" && <button className="btn sm primary" onClick={() => set(a, "active")}>Approve</button>}
              {mayEdit && a.status === "active" && <button className="btn sm" onClick={() => { if (confirm(`Pause ${a.name}? Their page stops working and new client orders have no markup.`)) set(a, "suspended"); }}>Pause</button>}
            </span>
          </div>
        ))}
      </div>
    </Card>
  );
}

// SSL supplier (GoGetSSL): connected?, prepaid balance, and certificates by status.
function SslSupplierCard() {
  const { data } = useApi<{ configured: boolean; balance: number | null; error: string | null; orders: Record<string, number> }>("/api/ssl-supplier");
  if (!data) return null;
  const n = (k: string) => data.orders[k] ?? 0;
  return (
    <Card title="SSL certificates (GoGetSSL)" note="Paid SSL orders go to GoGetSSL by themselves: we make the key, order, prove the domain and deliver the certificate. GoGetSSL takes the cost from your prepaid dollar balance — keep it topped up at my.gogetssl.com (Finances → Deposit). The four SSL products stay off on the site until you switch them on in Client services.">
      <div style={{ display: "grid", gap: 6 }}>
        <span style={{ fontSize: 20, fontWeight: 800, color: data.configured && !data.error ? C.ok : C.dim }}>{!data.configured ? "○ Not connected — add GOGETSSL_USER and GOGETSSL_API_PASSWORD" : data.error ? `✗ ${data.error}` : `● Connected · balance $${(data.balance ?? 0).toFixed(2)}`}</span>
        {data.configured && data.balance !== null && data.balance < 10 && <span className="small" style={{ color: C.warn }}>Balance is low — a DV certificate costs $8.03, a wildcard $60, EV $99.98.</span>}
        <span className="small">Waiting for the customer: {n("needs_details")} · ordering: {n("ready") + n("waiting_funds")}{n("waiting_funds") ? ` (${n("waiting_funds")} waiting for balance)` : ""} · checking domain: {n("validating")} · issued: {n("issued")} · needs you: {n("failed")}</span>
      </div>
    </Card>
  );
}
