"use client";
import { useEffect, useMemo, useState } from "react";
import { api, ngn, useApi } from "@/lib/api";
import { cart } from "@/lib/cart";
import { useToast } from "@/components/site";

type Site = { id: string; domain: string; name: string | null; group: string | null; hosted: boolean; provider: string; verified: boolean; verifyToken: string | null; interval: number;
  status: "unknown" | "online" | "offline" | "degraded"; health: number | null; responseMs: number | null; lastScan: string | null; lastCheck: string | null; openIssues: number; critical: number;
  approvals: number; deploy: string | null; cdn: boolean | null; uptime: number | null; paused: boolean };
type Plan = { current: "free" | "basic" | "pro"; name: string; paidUntil: string | null; limits: { sites: number; minInterval: number; autoRepairs: boolean; whatsapp: boolean; scansPerDay: number }; externalUsed: number; unlimited?: boolean;
  products: { id: string; name: string; description: string; monthly: number; annual: number; onSale: boolean; limits: any }[] };
type Overview = { total: number; online: number; offline: number; critical: number; attention: number; issuesToday: number; autoRepaired: number; pendingApprovals: number; uptime: number | null; avgResponseMs: number | null };
type Issue = { id: string; code: string; severity: "critical" | "high" | "medium" | "low"; title: string; description: string; cause: string | null; evidence: any; advice: string | null;
  status: "open" | "resolved" | "ignored"; locked?: boolean; explanation: string | null; firstSeen: string; repair: { code: string; title: string; plan: string; risk: string } | null };
type Repair = { id: string; code: string; title: string; status: string; stage: string | null; steps: { at: string; stage: string; text: string; ok: boolean }[]; plan: string; backup: boolean; verified: boolean | null; error: string | null; createdAt: string; issueId: string | null };
type Detail = { locked: boolean; site: { id: string; domain: string; health: number | null; status: string; hosted: boolean; verified: boolean }; issues: Issue[]; repairs: Repair[]; scans: { id: string; kind: string; status: string; health: number | null; at: string }[] };

