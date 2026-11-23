"use client";
import { useState } from "react";
import Link from "next/link";
import { api, ngn, useApi } from "@/lib/api";
import { cart } from "@/lib/cart";
import { useToast } from "@/components/site";

type Limits = { jobs: number; minGapMinutes: number; inboxes: number; historyDays: number; retries: number };
type Job = { id: string; name: string; url: string; method: string; schedule: string; scheduleText: string; paused: boolean; body: string | null; headerNames: string[];
  nextRunAt: string | null; lastRunAt: string | null; lastStatus: number | null; lastOk: boolean | null; fails: number };
type Inbox = { id: string; name: string; url: string; forwardUrl: string | null; createdAt: string };
type Data = { plan: { pro: boolean; paidUntil: string | null; hadPro: boolean; limits: Limits }; pro: { id: string; name: string; description: string; monthly: number; annual: number; onSale: boolean } | null; jobs: Job[]; inboxes: Inbox[] };
type Run = { at: string; ms: number | null; status: number | null; ok: boolean; attempts: number; error: string | null; response: string | null };
type Event = { id: string; at: string; method: string; query: string | null; headers: Record<string, string>; size: number; body: string; forward: { state: string; attempts: number; status: number | null; error: string | null } };

const PRESETS: [string, string][] = [["* * * * *", "Every minute"], ["*/5 * * * *", "Every 5 minutes"], ["*/15 * * * *", "Every 15 minutes"], ["0 * * * *", "Every hour"], ["0 */6 * * *", "Every 6 hours"], ["0 2 * * *", "Every day at 02:00"], ["0 9 * * 1-5", "Weekdays at 09:00"], ["custom", "Custom (cron expression)…"]];
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
const blank = { name: "", url: "", method: "GET", preset: "0 * * * *", custom: "", headers: "", body: "" };

