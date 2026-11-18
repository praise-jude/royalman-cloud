"use client";
import { useEffect, useRef, useState } from "react";
import { api, ago, short, useApi } from "@/lib/api";
import { C, Card, Loading, Rules, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

// Deploys of Royalman Cloud itself (push-to-deploy on the server): history and the full build log of each.
const STATUS: Record<string, [string, string]> = {
  running: ["Deploying", C.gold], live: ["Live", C.ok], failed: ["Failed — site untouched", C.bad], rolled_back: ["Rolled back", C.warn],
};
const STEP: Record<string, string> = { cloning: "cloning from GitHub", testing: "running tests", building: "building the websites", "going live": "going live" };
const dur = (s?: number | null) => (s == null ? "—" : s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`);

// Follows one deploy's log: fetches only the new bytes every 2 seconds while the deploy runs.
function BuildLog({ id, running }: { id: string; running: boolean }) {
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const next = useRef(0);
  const box = useRef<HTMLPreElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    next.current = 0; setText(""); setErr(null);
    let stop = false;
    const pull = async () => {
      try {
        for (let more = true; more && !stop;) {
          const r = await api<{ text: string; next: number; size: number }>("GET", `/api/platform/deploys/${id}/log?from=${next.current}`);
          if (r.text) setText((t) => t + r.text);
          more = r.next < r.size;
          next.current = r.next;
        }
      } catch (e: any) { setErr(e.message); }
    };
    pull();
    const t = running ? setInterval(pull, 2000) : null;
    return () => { stop = true; if (t) clearInterval(t); };
  }, [id, running]);
  useEffect(() => { if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight; }, [text]);
  return (
    <pre ref={box} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}
      className="mono" style={{ margin: 0, padding: "12px 16px", maxHeight: 520, overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 11.5, lineHeight: 1.55, background: "rgba(0,0,0,.35)", color: "rgba(236,237,239,.85)", borderTop: "1px solid rgba(255,255,255,.06)" }}>
      {err ? `Couldn't load the log: ${err}` : text || "Loading the build log…"}
    </pre>
  );
}

export default function Deploys() {
  const { data, error, reload } = useApi<any>("/api/platform/deploys", { interval: 5000 });
  const { run } = useActions();
  const can = useCan();
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;
  const list: any[] = data.history;
  const live = list.find((d) => d.status === "live");
  const running = list.find((d) => d.status === "running");
  const shown = open ?? list[0]?.id ?? null;
  const commitUrl = (sha: string) => `https://github.com/${data.repo}/commit/${sha}`;
  const deployNow = () => run(async () => { await api("POST", "/api/platform/deploys/run", {}); reload(); }, "Requested — the server starts within a few seconds");

  if (!data.enabled) {
    return <div className="screen"><Card title="Deploys">Push-to-deploy isn't set up on this server yet.</Card></div>;
  }
  return (
    <div className="screen" style={{ gap: 14 }}>
      <div className="grid g220">
        <div className="card">
          <div className="label">Live now</div>
          <div style={{ fontSize: 18, fontWeight: 700, margin: "8px 0 4px" }}>{live ? <a href={commitUrl(live.sha)} target="_blank" rel="noreferrer" className="mono">{short(live.sha)}</a> : "—"}</div>
          <div className="small" style={{ color: "rgba(236,237,239,.5)", lineHeight: 1.45 }}>{live ? `${live.message ?? ""} · ${ago(live.finishedAt)}` : "Nothing deployed yet"}</div>
        </div>
        <div className="card">
          <div className="label">Follows</div>
          <div style={{ fontSize: 18, fontWeight: 700, margin: "8px 0 4px" }}>{data.branch}</div>
          <div className="small" style={{ color: "rgba(236,237,239,.5)", lineHeight: 1.45 }}><a href={`https://github.com/${data.repo}/commits/${data.branch}`} target="_blank" rel="noreferrer">{data.repo}</a> · checked every minute</div>
        </div>
        <div className="card">
          <div className="label">Deploy</div>
          <div style={{ fontSize: 18, fontWeight: 700, margin: "8px 0 4px", color: running ? C.gold : undefined }}>{running ? `Deploying ${short(running.sha)}…` : data.requested ? "Requested…" : "Idle"}</div>
          <button className="btn sm" disabled={!can("automation.manage") || !!running || !!data.requested} onClick={deployNow}>Deploy now</button>
          <div className="small" style={{ color: "rgba(236,237,239,.5)", lineHeight: 1.45, marginTop: 8 }}>Redeploys the latest commit on {data.branch}.</div>
        </div>
      </div>

      <Card flush title="Deploys" note="Newest first · click one to see its full build log">
        {list.length === 0 && <div className="empty">No deploys yet — push a commit to {data.branch} or press Deploy now.</div>}
        {list.map((d) => {
          const [label, color] = STATUS[d.status] ?? [d.status, C.dim];
          const isOpen = shown === d.id;
          return (
            <div key={d.id}>
              <button className="trow collapse" onClick={() => setOpen(isOpen ? "" : d.id)} aria-expanded={isOpen}
                style={{ gridTemplateColumns: "110px 74px minmax(0,1fr) 150px 70px 90px", width: "100%", textAlign: "left", background: isOpen ? "rgba(255,255,255,.03)" : "transparent", border: 0, cursor: "pointer", color: "inherit", font: "inherit" }}>
                <span style={{ display: "flex", alignItems: "center", gap: 7 }}><span className="dot" style={{ background: color }} /><span className="small" style={{ fontWeight: 600, color }}>{label}</span></span>
                <span className="mono small">{short(d.sha)}</span>
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: "block", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d.message ?? "…"}</span>
                  <span className="note" style={{ marginTop: 0 }}>{d.status === "running" ? `Now ${STEP[d.step] ?? d.step ?? "starting"}…` : d.error ?? d.trigger}</span>
                </span>
                <span className="small" style={{ color: C.dim }}>{d.trigger}</span>
                <span className="small" style={{ color: C.dim }}>{dur(d.durationSec)}</span>
                <span className="note" style={{ marginTop: 0 }}>{ago(d.startedAt)}</span>
              </button>
              {isOpen && (
                <div>
                  <div className="small" style={{ display: "flex", gap: 14, padding: "8px 16px", color: C.dim, flexWrap: "wrap" }}>
                    <span>Full build log{d.status === "running" ? " · live" : ""}</span>
                    <a href={commitUrl(d.sha)} target="_blank" rel="noreferrer">View commit on GitHub ↗</a>
                    {d.previous && <span>replaced {short(d.previous)}</span>}
                  </div>
                  <BuildLog id={d.id} running={d.status === "running"} />
                </div>
              )}
            </div>
          );
        })}
      </Card>

      <Rules title="How deploys work" items={[
        "Every minute the server checks GitHub for a new commit on the branch it follows.",
        "A new commit is cloned, tested and built on the side while the live site keeps serving.",
        "A website whose code didn't change is not built again: its live build is copied (seconds instead of minutes). The tests always run.",
        "Only if every test passes and both websites are ready does it go live (a few seconds' restart).",
        "After going live the shop, customer API and admin dashboard must answer; if not, the previous version is put back automatically.",
        "Each result is also sent to Telegram.",
      ]} />
    </div>
  );
}