const SEV = { critical: ["Critical", "bad"], high: ["High", "bad"], medium: ["Medium", "gold"], low: ["Low", ""] } as const;
const STATUS = { online: ["Online", "ok"], degraded: ["Needs attention", "gold"], offline: ["Offline", "bad"], unknown: ["Checking…", ""] } as const;
const INTERVAL: Record<number, string> = { 5: "Every 5 minutes", 15: "Every 15 minutes", 30: "Every 30 minutes", 60: "Every hour", 1440: "Daily" };
const STAGES = ["diagnosing", "generating solution", "preparing backup", "deploying", "verifying", "completed"];
const when = (d: string | null) => (d ? new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
const scoreColor = (h: number | null) => (h == null ? "var(--muted)" : h >= 85 ? "var(--ok)" : h >= 60 ? "var(--warn)" : "#e5484d");

// AI Website Doctor: every website the customer owns, what's wrong (only confirmed problems), and one-click repairs.
export default function Doctor() {
  const toast = useToast();
  const { data, reload } = useApi<{ overview: Overview; sites: Site[]; intervals: number[]; aiProvider: string | null; plan: Plan }>("/api/account/doctor");
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState(""), [filter, setFilter] = useState("all");
  const [add, setAdd] = useState({ domain: "", name: "", group: "" });
  const sites = useMemo(() => (data?.sites ?? []).filter((s) => (!q || `${s.domain} ${s.name ?? ""} ${s.group ?? ""}`.toLowerCase().includes(q.toLowerCase()))
    && (filter === "all" || (filter === "problems" ? s.openIssues > 0 : filter === "offline" ? s.status === "offline" : filter === "hosted" ? s.hosted : !s.hosted))), [data, q, filter]);
  if (!data) return <div className="card muted">Loading…</div>;
  const o = data.overview;
  const groups = [...new Set(sites.map((s) => s.group || ""))];
  const tile = (k: string, v: string | number | null, tone?: string) => <div className="card stack" style={{ gap: 2, padding: 12 }}><span className="xs muted">{k}</span><b style={{ fontSize: 22, color: tone }}>{v ?? "—"}</b></div>;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="card stack" style={{ gap: 6 }}>
        <h2 style={{ fontSize: 20, margin: 0 }}>AI Website Doctor</h2>
        <span className="small soft">Checks your websites around the clock, explains any problem in plain words and fixes the ones it safely can — with a restore point first and a check after. Only problems a real check confirmed are shown.</span>
      </div>
      <PlanCard p={data.plan} />
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 8 }}>
        {tile("Websites watched", o.total)}{tile("Online", o.online, "var(--ok)")}{tile("Offline", o.offline, o.offline ? "#e5484d" : undefined)}
        {tile("Critical problems", o.critical, o.critical ? "#e5484d" : undefined)}{tile("Need attention", o.attention, o.attention ? "var(--warn)" : undefined)}{tile("Issues found today", o.issuesToday)}
        {tile("Repaired", o.autoRepaired, "var(--ok)")}{tile("Waiting for your OK", o.pendingApprovals, o.pendingApprovals ? "var(--warn)" : undefined)}
        {tile("Uptime", o.uptime == null ? null : `${o.uptime}%`)}{tile("Average response", o.avgResponseMs == null ? null : `${(o.avgResponseMs / 1000).toFixed(1)} s`)}
      </div>
      <form className="card row" style={{ gap: 8, flexWrap: "wrap" }} onSubmit={async (e) => { e.preventDefault(); try { await api("POST", "/api/account/doctor/sites", { domain: add.domain, name: add.name || undefined, group: add.group || undefined }); toast("Added — the first full scan takes about a minute"); setAdd({ domain: "", name: "", group: "" }); setTimeout(reload, 4000); } catch (x: any) { toast(x.message); } }}>
        <input className="input" style={{ flex: "2 1 200px", minWidth: 0 }} value={add.domain} onChange={(e) => setAdd({ ...add, domain: e.target.value })} placeholder="Add a website, e.g. mybusiness.com.ng" aria-label="Website" />
        <input className="input" style={{ flex: "1 1 120px", minWidth: 0 }} value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} placeholder="Name (optional)" aria-label="Name" />
        <input className="input" style={{ flex: "1 1 120px", minWidth: 0 }} value={add.group} onChange={(e) => setAdd({ ...add, group: e.target.value })} placeholder="Group (optional)" aria-label="Group" />
        <button className="btn primary" disabled={add.domain.trim().length < 4}>Add website</button>
        <span className="xs muted" style={{ flexBasis: "100%" }}>Websites hosted with us are added by themselves. Websites hosted elsewhere get public checks; prove you own one to unlock private-file checks.</span>
      </form>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <input className="input" style={{ flex: "1 1 200px", minWidth: 0 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search websites" aria-label="Search" />
        <select className="input" style={{ width: "auto" }} value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter">
          <option value="all">All websites</option><option value="problems">With problems</option><option value="offline">Offline</option><option value="hosted">Hosted with us</option><option value="external">Hosted elsewhere</option>
        </select>
      </div>
      {!sites.length && <div className="card small soft">No websites yet — add one above.</div>}
      {groups.map((g) => (
        <div key={g || "-"} className="stack" style={{ gap: 8 }}>
          {groups.length > 1 && <b className="small muted">{g || "Ungrouped"}</b>}
          {sites.filter((s) => (s.group || "") === g).map((s) => <SiteCard key={s.id} s={s} open={open === s.id} onToggle={() => setOpen(open === s.id ? null : s.id)} reload={reload} intervals={data.intervals} />)}
        </div>
      ))}
    </div>
  );
}

