"use client";
import { api, useApi } from "@/lib/api";
import { C, Card, Loading, Rules, Status, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

const SVC_C: Record<string, string> = { RUNNING: C.ok, PAUSED: C.warn, DEPLOYED: C.ok, CONNECTED: C.ok, ON: C.ok, DISCONNECTED: C.bad, STOPPED: C.bad, "NOT ANSWERING": C.bad, CHECKING: C.warn };
const MODES = [
  { key: "metaapi", name: "A · MetaAPI cloud", tag: "RECOMMENDED", desc: "Your Forex AI workers connect to MetaAPI with an API token. MetaAPI hosts the MT4/MT5 terminals. Nothing Windows-related to run yourself.", flow: "forex-worker → MetaAPI (WebSocket) → broker" },
  { key: "mt5", name: "B · Self-hosted MT5", tag: "NO THIRD PARTY", desc: "Run MetaTrader 5 terminals on a Windows VPS near your broker. Forex AI talks to them over the private network. More work to maintain.", flow: "forex-worker → WireGuard → Windows VPS (MT5) → broker" },
];

export default function Forex() {
  const { data, error, reload } = useApi<any>("/api/forex", { interval: 20000 });
  const can = useCan();
  const { run, setModal, modalEl } = useActions();
  if (!data) return <Loading error={error} />;
  const manage = can("forex.manage");

  const setMode = (mode: string) => manage && mode !== data.mode && run(async () => { await api("POST", "/api/forex/mode", { mode }); reload(); }, "Data source switched");
  const executor = (a: any) => a.executorEnabled
    ? run(async () => { await api("POST", `/api/forex/accounts/${a.id}/executor`, { enabled: false }); reload(); }, `Order execution off for ${a.name}`)
    : setModal({
      title: `Enable order execution on ${a.name}?`, cta: "Request approval", danger: true, word: a.id,
      body: <>{a.live ? <b style={{ color: "#FF8A7D" }}>This is a LIVE money account. </b> : null}Orders are placed only within these limits, only after an Admin approves in the Control Center, and only while FOREX_EXECUTION_ENABLED=true on the server{data.executionEnabledGlobally ? "" : " (currently false)"}.</>,
      fields: [{ key: "maxLot", label: "Max lot size per order", placeholder: "0.10" }, { key: "dailyLoss", label: "Daily loss limit (account currency)", placeholder: "50" }],
      run: async (v) => { await run(() => api("POST", `/api/forex/accounts/${a.id}/executor`, { enabled: true, confirm: v.confirm, maxLot: Number(v.maxLot), dailyLossLimit: Number(v.dailyLoss) }), "Requested"); reload(); },
    });

  return (
    <div className="screen">
      <div className="card gold" style={{ fontSize: 12, lineHeight: 1.6, color: "rgba(236,237,239,.75)", padding: "14px 16px" }}><b style={{ color: "var(--gold-hover)" }}>How this works:</b> MetaAPI is a cloud service you connect to, not software you install. Your server runs the Forex AI workers that hold a live connection to MetaAPI, which talks to your MT4/MT5 broker accounts. If you want no third party, run your own MT5 terminals on a Windows VPS (option B).</div>
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(300px,100%),1fr))" }}>
        {MODES.map((m) => {
          const on = data.mode === m.key;
          return (
            <button key={m.key} className={`tile ${on ? "on" : ""}`} style={{ padding: 16, borderRadius: 12, gap: 8, background: on ? "rgba(233,185,73,.07)" : "var(--surface)" }} onClick={() => setMode(m.key)} disabled={!manage && !on}>
              <span style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}><span className="title">{m.name}</span><span style={{ fontSize: 10, fontWeight: 700, letterSpacing: ".04em", color: on ? C.gold : C.dim }}>{m.tag}</span></span>
              <span className="small" style={{ color: "rgba(236,237,239,.6)", lineHeight: 1.5 }}>{m.desc}</span>
              <span className="mono" style={{ fontSize: 10.5, color: "rgba(236,237,239,.4)" }}>{m.flow}</span>
            </button>
          );
        })}
      </div>
      <div className="grid g340">
        <Card flush title="Trading accounts">
          {data.accounts.map((a: any) => (
            <div key={a.id} className="row">
              <span style={{ flex: 1, minWidth: 150 }}><span style={{ display: "block", fontSize: 12.5, fontWeight: 600 }}>{a.name}</span><span className="mono note">{a.meta}{a.executorEnabled ? ` · executor ON (max ${a.maxLot} lot, loss ≤ ${a.dailyLossLimit})` : ""}</span></span>
              <span className="note" style={{ marginTop: 0, color: "rgba(236,237,239,.6)" }}>{a.region}</span>
              <Status color={SVC_C[a.status] ?? C.dim} size={11}>{a.status}</Status>
              {manage && <button className={`btn sm ${a.executorEnabled ? "danger" : ""}`} onClick={() => executor(a)}>{a.executorEnabled ? "Stop trading" : "Allow trading…"}</button>}
            </div>
          ))}
        </Card>
        <Card title="Forex AI on this server" action={can("app.settings") ? <a className="btn sm" href="/my-apps?app=forex-ai">Deployments · logs · variables</a> : undefined} note="Running here since 3 Dec 2026 (moved from Railway). Open it at forex.royalmancloud.com · restarted by itself if it stops · alerts on Telegram">
          {data.services.map((s: any) => (
            <div key={s.name} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "9px 0", borderTop: "1px solid var(--line)", fontSize: 12 }}>
              <span><span className="mono" style={{ display: "block", fontWeight: 600 }}>{s.name}</span><span className="note" style={{ color: "rgba(236,237,239,.5)" }}>{s.what}</span></span>
              <span style={{ fontSize: 11, fontWeight: 700, color: SVC_C[s.status] ?? C.dim, flex: "none" }}>{s.status}</span>
            </div>
          ))}
        </Card>
      </div>
      <Rules title="Safety rules" items={data.rules} />
      {modalEl}
    </div>
  );
}
