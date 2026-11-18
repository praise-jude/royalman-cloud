"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, useApi } from "@/lib/api";
import { cart } from "@/lib/cart";
import { useToast } from "@/components/site";

type Site = { id: string; domain: string; temporary: boolean; live: boolean; status: string; cfStatus: string | null; cfError: string | null };
type Hosting = { id: string; plan: string; planId: string; status: string; cycle: "monthly" | "annual"; paidUntil: string | null; suspendReason: string | null;
  limits: { sites: number; storageGb: number; ramMb: number; cpu: number }; diskMb: number | null;
  sftp: { host: string; port: number; user: string; folder: string } | null; database: { host: string; user: string; prefix: string } | null;
  cnameTarget: string; sites: Site[]; databases: string[] };

const day = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "—");
const Row = ({ k, v }: { k: string; v: React.ReactNode }) => <><span className="muted">{k}</span><b style={{ overflowWrap: "anywhere" }}>{v}</b></>;

// A password is shown once, right after it's made; we don't keep it.
function Secret({ label, make }: { label: string; make: () => Promise<{ password: string }> }) {
  const [pw, setPw] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  if (pw) return (
    <div className="card small stack" style={{ gap: 6, padding: 12 }}>
      <span>New password (copy it now — we don't show it again):</span>
      <code style={{ fontSize: 16, userSelect: "all", overflowWrap: "anywhere" }}>{pw}</code>
      <div><button className="btn sm" onClick={() => { navigator.clipboard?.writeText(pw).then(() => toast("Copied")).catch(() => {}); }}>Copy</button></div>
    </div>
  );
  return <button className="btn sm" disabled={busy} onClick={async () => { if (!confirm(`${label}? The old password stops working.`)) return; setBusy(true); try { setPw((await make()).password); } catch (x: any) { toast(x.message); } finally { setBusy(false); } }}>{busy ? "…" : label}</button>;
}

function Account({ h, reload }: { h: Hosting; reload: () => void }) {
  const toast = useToast();
  const router = useRouter();
  const [domain, setDomain] = useState("");
  const [dbName, setDbName] = useState("");
  const [busy, setBusy] = useState("");
  const act = async (key: string, fn: () => Promise<unknown>, ok: string) => { setBusy(key); try { await fn(); toast(ok); reload(); } catch (x: any) { toast(x.message); } finally { setBusy(""); } };
  const own = h.sites.filter((s) => !s.temporary);
  const active = h.status === "active";
  const daysLeft = h.paidUntil ? Math.ceil((new Date(h.paidUntil).getTime() - Date.now()) / 86400000) : null;
  const renew = () => { cart.add({ kind: "hosting", renewOf: h.id, planId: h.planId, cycle: h.cycle, label: `Renew ${h.plan} hosting · ${h.cycle === "annual" ? "1 year" : "1 month"}` }); router.push("/cart"); };

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="card stack" style={{ gap: 8 }}>
        <div className="row between" style={{ flexWrap: "wrap", gap: 8 }}>
          <h2 style={{ fontSize: 22, margin: 0 }}>{h.plan} hosting</h2>
          <span className={`tag ${active ? "ok" : h.status === "suspended" ? "bad" : "gold"}`}>{active ? "Live" : h.status === "suspended" ? "Paused" : "Setting up…"}</span>
        </div>
        {h.status === "suspended" && <div className="banner warn">{h.suspendReason === "unpaid" ? "Your hosting wasn't renewed, so your websites are paused. Your files and databases are safe — renew to bring everything back at once." : "This hosting is paused. Please contact support."}</div>}
        {(h.status === "pending_provisioning" || h.status === "provisioning") && <div className="banner">We're setting up your hosting. This usually takes a minute — we'll email you when it's ready.</div>}
        <div className="row small soft" style={{ gap: 16, flexWrap: "wrap" }}>
          <span>Paid until <b>{day(h.paidUntil)}</b>{daysLeft !== null && daysLeft <= 14 && daysLeft >= 0 ? ` (${daysLeft} days left)` : ""}</span>
          <span>{h.limits.sites} website{h.limits.sites > 1 ? "s" : ""} · {h.limits.storageGb} GB · {h.limits.ramMb >= 1024 ? `${h.limits.ramMb / 1024} GB` : `${h.limits.ramMb} MB`} RAM</span>
          {h.diskMb !== null && <span>Disk used: {(h.diskMb / 1024).toFixed(2)} of {h.limits.storageGb} GB</span>}
        </div>
        <div><button className="btn sm primary" onClick={renew}>Renew ({h.cycle === "annual" ? "1 year" : "1 month"})</button></div>
      </div>

      <div className="card stack" style={{ gap: 10 }}>
        <h3 style={{ margin: 0 }}>Your websites</h3>
        {h.sites.map((s) => (
          <div key={s.id} className="stack" style={{ gap: 6, paddingBottom: 10, borderBottom: "1px solid var(--border)" }}>
            <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
              <a href={`https://${s.domain}`} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 700, overflowWrap: "anywhere" }}>{s.domain}</a>
              <span className={`tag ${s.live ? "ok" : "gold"}`}>{s.temporary ? "Temporary address" : s.live ? "Live" : "Waiting for your DNS record"}</span>
            </div>
            {!s.temporary && !s.live && (
              <div className="small stack" style={{ gap: 6 }}>
                <span>At the company where you bought the domain (DNS settings), add one record:</span>
                <div className="card" style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 12px", padding: 10 }}>
                  <Row k="Type" v="CNAME" /><Row k="Name / Host" v={s.domain.split(".")[0]} /><Row k="Points to" v={h.cnameTarget} />
                </div>
                {s.cfError && <span className="xs" style={{ color: "var(--warn)" }}>Last check: {s.cfError}</span>}
                <div className="row" style={{ gap: 8 }}><button className="btn sm" disabled={!!busy} onClick={() => act(`chk${s.id}`, () => api("POST", `/api/account/hosting/${h.id}/sites/${s.id}/check`), "Checked")}>Check now</button></div>
              </div>
            )}
            {!s.temporary && active && <div><button className="btn sm ghost" disabled={!!busy} onClick={() => { if (confirm(`Remove ${s.domain}? Its files stay in your account.`)) act(`rm${s.id}`, () => api("DELETE", `/api/account/hosting/${h.id}/sites/${s.id}`), "Removed"); }}>Remove</button></div>}
          </div>
        ))}
        {active && own.length < h.limits.sites && (
          <form onSubmit={(e) => { e.preventDefault(); act("add", () => api("POST", `/api/account/hosting/${h.id}/sites`, { domain: domain.trim() }).then(() => setDomain("")), "Domain added — now add the DNS record"); }} className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <input className="input" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="www.yourbusiness.com.ng" aria-label="Your domain" style={{ flex: "1 1 220px", minWidth: 0 }} />
            <button className="btn sm primary" disabled={busy === "add" || domain.trim().length < 4}>{busy === "add" ? "Adding…" : "Add your domain"}</button>
          </form>
        )}
        <span className="xs muted">No domain yet? <Link href="/domains">Find one</Link>. Free HTTPS is included on every address.</span>
      </div>

      {h.sftp && (
        <div className="card stack" style={{ gap: 10 }}>
          <h3 style={{ margin: 0 }}>Upload your website (SFTP)</h3>
          <p className="small soft" style={{ margin: 0 }}>Use <a href="https://filezilla-project.org/" target="_blank" rel="noopener noreferrer">FileZilla</a> (computer) or any SFTP app. Put your files in <b>sites/&lt;your domain&gt;/public_html</b>.</p>
          <div className="small" style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 12px" }}>
            <Row k="Host" v={h.sftp.host} /><Row k="Port" v={String(h.sftp.port)} /><Row k="Username" v={h.sftp.user} /><Row k="Protocol" v="SFTP" />
          </div>
          {active && <div><Secret label="Set SFTP password" make={() => api("POST", `/api/account/hosting/${h.id}/sftp-password`)} /></div>}
        </div>
      )}

      {h.database && (
        <div className="card stack" style={{ gap: 10 }}>
          <h3 style={{ margin: 0 }}>Databases (MySQL / MariaDB)</h3>
          <div className="small" style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 12px" }}>
            <Row k="Host" v={h.database.host} /><Row k="Username" v={h.database.user} /><Row k="Databases" v={h.databases.length ? h.databases.join(", ") : "none yet"} />
          </div>
          {active && (
            <>
              <form onSubmit={(e) => { e.preventDefault(); act("db", () => api("POST", `/api/account/hosting/${h.id}/databases`, { name: dbName.trim() }).then(() => setDbName("")), "Database created"); }} className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <span className="small">{h.database.prefix}</span>
                <input className="input" value={dbName} onChange={(e) => setDbName(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))} placeholder="shop" maxLength={16} aria-label="Database name" style={{ flex: "1 1 140px", minWidth: 0 }} />
                <button className="btn sm" disabled={busy === "db" || !dbName}>{busy === "db" ? "Creating…" : "Create database"}</button>
              </form>
              <div><Secret label="Set database password" make={() => api("POST", `/api/account/hosting/${h.id}/db-password`)} /></div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default function HostingPage() {
  const { data, error, reload } = useApi<Hosting[]>("/api/account/hosting", 30000);
  return (
    <>
      <h1 style={{ fontSize: 30 }}>Hosting</h1>
      {error && <div className="banner warn">{error}</div>}
      {data && data.length === 0 && <div className="card soft">You don't have web hosting yet. <Link href="/hosting">See hosting plans</Link>, or make a free website with our <Link href="/website-builder">website builder</Link>.</div>}
      {data?.map((h) => <Account key={h.id} h={h} reload={reload} />)}
    </>
  );
}