function SiteCard({ s, open, onToggle, reload, intervals }: { s: Site; open: boolean; onToggle: () => void; reload: () => void; intervals: number[] }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [st, tone] = STATUS[s.status];
  const scanNow = async () => { setBusy(true); try { const r = await api("POST", `/api/account/doctor/sites/${s.id}/scan`); toast(`Scan finished — health ${r.health}/100`); reload(); } catch (x: any) { toast(x.message); } finally { setBusy(false); } };
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <div className="row" style={{ gap: 12, alignItems: "center", minWidth: 0 }}>
          <div style={{ width: 54, height: 54, borderRadius: "50%", border: `4px solid ${scoreColor(s.health)}`, display: "grid", placeItems: "center", flexShrink: 0 }}><b style={{ color: scoreColor(s.health) }}>{s.health ?? "–"}</b></div>
          <div className="stack" style={{ gap: 2, minWidth: 0 }}>
            <b style={{ overflowWrap: "anywhere" }}>{s.name || s.domain}</b>
            <span className="xs muted" style={{ overflowWrap: "anywhere" }}>{s.name ? `${s.domain} · ` : ""}{s.provider}{s.deploy ? ` · deploy ${s.deploy}` : ""}{s.cdn ? " · CDN on" : ""} · last scan {when(s.lastScan)}</span>
          </div>
        </div>
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          <span className={`tag ${tone}`}>{st}</span>
          {s.openIssues > 0 && <span className={`tag ${s.critical ? "bad" : "gold"}`}>{s.openIssues} issue{s.openIssues > 1 ? "s" : ""}</span>}
          {s.approvals > 0 && <span className="tag gold">{s.approvals} waiting for OK</span>}
          {s.paused && <span className="tag bad">Paused — over your plan</span>}
        </div>
      </div>
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        <button className="btn sm" disabled={busy} onClick={scanNow}>{busy ? "Scanning…" : "Scan website"}</button>
        <button className="btn sm primary" onClick={onToggle}>{open ? "Hide report" : "View detailed report"}</button>
        <select className="input" style={{ width: "auto" }} value={s.interval} aria-label="How often" onChange={async (e) => { try { await api("PATCH", `/api/account/doctor/sites/${s.id}`, { interval: Number(e.target.value) }); reload(); } catch (x: any) { toast(x.message); } }}>
          {intervals.map((i) => <option key={i} value={i}>{INTERVAL[i]}</option>)}
        </select>
        {!s.hosted && <button className="btn sm ghost" onClick={async () => { if (confirm(`Stop watching ${s.domain}?`)) { await api("DELETE", `/api/account/doctor/sites/${s.id}`).catch((x) => toast(x.message)); reload(); } }}>Remove</button>}
      </div>
      {!s.hosted && !s.verified && s.verifyToken && (
        <details className="xs"><summary style={{ cursor: "pointer" }}>Prove you own {s.domain} (unlocks private-file checks)</summary>
          <div className="stack" style={{ gap: 4, marginTop: 6 }}>
            <span>Add a DNS TXT record <code style={{ userSelect: "all" }}>royalman-verify={s.verifyToken}</code>, or put <code style={{ userSelect: "all" }}>{s.verifyToken}</code> in <code>https://{s.domain}/.well-known/royalman-verify.txt</code>. Then:</span>
            <div><button className="btn sm" onClick={async () => { try { await api("POST", `/api/account/doctor/sites/${s.id}/verify`); toast("Verified ✓"); reload(); } catch (x: any) { toast(x.message); } }}>Check now</button></div>
          </div>
        </details>
      )}
      {open && <Report siteId={s.id} reloadList={reload} />}
    </div>
  );
}

