"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api, ngn, useApi } from "@/lib/api";
import { cart } from "@/lib/cart";
import { useToast } from "@/components/site";

type Monitor = { id: string; name: string | null; url: string; status: "pending" | "up" | "down" | "paused"; intervalS: number; keyword: string | null; paused: boolean;
  lastCheckedAt: string | null; lastCode: number | null; lastMs: number | null; lastError: string | null; downSince: string | null; uptimePct: number | null };
type Limits = { monitors: number; minInterval: number; statusPages: number; webhooks: boolean; keywords: boolean; historyDays: number };
type Data = { plan: { pro: boolean; paidUntil: string | null; hadPro: boolean; limits: Limits }; pro: { id: string; name: string; description: string; monthly: number; annual: number; onSale: boolean; limits: Limits } | null;
  alerts: { email: boolean; webhookUrl: string | null; securityReport?: boolean }; monitors: Monitor[] };
type History = { recent: { t: string; ms: number | null; ok: boolean }[]; days: { day: string; uptimePct: number | null }[]; incidents: { startedAt: string; endedAt: string | null; reason: string | null }[]; historyDays: number };
type Page = { id: string; slug: string; title: string; monitorIds: string[]; url: string };

const ago = (iso: string | null) => {
  if (!iso) return "not yet";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const LOOK = { up: ["Up", "ok"], down: ["Down", "bad"], pending: ["Checking…", "gold"], paused: ["Paused", ""] } as const;
const EVERY: Record<number, string> = { 60: "every minute", 120: "every 2 minutes", 300: "every 5 minutes" };
const host = (u: string) => u.replace(/^https?:\/\//, "").replace(/\/$/, "");
const date = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

function PlanCard({ d }: { d: Data }) {
  const toast = useToast();
  const p = d.pro;
  const buy = (cycle: "monthly" | "annual") => {
    if (!p) return;
    cart.add({ kind: "dev_plan", productId: p.id, cycle, price: cycle === "annual" ? p.annual : p.monthly, label: `${p.name} · ${cycle === "annual" ? "1 year" : "1 month"}` });
    toast("Added to cart");
  };
  if (d.plan.pro) return (
    <div className="card hl row between" style={{ gap: 12, flexWrap: "wrap", alignItems: "center" }}>
      <div><b>Monitoring Pro</b> <span className="tag ok">Active</span><div className="muted small">Paid until {date(d.plan.paidUntil!)} · up to {d.plan.limits.monitors} websites, checks every minute</div></div>
      {p && <div className="row" style={{ gap: 8 }}><button className="btn sm" onClick={() => buy("monthly")}>Renew 1 month · {ngn(p.monthly)}</button><button className="btn sm" onClick={() => buy("annual")}>Renew 1 year · {ngn(p.annual)}</button></div>}
    </div>
  );
  if (!p || (!p.onSale && !d.plan.hadPro)) return (
    <div className="card small muted">Free plan: up to {d.plan.limits.monitors} websites, checked every 5 minutes, with email alerts. <b>Monitoring Pro</b> (1-minute checks, webhooks, status pages) is coming soon.</div>
  );
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}><b>Free plan</b><span className="tag">{d.plan.limits.monitors} websites · every 5 min</span></div>
      <p className="soft small" style={{ margin: 0 }}><b>Monitoring Pro</b> — {p.description}</p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button className="btn primary" onClick={() => buy("monthly")}>Upgrade · {ngn(p.monthly)}/month</button>
        <button className="btn" onClick={() => buy("annual")}>{ngn(p.annual)}/year</button>
        <Link className="btn ghost" href="/cart">Go to cart</Link>
      </div>
    </div>
  );
}

