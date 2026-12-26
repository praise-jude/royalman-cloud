"use client";
import Link from "next/link";
import { useState } from "react";
import { api, ngn, useApi } from "@/lib/api";
import { useToast } from "@/components/site";
import { ServiceOrderForm } from "@/components/service-order";
import { type ServicePackage } from "@/lib/services";

type Engine = { id: string; name: string };
type SiteRow = { id: string; url: string; host: string; name: string; plan: string; status: string; ai_score: number | null; first_ai_score: number | null };
type List = { sites: SiteRow[]; packages: ServicePackage[]; engines: Engine[] };
type Answer = { engine: string; week: string; mentioned: boolean; cited: boolean; rank: number | null; sources: { url: string; title: string }[]; competitors: string[]; excerpt: string | null; error: string | null };
type Issue = { code: string; level: string; title: string; description: string; advice: string | null };
type Keyword = { id: string; keyword: string; position: number | null; change: number | null; history: { week: string; position: number | null; url: string | null; top: string[]; error: string | null }[] };
type Fix = { id: string; kind: "llms" | "schema" | "faq" | "robots" | "firewall"; name: string; content: string; status: string; via: string | null; note: string | null };
type Detail = {
  site: { id: string; url: string; host: string; name: string; aliases: string[]; details: Record<string, any>; plan: string; status: string; aiScore: number | null; firstAiScore: number | null; checkedAt: string | null; trackedAt: string | null };
  readiness: { score: number; issues: Issue[]; bots: { name: string; who: string; kind: string; allowed: boolean }[] } | null;
  questions: { id: string; question: string; tracked: boolean; answers: Answer[] }[];
  limit: number; engines: Engine[]; summary: { weeks: { week: string; answers: number; mentioned: number; cited: number }[]; competitors: { site: string; n: number }[];
    engines?: { engine: string; answers: number; mentioned: number; cited: number }[]; share?: { site: string; n: number; pct: number; own: boolean }[] };
  fixes: Fix[]; applyVia: { id: string; name: string; plugin: string | null };
  keywords?: Keyword[]; keywordLimit?: number; ranking?: boolean; rankedAt?: string | null;
};

const PLAN: Record<string, string> = { starter: "Starter", business: "Business", seo: "Included with Monthly SEO" };
const LEVEL: Record<string, [string, string]> = { critical: ["Critical", "bad"], important: ["Important", "warn"], minor: ["Minor", "gold"] };
const FIX_STATUS: Record<string, [string, string]> = { draft: ["Waiting for your OK", "gold"], applying: ["Being applied", "gold"], applied: ["Done", "ok"], failed: ["Didn't work", "bad"], manual: ["Copy to your website", ""] };
const colour = (n: number) => (n >= 80 ? "var(--ok)" : n >= 50 ? "var(--warn)" : "var(--bad)");
const when = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Africa/Lagos" }) : "not yet");

// Account → AI Visibility (GEO & AEO): is the business named when people ask ChatGPT-style assistants, and the fixes.
export default function AiVisibility() {
  const { data, reload } = useApi<List>("/api/account/ai-visibility");
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return <div className="card muted">Loading…</div>;
  const id = open ?? (data.sites.length === 1 ? data.sites[0].id : null);
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="card stack" style={{ gap: 6 }}>
        <h2 style={{ fontSize: 18, margin: 0 }}>AI Visibility <span className="tag gold">GEO &amp; AEO</span></h2>
        <span className="small soft">More and more customers ask ChatGPT, Gemini and Perplexity instead of searching Google. Every week we ask AI assistants the questions your customers ask and show whether they recommend you, and we fix what stops them: automatically where we can, with your OK where it matters.</span>
        <span className="xs muted">We use the AI companies&apos; official connections, so answers are close to what people see in the apps but not always word for word.</span>
      </div>
      {data.sites.length > 1 && (
        <div className="card row" style={{ gap: 6 }}>
          {data.sites.map((s) => <button key={s.id} className={`btn sm ${id === s.id ? "primary" : "ghost"}`} onClick={() => setOpen(s.id)}>{s.host}</button>)}
        </div>
      )}
      {id ? <SiteView id={id} reloadList={reload} /> : <Plans data={data} />}
      {!!data.sites.length && <Plans data={data} more />}
    </div>
  );
}

