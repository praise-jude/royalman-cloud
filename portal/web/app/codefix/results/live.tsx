"use client";
import { useApi } from "@/lib/api";

type Data = { repairs: number; repairs30: number; people: number; people30: number; tokens: number; answers: number; worked: number; workedRate: number | null; files: number;
  apps: Record<string, number>; modes: Record<string, number>; languages: { name: string; files: number }[]; updatedAt: string };

const APPS: Record<string, string> = { web: "Website", vscode: "VS Code", chrome: "Chrome", github: "GitHub" };
const MODES: Record<string, string> = { fix: "Fix and build", teach: "Learn (student)", design: "Design", site: "Website problems" };
const n = (v: number) => v.toLocaleString("en-NG");

export function LiveResults() {
  const { data: d, error } = useApi<Data>("/api/public/codefix/results", 60_000);
  if (error) return <div className="banner warn">{error}</div>;
  if (!d) return <p className="muted">Loading…</p>;
  const Cards = ({ items }: { items: [string, string][] }) => (
    <div className="grid g4" style={{ marginTop: 10 }}>
      {items.map(([l, v]) => <div key={l} className="card"><div className="xs muted">{l}</div><div className="stat" style={{ fontSize: 22 }}>{v}</div></div>)}
    </div>
  );
  const list = (o: Record<string, number>, names: Record<string, string>) => Object.entries(o).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${names[k] ?? k} ${n(v)}`).join(" · ");
  return (
    <div className="stack" style={{ gap: 6 }}>
      <Cards items={[["Repairs and builds", n(d.repairs)], ["People helped", n(d.people)], ["Files written or fixed", n(d.files)], ["Answers marked “It worked”", n(d.worked)]]} />
      <h2 style={{ margin: "18px 0 0" }}>Last 30 days</h2>
      <Cards items={[["Repairs and builds", n(d.repairs30)], ["People helped", n(d.people30)], ["“It worked” rate", d.workedRate == null ? "not enough yet" : `${d.workedRate}%`], ["AI tokens used", n(d.tokens)]]} />
      {!!d.languages.length && <div className="small" style={{ marginTop: 12 }}><b>Languages in the files CodeFix wrote:</b> {d.languages.map((l) => `${l.name} ${n(l.files)}`).join(" · ")}</div>}
      {!!Object.keys(d.apps).length && <div className="small"><b>Conversations by app:</b> {list(d.apps, APPS)}</div>}
      {!!Object.keys(d.modes).length && <div className="small"><b>What people asked for:</b> {list(d.modes, MODES)}</div>}
      <div className="xs muted">Updated {new Date(d.updatedAt).toLocaleString("en-GB", { timeZone: "Africa/Lagos" })} (Lagos time)</div>
    </div>
  );
}