function HistoryView({ m }: { m: Monitor }) {
  const { data } = useApi<History>(`/api/account/monitors/${m.id}/history`);
  if (!data) return <p className="muted small">Loading history…</p>;
  const max = Math.max(1, ...data.recent.map((r) => r.ms ?? 0));
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div>
        <div className="small soft" style={{ marginBottom: 4 }}>Response time, last 24 hours</div>
        {data.recent.length ? (
          <div style={{ display: "flex", alignItems: "flex-end", gap: 1, height: 60 }} role="img" aria-label="Response times over the last 24 hours">
            {data.recent.map((r) => <i key={r.t} title={`${new Date(r.t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}: ${r.ok ? `${r.ms} ms` : "down"}`}
              style={{ flex: 1, minWidth: 1, height: r.ok ? `${Math.max(4, ((r.ms ?? 0) / max) * 100)}%` : "100%", background: r.ok ? "var(--gold-strong)" : "var(--bad)", borderRadius: 1, opacity: r.ok ? 0.85 : 1 }} />)}
          </div>
        ) : <p className="muted small">No checks yet.</p>}
      </div>
      <div>
        <div className="small soft" style={{ marginBottom: 4 }}>Daily uptime, last {data.historyDays} days</div>
        <div style={{ display: "flex", gap: 2, flexWrap: "wrap" }}>
          {data.days.map((d) => <i key={d.day} title={`${d.day}: ${d.uptimePct}%`} style={{ width: 8, height: 22, borderRadius: 2, background: d.uptimePct === null ? "var(--border)" : d.uptimePct >= 99.5 ? "var(--ok)" : d.uptimePct >= 95 ? "var(--warn)" : "var(--bad)" }} />)}
          {!data.days.length && <span className="muted small">No data yet.</span>}
        </div>
      </div>
      <div>
        <div className="small soft" style={{ marginBottom: 4 }}>Incidents</div>
        {data.incidents.length ? <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{data.incidents.map((i) => (
          <li key={i.startedAt}>{new Date(i.startedAt).toLocaleString("en-GB")} — {i.endedAt ? `down for ${Math.max(1, Math.round((new Date(i.endedAt).getTime() - new Date(i.startedAt).getTime()) / 60000))} min` : "still down"}{i.reason ? ` · ${i.reason}` : ""}</li>))}</ul>
          : <p className="muted small" style={{ margin: 0 }}>No outages recorded. 🎉</p>}
      </div>
    </div>
  );
}

