"use client";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { api, useApi } from "@/lib/api";
import { C, Card, Loading, useActions } from "@/components/ui";
import { useCan, useMe } from "@/components/shell";

const COLS = "minmax(140px,2fr) minmax(0,1.2fr) 100px 96px 80px";
const DNS_C = (d: string) => (d === "OK" ? C.ok : d === "Private" ? C.gold : d === "Unchecked" ? C.dim : C.warn);
const REC_C: Record<string, string> = { ok: C.ok, bad: C.bad, warn: C.warn };

function Domains() {
  const { data, error, reload } = useApi<any[]>("/api/domains");
  const params = useSearchParams();
  const [diag, setDiag] = useState<any>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const can = useCan();
  const me = useMe();
  const { setModal, modalEl, report } = useActions();

  const check = async (host: string, live = false) => {
    setBusy(host);
    try { setDiag(await api("GET", `/api/domains/${host}/diagnosis${live ? "?live=1" : ""}`)); reload(); } catch (e: any) { setDiag({ host, summary: e.message, records: [] }); }
    setBusy(null);
  };
  useEffect(() => { const d = params.get("diag"); if (d) check(d); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const changeRequest = (host: string) => setModal({
    title: `DNS change request · ${host}`, cta: "Send for approval",
    body: "The dashboard never edits DNS. Once an Admin approves, you get the exact records to set at your registrar.",
    fields: [{ key: "type", label: "Record type", options: ["A", "AAAA", "CNAME", "TXT", "CAA"] }, { key: "name", label: "Name", placeholder: host }, { key: "value", label: "Value", placeholder: "203.0.113.24" }, { key: "reason", label: "Why", placeholder: "Cut over from old hosting" }],
    run: async (v) => { report(await api("POST", `/api/domains/${host}/change-request`, { records: [{ type: v.type || "A", name: v.name || host, value: v.value, ttl: 300 }], reason: v.reason || "change" }), "Sent"); },
  });

  return (
    <div className="screen" style={{ gap: 14 }}>
      <div className="banner">DNS is read and diagnosed here, never changed automatically. Production cutovers go through an approved change request in the Control Center.</div>
      <div className="card flush">
        <div className="thead" style={{ display: "grid", gridTemplateColumns: COLS, gap: 12 }}><span>Domain</span><span>Routes to</span><span>DNS</span><span>SSL</span><span></span></div>
        {!data && <Loading error={error} />}
        {data?.map((d) => (
          <div key={d.host} className="trow collapse" style={{ gridTemplateColumns: COLS }}>
            <span className="mono" style={{ fontSize: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{d.host}</span>
            <span style={{ color: "rgba(236,237,239,.7)" }}>{d.target}</span>
            <span className="status" style={{ color: DNS_C(d.dns) }}><span className="dot" style={{ background: DNS_C(d.dns) }} />{d.dns}</span>
            <span className="small" style={{ color: d.ssl.startsWith("Valid") ? "rgba(236,237,239,.65)" : C.warn }}>{d.ssl}</span>
            <button className="btn sm" onClick={() => check(d.host)} disabled={busy === d.host}>{busy === d.host ? "…" : "Diagnose"}</button>
          </div>
        ))}
      </div>
      {diag && (
        <Card title={`Diagnosis · ${diag.host}`} action={<span style={{ display: "flex", gap: 6 }}>
          {me.demo && <button className="btn sm" onClick={() => check(diag.host, true)}>Live lookup</button>}
          {can("app.settings") && <button className="btn sm" onClick={() => changeRequest(diag.host)}>Request DNS change…</button>}
        </span>}>
          <div className="small" style={{ fontSize: 12, color: "rgba(236,237,239,.55)", marginBottom: 12, lineHeight: 1.5 }}>{diag.summary}</div>
          <div className="code" style={{ lineHeight: 1.8 }}>
            {diag.records?.map((r: any, i: number) => (
              <div key={i} style={{ display: "flex", gap: 14, flexWrap: "wrap", whiteSpace: "normal" }}>
                <span style={{ width: 52, color: C.gold }}>{r.type}</span><span style={{ minWidth: 180 }}>{r.name}</span><span style={{ color: "rgba(236,237,239,.6)" }}>{r.value}</span><span style={{ color: REC_C[r.status] ?? C.dim }}>{r.ok}</span>
              </div>
            ))}
            {diag.ssl?.daysLeft !== undefined && <div style={{ whiteSpace: "normal" }}><span style={{ color: C.gold, display: "inline-block", width: 66 }}>TLS</span>{diag.ssl.issuer} · expires in {diag.ssl.daysLeft} days{diag.ssl.authorized === false ? ` · ${diag.ssl.error}` : ""}</div>}
          </div>
        </Card>
      )}
      {modalEl}
    </div>
  );
}

export default function DomainsPage() { return <Suspense><Domains /></Suspense>; }
