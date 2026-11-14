"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { Site } from "@/lib/sites";

// "Your own domain" in the Site Builder editor (Website Pro). One DNS record at the customer's registrar, then we
// check with Cloudflare until the secure address is live (also checked in the background every 10 minutes).
export function SiteDomain({ site, onChange }: { site: Site; onChange: (s: Site) => void }) {
  const [host, setHost] = useState(site.domain?.host ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const d = site.domain;
  const run = async (fn: () => Promise<Site>) => { setBusy(true); setErr(""); try { onChange(await fn()); } catch (x: any) { setErr(x.message); } finally { setBusy(false); } };

  if (!site.domainsAvailable) return <p className="small soft" style={{ margin: 0 }}>Using your own domain (e.g. www.yourbusiness.com.ng) is coming very soon for Website Pro.</p>;
  if (site.plan !== "pro") return <p className="small soft" style={{ margin: 0 }}>Use your own domain, e.g. <b>www.yourbusiness.com.ng</b>, with Website Pro. No domain yet? <a href="/domains">Find one</a>.</p>;
  const sub = d?.host.split(".")[0] ?? "www";
  return (
    <div className="stack" style={{ gap: 12 }}>
      {!d && (
        <form onSubmit={(e) => { e.preventDefault(); run(() => api<Site>("PUT", `/api/account/sites/${site.id}/domain`, { domain: host })); }} className="stack" style={{ gap: 8 }}>
          <label className="field">Your domain<input className="input" value={host} onChange={(e) => setHost(e.target.value)} placeholder="www.yourbusiness.com.ng" inputMode="url" autoComplete="off" /></label>
          <span className="xs muted">Use the www. version (www.yourbusiness.com.ng): it works with every domain company.</span>
          <div><button className="btn sm primary" disabled={busy || host.trim().length < 4}>{busy ? "Connecting…" : "Connect domain"}</button></div>
        </form>
      )}
      {d && (
        <>
          <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
            <b style={{ overflowWrap: "anywhere" }}>{d.host}</b>
            <span className={`tag ${d.status === "active" ? "ok" : d.status === "failed" ? "bad" : "gold"}`}>{d.status === "active" ? "Live" : d.status === "failed" ? "Problem" : "Waiting for your DNS record"}</span>
          </div>
          {d.status === "active" && <p className="small" style={{ margin: 0 }}>Your website opens at <a href={`https://${d.host}`} target="_blank" rel="noopener noreferrer">https://{d.host}</a>. Your {site.url.replace("https://", "")} address forwards there.</p>}
          {d.status !== "active" && (
            <div className="stack" style={{ gap: 8 }}>
              <p className="small" style={{ margin: 0 }}>At the company where you bought <b>{d.host.split(".").slice(1).join(".")}</b> (DNS settings), add <b>one record</b>:</p>
              <div className="card small" style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "6px 12px", padding: 12, overflowWrap: "anywhere" }}>
                <span className="muted">Type</span><b>CNAME</b>
                <span className="muted">Name / Host</span><b>{sub}</b>
                <span className="muted">Value / Points to</span><b>{d.target}</b>
                <span className="muted">TTL</span><span>Automatic (or 1 hour)</span>
              </div>
              <p className="xs muted" style={{ margin: 0 }}>It usually works within 15 minutes, sometimes a few hours. We check by ourselves and email you when it's live. Domain bought from us? <a href="/contact?topic=support">Ask us</a> and we'll add the record for you.</p>
              {d.error && <p className="xs" style={{ margin: 0, color: "var(--warn)" }}>Last check: {d.error}</p>}
            </div>
          )}
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            {d.status !== "active" && <button type="button" className="btn sm" disabled={busy} onClick={() => run(() => api<Site>("POST", `/api/account/sites/${site.id}/domain/check`))}>{busy ? "Checking…" : "Check now"}</button>}
            <button type="button" className="btn sm ghost" disabled={busy} onClick={() => { if (confirm(`Disconnect ${d.host}?`)) run(() => api<Site>("DELETE", `/api/account/sites/${site.id}/domain`)); }}>Disconnect</button>
          </div>
        </>
      )}
      {err && <div className="err" role="alert">{err}</div>}
    </div>
  );
}
