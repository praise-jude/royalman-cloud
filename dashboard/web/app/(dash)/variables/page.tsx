"use client";
// Admin → Variables: the settings of the owner's own apps (Forex AI, Wealthora, Royal Chat), like Railway's Variables
// tab. Edit, add or remove, then "Save and restart". Secret values are never shown: they can only be replaced.
import { useEffect, useMemo, useState } from "react";
import { api, useApi } from "@/lib/api";
import { C, Card, Loading, Status, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

type Var = { key: string; value?: string; secret: boolean; set?: boolean; locked: boolean };
type Data = { app: string; name: string; vars: Var[]; active: boolean };
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

export default function Variables() {
  const can = useCan();
  const { data: list } = useApi<{ apps: { id: string; name: string; buildTime: boolean }[] }>("/api/owner-apps");
  const [appId, setAppId] = useState("forex-ai");
  const { data, error, reload } = useApi<Data>(`/api/owner-apps/${appId}/variables`);
  const { run, toast, setModal, modalEl } = useActions();
  const [edits, setEdits] = useState<Record<string, string | null>>({}); // NAME → new value, or null = remove
  const [find, setFind] = useState("");
  const [newKey, setNewKey] = useState(""), [newVal, setNewVal] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { const a = new URLSearchParams(window.location.search).get("app"); if (a) setAppId(a); }, []);
  useEffect(() => { setEdits({}); setFind(""); }, [appId]);
  const app = list?.apps.find((a) => a.id === appId);

  const rows = useMemo(() => {
    const have = new Set((data?.vars ?? []).map((v) => v.key));
    const added = Object.entries(edits).filter(([k, v]) => !have.has(k) && v !== null).map(([key]) => ({ key, secret: false, locked: false, added: true } as Var & { added?: boolean }));
    const q = find.trim().toUpperCase();
    return [...(data?.vars ?? []), ...added].filter((v) => !q || v.key.toUpperCase().includes(q));
  }, [data, edits, find]);

  if (!can("app.settings")) return <div className="screen"><Card title="Variables">Only an Admin can see and change app settings.</Card></div>;
  if (!data) return <Loading error={error} />;

  const count = Object.keys(edits).length;
  const edit = (k: string, v: string | null) => setEdits({ ...edits, [k]: v });
  const undo = (k: string) => { const e = { ...edits }; delete e[k]; setEdits(e); };
  const add = () => {
    const k = newKey.trim();
    if (!NAME.test(k)) return run(async () => { throw new Error("A name uses letters, numbers and _ only, and can't start with a number."); }, "");
    edit(k, newVal); setNewKey(""); setNewVal("");
  };
  const save = (restart: boolean) => {
    const removed = Object.entries(edits).filter(([, v]) => v === null).map(([k]) => k);
    setModal({
      title: count ? `Save ${count} change${count === 1 ? "" : "s"} to ${data.name}?` : `Restart ${data.name}?`, cta: restart ? (count ? "Save and restart" : "Restart") : "Save only",
      danger: removed.length > 0 || appId === "forex-ai",
      body: <>
        {count > 0 && <div className="mono small" style={{ lineHeight: 1.7, marginBottom: 10 }}>{Object.entries(edits).map(([k, v]) => <div key={k}>{v === null ? <span style={{ color: C.bad }}>remove {k}</span> : <>{k} = {isSecretName(k) ? "••••••" : v || "(empty)"}</>}</div>)}</div>}
        {restart ? <>The app stops for about 10–20 seconds while it restarts with the new settings.{appId === "forex-ai" ? " Trades already open at your broker stay open; only the bot pauses." : ""}</> : <>Saved now, used the next time the app restarts.</>}
        {" "}A copy of the old settings is kept on the server.
      </>,
      run: async () => {
        setBusy(true);
        try {
          const r = await api<any>("PUT", `/api/owner-apps/${appId}/variables`, { changes: edits, restart });
          setEdits({}); reload();
          if (restart && !r.active) throw new Error(`${data.name} didn't come back after the restart. Check Maintenance, or undo the change.`);
          toast(restart ? `${data.name} restarted${r.changed.length ? " with the new settings" : ""}` : "Saved — used at the next restart");
          return r;
        } finally { setBusy(false); }
      },
    });
  };

  return (
    <div className="screen">
      <div className="tabs">
        {(list?.apps ?? []).map((a) => <button key={a.id} className={a.id === appId ? "on" : ""} onClick={() => setAppId(a.id)}>{a.name}</button>)}
      </div>
      <Card flush title={<>{data.name} · {data.vars.length} variables</>} note={<>Settings the app reads when it starts. Secret values (keys, tokens, passwords) are never shown — you can only replace them.{app?.buildTime ? " Names starting with NEXT_PUBLIC_ only change after the next build." : ""}</>}
        action={<span style={{ display: "flex", gap: 8, alignItems: "center" }}><Status color={data.active ? C.ok : C.bad} size={11}>{data.active ? "RUNNING" : "STOPPED"}</Status>
          <input className="input" style={{ width: 180 }} placeholder="Search names" value={find} onChange={(e) => setFind(e.target.value)} /></span>}>
        {rows.map((v) => {
          const changed = Object.hasOwn(edits, v.key), removed = changed && edits[v.key] === null;
          const value = changed && !removed ? (edits[v.key] as string) : v.value ?? "";
          return (
            <div key={v.key} className="row" style={{ opacity: removed ? 0.45 : 1, background: changed ? "rgba(233,185,73,.05)" : undefined }}>
              <span className="mono" style={{ flex: "0 0 300px", maxWidth: "45%", fontSize: 12, fontWeight: 600, overflowWrap: "anywhere", textDecoration: removed ? "line-through" : undefined }}>{v.key}</span>
              <span style={{ flex: 1, minWidth: 160 }}>
                {v.locked ? <span className="mono note" style={{ marginTop: 0 }}>{v.value} · set by the server</span>
                  : v.secret && !changed ? <span className="note" style={{ marginTop: 0 }}>{v.set ? "•••••••• (secret, set)" : "(secret, empty)"}</span>
                  : <input className="input mono" style={{ width: "100%" }} type={v.secret || isSecretName(v.key) ? "password" : "text"} disabled={removed} placeholder={v.secret ? "new value" : ""} value={value} onChange={(e) => edit(v.key, e.target.value)} />}
              </span>
              {!v.locked && <span style={{ display: "flex", gap: 6, flex: "none" }}>
                {v.secret && !changed && <button className="btn sm" onClick={() => edit(v.key, "")}>Replace</button>}
                {changed ? <button className="btn sm" onClick={() => undo(v.key)}>Undo</button> : <button className="btn sm danger" title="Remove" onClick={() => edit(v.key, null)}>✕</button>}
              </span>}
            </div>
          );
        })}
        {!rows.length && <div className="row note">No names match “{find}”.</div>}
        <div className="row" style={{ borderTop: "1px solid var(--line)" }}>
          <input className="input mono" style={{ flex: "0 0 300px", maxWidth: "45%" }} placeholder="NEW_VARIABLE" value={newKey} onChange={(e) => setNewKey(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ""))} />
          <input className="input mono" style={{ flex: 1, minWidth: 160 }} placeholder="value" value={newVal} onChange={(e) => setNewVal(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
          <button className="btn sm" disabled={!newKey} onClick={add}>Add</button>
        </div>
      </Card>
      <div className="card" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", position: "sticky", bottom: 12, zIndex: 2 }}>
        <span className="small" style={{ flex: 1, color: count ? C.gold : "rgba(236,237,239,.55)" }}>{count ? `${count} unsaved change${count === 1 ? "" : "s"}` : "No changes"}</span>
        {count > 0 && <button className="btn" disabled={busy} onClick={() => setEdits({})}>Discard</button>}
        {count > 0 && <button className="btn" disabled={busy} onClick={() => save(false)}>Save only</button>}
        <button className="btn primary" disabled={busy} onClick={() => save(true)}>{busy ? "Working…" : count ? "Save and restart" : "Restart app"}</button>
      </div>
      {modalEl}
    </div>
  );
}

const isSecretName = (k: string) => /KEY|SECRET|TOKEN|PASS|PRIVATE|CRED|DSN|DATABASE_URL|WEBHOOK|SESSION|COOKIE|AUTH/i.test(k);
