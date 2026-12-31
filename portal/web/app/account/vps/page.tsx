"use client";
import { useState } from "react";
import Link from "next/link";
import { api, date, daysUntil, ngn, useApi } from "@/lib/api";
import { cart } from "@/lib/cart";
import { useToast } from "@/components/site";

type Server = { id: string; name: string; plan: string; spec: string; os: string; location: string; ip: string | null; status: string; paidUntil: string | null; price: number; hasPassword: boolean; sshKey: boolean; manual?: boolean; user?: string; autoRenew?: boolean };
type Data = { servers: Server[]; onSale: boolean };

const STATUS: Record<string, [string, string]> = {
  queued: ["Setting up…", "gold"], setup: ["Our team is setting it up (within 24 hours on weekdays, 48 at weekends)", "gold"], provisioning: ["Setting up…", "gold"], running: ["Running", "ok"], stopped: ["Powered off", ""],
  suspended: ["Switched off — renew", "bad"], failed: ["Setup problem — we're on it", "bad"],
};

export default function Servers() {
  const { data, error, reload } = useApi<Data>("/api/account/vps", 15000);
  const toast = useToast();
  const [shown, setShown] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  if (error && !data) return <div className="banner warn">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;

  const copy = async (s: string) => { try { await navigator.clipboard.writeText(s); toast("Copied"); } catch { toast("Select and copy it"); } };
  const reveal = async (s: Server) => { try { const r = await api<{ password: string }>("POST", `/api/account/vps/${s.id}/password`); setShown({ ...shown, [s.id]: r.password }); } catch (x: any) { toast(x.message); } };
  const forget = async (s: Server) => {
    if (!confirm("Remove our saved copy of the root password? Do this only after you have changed it on the server or saved it somewhere safe.")) return;
    try { await api("DELETE", `/api/account/vps/${s.id}/password`); const n = { ...shown }; delete n[s.id]; setShown(n); await reload(); } catch (x: any) { toast(x.message); }
  };
  const act = async (s: Server, op: "reboot" | "poweroff" | "poweron") => {
    if (op === "poweroff" && !confirm(`Power off ${s.name}? Websites and apps on it stop until you power it on. (You are still billed while it's off.)`)) return;
    setBusy(s.id + op);
    try { await api("POST", `/api/account/vps/${s.id}/${op}`); toast(op === "reboot" ? "Restarting — back in about a minute" : op === "poweroff" ? "Powered off" : "Powering on"); await reload(); }
    catch (x: any) { toast(x.message); } finally { setBusy(""); }
  };
  const auto = async (s: Server, on: boolean) => {
    try { await api("PUT", `/api/account/vps/${s.id}/auto-renew`, { on }); toast(on ? "Automatic renewal on — paid from your wallet each month" : "Automatic renewal off"); await reload(); }
    catch (x: any) { toast(x.message); }
  };
  const renew = (s: Server, months = 1) => { cart.add({ kind: "vps", renewOf: s.id, months, price: s.price * months, label: `Renew ${s.plan} · ${s.name} · ${months} month${months > 1 ? "s" : ""}` }); toast("Added to cart"); };

  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 30 }}>Servers (VPS)</h1>
        <p className="soft small">Your Linux cloud servers. Log in with <code>ssh root@IP</code> (or the user shown below).</p>
      </div>
      {!data.servers.length && (
        <div className="card">You have no servers yet. {data.onSale ? <Link href="/vps">Order a Cloud VPS</Link> : "Cloud VPS is coming back soon."}</div>
      )}
      {data.servers.map((s) => {
        const [label, tone] = STATUS[s.status] ?? [s.status, ""];
        const left = daysUntil(s.paidUntil);
        const ready = s.status === "running" || s.status === "stopped";
        return (
          <div key={s.id} className="card stack" style={{ gap: 10 }}>
            <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
              <div><b style={{ fontSize: 18 }}>{s.name}</b> <span className={`tag ${tone}`}>{label}</span><div className="muted small">{s.plan} · {s.spec} · {s.os} · {s.location}</div></div>
              <div style={{ textAlign: "right" }}><div className="small">Paid until <b>{date(s.paidUntil)}</b></div>{left !== null && left <= 5 && <div className="xs" style={{ color: "var(--bad)" }}>{left <= 0 ? "Payment overdue" : `${left} day${left === 1 ? "" : "s"} left`}</div>}</div>
            </div>
            {s.ip && (
              <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <span className="small">IP address</span> <code>{s.ip}</code> <button className="btn sm ghost" onClick={() => copy(s.ip!)}>Copy</button>
                <span className="small" style={{ marginLeft: 12 }}>User</span> <code>{s.user ?? "root"}</code>
              </div>
            )}
            {ready && s.hasPassword && (
              <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <span className="small">{(s.user ?? "root") === "root" ? "Root password" : "Password"}</span>
                {shown[s.id] ? <><code style={{ overflowWrap: "anywhere" }}>{shown[s.id]}</code><button className="btn sm ghost" onClick={() => copy(shown[s.id])}>Copy</button></> : <button className="btn sm ghost" onClick={() => reveal(s)}>Show password</button>}
                <button className="btn sm ghost" onClick={() => forget(s)} title="After you change it on the server">Remove saved copy</button>
              </div>
            )}
            {ready && !s.hasPassword && <p className="muted xs" style={{ margin: 0 }}>{s.sshKey ? "Log in with your SSH key." : "Password removed from your account — use the one you set on the server."}</p>}
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              {s.status === "running" && !s.manual && <><button className="btn sm" disabled={!!busy} onClick={() => act(s, "reboot")}>Restart</button><button className="btn sm ghost" disabled={!!busy} onClick={() => act(s, "poweroff")}>Power off</button></>}
              {s.status === "stopped" && !s.manual && <button className="btn sm primary" disabled={!!busy} onClick={() => act(s, "poweron")}>Power on</button>}
              {s.status !== "failed" && <><button className="btn sm primary" onClick={() => renew(s)}>Renew 1 month · {ngn(s.price)}</button><button className="btn sm ghost" onClick={() => renew(s, 3)}>3 months · {ngn(s.price * 3)}</button></>}
            </div>
            {s.status !== "failed" && (
              <label className="row small" style={{ gap: 8, alignItems: "center", cursor: "pointer" }}>
                <input type="checkbox" checked={!!s.autoRenew} onChange={(e) => auto(s, e.target.checked)} />
                <span>Renew automatically from my <Link href="/account/wallet">wallet</Link> each month{s.autoRenew ? " — keep enough in your wallet before the renewal date" : ""}</span>
              </label>
            )}
            {s.manual && s.status === "running" && <p className="muted xs" style={{ margin: 0 }}>To restart, run <code>sudo reboot</code> on the server, or <Link href="/account/tickets">open a support ticket</Link> and we'll do it.</p>}
            {s.status === "suspended" && <div className="banner warn">This server was switched off because it wasn't renewed. Your files are still there — renew and it comes back on {s.manual ? "within a few hours" : "within a minute"}. Unpaid servers are deleted 14 days after switching off.</div>}
            {s.status === "failed" && <div className="banner warn">We couldn't finish setting up this server. Our team has been alerted and will fix it or refund you — <Link href="/account/tickets">contact support</Link> if you need it sooner.</div>}
          </div>
        );
      })}
    </>
  );
}
