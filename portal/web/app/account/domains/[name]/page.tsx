"use client";
import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, date, daysUntil, ngn, useApi } from "@/lib/api";
import { cart } from "@/lib/cart";
import { Status, useToast } from "@/components/site";

export default function Domain({ params }: { params: Promise<{ name: string }> }) {
  const { name } = use(params);
  const { data: d, error, reload } = useApi<any>(`/api/account/domains/${name}`);
  const [ns, setNs] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();
  const router = useRouter();
  useEffect(() => { if (d) setNs(d.nameservers?.length ? [...d.nameservers, "", ""].slice(0, Math.max(2, d.nameservers.length)) : ["", ""]); }, [d]);
  if (error) return <div className="banner warn">{error}</div>;
  if (!d) return <p className="muted">Loading…</p>;
  const manageable = d.status === "active" || d.status === "renewal_due";
  const run = async (key: string, fn: () => Promise<any>, ok: string) => {
    setBusy(key); setErr(null);
    try { await fn(); toast(ok); reload(); } catch (x: any) { setErr(x.message); }
    setBusy(null);
  };
  const left = daysUntil(d.expires_at);

  return (
    <>
      <div className="row between"><h1 style={{ fontSize: 30 }}>{d.name}</h1><Status s={d.status} /></div>
      {d.status === "registration_pending" && <div className="banner">Payment received. We're waiting for the registrar to confirm the registration — this page updates when it does.</div>}
      {d.status === "failed" && <div className="banner warn">Registration failed. Our team has been notified and a refund has been requested. Check Support for updates.</div>}
      {err && <div className="err" role="alert">{err}</div>}
      <div className="grid g3">
        <div className="card stack">
          <h3>Registration</h3>
          <div className="small soft">Registered: {date(d.registered_at)}</div>
          <div className="small soft">Expires: <b>{date(d.expires_at)}</b>{left !== null && left <= 60 && <span style={{ color: "var(--warn)" }}> ({left > 0 ? `${left} days` : "expired"})</span>}</div>
          {d.retail_renew && <div className="small soft">Renewal: <span className="price">{ngn(d.retail_renew)}</span>/year</div>}
          {["active", "renewal_due", "expired"].includes(d.status) && <button className="btn primary sm" onClick={() => { cart.add({ kind: "domain_renew", domain: d.name, years: 1, label: `Renew ${d.name}` }); router.push("/cart"); }}>Renew</button>}
        </div>
        <div className="card stack" style={{ gridColumn: "span 2" }}>
          <h3>Nameservers</h3>
          <p className="muted xs">Point your domain to your host. At least two. Changes can take up to 24 hours to spread.</p>
          {ns.map((v, i) => <input key={i} className="input mono" value={v} disabled={!manageable} onChange={(e) => { const n = [...ns]; n[i] = e.target.value; setNs(n); }} placeholder={`ns${i + 1}.example.com`} aria-label={`Nameserver ${i + 1}`} />)}
          <div className="row">
            {ns.length < 4 && <button className="btn sm" disabled={!manageable} onClick={() => setNs([...ns, ""])}>+ Add</button>}
            <button className="btn sm primary" disabled={!manageable || busy === "ns"} onClick={() => run("ns", () => api("PUT", `/api/account/domains/${d.name}/nameservers`, { nameservers: ns.filter(Boolean) }), "Nameservers updated at the registrar")}>Save nameservers</button>
          </div>
        </div>
      </div>
      <div className="card stack">
        <h3>Transfer lock & transfer out</h3>
        <p className="soft small">Keep the lock on to stop anyone transferring your domain away. To move it to another registrar, unlock it and request the transfer code — we email it to your account address.</p>
        <div className="row">
          <button className="btn sm" disabled={!manageable || busy === "lock"} onClick={() => run("lock", () => api("POST", `/api/account/domains/${d.name}/lock`, { locked: !d.locked }), d.locked ? "Domain unlocked" : "Domain locked")}>{d.locked ? "Unlock domain" : "Lock domain"}</button>
          <button className="btn sm" disabled={!manageable || d.locked || busy === "code"} onClick={() => run("code", () => api("POST", `/api/account/domains/${d.name}/auth-code`, {}), "Transfer code sent to your email")}>Email me the transfer code</button>
        </div>
      </div>
    </>
  );
}
