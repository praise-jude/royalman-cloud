"use client";
import Link from "next/link";
import { api, useApi } from "@/lib/api";
import { BADGE, Loading, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

export default function Databases() {
  const { data, error } = useApi<any[]>("/api/databases", { interval: 60000 });
  const can = useCan();
  const { setModal, modalEl, report } = useActions();
  if (!data) return <Loading error={error} />;

  const restore = (d: any) => setModal({
    title: `Restore ${d.name}?`, cta: "Restore to new DB", danger: true, word: "restore",
    body: "Restores the latest backup into a NEW database first so you can verify it. The live database is only replaced after a second confirmation (Swap).",
    run: async (v) => { const r = await api("POST", `/api/databases/${d.name}/restore`, { confirm: v.confirm }); report(r, `Restore started into ${r.target}`); },
  });
  const swap = (d: any) => setModal({
    title: `Replace live ${d.name}?`, cta: "Request swap", danger: true, word: d.name,
    body: "Points the live name at a verified restored copy. The current database is kept as <name>_old_<date>. Needs Admin approval with an authenticator code.",
    fields: [{ key: "from", label: "Restored copy", placeholder: `${d.name}_restore_MMDD` }],
    run: async (v) => { report(await api("POST", `/api/databases/${d.name}/swap`, { from: v.from, confirm: v.confirm }), "Swap requested"); },
  });

  return (
    <div className="screen">
      <div className="grid g280">
        {data.map((d) => {
          const [bg, fg] = d.location === "private" ? BADGE.ok : BADGE.gold;
          return (
            <div key={d.name} className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
                <div><div className="title">{d.name}</div><div className="mono note" style={{ marginTop: 3 }}>{d.engine} · {d.app}</div></div>
                <span className="tag" style={{ background: bg, color: fg }}>{d.location === "private" ? "PRIVATE" : "EXTERNAL"}</span>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                {[["Size", d.size], ["Conns", d.conns], ["Backup", d.backup]].map(([k, v]) => <div key={k}><div style={{ fontSize: 10.5, color: "var(--muted)" }}>{k}</div><div className="mono" style={{ fontSize: 13, marginTop: 2 }}>{v}</div></div>)}
              </div>
              <div className="small" style={{ color: "rgba(236,237,239,.5)", lineHeight: 1.45 }}>{d.note}</div>
              <div style={{ display: "flex", gap: 8 }}>
                <Link href="/users" className="btn" style={{ flex: 1, display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 11.5 }}>Users &amp; access</Link>
                {can("db.restore") && d.location === "private" && <>
                  <button className="btn danger" style={{ flex: 1, fontSize: 11.5 }} onClick={() => restore(d)}>Restore…</button>
                  <button className="btn danger" style={{ fontSize: 11.5 }} onClick={() => swap(d)} title="Replace live with a restored copy">Swap…</button>
                </>}
              </div>
            </div>
          );
        })}
      </div>
      {modalEl}
    </div>
  );
}
