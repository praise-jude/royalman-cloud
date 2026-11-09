"use client";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, Rules, Toggle, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

const COLOR: Record<string, string> = { ok: C.ok, warn: C.warn, bad: C.bad, off: C.dim };
const WORD: Record<string, string> = { ok: "OK", warn: "Check", bad: "Problem", off: "Off" };
const BY: Record<string, string> = { supervisor: "Supervisor", maintenance: "Maintenance", watchdog: "Watchdog" };

// Wording per server type: the Windows PC is kept going by the supervisor + watchdog, the Linux VPS by systemd.
const TEXT = {
  windows: {
    first: "The supervisor on the server PC sends the first report a few minutes after it starts.",
    stale: "Nothing for over 30 minutes — the supervisor may be stopped. The watchdog restarts it within 5 minutes.",
    host: "the server PC", queued: "Requested — the server PC runs it within a minute",
    by: "Done by the supervisor, maintenance and the watchdog. History below.",
    needs: "These can’t be repaired automatically — usually they need administrator rights on the server PC.",
    rulesTitle: "Always on (supervisor)",
    rules: [
      "Restarts any service that crashes, waiting longer each time if it keeps crashing.",
      "Restarts a service that is running but has not answered for 5 minutes.",
      "Restarts the Cloudflare tunnel when the sites answer on the PC but not from the internet.",
      "Keeps the PC awake and runs the daily backup.",
      "Never two copies: a new supervisor exits if one is already running.",
    ],
  },
  linux: {
    first: "The server's maintenance timer sends the first report within 10 minutes of setup.",
    stale: "Nothing for over 30 minutes — the maintenance timer may have stopped. On the server: systemctl status royalman-maintenance.timer",
    host: "the server", queued: "Requested — the server runs it within 2 minutes",
    by: "Done by the server's maintenance check. History below.",
    needs: "These can’t be repaired automatically — run the command on the server (as root).",
    rulesTitle: "Always on (server)",
    rules: [
      "systemd restarts any Royalman service within seconds if it crashes.",
      "The shop, APIs, admin dashboard, database and Cloudflare tunnel all start by themselves after a reboot or power cut.",
      "Security updates install automatically.",
      "The database is backed up every night and 14 days of backups are kept.",
      "Only SSH is open; password login is off and repeated failed logins are blocked.",
    ],
  },
};

