"use client";
import { useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, useActions } from "@/components/ui";
import { QuickCheck } from "@/components/quick-check";

// Website reports (routes/client-reports-admin.js): check a client's website against a competitor and send them the result.
type Report = { id: string; domain: string; competitor: string | null; client: string; email: string | null; status: "running" | "done" | "failed"; error: string | null; score: number | null;
  rivalScore: number | null; before: number | null; speed: number | null; safety: string | null; positions: number; monthly: boolean; at: string; sentAt: string | null; link: string };
type Data = { googleKey: boolean; shareWith: string | null; reports: Report[] };

const blank = { website: "", competitor: "", clientName: "", email: "", fullDetail: false, monthly: false };

export default function WebsiteReports() {
  const { run } = useActions();
  const { data, error, reload } = useApi<Data>("/api/website-reports", { interval: 8000 });
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [to, setTo] = useState<Record<string, string>>({});
  if (!data) return <Loading error={error} />;

  const make = async () => {
    setBusy(true);
    if (await run(() => api("POST", "/api/website-reports", f), "Checking now — it takes about a minute")) { setF(blank); reload(); }
    setBusy(false);
  };
  const act = async (path: string, body: unknown, ok: string) => { if (await run(() => api("POST", path, body), ok)) reload(); };
  const tick = (key: "fullDetail" | "monthly", label: string) => (
    <label className="small" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.checked })} /> {label}</label>
  );

  return (
    <div className="screen" style={{ gap: 14 }}>
      <QuickCheck />

      <Card title="New report" note="Type your client's website. Add a competitor to show them who is ahead. Takes about a minute.">
        <div style={{ display: "grid", gap: 8, maxWidth: 640 }}>
          <input className="input" placeholder="Client's website, e.g. mybusiness.com.ng" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} />
          <input className="input" placeholder="Competitor's website (optional)" value={f.competitor} onChange={(e) => setF({ ...f, competitor: e.target.value })} />
          <input className="input" placeholder="Client's name (optional)" value={f.clientName} onChange={(e) => setF({ ...f, clientName: e.target.value })} maxLength={120} />
          <input className="input" type="email" placeholder="Client's email (optional)" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          {tick("fullDetail", "This client has paid: show them what each problem is")}
          {tick("monthly", "Email them a new report every month, automatically")}
          <div><button className="btn sm primary" disabled={busy || f.website.trim().length < 3 || (f.monthly && !f.email.includes("@"))} onClick={make}>{busy ? "Starting…" : "Make report"}</button></div>
        </div>
      </Card>

      <Card title={`Reports · ${data.reports.length}`} note="Open a report to check it, then send it. The client can save it as a PDF.">
        {!data.reports.length && <div className="small" style={{ color: C.dim }}>None yet.</div>}
        <div style={{ display: "grid", gap: 14 }}>{data.reports.map((r) => (
          <div key={r.id} style={{ display: "grid", gap: 6, borderTop: "1px solid rgba(255,255,255,.06)", paddingTop: 10 }}>
            <span>
              <b>{r.domain}</b>
              {r.status === "running" && <span className="small" style={{ color: C.warn }}> · checking…</span>}
              {r.status === "failed" && <span className="small" style={{ color: C.bad }}> · couldn&apos;t check it: {r.error}</span>}
              {r.status === "done" && <> · score <b>{r.score}</b>
                {r.rivalScore !== null && <span> · {r.competitor} <b>{r.rivalScore}</b></span>}
                {r.before !== null && <span className="small" style={{ color: C.dim }}> · was {r.before}</span>}
                {r.speed !== null && <span className="small" style={{ color: C.dim }}> · phone speed {r.speed}</span>}
                {r.safety === "flagged" && <b style={{ color: C.bad }}> · Google says DANGEROUS</b>}
                {r.positions > 0 && <span className="small" style={{ color: C.dim }}> · {r.positions} Google positions</span>}
              </>}
              <span className="small" style={{ color: C.dim }}> · {ago(r.at)}{r.sentAt ? ` · sent to ${r.email}` : ""}{r.monthly ? " · monthly" : ""}</span>
            </span>
            {r.status === "done" && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <a className="btn sm" href={r.link} target="_blank" rel="noreferrer">Open</a>
                <input className="input" type="email" style={{ flex: "0 1 240px" }} placeholder="Client's email" value={to[r.id] ?? r.email ?? ""} onChange={(e) => setTo({ ...to, [r.id]: e.target.value })} />
                <button className="btn sm primary" disabled={!(to[r.id] ?? r.email ?? "").includes("@")} onClick={() => act(`/api/website-reports/${r.id}/send`, { email: (to[r.id] ?? r.email ?? "").trim() }, "Report sent")}>Send</button>
                {(r.email || r.monthly) && <button className="btn sm" onClick={() => act(`/api/website-reports/${r.id}/monthly`, { on: !r.monthly }, r.monthly ? "Monthly emails stopped" : "Will be sent every month")}>{r.monthly ? "Stop monthly" : "Send monthly"}</button>}
              </div>
            )}
          </div>
        ))}</div>
      </Card>

      <Card title="Extra checks" note="These come from Google. A report leaves a part out until it's set up.">
        <div className="small" style={{ display: "grid", gap: 6 }}>
          <span><b>Speed test and hacked-website check:</b> {data.googleKey ? "on. They're in every report, or use Quick check at the top." : "need a Google API key on the server."}</span>
          <span><b>Google positions:</b> the client adds {data.shareWith ? <b>{data.shareWith}</b> : "our Search Console robot address"} as a user in their Google Search Console.</span>
        </div>
      </Card>
    </div>
  );
}