function MonitorCard({ m, limits, pro, reload }: { m: Monitor; limits: Limits; pro: boolean; reload: () => Promise<unknown> }) {
  const toast = useToast();
  const [open, setOpen] = useState<"" | "history" | "edit">("");
  const [f, setF] = useState({ name: m.name ?? "", intervalS: m.intervalS, keyword: m.keyword ?? "" });
  const [label, kind] = LOOK[m.status];
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api("PATCH", `/api/account/monitors/${m.id}`, { name: f.name || null, intervalS: f.intervalS, keyword: f.keyword || null }); toast("Saved"); setOpen(""); await reload(); }
    catch (x: any) { toast(x.message); }
  };
  const remove = async () => {
    if (!confirm(`Stop monitoring ${host(m.url)}?`)) return;
    try { await api("DELETE", `/api/account/monitors/${m.id}`); toast("Removed"); await reload(); } catch (x: any) { toast(x.message); }
  };
  return (
    <div className="card stack" style={{ gap: 8, opacity: m.paused ? 0.7 : 1 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <div style={{ minWidth: 0 }}>
          {m.name && <div style={{ fontWeight: 800 }}>{m.name}</div>}
          <a href={m.url} target="_blank" rel="noopener noreferrer nofollow" style={{ fontWeight: m.name ? 400 : 700, overflowWrap: "anywhere" }} className={m.name ? "small" : ""}>{host(m.url)}</a>
        </div>
        <span className={`tag ${kind}`}>{label}</span>
      </div>
      <div className="row small soft" style={{ gap: 16, flexWrap: "wrap" }}>
        <span>Checked {ago(m.lastCheckedAt)} · {EVERY[m.intervalS]}</span>
        {m.lastMs !== null && m.status === "up" && <span>Answered in {m.lastMs < 1000 ? `${m.lastMs} ms` : `${(m.lastMs / 1000).toFixed(1)} s`}</span>}
        {m.uptimePct !== null && <span>Uptime {m.uptimePct}%</span>}
        {m.keyword && <span>Must contain “{m.keyword}”</span>}
        {m.status === "down" && m.downSince && <span style={{ color: "var(--bad)" }}>Down since {ago(m.downSince)}</span>}
      </div>
      {m.paused && <div className="small muted">Paused: over the free plan’s limit. Upgrade to Monitoring Pro or remove another website to resume it.</div>}
      {m.lastError && m.status === "down" && <div className="small" style={{ color: "var(--bad)" }}>{m.lastError}</div>}
      <div className="row" style={{ gap: 8 }}>
        <button className="btn sm ghost" onClick={() => setOpen(open === "history" ? "" : "history")}>{open === "history" ? "Hide history" : "History"}</button>
        <button className="btn sm ghost" onClick={() => setOpen(open === "edit" ? "" : "edit")}>Settings</button>
        <button className="btn sm ghost" onClick={remove}>Remove</button>
      </div>
      {open === "history" && <HistoryView m={m} />}
      {open === "edit" && (
        <form onSubmit={save} className="stack" style={{ gap: 10, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
          <label className="field">Name<input className="input" value={f.name} maxLength={60} placeholder="e.g. Shop website" onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="field">Check
            <select className="input" value={f.intervalS} onChange={(e) => setF({ ...f, intervalS: Number(e.target.value) })}>
              {[60, 120, 300].map((s) => <option key={s} value={s} disabled={s < limits.minInterval}>{EVERY[s]}{s < limits.minInterval ? " (Pro)" : ""}</option>)}
            </select></label>
          <label className="field">Keyword {!pro && <span className="hint">(Pro)</span>}<input className="input" value={f.keyword} maxLength={100} disabled={!limits.keywords} placeholder="a word that must be on the page, e.g. Add to cart" onChange={(e) => setF({ ...f, keyword: e.target.value })} />
            <span className="hint">The site counts as down if this word is missing — catches error pages that still load.</span></label>
          <div className="row" style={{ gap: 8 }}><button className="btn primary sm">Save</button><button type="button" className="btn ghost sm" onClick={() => setOpen("")}>Cancel</button></div>
        </form>
      )}
    </div>
  );
}

function Alerts({ d, reload }: { d: Data; reload: () => Promise<unknown> }) {
  const toast = useToast();
  const [email, setEmail] = useState(d.alerts.email);
  const [hook, setHook] = useState(d.alerts.webhookUrl ?? "");
  const [report, setReport] = useState(d.alerts.securityReport ?? true);
  useEffect(() => { setEmail(d.alerts.email); setHook(d.alerts.webhookUrl ?? ""); setReport(d.alerts.securityReport ?? true); }, [d.alerts.email, d.alerts.webhookUrl, d.alerts.securityReport]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api("PUT", "/api/account/monitoring/alerts", { email, webhookUrl: hook.trim() || null, securityReport: report }); toast("Saved"); await reload(); } catch (x: any) { toast(x.message); }
  };
  const test = async () => {
    try { const r = await api<{ ok: boolean; status: number }>("POST", "/api/account/monitoring/alerts/test", {}); toast(r.ok ? "Test sent — check your channel" : `The webhook answered ${r.status}`); } catch (x: any) { toast(x.message); }
  };
  return (
    <form onSubmit={save} className="card stack" style={{ gap: 10 }}>
      <h2 style={{ fontSize: 18, margin: 0 }}>Alerts</h2>
      <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} /> Email me when a website goes down and when it’s back</label>
      <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={report} onChange={(e) => setReport(e.target.checked)} /> Monthly security report: on the 1st, last month’s uptime, outages, SSL certificate and security checks for each website (free)</label>
      <label className="field">Webhook {!d.plan.limits.webhooks && <span className="hint">(Pro)</span>}
        <input className="input" value={hook} disabled={!d.plan.limits.webhooks} placeholder="https://hooks.slack.com/… or your Discord / app webhook" onChange={(e) => setHook(e.target.value)} />
        <span className="hint">We POST JSON with <code>event</code>, <code>text</code> (Slack), <code>content</code> (Discord) and <code>monitor</code>.</span></label>
      <div className="row" style={{ gap: 8 }}><button className="btn primary sm">Save alerts</button>{d.alerts.webhookUrl && <button type="button" className="btn sm" onClick={test}>Send a test</button>}</div>
    </form>
  );
}

function StatusPages({ d }: { d: Data }) {
  const toast = useToast();
  const { data: pages, reload } = useApi<Page[]>("/api/account/status-pages");
  const [f, setF] = useState({ slug: "", title: "", ids: [] as string[] });
  const can = d.plan.limits.statusPages > 0;
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api("POST", "/api/account/status-pages", { slug: f.slug.trim().toLowerCase(), title: f.title.trim(), monitorIds: f.ids }); setF({ slug: "", title: "", ids: [] }); toast("Status page created"); await reload(); }
    catch (x: any) { toast(x.message); }
  };
  const remove = async (p: Page) => {
    if (!confirm(`Delete the status page ${p.title}?`)) return;
    try { await api("DELETE", `/api/account/status-pages/${p.id}`); await reload(); } catch (x: any) { toast(x.message); }
  };
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <h2 style={{ fontSize: 18, margin: 0 }}>Public status pages {!can && <span className="tag">Pro</span>}</h2>
      <p className="muted small" style={{ margin: 0 }}>A page your customers can check: are your services up, and how reliable they’ve been. Shows names, never your addresses.</p>
      {(pages ?? []).map((p) => (
        <div key={p.id} className="row between" style={{ gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 8 }}>
          <div><b>{p.title}</b><div className="small"><a href={`/status/${p.slug}`} target="_blank" rel="noopener noreferrer">royalmancloud.com/status/{p.slug}</a> · {p.monitorIds.length} website{p.monitorIds.length === 1 ? "" : "s"}</div></div>
          <button className="btn sm ghost" onClick={() => remove(p)}>Delete</button>
        </div>
      ))}
      {can && (pages?.length ?? 0) < d.plan.limits.statusPages && (
        <form onSubmit={create} className="stack" style={{ gap: 8, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <input className="input" required placeholder="Title, e.g. Acme services" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} style={{ flex: "1 1 200px" }} />
            <input className="input" required placeholder="address, e.g. acme" value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value })} style={{ flex: "1 1 160px" }} />
          </div>
          <div className="row small" style={{ gap: 12, flexWrap: "wrap" }}>
            {d.monitors.map((m) => <label key={m.id} className="row" style={{ gap: 6 }}><input type="checkbox" checked={f.ids.includes(m.id)} onChange={(e) => setF({ ...f, ids: e.target.checked ? [...f.ids, m.id] : f.ids.filter((x) => x !== m.id) })} />{m.name || host(m.url)}</label>)}
          </div>
          <div><button className="btn primary sm">Create status page</button></div>
        </form>
      )}
    </div>
  );
}