export default function Maintenance() {
  const { data, error, reload } = useApi<any>("/api/maintenance", { interval: 30000 });
  const { run } = useActions();
  const can = useCan();
  if (!data) return <Loading error={error} />;
  const t = TEXT[data.platform === "windows" ? "windows" : "linux"];
  const r = data.report;
  const checks: any[] = r?.checks ?? [];
  const needs = checks.filter((c) => c.needsYou);
  const bad = checks.filter((c) => c.status === "bad").length, warn = checks.filter((c) => c.status === "warn").length;
  const queued = data.runRequestedAt && (!r || new Date(data.runRequestedAt) > new Date(r.at));
  const repairs24h = data.history.filter((h: any) => Date.now() - new Date(h.at).getTime() < 86400e3).length;

  const toggle = (key: string) => run(async () => { await api("PUT", "/api/maintenance/settings", { autoFix: { [key]: !data.autoFix[key] } }); reload(); }, data.autoFix[key] ? "Auto-fix off" : "Auto-fix on");
  const runNow = () => run(async () => { await api("POST", "/api/maintenance/run"); reload(); }, t.queued);

  return (
    <div className="screen" style={{ gap: 14 }}>
      <div className="grid g220">
        <div className="card">
          <div className="label">Health</div>
          <div style={{ fontSize: 18, fontWeight: 700, letterSpacing: "-.02em", margin: "8px 0 4px", color: !r || r.stale || bad ? C.bad : warn ? C.warn : C.ok }}>
            {!r ? "No report yet" : r.stale ? "Not reporting" : bad ? `${bad} problem${bad > 1 ? "s" : ""}` : warn ? `${warn} to check` : "All good"}
          </div>
          <div className="small" style={{ color: "rgba(236,237,239,.5)", lineHeight: 1.45 }}>
            {!r ? t.first : r.stale ? t.stale : `${checks.length} checks on ${r.host ?? t.host}`}
          </div>
        </div>
        <div className="card">
          <div className="label">Last check</div>
          <div style={{ fontSize: 18, fontWeight: 700, letterSpacing: "-.02em", margin: "8px 0 4px" }}>{r ? ago(r.at) : "—"}</div>
          <div className="small" style={{ color: "rgba(236,237,239,.5)", lineHeight: 1.45, marginBottom: 10 }}>Runs every 10 minutes.{queued ? " A run is queued." : ""}</div>
          <button className="btn sm" disabled={!can("automation.manage") || queued} onClick={runNow}>{queued ? "Queued…" : "Run now"}</button>
        </div>
        <div className="card">
          <div className="label">Repairs, last 24 h</div>
          <div style={{ fontSize: 18, fontWeight: 700, letterSpacing: "-.02em", margin: "8px 0 4px" }}>{repairs24h}</div>
          <div className="small" style={{ color: "rgba(236,237,239,.5)", lineHeight: 1.45 }}>{t.by}</div>
        </div>
      </div>

      {needs.length > 0 && (
        <Card flush title="Needs you" note={t.needs}>
          {needs.map((c) => (
            <div key={c.key} className="row" style={{ alignItems: "flex-start" }}>
              <span className="dot" style={{ background: COLOR[c.status], marginTop: 5 }} />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", fontSize: 12.5, fontWeight: 600 }}>{c.title}</span>
                <span className="note">{c.detail}</span>
                <pre className="mono small" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: "8px 0 0", padding: "8px 10px", borderRadius: 8, background: "rgba(255,255,255,.04)", color: "rgba(236,237,239,.8)" }}>{c.needsYou}</pre>
              </span>
            </div>
          ))}
        </Card>
      )}

      <div className="grid g340">
        <Card flush title="Checks" note="Auto-fix on = repaired by itself when found. Turning it off only reports the problem.">
          {checks.length === 0 && <div className="empty">No checks reported yet.</div>}
          {checks.map((c) => (
            <div key={c.key} className="row" style={{ padding: "9px 16px" }}>
              <span className="dot" style={{ background: COLOR[c.status] }} />
              <span style={{ flex: 1, minWidth: 160 }}>
                <span style={{ display: "block", fontSize: 12.5, fontWeight: 600 }}>{c.title} <span className="small" style={{ fontWeight: 600, color: COLOR[c.status], marginLeft: 4 }}>{WORD[c.status]}</span></span>
                <span className="note">{c.detail}</span>
              </span>
              {c.key in data.repairs ? (
                <span style={{ display: "flex", alignItems: "center", gap: 8 }} title={data.repairs[c.key]}>
                  <span className="small" style={{ width: 56, textAlign: "right", color: data.autoFix[c.key] ? C.gold : C.dim }}>{data.autoFix[c.key] ? "Auto-fix" : "Report"}</span>
                  <Toggle on={!!data.autoFix[c.key]} label={`Auto-fix ${c.title}`} disabled={!can("automation.manage")} onClick={() => toggle(c.key)} />
                </span>
              ) : <span className="small" style={{ width: 106, textAlign: "right", color: C.dim }}>Report only</span>}
            </div>
          ))}
        </Card>

        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <Rules title={t.rulesTitle} items={t.rules} />
          <Card title="What each auto-fix does">
            {Object.entries(data.repairs).map(([k, v]: any) => (
              <div key={k} className="li" style={{ lineHeight: 1.5 }}><span style={{ color: data.autoFix[k] ? C.gold : C.dim, fontWeight: 800 }}>{data.autoFix[k] ? "●" : "○"}</span><span style={{ color: "rgba(236,237,239,.75)" }}>{v}</span></div>
            ))}
          </Card>
        </div>
      </div>

      <Card flush title="Repair history" note="Latest 100 repairs.">
        {data.history.length === 0 && <div className="empty">Nothing has needed repairing yet.</div>}
        {data.history.map((h: any, i: number) => (
          <div key={i} className="trow collapse" style={{ gridTemplateColumns: "minmax(160px,1.6fr) minmax(0,1.4fr) 96px 70px 96px" }}>
            <span style={{ fontWeight: 600 }}>{h.what}</span>
            <span style={{ color: "rgba(236,237,239,.6)", fontSize: 12 }}>{h.detail ?? ""}</span>
            <span className="small" style={{ color: C.dim }}>{BY[h.by] ?? h.by}</span>
            <span className="small" style={{ fontWeight: 600, color: h.ok ? C.ok : C.bad }}>{h.ok ? "Done" : "Failed"}</span>
            <span className="note" style={{ marginTop: 0 }}>{ago(h.at)}</span>
          </div>
        ))}
      </Card>
    </div>
  );
}
