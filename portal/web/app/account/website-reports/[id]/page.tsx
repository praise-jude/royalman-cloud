"use client";
import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { api, date, ngn, useApi } from "@/lib/api";
import { ServiceOrderForm } from "@/components/service-order";
import type { ServicePackage } from "@/lib/services";

type Level = "critical" | "important" | "minor";
type Issue = { code: string; level: Level; title: string | null; description: string | null; advice: string | null };
type Area = { key: string; label: string; score: number | null; error?: string; counts: Record<Level, number>; issues: Issue[] };
type Report = { domain: string; score: number; counts: Record<Level, number>; areas: Area[]; priorities: string[] };
type Page = { url: string; status: number; ms: number; error: string | null; title: string | null; words: number | null };
type PageIssue = Issue & { pages: string[]; links?: { url: string; status: number | string; on: string }[] };
type Summary = { score: number; pagesScore: number; reportScore: number | null; pages: number; checkedAt: string | null };
type Compare = { before: Summary; now: Summary; rows: { code: string; title: string; level: Level; before: number; now: number; state: "fixed" | "better" | "still" | "new"; fixedPages: string[] }[] };
type Row = { id: string; kind: "audit" | "competitor" | "care"; domain: string; status: string; score: number | null; result: any; created_at: string; packages: Record<string, ServicePackage>;
  compare: Compare | null; canRecheck: boolean; nextRecheck: string | null; rechecked_at: string | null; recheck_status: "running" | "failed" | null; recheck_error: string | null };
const STATE = { fixed: ["Fixed", "ok"], better: ["Better", "gold"], still: ["Still there", "warn"], new: ["New", "bad"] } as const;

// Before the repair → now: both scores, then each problem: fixed, better, still there or new.
function BeforeNow({ c }: { c: Compare }) {
  const pages = (n: number) => `${n} page${n === 1 ? "" : "s"}`;
  return (
    <div className="card stack" style={{ gap: 12 }}>
      <b style={{ fontSize: 18 }}>Before the repair and now</b>
      <div className="row" style={{ gap: 28, flexWrap: "wrap", alignItems: "flex-end" }}>
        {([["Before", c.before], ["Now", c.now]] as const).map(([label, s]) => (
          <div key={label} className="stack" style={{ gap: 2 }}>
            <span className="muted small">{label}{s.checkedAt ? ` · ${date(s.checkedAt)}` : ""}</span>
            <Score n={s.score} big />
            <span className="small">Pages {s.pagesScore} · Home page {s.reportScore ?? "—"} · {pages(s.pages)} checked</span>
          </div>
        ))}
        {c.now.score !== c.before.score && <b style={{ fontSize: 20, color: c.now.score > c.before.score ? "var(--ok)" : "var(--bad)" }}>{c.now.score > c.before.score ? "+" : ""}{c.now.score - c.before.score} points</b>}
      </div>
      {c.rows.length === 0 ? <span className="small" style={{ color: "var(--ok)" }}>There were no page problems before, and there are none now.</span> : c.rows.map((x) => (
        <div key={x.code} className="row between" style={{ gap: 10, flexWrap: "wrap", paddingTop: 8, borderTop: "1px solid var(--border)" }}>
          <span className="small"><b>{x.title}</b>: {x.state === "new" ? `${pages(x.now)} now` : `${pages(x.before)} before, ${x.now ? pages(x.now) : "none"} now`}</span>
          <span className={`tag ${STATE[x.state][1]}`}>{STATE[x.state][0]}</span>
        </div>
      ))}
    </div>
  );
}