function Plans({ data, more = false }: { data: List; more?: boolean }) {
  const [pick, setPick] = useState<ServicePackage | null>(null);
  if (!data.packages.length) return more ? null : (
    <div className="card stack" style={{ gap: 6 }}>
      <b>AI Visibility plans open soon</b>
      <span className="small soft">Meanwhile, see your free AI answers score with our <Link href="/seo-scan">website scan</Link>. Customers on Monthly SEO get AI Visibility Starter included.</span>
    </div>
  );
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <h3 style={{ margin: 0 }}>{more ? "Add another website, or upgrade" : "Choose a plan"}</h3>
      <div className="grid g2" style={{ gap: 10 }}>
        {data.packages.map((p) => (
          <div key={p.id} className="card stack" style={{ gap: 6 }}>
            <b>{p.name}</b><span className="price" style={{ fontSize: 22 }}>{ngn(p.price)}<span className="xs muted"> / month</span></span>
            <span className="small soft">{p.tagline}</span>
            <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{p.features.map((f) => <li key={f}>{f}</li>)}</ul>
            {pick?.id === p.id ? <ServiceOrderForm pkg={p} onDone={() => setPick(null)} onCancel={() => setPick(null)} /> : <button className="btn primary" onClick={() => setPick(p)}>Choose {p.name.replace("AI Visibility ", "")}</button>}
          </div>
        ))}
      </div>
      <span className="xs muted">Type the website address when ordering. After payment your website appears here within 10 minutes and the first check starts by itself.</span>
    </div>
  );
}