function Report({ siteId, reloadList }: { siteId: string; reloadList: () => void }) {
  const toast = useToast();
  const { data, reload } = useApi<Detail>(`/api/account/doctor/sites/${siteId}`);
  const running = data?.repairs.some((r) => r.status === "queued" || r.status === "running");
  useEffect(() => { if (!running) return; const t = setInterval(() => { reload(); reloadList(); }, 4000); return () => clearInterval(t); }, [running, reload, reloadList]);
  if (!data) return <div className="small muted">Loading report…</div>;
  const open = data.issues.filter((i) => i.status === "open");
  const safe = open.filter((i) => i.repair && i.repair.risk === "low");
  if (data.locked && open.length > 0) return (
    <div className="stack" style={{ gap: 10, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
      <div className="card stack" style={{ gap: 8, borderColor: "var(--gold)" }}>
        <b>🔒 We found {open.length} problem{open.length > 1 ? "s" : ""} on {data.site.domain}</b>
        <span className="small soft">Subscribe to Website Doctor to see what {open.length > 1 ? "they are" : "it is"} and how to fix {open.length > 1 ? "them" : "it"}.</span>
        <div><button className="btn primary" onClick={() => document.getElementById("doctor-plans")?.scrollIntoView({ behavior: "smooth" })}>Unlock — choose a plan</button></div>
      </div>
      {open.map((i) => (
        <div key={i.id} className="card row between small" style={{ gap: 8, padding: 10 }}>
          <b>🔒 Problem locked</b><span className={`tag ${SEV[i.severity][1]}`}>{SEV[i.severity][0]}</span>
        </div>
      ))}
    </div>
  );
  return (
    <div className="stack" style={{ gap: 10, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
      <div className="card small" style={{ padding: 10, background: "var(--surface-2)" }}>
        <b>AI Doctor:</b> {open.length === 0 ? "No problems found in the last scan. Your website looks healthy." : `Your website has ${open.length} problem${open.length > 1 ? "s" : ""}${open.some((i) => i.severity === "critical") ? ", including something urgent" : ""}. I've identified the likely causes${open.some((i) => i.repair) ? " and prepared repairs you can run below" : ""}.`}
      </div>
      {safe.length > 0 && <div><button className="btn primary" onClick={async () => { if (!confirm(`Run ${safe.length} safe repair${safe.length > 1 ? "s" : ""}? Each takes a restore point first and is undone by itself if its check fails.`)) return; try { const r = await api("POST", `/api/account/doctor/sites/${siteId}/fix-safe`); toast(`${r.started} repair${r.started === 1 ? "" : "s"} started`); reload(); } catch (x: any) { toast(x.message); } }}>Fix all safe issues ({safe.length})</button></div>}
      {data.issues.map((i) => <IssueRow key={i.id} i={i} reload={reload} hosted={data.site.hosted} />)}
      {data.repairs.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          <b className="small">Repair history</b>
          {data.repairs.map((r) => (
            <div key={r.id} className="card stack small" style={{ gap: 4, padding: 10 }}>
              <div className="row between" style={{ gap: 6, flexWrap: "wrap" }}>
                <span><b>{r.title}</b> · {when(r.createdAt)}</span>
                <span className={`tag ${r.status === "done" ? "ok" : r.status === "failed" || r.status === "rolled_back" ? "bad" : "gold"}`}>{r.status === "done" ? "Done ✓ verified" : r.status === "rolled_back" ? "Undone" : r.status === "needs_approval" ? "Waiting for your OK" : r.status === "queued" ? "Queued" : r.status === "running" ? r.stage ?? "Running" : r.status}</span>
              </div>
              {(r.status === "running" || r.status === "queued") && <div className="row" style={{ gap: 4, flexWrap: "wrap" }}>{STAGES.map((s) => <span key={s} className={`tag ${r.steps.some((x) => x.stage === s) ? "ok" : ""}`}>{s}</span>)}</div>}
              <details className="xs"><summary style={{ cursor: "pointer" }}>What happened</summary>
                <div className="stack" style={{ gap: 2, marginTop: 4 }}>{r.steps.map((x, k) => <span key={k} style={{ color: x.ok ? undefined : "var(--warn)" }}>{new Date(x.at).toLocaleTimeString("en-GB")} · <b>{x.stage}</b> — {x.text}</span>)}{!r.steps.length && <span className="muted">{r.plan}</span>}</div>
              </details>
              <div className="row" style={{ gap: 6 }}>
                {r.status === "needs_approval" && r.issueId && <button className="btn sm primary" onClick={async () => { try { await api("POST", `/api/account/doctor/issues/${r.issueId}/repair`); toast("Approved — repairing"); reload(); } catch (x: any) { toast(x.message); } }}>Approve repair</button>}
                {r.status === "done" && r.backup && <button className="btn sm ghost" onClick={async () => { if (!confirm("Undo this repair and put things back as they were?")) return; try { await api("POST", `/api/account/doctor/repairs/${r.id}/rollback`); toast("Rolled back"); reload(); } catch (x: any) { toast(x.message); } }}>Roll back</button>}
              </div>
            </div>
          ))}
        </div>
      )}
      <span className="xs muted">Scans: {data.scans.slice(0, 6).map((x) => `${x.kind} ${when(x.at)}${x.health != null ? ` (${x.health})` : ""}`).join(" · ")}</span>
    </div>
  );
}

function IssueRow({ i, reload, hosted }: { i: Issue; reload: () => void; hosted: boolean }) {
  const toast = useToast();
  const [exp, setExp] = useState<string | null>(i.explanation);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sev, tone] = SEV[i.severity];
  const done = i.status !== "open";
  return (
    <div className="card stack small" style={{ gap: 6, padding: 10, opacity: done ? 0.6 : 1 }}>
      <div className="row between" style={{ gap: 6, flexWrap: "wrap" }}>
        <b style={{ overflowWrap: "anywhere" }}>{i.title}</b>
        <span className="row" style={{ gap: 4 }}><span className={`tag ${tone}`}>{sev}</span>{done && <span className="tag ok">{i.status === "resolved" ? "Fixed" : "Ignored"}</span>}</span>
      </div>
      <span className="soft">{i.description}</span>
      {i.cause && <span className="xs"><b>Likely cause:</b> {i.cause}</span>}
      {exp && <div className="xs" style={{ whiteSpace: "pre-wrap", background: "var(--surface-2)", padding: 8, borderRadius: 6 }}>{exp}</div>}
      {preview && i.repair && <div className="xs" style={{ background: "var(--surface-2)", padding: 8, borderRadius: 6 }}><b>The fix:</b> {i.repair.plan} <span className="muted">(risk: {i.repair.risk}; a restore point is kept and the change is undone by itself if the check after it fails)</span></div>}
      {!i.repair && i.advice && <span className="xs"><b>What to do:</b> {i.advice}</span>}
      {!done && (
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          <button className="btn sm ghost" disabled={busy} onClick={async () => { setBusy(true); try { setExp((await api("POST", `/api/account/doctor/issues/${i.id}/explain`)).explanation); } catch (x: any) { toast(x.message); } finally { setBusy(false); } }}>{exp ? "Explained" : busy ? "Thinking…" : "Explain problem"}</button>
          {i.repair && <button className="btn sm" onClick={() => setPreview(!preview)}>{preview ? "Hide fix" : "Preview fix"}</button>}
          {i.repair && hosted && <button className="btn sm primary" onClick={async () => { if (!confirm(`${i.repair!.title}?\n\n${i.repair!.plan}`)) return; try { await api("POST", `/api/account/doctor/issues/${i.id}/repair`); toast("Repair started"); reload(); } catch (x: any) { toast(x.message); } }}>Repair automatically</button>}
          <button className="btn sm ghost" onClick={async () => { await api("POST", `/api/account/doctor/issues/${i.id}/ignore`).catch(() => {}); reload(); }}>Ignore</button>
        </div>
      )}
    </div>
  );
}

// The plan: free with hosting (websites hosted with us), Basic or Pro (websites hosted anywhere, faster, more).
function PlanCard({ p }: { p: Plan }) {
  const toast = useToast();
  const [cycle, setCycle] = useState<"monthly" | "annual">("monthly");
  const buy = (x: Plan["products"][number]) => {
    cart.add({ kind: "dev_plan", productId: x.id, cycle, price: cycle === "annual" ? x.annual : x.monthly, label: `${x.name} · ${cycle === "annual" ? "1 year" : "1 month"}` });
    toast("Added to cart — pay to switch it on");
    window.location.href = "/cart";
  };
  const every = (m: number) => (m >= 60 ? "hour" : `${m} minutes`);
  return (
    <div id="doctor-plans" className="card stack" style={{ gap: 10 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <span><b>Your plan: {p.name}</b>{p.paidUntil ? <span className="xs muted"> · until {new Date(p.paidUntil).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span> : null}</span>
        <span className={`tag ${p.current === "free" ? "" : "ok"}`}>{p.current === "free" ? "Free" : p.current === "basic" ? "Basic" : "Pro"}</span>
      </div>
      <span className="small soft">{p.unlimited ? `Unlimited websites and scans (${p.externalUsed} hosted elsewhere) · checks as often as every 5 minutes · automatic repairs.` : p.current === "free"
        ? `Websites hosted with Royalman Cloud are watched free (checked every hour). To watch websites hosted anywhere else, check more often or let the Doctor repair by itself, choose a plan.`
        : `Up to ${p.limits.sites} websites hosted elsewhere (${p.externalUsed} used) · checks as often as every ${every(p.limits.minInterval)} · ${p.limits.scansPerDay} scans a day${p.limits.autoRepairs ? " · automatic repairs" : ""}${p.limits.whatsapp ? " · WhatsApp alerts" : ""}.`}</span>
      {p.current !== "pro" && (
        <>
          <div className="row" style={{ gap: 6 }}>
            <button className={`btn sm ${cycle === "monthly" ? "primary" : ""}`} onClick={() => setCycle("monthly")}>Monthly</button>
            <button className={`btn sm ${cycle === "annual" ? "primary" : ""}`} onClick={() => setCycle("annual")}>Yearly (2 months free)</button>
          </div>
          <div className="grid g2" style={{ gap: 10 }}>
            {p.products.filter((x) => x.onSale && !(p.current === "basic" && x.id === "doctor_basic")).map((x) => (
              <div key={x.id} className="card stack" style={{ gap: 6, padding: 14 }}>
                <b>{x.name}</b>
                <span className="price" style={{ fontSize: 22 }}>{ngn(cycle === "annual" ? x.annual : x.monthly)}<span className="xs muted"> / {cycle === "annual" ? "year" : "month"}</span></span>
                <span className="small soft">{x.description}</span>
                <div><button className="btn sm primary" onClick={() => buy(x)}>{p.current === "basic" && x.id === "doctor_pro" ? "Upgrade to Pro" : `Get ${x.id === "doctor_pro" ? "Pro" : "Basic"}`}</button></div>
              </div>
            ))}
          </div>
          <span className="xs muted">Pay by card, bank transfer or your wallet. It renews when you choose to — never charged automatically.</span>
        </>
      )}
    </div>
  );
}