function Recheck({ r, reload }: { r: Row; reload: () => void }) {
  const [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  if (r.kind !== "audit") return null;
  const go = async () => { setErr(""); setBusy(true); try { await api("POST", `/api/account/website-reports/${r.id}/recheck`, {}); reload(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <b>Fixed something? Check again</b>
      {r.recheck_status === "running" ? <span className="small" aria-live="polite">Checking your pages again… this takes a minute or two. This page updates by itself.</span> : <>
        <span className="soft small">We run the same audit again. {r.compare ? "Your first result stays as \"before\", so you can see what changed." : "This result is kept as \"before\", so you can see what changed."}</span>
        {r.recheck_status === "failed" && <span className="small" style={{ color: "var(--bad)" }}>The last check didn&apos;t finish{r.recheck_error ? `: ${r.recheck_error}` : ""}. Try again.</span>}
        {r.nextRecheck ? <span className="small muted">You can check again after {new Date(r.nextRecheck).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}.</span>
          : <button className="btn primary" style={{ alignSelf: "flex-start" }} disabled={busy || !r.canRecheck} onClick={go}>{busy ? "Starting…" : "Check again now"}</button>}
        {err && <span className="small" style={{ color: "var(--bad)" }}>{err}</span>}
      </>}
    </div>
  );
}

const LEVEL: Record<Level, [string, string]> = { critical: ["Critical", "bad"], important: ["Important", "warn"], minor: ["Minor", "gold"] };
const FIX: Record<string, string> = { seo: "seo-setup", ai: "ai-visibility", ndpa: "ndpa-kit", security: "webguard-fix", speed: "speed-booster-fix", access: "accessibility-fix" };
const colour = (n: number | null) => (n == null ? "var(--muted)" : n >= 80 ? "var(--ok)" : n >= 50 ? "var(--warn)" : "var(--bad)");
const TITLE = { audit: "In-depth audit", competitor: "Competitor report", care: "Website Care weekly check" };

function Score({ n, big }: { n: number | null; big?: boolean }) {
  return <b style={{ fontSize: big ? 44 : 20, color: colour(n) }}>{n ?? "—"}{big && n != null && <span className="muted" style={{ fontSize: 18 }}>/100</span>}</b>;
}

function IssueList({ issues }: { issues: Issue[] }) {
  if (!issues.length) return <span className="small" style={{ color: "var(--ok)" }}>No problems found</span>;
  return <>{issues.map((i, n) => (
    <div key={`${i.code}-${n}`} className="stack" style={{ gap: 4, paddingTop: 8, borderTop: "1px solid var(--border)" }}>
      <div className="row" style={{ gap: 8 }}><span className={`tag ${LEVEL[i.level][1]}`}>{LEVEL[i.level][0]}</span><b>{i.title ?? i.code}</b></div>
      {i.description && <span className="soft small">{i.description}</span>}
      {i.advice && <span className="small"><b>How to fix:</b> {i.advice}</span>}
    </div>
  ))}</>;
}

function Fix({ pkg, domain }: { pkg?: ServicePackage; domain: string }) {
  const [open, setOpen] = useState(false);
  if (!pkg) return null;
  return open ? <ServiceOrderForm pkg={pkg} defaultDomain={domain} onDone={() => setOpen(false)} />
    : <button className="btn sm primary" onClick={() => setOpen(true)}>Fix it for me: {ngn(pkg.price)}{pkg.billing === "monthly" ? "/month" : ""}</button>;
}

function Areas({ rep, packages }: { rep: Report; packages: Row["packages"] }) {
  return <>{rep.areas.map((a) => (
    <div key={a.key} className="card stack" style={{ gap: 10 }}>
      <div className="row between" style={{ gap: 10, flexWrap: "wrap" }}>
        <div className="stack" style={{ gap: 2 }}><b style={{ fontSize: 18 }}>{a.label}</b>{a.score == null && <span className="muted small">Not checked: {a.error}</span>}</div>
        <div className="row" style={{ gap: 12 }}><Score n={a.score} />{a.issues.length > 0 && <Fix pkg={packages[FIX[a.key]]} domain={rep.domain} />}</div>
      </div>
      {a.score != null && <IssueList issues={a.issues} />}
    </div>
  ))}</>;
}

export default function ReportPage() {
  const { id } = useParams<{ id: string }>();
  const [poll, setPoll] = useState(false);
  const { data: r, error, reload } = useApi<Row>(`/api/account/website-reports/${id}`, poll ? 5000 : 0);
  const running = r?.recheck_status === "running";
  if (running !== poll) setPoll(running);
  if (error) return <div className="banner warn">{error}</div>;
  if (!r) return <p className="muted">Loading…</p>;
  const res = r.result;
  return (
    <>
      <Link href="/account/website-reports" className="small">← Website reports &amp; backups</Link>
      <div className="card row between" style={{ gap: 16, flexWrap: "wrap" }}>
        <div className="stack" style={{ gap: 4 }}>
          <h1 style={{ fontSize: 26, margin: 0 }}>{TITLE[r.kind]}: {r.domain}</h1>
          <span className="muted small">{date(r.rechecked_at ?? r.created_at)}{r.kind === "audit" && res ? ` · ${res.pages.length} pages checked` : ""}{r.kind === "competitor" && res ? ` · you came ${res.rank} of ${res.of}` : ""}</span>
        </div>
        <Score n={r.score} big />
      </div>

      {r.kind === "audit" && r.compare && <BeforeNow c={r.compare} />}
      {r.kind === "audit" && r.status === "done" && <Recheck r={r} reload={reload} />}
      {r.kind === "audit" && res && <>
        <div className="card stack" style={{ gap: 8 }}>
          <b>Score parts</b>
          <span className="small">Your pages: <b style={{ color: colour(res.pagesScore) }}>{res.pagesScore}</b> · Home page Website Report: <b style={{ color: colour(res.report.score) }}>{res.report.score}</b></span>
          {res.issues.length > 0 && <>
            <b style={{ marginTop: 6 }}>What to fix first</b>
            <ol style={{ margin: 0, paddingLeft: 20 }} className="small">{(res.issues as PageIssue[]).slice(0, 5).map((i) => <li key={i.code}>{i.title} ({i.pages.length} page{i.pages.length === 1 ? "" : "s"})</li>)}</ol>
          </>}
        </div>
        <h2 style={{ fontSize: 22 }}>Problems across your pages</h2>
        {res.issues.length === 0 ? <div className="card small" style={{ color: "var(--ok)" }}>No problems found on the pages we checked.</div> : (res.issues as PageIssue[]).map((i) => (
          <div key={i.code} className="card stack" style={{ gap: 6 }}>
            <div className="row" style={{ gap: 8 }}><span className={`tag ${LEVEL[i.level][1]}`}>{LEVEL[i.level][0]}</span><b>{i.title}</b><span className="muted small">{i.links ? `${i.links.length} link${i.links.length === 1 ? "" : "s"}` : `${i.pages.length} page${i.pages.length === 1 ? "" : "s"}`}</span></div>
            <span className="soft small">{i.description}</span>
            <span className="small"><b>How to fix:</b> {i.advice}</span>
            {i.links ? (
              <details><summary className="small">The links</summary><ul className="small" style={{ margin: "6px 0 0", paddingLeft: 18, wordBreak: "break-all" }}>{i.links.map((l) => <li key={l.url}><a href={l.url} target="_blank" rel="noopener noreferrer">{l.url}</a> <span className="muted">({typeof l.status === "number" ? `error ${l.status}` : l.status}), on <a href={l.on} target="_blank" rel="noopener noreferrer">{l.on}</a></span></li>)}</ul></details>
            ) : <details><summary className="small">The pages</summary><ul className="small" style={{ margin: "6px 0 0", paddingLeft: 18, wordBreak: "break-all" }}>{i.pages.map((p) => <li key={p}><a href={p} target="_blank" rel="noopener noreferrer">{p}</a></li>)}</ul></details>}
          </div>
        ))}
        <h2 style={{ fontSize: 22 }}>Every page we checked</h2>
        <div className="card flush tscroll">
          <table className="t">
            <thead><tr><th>Page</th><th>Answer</th><th>Time</th><th>Words</th></tr></thead>
            <tbody>{(res.pages as Page[]).map((p) => (
              <tr key={p.url}>
                <td className="small" style={{ wordBreak: "break-all", maxWidth: 380 }}><a href={p.url} target="_blank" rel="noopener noreferrer">{p.title || p.url}</a>{p.title && <div className="muted xs">{p.url}</div>}</td>
                <td className="small">{p.status >= 200 && p.status < 400 ? <span style={{ color: "var(--ok)" }}>OK</span> : <span style={{ color: "var(--bad)" }}>{p.status || p.error || "No answer"}</span>}</td>
                <td className="small" style={{ color: p.ms > 3000 ? "var(--warn)" : undefined }}>{(p.ms / 1000).toFixed(1)} s</td>
                <td className="small">{p.words ?? "—"}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <h2 style={{ fontSize: 22 }}>Home page Website Report</h2>
        <Areas rep={res.report} packages={r.packages} />
      </>}

      {r.kind === "competitor" && res && <>
        <div className="card flush tscroll">
          <table className="t">
            <thead><tr><th>Area</th><th>{r.domain} (you)</th>{res.competitors.map((c: any) => <th key={c.domain}>{c.domain}</th>)}</tr></thead>
            <tbody>
              <tr><td><b>Overall</b></td><td><Score n={res.you.score} /></td>{res.competitors.map((c: any) => <td key={c.domain}>{c.score == null ? <span className="muted xs">Couldn&apos;t check: {c.error}</span> : <Score n={c.score} />}</td>)}</tr>
              {res.gaps.map((g: any) => (
                <tr key={g.key}><td className="small">{g.label}</td><td><Score n={g.you} /></td>{res.competitors.map((c: any) => <td key={c.domain}><Score n={c.areas.find((x: any) => x.key === g.key)?.score ?? null} /></td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card stack" style={{ gap: 10 }}>
          <b>Where they beat you</b>
          {res.gaps.filter((g: any) => g.behind > 0).length === 0 ? <span className="small" style={{ color: "var(--ok)" }}>You match or beat every competitor in every area. Keep it that way with Website Care.</span>
            : res.gaps.filter((g: any) => g.behind > 0).sort((a: any, b: any) => b.behind - a.behind).map((g: any) => (
              <div key={g.key} className="row between" style={{ gap: 10, flexWrap: "wrap", paddingTop: 8, borderTop: "1px solid var(--border)" }}>
                <span className="small"><b>{g.label}</b>: {g.bestDomain} scores {g.best}, you score {g.you} ({g.behind} points behind)</span>
                <Fix pkg={r.packages[g.fix]} domain={r.domain} />
              </div>
            ))}
        </div>
        <h2 style={{ fontSize: 22 }}>Your website in detail</h2>
        <Areas rep={res.you} packages={r.packages} />
      </>}

      {r.kind === "care" && res && <Areas rep={res} packages={r.packages} />}
      {!res && <div className="banner warn">This report isn&apos;t ready.</div>}
    </>
  );
}