function SiteView({ id, reloadList }: { id: string; reloadList: () => void }) {
  const toast = useToast();
  const { data: d, reload } = useApi<Detail>(`/api/account/ai-visibility/${id}`, 60_000);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");
  if (!d) return <div className="card muted">Loading…</div>;
  const s = d.site;
  const run = async (key: string, fn: () => Promise<any>, ok?: string) => { setBusy(key); try { const r = await fn(); if (ok) toast(ok); reload(); reloadList(); return r; } catch (x: any) { toast(x.message); } finally { setBusy(""); } };
  const addQ = (e: React.FormEvent) => { e.preventDefault(); void run("q", () => api("POST", `/api/account/ai-visibility/${s.id}/questions`, { question: q }), "Question added — checked in the next weekly round").then(() => setQ("")); };
  const last = d.summary.weeks.at(-1);
  const paused = s.status !== "active";
  return (
    <>
      {paused && <div className="banner warn">This plan has ended, so checks and fixes are paused. Renew it in Account → Services to switch it back on.</div>}
      <div className="card" style={{ display: "flex", flexWrap: "wrap", gap: 18, alignItems: "center" }}>
        <div className="stack" style={{ gap: 2, minWidth: 150 }}>
          <span className="xs muted">AI answers score</span>
          <b style={{ fontSize: 40, color: s.aiScore != null ? colour(s.aiScore) : "var(--muted)" }}>{s.aiScore ?? "…"}<span className="small muted">/100</span></b>
          {s.firstAiScore != null && s.aiScore != null && <span className="xs muted">When we started: {s.firstAiScore}</span>}
        </div>
        <div className="stack" style={{ gap: 2, flex: "1 1 220px" }}>
          <span className="xs muted">This week</span>
          {last ? <b style={{ fontSize: 22 }}>Named in {last.mentioned} of {last.answers} AI answers</b> : <b className="muted">{d.engines.length ? "First answers after the weekly check" : "Answer tracking starts soon"}</b>}
          {last && <span className="small soft">Your website was quoted as a source {last.cited} time{last.cited === 1 ? "" : "s"}.</span>}
        </div>
        <div className="stack" style={{ gap: 4, flex: "1 1 220px" }}>
          <span className="small"><b>{s.host}</b> · {PLAN[s.plan] ?? s.plan}</span>
          <span className="xs muted">Website checked {when(s.checkedAt)} · answers checked {when(s.trackedAt)}</span>
          <span className="xs muted">Engines: {d.engines.length ? d.engines.map((e) => e.name).join(", ") : "being connected"}</span>
          <div><button className="btn sm" disabled={!!busy || paused} onClick={() => run("check", () => api("POST", `/api/account/ai-visibility/${s.id}/check`), "Checked again")}>{busy === "check" ? "Checking…" : "Check my website now"}</button></div>
        </div>
      </div>

      {!!d.summary.engines?.length && (
        <div className="card stack" style={{ gap: 8 }}>
          <h3 style={{ margin: 0 }}>This week, assistant by assistant</h3>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            {d.summary.engines.map((e) => (
              <div key={e.engine} className="card stack" style={{ gap: 2, flex: "1 1 150px", padding: 10 }}>
                <b className="small">{d.engines.find((x) => x.id === e.engine)?.name ?? e.engine}</b>
                <span style={{ fontSize: 20, fontWeight: 800, color: colour(e.answers ? (e.mentioned / e.answers) * 100 : 0) }}>{e.answers ? Math.round((e.mentioned / e.answers) * 100) : 0}%</span>
                <span className="xs muted">named in {e.mentioned} of {e.answers} · quoted {e.cited}</span>
              </div>
            ))}
          </div>
          {!!d.summary.share?.length && d.summary.share.some((x) => !x.own) && (
            <div className="stack" style={{ gap: 4 }}>
              <span className="small"><b>Share of voice</b> <span className="xs muted">— of all the websites AI quoted this week, how often each one was quoted</span></span>
              {d.summary.share.slice(0, 8).map((x) => (
                <div key={x.site} className="row small" style={{ gap: 8, alignItems: "center" }}>
                  <span style={{ width: 170, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: x.own ? 800 : 400 }}>{x.own ? `${s.host} (you)` : x.site}</span>
                  <span style={{ flex: 1, height: 8, background: "var(--surface-2)", borderRadius: 4, overflow: "hidden" }}><span style={{ display: "block", height: "100%", width: `${x.pct}%`, background: x.own ? "var(--ok)" : "var(--muted)" }} /></span>
                  <span className="xs" style={{ width: 40, textAlign: "right" }}>{x.pct}%</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {d.summary.weeks.length > 1 && (
        <div className="card stack" style={{ gap: 8 }}>
          <h3 style={{ margin: 0 }}>Week by week</h3>
          <table className="t"><thead><tr><th>Week of</th><th>Named in</th><th>Website quoted</th></tr></thead>
            <tbody>{[...d.summary.weeks].reverse().map((w) => <tr key={w.week}><td>{new Date(`${w.week}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</td><td>{w.mentioned} of {w.answers} answers ({w.answers ? Math.round((w.mentioned / w.answers) * 100) : 0}%)</td><td>{w.cited}</td></tr>)}</tbody></table>
        </div>
      )}

      <div className="card stack" style={{ gap: 8 }}>
        <div className="row between"><h3 style={{ margin: 0 }}>Questions your customers ask AI</h3><span className="xs muted">{d.questions.length} of {d.limit}</span></div>
        <span className="small soft">Write them the way a customer would ask, including your area: &quot;Best place for braids in Ikeja?&quot;, &quot;Where can I buy solar panels in Abuja?&quot;</span>
        <form className="row" style={{ gap: 8 }} onSubmit={addQ}>
          <input className="input" style={{ flex: "1 1 260px" }} required minLength={8} maxLength={200} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Best … in …?" disabled={paused} />
          <button className="btn primary" disabled={busy === "q" || paused || d.questions.length >= d.limit}>Add</button>
        </form>
        {d.questions.map((x) => (
          <div key={x.id} className="stack" style={{ gap: 4, borderTop: "1px solid var(--border)", paddingTop: 8 }}>
            <div className="row between" style={{ gap: 8 }}>
              <b className="small" style={{ flex: "1 1 240px" }}>{x.question}</b>
              <span className="row" style={{ gap: 6 }}>
                {x.answers.map((a) => <span key={a.engine} className={`tag ${a.error ? "" : a.mentioned ? "ok" : "bad"}`} title={a.error ?? undefined}>{d.engines.find((e) => e.id === a.engine)?.name ?? a.engine}: {a.error ? "couldn't check" : a.mentioned ? (a.cited ? `named · source #${a.rank}` : "named") : "not named"}</span>)}
                <button className="btn sm ghost" onClick={() => run("del", () => api("DELETE", `/api/account/ai-visibility/${s.id}/questions/${x.id}`))} aria-label={`Remove ${x.question}`}>Remove</button>
              </span>
            </div>
            {x.answers.filter((a) => a.excerpt).map((a) => (
              <details key={a.engine} className="small">
                <summary className="xs muted">What {d.engines.find((e) => e.id === a.engine)?.name ?? a.engine} answered ({a.week})</summary>
                <p className="soft" style={{ margin: "6px 0" }}>{a.excerpt}</p>
                {!!a.competitors.length && <span className="xs muted">Other websites it quoted: {a.competitors.join(", ")}</span>}
              </details>
            ))}
          </div>
        ))}
        {!!d.summary.competitors.length && <span className="xs muted" style={{ borderTop: "1px solid var(--border)", paddingTop: 8 }}>Websites AI quoted most this week: {d.summary.competitors.slice(0, 6).map((c) => `${c.site} (${c.n})`).join(", ")}</span>}
      </div>

      <Rankings d={d} run={run} busy={busy} paused={paused} />
      <Fixes d={d} run={run} busy={busy} paused={paused} />
      {d.readiness && <Problems r={d.readiness} />}
      <Details d={d} run={run} />
    </>
  );
}

function Fixes({ d, run, busy, paused }: { d: Detail; run: (k: string, fn: () => Promise<any>, ok?: string) => Promise<any>; busy: string; paused: boolean }) {
  const toast = useToast();
  const s = d.site;
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <div className="row between" style={{ gap: 8 }}>
        <h3 style={{ margin: 0 }}>Fixes</h3>
        <button className="btn sm ghost" disabled={!!busy || paused} onClick={() => run("redraft", () => api("POST", `/api/account/ai-visibility/${s.id}/redraft`), "Website read again and fixes prepared")}>{busy === "redraft" ? "Preparing…" : "Prepare again"}</button>
      </div>
      <span className="xs muted">How we apply them on {s.host}: <b>{d.applyVia.name}</b>{d.applyVia.id === "wordpress" && d.applyVia.plugin && d.applyVia.plugin < "1.1.0" ? " — the Royalman Care plugin needs updating to version 1.1 first; we'll do it, or download it at royalmancloud.com/api/public/wp/royalman-care.zip" : ""}{d.applyVia.id === "manual" ? ". On WordPress? Ask us to connect our free Royalman Care plugin and fixes are applied for you." : ""}</span>
      {!d.fixes.length && <span className="small muted">{d.readiness ? "Nothing to fix right now. 🎉" : "Your website's first check is running; fixes appear here when it's done."}</span>}
      {d.fixes.map((f) => {
        const [label, tone] = FIX_STATUS[f.status] ?? [f.status, ""];
        const faq = f.kind === "faq" ? (() => { try { return JSON.parse(f.content) as { q: string; a: string }[]; } catch { return []; } })() : null;
        const code = f.kind === "schema" ? `<script type="application/ld+json">\n${f.content}\n</script>` : f.content;
        return (
          <div key={f.id} className="stack" style={{ gap: 6, borderTop: "1px solid var(--border)", paddingTop: 8 }}>
            <div className="row between" style={{ gap: 8 }}><b className="small" style={{ textTransform: "capitalize" }}>{f.name}</b><span className={`tag ${tone}`}>{label}</span></div>
            {f.note && <span className="xs soft">{f.note}</span>}
            {faq ? <div className="small stack" style={{ gap: 4 }}>{faq.map((x, i) => <span key={i}><b>{x.q}</b> {x.a}</span>)}<span className="xs muted">Written by AI from your website and details. Check every answer is true before approving.</span></div>
              : <details><summary className="xs muted">See it</summary><pre className="xs" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", background: "var(--surface-2)", padding: 10, borderRadius: 8, maxHeight: 280, overflow: "auto" }}>{code}</pre></details>}
            <div className="row" style={{ gap: 6 }}>
              {["draft", "failed"].includes(f.status) && <button className="btn sm primary" disabled={!!busy || paused} onClick={() => run(f.id, () => api("POST", `/api/account/ai-visibility/${s.id}/fixes/${f.id}/approve`), "Approved")}>{busy === f.id ? "Applying…" : "Approve"}</button>}
              {f.status !== "applied" && f.status !== "applying" && <button className="btn sm" onClick={() => navigator.clipboard?.writeText(faq ? faq.map((x) => `${x.q}\n${x.a}`).join("\n\n") : code).then(() => toast("Copied")).catch(() => {})}>Copy</button>}
              {["draft", "manual", "failed"].includes(f.status) && <button className="btn sm ghost" onClick={() => run(f.id, () => api("POST", `/api/account/ai-visibility/${s.id}/fixes/${f.id}/dismiss`))}>Not needed</button>}
            </div>
          </div>
        );
      })}
      <span className="xs muted">Want us to do the copy-and-paste ones? Reply to any of our emails or open a ticket in Account → Support.</span>
    </div>
  );
}

// Google rankings: where the website shows on Google Nigeria for the words people type, week by week.
function Rankings({ d, run, busy, paused }: { d: Detail; run: (k: string, fn: () => Promise<any>, ok?: string) => Promise<any>; busy: string; paused: boolean }) {
  const [k, setK] = useState("");
  const list = d.keywords ?? [], limit = d.keywordLimit ?? 5;
  const add = (e: React.FormEvent) => { e.preventDefault(); void run("kw", () => api("POST", `/api/account/ai-visibility/${d.site.id}/keywords`, { keyword: k }), d.ranking ? "Keyword added — checked within the hour" : "Keyword added").then(() => setK("")); };
  const pos = (p: number | null) => (p == null ? "not in top 30" : p <= 3 ? `#${p} 🥇` : `#${p}`);
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <div className="row between"><h3 style={{ margin: 0 }}>Google rankings</h3><span className="xs muted">{list.length} of {limit} keywords</span></div>
      <span className="small soft">The words customers type into Google, like &quot;cake delivery Lekki&quot;. Every week we check where your website shows on Google in Nigeria (top 30).{!d.ranking ? " Ranking checks are being switched on; your keywords are kept until then." : ""}</span>
      <form className="row" style={{ gap: 8 }} onSubmit={add}>
        <input className="input" style={{ flex: "1 1 260px" }} required minLength={3} maxLength={100} value={k} onChange={(e) => setK(e.target.value)} placeholder="e.g. school uniforms Abuja" disabled={paused} />
        <button className="btn primary" disabled={busy === "kw" || paused || list.length >= limit}>Add</button>
      </form>
      {!!list.length && (
        <table className="t"><thead><tr><th>Keyword</th><th>Position</th><th>Change</th><th>Top results</th><th></th></tr></thead>
          <tbody>{list.map((x) => { const last = x.history.at(-1); return (
            <tr key={x.id}>
              <td><b className="small">{x.keyword}</b>{last?.url && <div className="xs muted" style={{ overflowWrap: "anywhere" }}>{last.url.replace(/^https?:\/\//, "")}</div>}</td>
              <td className="small">{!last ? <span className="muted">not checked yet</span> : last.error ? <span className="muted" title={last.error}>couldn&apos;t check</span> : pos(x.position)}</td>
              <td className="small">{x.change == null ? "—" : x.change > 0 ? <span style={{ color: "var(--ok)" }}>▲ {x.change}</span> : x.change < 0 ? <span style={{ color: "var(--bad)" }}>▼ {-x.change}</span> : "="}</td>
              <td className="xs muted">{last?.top?.slice(0, 3).join(", ") || "—"}</td>
              <td><button className="btn sm ghost" onClick={() => run("kwdel", () => api("DELETE", `/api/account/ai-visibility/${d.site.id}/keywords/${x.id}`))} aria-label={`Remove ${x.keyword}`}>Remove</button></td>
            </tr>); })}</tbody></table>
      )}
      {d.rankedAt && <span className="xs muted">Last checked {when(d.rankedAt)}. Positions are for a search from Nigeria without being signed in; yours may differ a little.</span>}
    </div>
  );
}

function Problems({ r }: { r: NonNullable<Detail["readiness"]> }) {
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <h3 style={{ margin: 0 }}>What AI assistants see</h3>
      <div className="row" style={{ gap: 10 }}>{r.bots.filter((b) => b.kind === "search").map((b) => <span key={b.name} className="small" style={{ color: b.allowed ? "var(--ok)" : "var(--bad)" }}>{b.allowed ? "✓" : "✗"} <span style={{ color: "var(--text)" }}>{b.who}</span></span>)}</div>
      {!r.issues.length && <span className="small">No problems found. 🎉</span>}
      {r.issues.map((i) => (
        <div key={i.code} className="stack" style={{ gap: 4, borderTop: "1px solid var(--border)", paddingTop: 8 }}>
          <div className="row" style={{ gap: 8 }}><span className={`tag ${LEVEL[i.level]?.[1] ?? ""}`}>{LEVEL[i.level]?.[0] ?? i.level}</span><b className="small">{i.title}</b></div>
          <span className="small soft">{i.description}</span>
          {i.advice && <span className="small"><b>How to fix:</b> {i.advice}</span>}
        </div>
      ))}
    </div>
  );
}

function Details({ d, run }: { d: Detail; run: (k: string, fn: () => Promise<any>, ok?: string) => Promise<any> }) {
  const s = d.site, x = s.details ?? {};
  const [f, setF] = useState({ name: s.name, aliases: (s.aliases ?? []).join(", "), about: x.about ?? "", address: x.address ?? "", city: x.city ?? "", phone: x.phone ?? "", email: x.email ?? "", hours: x.hours ?? "", socials: (x.socials ?? []).join("\n") });
  const [open, setOpen] = useState(false);
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    void run("details", () => api("PUT", `/api/account/ai-visibility/${s.id}/details`, { ...f, aliases: f.aliases.split(",").map((a) => a.trim()).filter(Boolean), socials: f.socials.split(/\s+/).filter(Boolean) }), "Saved — tap \"Prepare again\" to update the fixes").then(() => setOpen(false));
  };
  if (!open) return <div className="card row between"><span className="small soft">Your business details: the only facts we use in the fixes</span><button className="btn sm" onClick={() => setOpen(true)}>Edit details</button></div>;
  const field = (k: keyof typeof f, label: string, extra: Record<string, any> = {}) => <label className="field">{label}<input className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...extra} /></label>;
  return (
    <form className="card stack" style={{ gap: 8 }} onSubmit={save}>
      <h3 style={{ margin: 0 }}>Business details</h3>
      <span className="xs muted">We never make up facts about your business: the llms.txt, business details and answers use only what you write here and what your website says.</span>
      <div className="grid g2" style={{ gap: 8 }}>
        {field("name", "Business name", { required: true, minLength: 2, maxLength: 80 })}
        {field("aliases", "Other names people use (commas)", { maxLength: 300 })}
        {field("address", "Address", { maxLength: 200 })}
        {field("city", "City or area you serve", { maxLength: 80 })}
        {field("phone", "Phone", { maxLength: 30 })}
        {field("email", "Email", { type: "email", maxLength: 120 })}
        {field("hours", "Opening hours", { maxLength: 200, placeholder: "Mon–Sat 9am–6pm" })}
      </div>
      <label className="field">What you do<textarea className="input" rows={3} maxLength={1500} value={f.about} onChange={(e) => setF({ ...f, about: e.target.value })} /></label>
      <label className="field">Social media links (one per line, https://…)<textarea className="input" rows={2} value={f.socials} onChange={(e) => setF({ ...f, socials: e.target.value })} /></label>
      <div className="row" style={{ gap: 6 }}><button className="btn primary sm">Save</button><button type="button" className="btn sm ghost" onClick={() => setOpen(false)}>Close</button></div>
    </form>
  );
}
