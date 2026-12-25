"use client";
import { useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, Rules, Tag, Toggle, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

type Finding = { path: string; type: "changed" | "extra" | "upload" | "suspicious"; why: string };
type Report = { wordpress: string; php: string; hiddenFromGoogle: boolean; seo?: { title: string; description: string } | null;
  scan?: { at: string; files: number; coreChecked: boolean; found: Finding[] } | null; quarantine: { id: string; path: string; at: string }[]; referrers: Record<string, number> };
type Job = { id: string; kind: string; args: { path?: string }; ok: boolean | null; detail: string | null; done_at: string | null; created_at: string };
type Site = { id: string; auto: boolean; domain: string; report: Report | null; lastSeenAt: string | null; fixes: { title: string; description: string } | null; jobs: Job[] };

const JOB: Record<string, string> = { scan: "Virus check", seo: "Google wording", quarantine: "Move file to quarantine", restore: "Put file back", repair: "Repair WordPress file", backup: "Backup copy", backup_done: "Backup fetched, copy removed from the website" };

export default function WordPress() {
  const { data, error, reload } = useApi<{ plugin: string; sites: Site[] }>("/api/wordpress", { interval: 15000 });
  const can = useCan();
  const { setModal, modalEl, toast, run } = useActions();
  const [website, setWebsite] = useState("");
  const [added, setAdded] = useState<{ domain: string; code: string } | null>(null);
  const [busy, setBusy] = useState("");
  if (!can("ai.manage")) return <Card title="WordPress sites">Only the owner&apos;s account can use this.</Card>;
  if (!data) return <Loading error={error} />;

  const connect = async (name: string) => {
    try { setAdded(await api<{ domain: string; code: string }>("POST", "/api/wordpress", { website: name })); setWebsite(""); reload(); } catch (e: any) { toast(e.message, true); }
  };
  const job = async (s: Site, body: object, key: string) => {
    setBusy(key);
    await run(() => api("POST", `/api/wordpress/${s.id}/job`, body), "Sent. The website does it within a few minutes.");
    setBusy(""); reload();
  };
  const message = added && [
    `Hello, here is how to connect ${added.domain} to Royalman Cloud:`,
    `1. Download this file: ${data.plugin}`,
    "2. In WordPress, go to Plugins → Add New → Upload Plugin. Choose the file, then Install Now and Activate.",
    "3. Go to Settings → Royalman Care, paste this code and press Connect:",
    added.code,
  ].join("\n\n");

  return (
    <div className="screen">
      {modalEl}
      <Card title="Add a client's WordPress website" note="For websites hosted anywhere. The client (or you, with their login) installs our plugin once.">
        <form style={{ display: "flex", gap: 8, flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); connect(website); }}>
          <input className="input" placeholder="Client's website, e.g. mybusiness.com.ng" value={website} onChange={(e) => setWebsite(e.target.value)} style={{ flex: "1 1 240px" }} aria-label="Client's website" />
          <button className="btn primary" disabled={website.trim().length < 3}>Get connection code</button>
        </form>
        {message && (
          <div style={{ display: "grid", gap: 6, marginTop: 10 }}>
            <b className="small">Send this to the client, or follow it yourself. The code is shown only now.</b>
            <textarea className="input mono" rows={11} readOnly value={message} style={{ width: "100%", height: "auto" }} aria-label="Instructions for the client" />
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button className="btn sm primary" onClick={() => navigator.clipboard.writeText(message).then(() => toast("Copied"))}>Copy</button>
              <a className="btn sm" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>
              <a className="btn sm" href={data.plugin}>Download plugin</a>
            </div>
          </div>
        )}
      </Card>

      {data.sites.length === 0 && <Card title="No websites yet">When a client installs the plugin, their website shows here.</Card>}
      {data.sites.map((s) => {
        const r = s.report, scan = r?.scan;
        const refs = Object.entries(r?.referrers ?? {}).sort((a, b) => b[1] - a[1]);
        const pending = s.jobs.some((j) => !j.done_at);
        return (
          <Card key={s.id} title={s.domain}
            note={s.lastSeenAt ? `Connected · last contact ${ago(s.lastSeenAt)} · WordPress ${r?.wordpress}` : "Waiting for the plugin to be installed"}
            action={<div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              <Toggle on={s.auto} label={s.auto ? "Auto repair on" : "Auto repair off"} onClick={async () => { await run(() => api("POST", `/api/wordpress/${s.id}/auto`, { on: !s.auto }), s.auto ? "Auto repair off" : "Auto repair on"); reload(); }} />
              <button className="btn sm" onClick={() => setModal({ title: `New code for ${s.domain}?`, cta: "Make a new code", body: "The old code stops working. Paste the new one into the website.", run: async () => { await connect(s.domain); } })}>New code</button>
              <button className="btn sm red" onClick={() => setModal({ title: `Remove ${s.domain}?`, danger: true, cta: "Remove", body: "It stops taking jobs from you. The plugin stays on their website until it is deleted there.", run: async () => { await api("DELETE", `/api/wordpress/${s.id}`); reload(); } })}>Remove</button>
            </div>}>
            {!r ? <span className="small" style={{ color: C.dim }}>Nothing from this website yet.</span> : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button className="btn sm primary" disabled={busy === `v${s.id}`} onClick={() => job(s, { kind: "scan" }, `v${s.id}`)}>Check for viruses</button>
                  <button className="btn sm primary" disabled={busy === `g${s.id}`} onClick={() => job(s, { kind: "seo" }, `g${s.id}`)}>{busy === `g${s.id}` ? "Writing…" : "Fix Google wording"}</button>
                  <button className="btn sm" disabled={busy === `b${s.id}`} onClick={() => job(s, { kind: "backup" }, `b${s.id}`)} title="Needs Royalman Care 1.2 or newer. The copy appears in the client's Account → Website reports & backups.">Back up now</button>
                </div>
                {pending && <span className="small" style={{ color: C.warn }}>Waiting for the website to do the job. It happens when someone visits it; to hurry it, press “Connect / check now” in the plugin.</span>}
                {r.hiddenFromGoogle && <span className="small" style={{ color: C.bad }}>This website is hidden from Google. “Fix Google wording” turns that off.</span>}
                {r.seo?.title && <span className="small"><Tag kind="ok">Google wording applied</Tag> {r.seo.title}</span>}

                {!scan ? <span className="small" style={{ color: C.dim }}>Not checked for viruses yet.</span> : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <b className="small" style={{ color: scan.found.length ? C.bad : C.ok }}>{scan.found.length ? `${scan.found.length} file${scan.found.length === 1 ? "" : "s"} to deal with` : "No infected files found"} <span style={{ color: C.dim, fontWeight: 400 }}>· {scan.files} files checked {ago(scan.at)}</span></b>
                    {!scan.coreChecked && <span className="xs" style={{ color: C.warn }}>WordPress&apos;s own files couldn&apos;t be compared this time.</span>}
                    {scan.found.map((f) => (
                      <div key={f.path} className="small" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                        <span className="mono">{f.path}</span><span style={{ color: C.warn }}>{f.why}</span>
                        {(f.type === "upload" || f.type === "extra") && <button className="btn sm red" onClick={() => job(s, { kind: "quarantine", path: f.path }, f.path)}>Remove (can undo)</button>}
                        {f.type === "changed" && <button className="btn sm primary" onClick={() => job(s, { kind: "repair", path: f.path }, f.path)}>Put back the original</button>}
                        {f.type === "suspicious" && <Tag kind="warn">needs a person to look</Tag>}
                      </div>
                    ))}
                  </div>
                )}

                {r.quarantine.length > 0 && <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <b className="small">Moved to quarantine</b>
                  {r.quarantine.map((q) => (
                    <div key={q.id} className="small" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                      <span className="mono">{q.path}</span><span className="xs" style={{ color: C.dim }}>{ago(q.at)}</span>
                      <button className="btn sm" onClick={() => job(s, { kind: "restore", file: q.id }, q.id)}>Put back</button>
                    </div>
                  ))}
                </div>}

                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <b className="small">Websites sending them visitors</b>
                  {refs.length === 0 ? <span className="xs" style={{ color: C.dim }}>None counted yet. Counting started when the plugin was installed.</span>
                    : refs.slice(0, 15).map(([host, n]) => <span key={host} className="small">{host} <span style={{ color: C.dim }}>· {n} visit{n === 1 ? "" : "s"}</span></span>)}
                </div>

                {s.jobs.length > 0 && <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <b className="small">Recent jobs</b>
                  {s.jobs.map((j) => <span key={j.id} className="xs" style={{ color: C.dim }}>{!j.done_at ? "…" : j.ok ? "✓" : "✗"} {JOB[j.kind] ?? j.kind}{j.args.path ? ` · ${j.args.path}` : ""} · {ago(j.created_at)}{j.detail ? ` · ${j.detail}` : ""}</span>)}
                </div>}
              </div>
            )}
          </Card>
        );
      })}

      <Rules title="Be honest with clients" items={[
        "Auto repair checks each website every day. It puts back changed WordPress files and moves program files out of the pictures folder, then emails you. Anything else waits for you.",
        "The virus check catches the common signs: strange program files, changed WordPress files and hidden code. No tool catches everything.",
        "It doesn't look inside the database. After cleaning, change every password and update WordPress, plugins and themes.",
        "Ask the client to take a backup before you remove anything.",
      ]} />
    </div>
  );
}