export default function Monitoring() {
  const { data, error, reload } = useApi<Data>("/api/account/monitors", 30000);
  const [f, setF] = useState({ url: "", name: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const toast = useToast();
  const list = data?.monitors ?? [];
  const active = list.filter((m) => !m.paused).length;
  const full = !!data && active >= data.plan.limits.monitors;

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try {
      await api("POST", "/api/account/monitors", { url: f.url.trim(), name: f.name.trim() || null, intervalS: data?.plan.limits.minInterval ?? 300 });
      setF({ url: "", name: "" }); toast("Added — first check within a minute"); await reload();
    } catch (x: any) { setErr(x.message); }
    finally { setBusy(false); }
  };

  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 30 }}>Website monitoring</h1>
        <p className="soft small">We check your websites and alert you the moment one stops answering, then again when it’s back. <Link href="/monitoring">How it works</Link></p>
      </div>
      {error && <div className="banner warn">{error}</div>}
      {data && <PlanCard d={data} />}

      <form onSubmit={add} className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <input className="input" required placeholder="mybusiness.com.ng" aria-label="Website address" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} disabled={full} style={{ flex: "2 1 220px", minWidth: 0 }} inputMode="url" autoComplete="url" />
        <input className="input" placeholder="Name (optional)" aria-label="Name" value={f.name} maxLength={60} onChange={(e) => setF({ ...f, name: e.target.value })} disabled={full} style={{ flex: "1 1 150px", minWidth: 0 }} />
        <button className="btn primary" disabled={busy || full}>{busy ? "Adding…" : "Monitor this site"}</button>
        {data && <span className="muted xs" style={{ flexBasis: "100%" }}>{active} of {data.plan.limits.monitors} websites{full ? " — remove one to add another" : ""}</span>}
        {err && <div className="err" role="alert" style={{ flexBasis: "100%" }}>{err}</div>}
      </form>

      {data && list.length === 0 && <p className="muted">No websites yet. Add your first one above — any website, hosted with us or anywhere else.</p>}
      <div className="stack" style={{ gap: 12 }}>
        {data && list.map((m) => <MonitorCard key={m.id + m.intervalS + (m.keyword ?? "")} m={m} limits={data.plan.limits} pro={data.plan.pro} reload={reload} />)}
      </div>
      {data && <Alerts d={data} reload={reload} />}
      {data && <StatusPages d={data} />}
    </>
  );
}
