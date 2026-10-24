"use client";
import { api, useApi } from "@/lib/api";
import { C, Card, Loading, Rules, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

const MODE_C: Record<string, string> = { PASSWORD: C.gold, "UPLOAD ONLY": C.ok, INTERNAL: C.dim, "VIEW ONLY": C.warn };
function expiry(iso: string | null) {
  if (!iso) return "no expiry";
  const d = Math.ceil((+new Date(iso) - Date.now()) / 86400000);
  return d <= 0 ? "expired" : d === 1 ? "expires today" : `expires in ${d} days`;
}

export default function Home() {
  const { data, error, reload } = useApi<any>("/api/home", { interval: 60000 });
  const can = useCan();
  const { setModal, modalEl, toast } = useActions();
  if (!data) return <Loading error={error} />;

  const stop = (x: any) => setModal({ title: `Stop sharing “${x.name}”?`, body: "The link stops working immediately for everyone who has it.", cta: "Stop sharing", danger: true,
    run: async () => { await api("DELETE", `/api/home/shares/${encodeURIComponent(x.id)}`); toast(`Stopped sharing ${x.name} · link no longer works`); reload(); } });

  return (
    <div className="screen">
      <div className="grid g280">
        {data.apps.map((h: any) => (
          <div key={h.key} className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
              <div style={{ display: "flex", gap: 11, alignItems: "center" }}>
                <span style={{ width: 36, height: 36, borderRadius: 9, background: "rgba(233,185,73,.12)", color: C.gold, fontSize: 13, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center" }}>{h.ini}</span>
                <span><span style={{ display: "block", fontSize: 14, fontWeight: 700 }}>{h.name}</span><span className="mono note">{h.app}</span></span>
              </div>
              <span className="status" style={{ fontSize: 10.5, fontWeight: 700, color: data.live[h.key] === false && !h.stats ? C.dim : C.ok }}><span className="dot" style={{ width: 6, height: 6, background: C.ok }} />RUNNING</span>
            </div>
            <div className="small" style={{ color: "rgba(236,237,239,.6)", lineHeight: 1.5 }}>{h.what}</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, paddingTop: 10, borderTop: "1px solid var(--line)" }}>
              {h.stats.map((s: any) => <div key={s.k}><div style={{ fontSize: 10.5, color: C.dim }}>{s.k}</div><div className="mono" style={{ fontSize: 13, marginTop: 2 }}>{s.v}</div></div>)}
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <span className="mono" style={{ fontSize: 11, color: C.gold, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{h.url}</span>
              <a className="btn sm" href={`https://${h.url}`} target="_blank" rel="noreferrer" style={{ display: "inline-flex", alignItems: "center" }}>Manage</a>
            </div>
          </div>
        ))}
      </div>

      <div className="grid g340">
        <Card flush title="Media libraries" note="Only your own or properly licensed media">
          {data.mediaLibs.map((m: any) => (
            <div key={m.name} className="trow" style={{ gridTemplateColumns: "minmax(0,1fr) 80px 70px", fontSize: 12, padding: "10px 16px" }}>
              <span><span style={{ display: "block", fontWeight: 600 }}>{m.name}</span><span className="mono" style={{ fontSize: 10.5, color: C.dim }}>{m.path}</span></span>
              <span className="mono soft">{m.items}</span><span className="mono soft" style={{ textAlign: "right" }}>{m.size}</span>
            </div>
          ))}
        </Card>
        <Card flush title="Shared links" note="Expire automatically · password optional"
          action={<a className="btn primary" style={{ height: 30, fontSize: 11.5, display: "inline-flex", alignItems: "center" }} href={`https://${data.apps.find((a: any) => a.key === "nextcloud")?.url ?? ""}`} target="_blank" rel="noreferrer">+ Share files</a>}>
          {data.shares.length === 0 && <div className="empty">No active shares.</div>}
          {data.shares.map((x: any) => (
            <div key={x.id} className="row" style={{ padding: "10px 16px" }}>
              <span style={{ flex: 1, minWidth: 150 }}><span style={{ display: "block", fontSize: 12.5, fontWeight: 600 }}>{x.name}</span><span style={{ fontSize: 10.5, color: C.dim }}>{x.who} · {expiry(x.expires)}</span></span>
              <span style={{ fontSize: 10.5, fontWeight: 700, color: MODE_C[x.mode] ?? C.dim }}>{x.mode}</span>
              {can("home.manage") && <button className="btn sm danger" onClick={() => stop(x)}>Stop sharing</button>}
            </div>
          ))}
        </Card>
      </div>

      <div className="grid g340">
        <Card flush title="Community · latest topics" note="community.royalman · moderated">
          {data.topics.map((t: any, i: number) => (
            <div key={i} className="row" style={{ padding: "10px 16px", flexWrap: "nowrap" }}>
              <span className="tag" style={{ background: "rgba(255,255,255,.06)", color: "rgba(236,237,239,.7)", flex: "none" }}>{t.cat}</span>
              <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.title}</span>
              <span className="mono note" style={{ marginTop: 0, flex: "none" }}>{t.replies}</span>
            </div>
          ))}
        </Card>
        <Rules title="Home server rules" items={data.rules} />
      </div>
      {modalEl}
    </div>
  );
}
