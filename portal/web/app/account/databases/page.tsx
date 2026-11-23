"use client";
import { useState } from "react";
import Link from "next/link";
import { api, ngn, useApi } from "@/lib/api";
import { cart } from "@/lib/cart";
import { useToast } from "@/components/site";

type Db = { id: string; label: string; name: string; user: string; host: string; port: number; status: "active" | "over_limit" | "blocked"; sizeBytes: number; sizeCheckedAt: string | null; createdAt: string };
type Plan = { id: string; name: string; description: string; monthly: number; annual: number; onSale: boolean; limits: { databases: number; storageMb: number; connections: number } };
type Data = { available: boolean; limits: { plan: string; paidUntil: string | null; databases: number; storageMb: number; connections: number }; usedBytes: number; plans: Plan[]; databases: Db[] };
type Secret = { label: string; url: string; password: string; name: string; host: string; port: number };

const mb = (b: number) => (b < 1048576 ? `${Math.max(0, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(b < 10485760 ? 1 : 0)} MB`);
const STATUS = { active: ["Active", "ok"], over_limit: ["Over size limit", "bad"], blocked: ["Paused (over plan)", "bad"] } as const;

export default function Databases() {
  const { data, error, reload } = useApi<Data>("/api/account/databases", 60000);
  const toast = useToast();
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [secret, setSecret] = useState<Secret | null>(null);
  if (error && !data) return <div className="banner warn">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  const l = data.limits;
  const copy = async (s: string) => { try { await navigator.clipboard.writeText(s); toast("Copied"); } catch { toast("Select and copy it"); } };
  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { const r = await api<any>("POST", "/api/account/databases", { label: label.trim() }); setSecret({ label: r.label, url: r.url, password: r.password, name: r.name, host: r.host, port: r.port }); setLabel(""); await reload(); }
    catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  const reset = async (d: Db) => {
    if (!confirm(`Make a new password for ${d.label}? The old one stops working at once.`)) return;
    try { const r = await api<any>("POST", `/api/account/databases/${d.id}/password`); setSecret({ label: d.label, url: r.url, password: r.password, name: d.name, host: d.host, port: d.port }); } catch (x: any) { toast(x.message); }
  };
  const remove = async (d: Db) => {
    const typed = prompt(`This deletes ${d.label} and ALL its data — it can't be undone. Type the name "${d.label}" to confirm:`);
    if (typed === null) return;
    try { await api("DELETE", `/api/account/databases/${d.id}`, { confirm: typed }); toast("Deleted"); await reload(); } catch (x: any) { toast(x.message); }
  };
  const buy = (p: Plan, cycle: "monthly" | "annual") => { cart.add({ kind: "dev_plan", productId: p.id, cycle, price: cycle === "annual" ? p.annual : p.monthly, label: `${p.name} · ${cycle === "annual" ? "1 year" : "1 month"}` }); toast("Added to cart"); };
  const pct = Math.min(100, Math.round((data.usedBytes / (l.storageMb * 1048576)) * 100));

  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 30 }}>Databases</h1>
        <p className="soft small">Managed PostgreSQL 16 for your apps — encrypted connections, nightly backups. <Link href="/developers">Developer tools</Link></p>
      </div>
      {!data.available && <div className="banner">Managed databases are being switched on — check back soon.</div>}

      <div className="card stack" style={{ gap: 8 }}>
        <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
          <b>{l.plan === "free" ? "Free plan" : data.plans.find((p) => p.id === l.plan)?.name}</b>
          <span className="small muted">{data.databases.length} of {l.databases} database{l.databases === 1 ? "" : "s"} · {mb(data.usedBytes)} of {l.storageMb >= 1024 ? `${l.storageMb / 1024} GB` : `${l.storageMb} MB`} · {l.connections} connections each</span>
        </div>
        <div style={{ height: 8, background: "var(--surface-2)", borderRadius: 99, overflow: "hidden" }}><i style={{ display: "block", height: "100%", width: `${pct}%`, background: pct > 90 ? "var(--bad)" : "var(--gold-strong)" }} /></div>
        {l.paidUntil && <span className="muted xs">Paid until {new Date(l.paidUntil).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}</span>}
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {data.plans.filter((p) => p.onSale).map((p) => (
            <span key={p.id} className="row" style={{ gap: 6 }}>
              <button className={`btn sm ${p.id === l.plan ? "" : "primary"}`} onClick={() => buy(p, "monthly")}>{p.id === l.plan ? "Renew" : "Get"} {p.name} · {ngn(p.monthly)}/mo</button>
            </span>
          ))}
          {!data.plans.some((p) => p.onSale) && <span className="muted small">Bigger plans (more databases and storage) are coming soon.</span>}
        </div>
      </div>

      {secret && (
        <div className="banner" style={{ display: "grid", gap: 8 }}>
          <b>{secret.label}: copy the connection string now — the password won’t be shown again.</b>
          <code style={{ overflowWrap: "anywhere", padding: 8, background: "var(--surface-2)", borderRadius: 8, fontSize: 12 }}>{secret.url}</code>
          <div className="small">Host <code>{secret.host}</code> · Port <code>{secret.port}</code> · Database & user <code>{secret.name}</code> · SSL required</div>
          <div className="row" style={{ gap: 8 }}><button className="btn sm primary" onClick={() => copy(secret.url)}>Copy connection string</button><button className="btn sm ghost" onClick={() => setSecret(null)}>I’ve saved it</button></div>
        </div>
      )}

      {data.databases.map((d) => {
        const [lab, kind] = STATUS[d.status];
        return (
          <div key={d.id} className="card stack" style={{ gap: 6 }}>
            <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}><b>{d.label}</b><span className={`tag ${kind}`}>{lab}</span></div>
            <div className="small" style={{ overflowWrap: "anywhere" }}><code>postgres://{d.user}:••••••@{d.host}:{d.port}/{d.name}?sslmode=require</code></div>
            <div className="small muted">{mb(d.sizeBytes)} used{d.sizeCheckedAt ? ` (checked ${new Date(d.sizeCheckedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })})` : ""} · created {new Date(d.createdAt).toLocaleDateString("en-GB")}</div>
            {d.status !== "active" && <div className="small" style={{ color: "var(--bad)" }}>{d.status === "over_limit" ? "Over your plan's storage: new connections are refused. Delete data or upgrade — it reopens within 15 minutes." : "Over your plan's number of databases: upgrade or delete another database to reopen it. Your data is kept."}</div>}
            <div className="row" style={{ gap: 8 }}><button className="btn sm ghost" onClick={() => reset(d)}>New password</button><button className="btn sm ghost" onClick={() => remove(d)}>Delete</button></div>
          </div>
        );
      })}

      {data.available && data.databases.length < l.databases && (
        <form onSubmit={create} className="card row" style={{ gap: 8, flexWrap: "wrap" }}>
          <input className="input" required minLength={2} maxLength={30} pattern="[A-Za-z0-9 _-]+" placeholder="Name, e.g. Shop DB" value={label} onChange={(e) => setLabel(e.target.value)} style={{ flex: "1 1 220px" }} />
          <button className="btn primary" disabled={busy}>{busy ? "Creating…" : "Create database"}</button>
        </form>
      )}
      <p className="muted xs">Connect with any PostgreSQL client or library using <code>sslmode=require</code>. Backups are taken every night and kept 7 days; ask support to restore one.</p>
    </>
  );
}