function JobForm({ start, onSave, onCancel, limits }: { start?: Job; onSave: (b: any) => Promise<void>; onCancel: () => void; limits: Limits }) {
  const isPreset = (s: string) => PRESETS.some(([v]) => v === s);
  const [f, setF] = useState(start ? { name: start.name, url: start.url, method: start.method, preset: isPreset(start.schedule) ? start.schedule : "custom", custom: isPreset(start.schedule) ? "" : start.schedule, headers: "", body: start.body ?? "" } : blank);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      await onSave({ name: f.name.trim(), url: f.url.trim(), method: f.method, schedule: f.preset === "custom" ? f.custom.trim() : f.preset,
        ...(f.headers.trim() || !start ? { headers: f.headers } : {}), body: f.body || null });
    } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="card stack" style={{ gap: 10 }}>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <input className="input" required maxLength={60} placeholder="Name, e.g. Nightly backup" value={f.name} onChange={set("name")} style={{ flex: "1 1 180px" }} />
        <select className="input" value={f.method} onChange={set("method")} style={{ width: 110 }}>{["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].map((m) => <option key={m}>{m}</option>)}</select>
        <input className="input" required placeholder="https://yourapp.com/cron/task" value={f.url} onChange={set("url")} style={{ flex: "3 1 260px" }} inputMode="url" />
      </div>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <select className="input" value={f.preset} onChange={set("preset")} style={{ flex: "1 1 220px" }}>
          {PRESETS.map(([v, l]) => <option key={v} value={v} disabled={v === "* * * * *" ? limits.minGapMinutes > 1 : v.startsWith("*/") ? Number(v.slice(2).split(" ")[0]) < limits.minGapMinutes : false}>{l}{(v === "* * * * *" || v.startsWith("*/")) && limits.minGapMinutes > 1 ? " (Pro)" : ""}</option>)}
        </select>
        {f.preset === "custom" && <input className="input" required placeholder="minute hour day month weekday, e.g. 30 8 * * 1" value={f.custom} onChange={set("custom")} style={{ flex: "1 1 220px", fontFamily: "monospace" }} />}
      </div>
      <span className="hint">Times are Nigeria time (WAT).</span>
      <details><summary className="small" style={{ cursor: "pointer" }}>Headers and body (optional)</summary>
        <div className="stack" style={{ gap: 8, marginTop: 8 }}>
          <label className="field">Headers <span className="hint">one per line, e.g. Authorization: Bearer … — stored encrypted{start?.headerNames.length ? `; now set: ${start.headerNames.join(", ")} (leave empty to keep)` : ""}</span>
            <textarea className="input" style={{ minHeight: 60, fontFamily: "monospace", fontSize: 12 }} value={f.headers} onChange={set("headers")} /></label>
          <label className="field">Body <span className="hint">sent with POST/PUT/PATCH</span>
            <textarea className="input" style={{ minHeight: 60, fontFamily: "monospace", fontSize: 12 }} value={f.body} onChange={set("body")} /></label>
        </div>
      </details>
      <div className="row" style={{ gap: 8 }}><button className="btn primary sm" disabled={busy}>{busy ? "Saving…" : start ? "Save" : "Add job"}</button><button type="button" className="btn ghost sm" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}

function Runs({ job }: { job: Job }) {
  const { data } = useApi<Run[]>(`/api/account/cron/jobs/${job.id}/runs`, 20000);
  if (!data) return <p className="muted small">Loading…</p>;
  if (!data.length) return <p className="muted small">No runs yet.</p>;
  return (
    <table className="t small"><thead><tr><th>When</th><th>Result</th><th>Time</th><th>Answer</th></tr></thead>
      <tbody>{data.map((r) => (
        <tr key={r.at}><td>{when(r.at)}</td><td style={{ color: r.ok ? "var(--ok)" : "var(--bad)" }}>{r.ok ? "OK" : "Failed"}{r.status ? ` · ${r.status}` : ""}{r.attempts > 1 ? ` · ${r.attempts} tries` : ""}</td>
          <td>{r.ms !== null ? `${r.ms} ms` : "—"}</td><td style={{ maxWidth: 320, overflowWrap: "anywhere" }}>{r.error ?? (r.response || "").slice(0, 160)}</td></tr>))}</tbody>
    </table>
  );
}

function Events({ inbox }: { inbox: Inbox }) {
  const toast = useToast();
  const { data, reload } = useApi<Event[]>(`/api/account/cron/inboxes/${inbox.id}/events`, 15000);
  const replay = async (e: Event) => { try { await api("POST", `/api/account/cron/events/${e.id}/replay`); toast("Sending again"); await reload(); } catch (x: any) { toast(x.message); } };
  if (!data) return <p className="muted small">Loading…</p>;
  if (!data.length) return <p className="muted small">Nothing received yet. Send a test: <code>curl -X POST {inbox.url} -d hello</code></p>;
  return (
    <div className="stack" style={{ gap: 8 }}>
      {data.map((e) => (
        <details key={e.id} className="card" style={{ padding: 10 }}>
          <summary style={{ cursor: "pointer" }} className="small"><b>{e.method}</b> · {when(e.at)} · {e.size} bytes{inbox.forwardUrl ? ` · forward: ${e.forward.state}${e.forward.status ? ` (${e.forward.status})` : ""}` : ""}</summary>
          {e.query && <div className="small">Query: <code>{e.query}</code></div>}
          <pre style={{ whiteSpace: "pre-wrap", fontSize: 11, maxHeight: 220, overflow: "auto" }}>{Object.entries(e.headers).map(([k, v]) => `${k}: ${v}`).join("\n")}</pre>
          <pre style={{ whiteSpace: "pre-wrap", fontSize: 12, maxHeight: 300, overflow: "auto", background: "var(--surface-2)", padding: 8, borderRadius: 8 }}>{e.body || "(empty body)"}</pre>
          {inbox.forwardUrl && <button className="btn sm" onClick={() => replay(e)}>Send to {new URL(inbox.forwardUrl).host} again</button>}
        </details>
      ))}
    </div>
  );
}

export default function Cron() {
  const { data, error, reload } = useApi<Data>("/api/account/cron", 30000);
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [inb, setInb] = useState({ name: "", forwardUrl: "" });
  if (error && !data) return <div className="banner warn">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  const l = data.plan.limits, p = data.pro;
  const active = data.jobs.filter((j) => !j.paused).length;
  const buy = (cycle: "monthly" | "annual") => { if (!p) return; cart.add({ kind: "dev_plan", productId: p.id, cycle, price: cycle === "annual" ? p.annual : p.monthly, label: `${p.name} · ${cycle === "annual" ? "1 year" : "1 month"}` }); toast("Added to cart"); };
  const save = (id?: string) => async (b: any) => {
    try { await api(id ? "PUT" : "POST", id ? `/api/account/cron/jobs/${id}` : "/api/account/cron/jobs", b); toast("Saved"); setAdding(false); setEditing(null); await reload(); }
    catch (x: any) { toast(x.message); }
  };
  const act = async (fn: () => Promise<unknown>, msg: string) => { try { await fn(); toast(msg); await reload(); } catch (x: any) { toast(x.message); } };
  const addInbox = async (e: React.FormEvent) => { e.preventDefault(); await act(() => api("POST", "/api/account/cron/inboxes", { name: inb.name.trim(), forwardUrl: inb.forwardUrl.trim() || null }), "Inbox created"); setInb({ name: "", forwardUrl: "" }); };
  const copy = async (s: string) => { try { await navigator.clipboard.writeText(s); toast("Copied"); } catch { toast("Select and copy the address"); } };

  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 30 }}>Cron jobs & webhooks</h1>
        <p className="soft small">We call your URLs on a schedule, and catch webhooks for you — stored, inspectable and forwarded. <Link href="/developers">Developer tools</Link></p>
      </div>

      {data.plan.pro ? (
        <div className="card hl small"><b>Cron & Webhooks Pro</b> <span className="tag ok">Active</span> — paid until {new Date(data.plan.paidUntil!).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.
          {p && <> <button className="btn sm" onClick={() => buy("monthly")}>Renew 1 month · {ngn(p.monthly)}</button></>}</div>
      ) : p && (p.onSale || data.plan.hadPro) ? (
        <div className="card stack" style={{ gap: 8 }}>
          <div className="small"><b>Free plan:</b> {l.jobs} jobs, at most hourly, 1 webhook inbox, {l.historyDays} days of history.</div>
          <div className="small soft"><b>{p.name}</b> — {p.description}</div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}><button className="btn primary" onClick={() => buy("monthly")}>Upgrade · {ngn(p.monthly)}/month</button><button className="btn" onClick={() => buy("annual")}>{ngn(p.annual)}/year</button><Link className="btn ghost" href="/cart">Go to cart</Link></div>
        </div>
      ) : <div className="card small muted">Free plan: {l.jobs} jobs at most hourly and 1 webhook inbox. Cron & Webhooks Pro (every minute, retries, 10 inboxes) is coming soon.</div>}

      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <h2 style={{ fontSize: 20, margin: 0 }}>Scheduled jobs <span className="muted small">{active} of {l.jobs}</span></h2>
        {!adding && active < l.jobs && <button className="btn primary sm" onClick={() => setAdding(true)}>Add a job</button>}
      </div>
      {adding && <JobForm onSave={save()} onCancel={() => setAdding(false)} limits={l} />}
      {!data.jobs.length && !adding && <p className="muted small">No jobs yet. Add one to call a URL on a schedule — e.g. send reminders every morning or clean up old records every night.</p>}
      <div className="stack" style={{ gap: 10 }}>
        {data.jobs.map((j) => editing === j.id ? <JobForm key={j.id} start={j} onSave={save(j.id)} onCancel={() => setEditing(null)} limits={l} /> : (
          <div key={j.id} className="card stack" style={{ gap: 6, opacity: j.paused ? 0.7 : 1 }}>
            <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
              <div><b>{j.name}</b> <span className="muted small">· {j.scheduleText}</span><div className="small" style={{ overflowWrap: "anywhere" }}><code>{j.method}</code> {j.url}</div></div>
              <span className={`tag ${j.paused ? "" : j.lastOk === false ? "bad" : j.lastOk ? "ok" : "gold"}`}>{j.paused ? "Paused" : j.lastOk === false ? `Failing${j.fails > 1 ? ` ×${j.fails}` : ""}` : j.lastOk ? "OK" : "Waiting"}</span>
            </div>
            <div className="small soft">Last run {when(j.lastRunAt)}{j.lastStatus ? ` (${j.lastStatus})` : ""} · next {j.paused ? "—" : when(j.nextRunAt)}</div>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <button className="btn sm ghost" onClick={() => setOpen(open === j.id ? null : j.id)}>{open === j.id ? "Hide runs" : "Runs"}</button>
              {!j.paused && <button className="btn sm ghost" onClick={() => act(() => api("POST", `/api/account/cron/jobs/${j.id}/run`), "Running within 20 seconds")}>Run now</button>}
              <button className="btn sm ghost" onClick={() => setEditing(j.id)}>Edit</button>
              <button className="btn sm ghost" onClick={() => act(() => api("PUT", `/api/account/cron/jobs/${j.id}`, { name: j.name, url: j.url, method: j.method, schedule: j.schedule, body: j.body, paused: !j.paused }), j.paused ? "Resumed" : "Paused")}>{j.paused ? "Resume" : "Pause"}</button>
              <button className="btn sm ghost" onClick={() => confirm(`Delete "${j.name}"?`) && act(() => api("DELETE", `/api/account/cron/jobs/${j.id}`), "Deleted")}>Delete</button>
            </div>
            {open === j.id && <Runs job={j} />}
          </div>
        ))}
      </div>

      <h2 style={{ fontSize: 20, margin: "8px 0 0" }}>Webhook inboxes <span className="muted small">{data.inboxes.length} of {l.inboxes}</span></h2>
      <p className="muted small" style={{ margin: 0 }}>Give an inbox address to Korapay, Paystack, GitHub or any service. We store every request so you can see exactly what arrived, and can forward it to your server — retrying for hours if it’s down.</p>
      {data.inboxes.map((i) => (
        <div key={i.id} className="card stack" style={{ gap: 6 }}>
          <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}><b>{i.name}</b><span className="small muted">{i.forwardUrl ? `forwards to ${new URL(i.forwardUrl).host}` : "stores only"}</span></div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}><code className="small" style={{ overflowWrap: "anywhere" }}>{i.url}</code><button className="btn sm" onClick={() => copy(i.url)}>Copy</button></div>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn sm ghost" onClick={() => setOpen(open === i.id ? null : i.id)}>{open === i.id ? "Hide requests" : "Requests"}</button>
            <button className="btn sm ghost" onClick={() => { const f = prompt("Forward every request to (https://…, empty to stop forwarding):", i.forwardUrl ?? ""); if (f !== null) act(() => api("PUT", `/api/account/cron/inboxes/${i.id}`, { name: i.name, forwardUrl: f.trim() || null }), "Saved"); }}>Forwarding</button>
            <button className="btn sm ghost" onClick={() => confirm(`Delete the inbox "${i.name}"? Its address stops working.`) && act(() => api("DELETE", `/api/account/cron/inboxes/${i.id}`), "Deleted")}>Delete</button>
          </div>
          {open === i.id && <Events inbox={i} />}
        </div>
      ))}
      {data.inboxes.length < l.inboxes && (
        <form onSubmit={addInbox} className="card row" style={{ gap: 8, flexWrap: "wrap" }}>
          <input className="input" required maxLength={60} placeholder="Name, e.g. Korapay" value={inb.name} onChange={(e) => setInb({ ...inb, name: e.target.value })} style={{ flex: "1 1 160px" }} />
          <input className="input" placeholder="Forward to (optional) https://yourapp.com/webhooks" value={inb.forwardUrl} onChange={(e) => setInb({ ...inb, forwardUrl: e.target.value })} style={{ flex: "2 1 260px" }} />
          <button className="btn primary">Create inbox</button>
        </form>
      )}
    </>
  );
}
