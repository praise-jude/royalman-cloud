"use client";
import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { date, ngn, useApi } from "@/lib/api";
import { ServiceOrderForm } from "@/components/service-order";
import type { ServicePackage } from "@/lib/services";

type Level = "critical" | "important" | "minor";
type Issue = { code: string; level: Level; title: string | null; description: string | null; advice: string | null };
type Area = { key: string; label: string; score: number | null; error?: string; counts: Record<Level, number>; issues: Issue[] };
type Report = { domain: string; score: number; counts: Record<Level, number>; areas: Area[]; priorities: string[] };
type Page = { url: string; status: number; ms: number; error: string | null; title: string | null; words: number | null };
type PageIssue = Issue & { pages: string[] };
type Row = { id: string; kind: "audit" | "competitor" | "care"; domain: string; status: string; score: number | null; result: any; created_at: string; packages: Record<string, ServicePackage> };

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
  const { data: r, error } = useApi<Row>(`/api/account/website-reports/${id}`);
  if (error) return <div className="banner warn">{error}</div>;
  if (!r) return <p className="muted">Loading…</p>;
  const res = r.result;
  return (
    <>
      <Link href="/account/website-reports" className="small">← Website reports &amp; backups</Link>
      <div className="card row between" style={{ gap: 16, flexWrap: "wrap" }}>
        <div className="stack" style={{ gap: 4 }}>
          <h1 style={{ fontSize: 26, margin: 0 }}>{TITLE[r.kind]}: {r.domain}</h1>
          <span className="muted small">{date(r.created_at)}{r.kind === "audit" && res ? ` · ${res.pages.length} pages checked` : ""}{r.kind === "competitor" && res ? ` · you came ${res.rank} of ${res.of}` : ""}</span>
        </div>
        <Score n={r.score} big />
      </div>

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
            <div className="row" style={{ gap: 8 }}><span className={`tag ${LEVEL[i.level][1]}`}>{LEVEL[i.level][0]}</span><b>{i.title}</b><span className="muted small">{i.pages.length} page{i.pages.length === 1 ? "" : "s"}</span></div>
            <span className="soft small">{i.description}</span>
            <span className="small"><b>How to fix:</b> {i.advice}</span>
            <details><summary className="small">The pages</summary><ul className="small" style={{ margin: "6px 0 0", paddingLeft: 18, wordBreak: "break-all" }}>{i.pages.map((p) => <li key={p}><a href={p} target="_blank" rel="noopener noreferrer">{p}</a></li>)}</ul></details>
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
