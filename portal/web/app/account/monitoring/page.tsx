"use client";
import { useState } from "react";
import Link from "next/link";
import { api, useApi } from "@/lib/api";
import { useToast } from "@/components/site";

type Monitor = { id: string; url: string; status: "pending" | "up" | "down"; lastCheckedAt: string | null; lastCode: number | null; lastMs: number | null; lastError: string | null; downSince: string | null; uptimePct: number | null };

const ago = (iso: string | null) => {
  if (!iso) return "not yet";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const LOOK = { up: ["Up", "ok"], down: ["Down", "bad"], pending: ["Checking…", "gold"] } as const;

export default function Monitoring() {
  const { data, error, reload } = useApi<{ max: number; monitors: Monitor[] }>("/api/account/monitors", 30000);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const toast = useToast();
  const list = data?.monitors ?? [];
  const full = !!data && list.length >= data.max;

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try { await api("POST", "/api/account/monitors", { url: url.trim() }); setUrl(""); toast("Added — first check within a minute"); await reload(); }
    catch (x: any) { setErr(x.message); }
    finally { setBusy(false); }
  };
  const remove = async (m: Monitor) => {
    if (!confirm(`Stop monitoring ${m.url}?`)) return;
    try { await api("DELETE", `/api/account/monitors/${m.id}`); toast("Removed"); await reload(); } catch (x: any) { toast(x.message); }
  };

  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 30 }}>Website monitoring</h1>
        <p className="soft small">We check your websites every 5 minutes and email you if one stops answering, then again when it's back. Free for up to {data?.max ?? 5} websites. <Link href="/monitoring">How it works</Link></p>
      </div>
      {error && <div className="banner warn">{error}</div>}

      <form onSubmit={add} className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <input className="input" required placeholder="mybusiness.com.ng" aria-label="Website address" value={url} onChange={(e) => setUrl(e.target.value)} disabled={full} style={{ flex: "1 1 240px", minWidth: 0 }} inputMode="url" autoComplete="url" />
        <button className="btn primary" disabled={busy || full}>{busy ? "Adding…" : "Monitor this site"}</button>
        {full && <span className="muted xs" style={{ flexBasis: "100%" }}>You're monitoring {data!.max} websites, the most for now. Remove one to add another.</span>}
        {err && <div className="err" role="alert" style={{ flexBasis: "100%" }}>{err}</div>}
      </form>

      {data && list.length === 0 && <p className="muted">No websites yet. Add your first one above — any website, hosted with us or anywhere else.</p>}
      <div className="stack" style={{ gap: 12 }}>
        {list.map((m) => {
          const [label, kind] = LOOK[m.status];
          return (
            <div key={m.id} className="card stack" style={{ gap: 8 }}>
              <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
                <div style={{ minWidth: 0 }}>
                  <a href={m.url} target="_blank" rel="noopener noreferrer nofollow" style={{ fontWeight: 700, overflowWrap: "anywhere" }}>{m.url.replace(/^https?:\/\//, "").replace(/\/$/, "")}</a>
                </div>
                <span className={`tag ${kind}`}>{label}</span>
              </div>
              <div className="row small soft" style={{ gap: 16, flexWrap: "wrap" }}>
                <span>Checked {ago(m.lastCheckedAt)}</span>
                {m.lastMs !== null && m.status === "up" && <span>Answered in {m.lastMs < 1000 ? `${m.lastMs} ms` : `${(m.lastMs / 1000).toFixed(1)} s`}</span>}
                {m.uptimePct !== null && <span>Uptime {m.uptimePct}%</span>}
                {m.status === "down" && m.downSince && <span style={{ color: "var(--bad)" }}>Down since {ago(m.downSince)}</span>}
              </div>
              {m.lastError && m.status !== "up" && <div className="small" style={{ color: "var(--bad)" }}>{m.lastError}</div>}
              <div><button className="btn sm ghost" onClick={() => remove(m)}>Remove</button></div>
            </div>
          );
        })}
      </div>
    </>
  );
}
