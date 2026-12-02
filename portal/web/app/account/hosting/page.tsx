"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, useApi } from "@/lib/api";
import { cart } from "@/lib/cart";
import { useToast } from "@/components/site";

type Site = { id: string; domain: string; aliases: string[]; temporary: boolean; live: boolean; status: string; cfStatus: string | null; cfError: string | null;
  app: string | null; appStatus: "installing" | "installed" | "failed" | null; appError: string | null; git: Git | null;
  weight: Weight | null; images: boolean;
  cdn: { available: boolean; on: boolean; ttl: number; ttls: number[]; purgedAt: string | null; kind: "files" | "app" | "wordpress" } };
type Deploy = { id: string; kind: "deploy" | "rollback" | "preview"; trigger: "push" | "manual" | "connect" | "rollback" | "settings"; branch: string | null; sha: string | null; message: string | null;
  status: "building" | "ready" | "failed"; error: string | null; framework: string | null; runtime: string | null; sizeMb: number | null; previewHost: string | null;
  createdAt: string; finishedAt: string | null; hasLog: boolean; kept: boolean; canRollback: boolean; live: boolean };
type Git = { repo: string; branch: string; dir: string; private: boolean; auto: boolean; sha: string | null; message: string | null;
  status: "deploying" | "live" | "failed" | null; error: string | null; deployedAt: string | null; checkedAt: string | null; hookUrl: string | null;
  mode: "auto" | "static" | "app"; install: string; build: string; start: string; runtime: "static" | "node" | "python" | null; framework: string | null; port: number | null;
  rolledBack: boolean; previewsOn: boolean; previewsMax: number; envMax: number; deploys: Deploy[]; env: { key: string; updatedAt: string }[];
  previews: { branch: string; url: string; sha: string | null; status: "building" | "live" | "failed" | null; error: string | null; deployedAt: string | null }[] };
type Weight = { grade: "A" | "B" | "C" | "D"; label: string; seconds: number; bytes: number; requests: number; imageBytes: number; heaviest: { path: string; bytes: number }[]; tips: string[]; at: string };
type Backup = { id: string; kind: "daily" | "weekly" | "manual" | "safety"; sizeMb: number; databases: string[]; createdAt: string };
type Hosting = { id: string; plan: string; planId: string; status: string; cycle: "monthly" | "annual"; paidUntil: string | null; suspendReason: string | null;
  limits: { sites: number; storageGb: number; ramMb: number; cpu: number; bandwidthGb: number; backups: string }; diskMb: number | null; trafficMb: number;
  job: "backup" | "restore" | "wordpress" | "deploy" | "preview" | "images" | null; jobError: string | null; lastBackupAt: string | null; backups: Backup[];
  sftp: { host: string; port: number; user: string; folder: string } | null; database: { host: string; user: string; prefix: string } | null;
  cnameTarget: string; sites: Site[]; databases: string[];
  uptime: { month: string; promise: number; uptime: number; downtimeMin: number; tiers: [number, number][]; credits: { month: string; uptime: number; pct: number; naira: number; at: string }[] } };

const day = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "—");
const when = (d: string) => new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const KIND = { daily: "Daily", weekly: "Weekly", manual: "Made by you", safety: "Before a restore" } as const;
const JOB = { backup: "Making a backup", restore: "Restoring your backup", wordpress: "Installing WordPress", deploy: "Deploying from GitHub", preview: "Updating preview links", images: "Shrinking images" } as const;
const Row = ({ k, v }: { k: string; v: React.ReactNode }) => <><span className="muted">{k}</span><b style={{ overflowWrap: "anywhere" }}>{v}</b></>;

// A password is shown once, right after it's made; we don't keep it.
function Secret({ label, make }: { label: string; make: () => Promise<{ password: string }> }) {
  const [pw, setPw] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  if (pw) return (
    <div className="card small stack" style={{ gap: 6, padding: 12 }}>
      <span>New password (copy it now — we don't show it again):</span>
      <code style={{ fontSize: 16, userSelect: "all", overflowWrap: "anywhere" }}>{pw}</code>
      <div><button className="btn sm" onClick={() => { navigator.clipboard?.writeText(pw).then(() => toast("Copied")).catch(() => {}); }}>Copy</button></div>
    </div>
  );
  return <button className="btn sm" disabled={busy} onClick={async () => { if (!confirm(`${label}? The old password stops working.`)) return; setBusy(true); try { setPw((await make()).password); } catch (x: any) { toast(x.message); } finally { setBusy(false); } }}>{busy ? "…" : label}</button>;
}

// One-click WordPress: a name and an admin username; the admin password is shown once when it starts.
function WordPress({ h, s, reload }: { h: Hosting; s: Site; reload: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [user, setUser] = useState("");
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ adminUser: string; adminPassword: string; adminUrl: string } | null>(null);
  if (made) return (
    <div className="card small stack" style={{ gap: 6, padding: 12 }}>
      <span>WordPress is being installed (about a minute). Your login — copy the password now, we don't show it again:</span>
      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 12px" }}>
        <Row k="Login page" v={<a href={made.adminUrl} target="_blank" rel="noopener noreferrer">{made.adminUrl}</a>} /><Row k="Username" v={made.adminUser} />
        <Row k="Password" v={<code style={{ fontSize: 15, userSelect: "all" }}>{made.adminPassword}</code>} />
      </div>
      <div><button className="btn sm" onClick={() => { navigator.clipboard?.writeText(made.adminPassword).then(() => toast("Copied")).catch(() => {}); }}>Copy password</button></div>
    </div>
  );
  if (s.appStatus === "installed") return <span className="small">WordPress · <a href={`https://${s.domain}/wp-admin/`} target="_blank" rel="noopener noreferrer">Open WordPress admin</a></span>;
  if (s.appStatus === "installing") return <span className="small soft">Installing WordPress…</span>;
  if (!open) return (
    <div className="stack" style={{ gap: 4 }}>
      {s.appStatus === "failed" && <span className="xs" style={{ color: "var(--warn)" }}>WordPress didn't install: {s.appError}</span>}
      <div><button className="btn sm" disabled={!!h.job} onClick={() => setOpen(true)}>Install WordPress</button></div>
    </div>
  );
  return (
    <form className="stack small" style={{ gap: 8 }} onSubmit={async (e) => {
      e.preventDefault(); setBusy(true);
      try { setMade(await api("POST", `/api/account/hosting/${h.id}/sites/${s.id}/wordpress`, { title: title.trim(), adminUser: user.trim() })); reload(); }
      catch (x: any) { toast(x.message); } finally { setBusy(false); }
    }}>
      <span className="soft">Installs WordPress on {s.domain}. The website folder must be empty (a new site is).</span>
      <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Website name, e.g. Ada's Kitchen" maxLength={80} aria-label="Website name" />
      <input className="input" value={user} onChange={(e) => setUser(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))} placeholder="Admin username, e.g. ada" maxLength={30} aria-label="Admin username" />
      <div className="row" style={{ gap: 8 }}>
        <button className="btn sm primary" disabled={busy || !title.trim() || user.length < 3}>{busy ? "Starting…" : "Install"}</button>
        <button type="button" className="btn sm ghost" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}

// Deploy from GitHub: connect a repo; we build it (npm/pnpm/yarn, Python) and every push goes live by itself.
// Static sites are served as files; Next.js, Nuxt, Express, Flask… run as an app. History with logs and rollback,
// secret keys for the build and the app, and a preview link for every other branch.
const TRIGGER = { push: "push", manual: "Deploy now", connect: "connected", rollback: "rolled back", settings: "settings changed" } as const;
const RUNTIME = { static: "website files", node: "Node.js app", python: "Python app" } as const;
const pre = { margin: 0, maxHeight: 360, overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere", background: "var(--surface-2)", padding: 10, borderRadius: 8 } as const;

function DeployRow({ d, h, base, reload }: { d: Deploy; h: Hosting; base: string; reload: () => void }) {
  const toast = useToast();
  const [log, setLog] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const show = async () => { if (log !== null) return setLog(null); try { setLog((await api("GET", `${base}/deploys/${d.id}/log`)).log || "No log for this one."); } catch (x: any) { toast(x.message); } };
  const back = async () => {
    if (!confirm(`Put ${d.sha?.slice(0, 7) ?? "this version"} back live? Your next push goes live as usual.`)) return;
    setBusy(true); try { await api("POST", `${base}/deploys/${d.id}/rollback`); toast("Rolling back"); reload(); } catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  const tag = d.status === "building" ? <span className="tag gold">Building…</span> : d.status === "failed" ? <span className="tag bad">Failed</span> : d.live ? <span className="tag ok">Live</span> : d.kind === "preview" ? <span className="tag">Preview</span> : <span className="tag">Ready</span>;
  return (
    <div className="stack" style={{ gap: 4, padding: "8px 0", borderTop: "1px solid var(--border)" }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <span style={{ overflowWrap: "anywhere", minWidth: 0 }}>{tag} {d.sha && <code>{d.sha.slice(0, 7)}</code>} {d.message ?? ""}</span>
        <span className="xs muted">{when(d.createdAt)}{d.finishedAt ? ` · ${Math.max(1, Math.round((Date.parse(d.finishedAt) - Date.parse(d.createdAt)) / 1000))} s` : ""}</span>
      </div>
      <span className="xs soft">{d.kind === "preview" ? `Preview of ${d.branch}` : d.kind === "rollback" ? "Rolled back to this version" : `${d.branch ?? ""} · ${TRIGGER[d.trigger] ?? d.trigger}`}{d.framework ? ` · ${d.framework}` : ""}{d.sizeMb != null ? ` · ${d.sizeMb} MB` : ""}</span>
      {d.error && <span className="xs" style={{ color: "var(--warn)" }}>{d.error}</span>}
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        {(d.hasLog || d.status === "building") && <button type="button" className="btn sm ghost" onClick={show}>{log !== null ? "Hide log" : "Log"}</button>}
        {d.canRollback && h.status === "active" && <button type="button" className="btn sm" disabled={busy || !!h.job} onClick={back}>Roll back to this</button>}
      </div>
      {log !== null && <pre className="xs" style={pre}>{log}</pre>}
    </div>
  );
}

function SecretKeys({ g, h, s, reload }: { g: Git; h: Hosting; s: Site; reload: () => void }) {
  const toast = useToast();
  const [k, setK] = useState(""), [v, setV] = useState(""), [busy, setBusy] = useState(false);
  const url = `/api/account/hosting/${h.id}/sites/${s.id}/env`;
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await api("PUT", url, { key: k.trim(), value: v }); toast(`${k.trim()} saved — it's used from the next deploy`); setK(""); setV(""); reload(); } catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="xs soft">Passwords and API keys your build or app needs (environment variables, like <code>DATABASE_URL</code> or <code>VITE_API_URL</code>). We keep them encrypted and never show a value again. Changes apply from the next deploy — press Deploy now.</span>
      {g.env.map((e) => (
        <div key={e.key} className="row between" style={{ gap: 8 }}>
          <code style={{ overflowWrap: "anywhere" }}>{e.key}</code>
          <span className="row" style={{ gap: 6 }}><span className="xs muted">{when(e.updatedAt)}</span>
            <button type="button" className="btn sm ghost" onClick={async () => { if (!confirm(`Delete ${e.key}?`)) return; try { await api("DELETE", `${url}/${encodeURIComponent(e.key)}`); reload(); } catch (x: any) { toast(x.message); } }}>Delete</button></span>
        </div>
      ))}
      {h.status === "active" && g.env.length < g.envMax && (
        <form className="row" style={{ gap: 6, flexWrap: "wrap" }} onSubmit={save}>
          <input className="input" style={{ flex: "1 1 140px", minWidth: 0 }} value={k} onChange={(e) => setK(e.target.value.replace(/[^A-Za-z0-9_]/g, "").slice(0, 64))} placeholder="NAME" aria-label="Key name" />
          <input className="input" style={{ flex: "2 1 180px", minWidth: 0 }} type="password" autoComplete="off" value={v} onChange={(e) => setV(e.target.value)} placeholder="value" aria-label="Key value" />
          <button className="btn sm" disabled={busy || !k.trim()}>{busy ? "…" : "Save"}</button>
        </form>
      )}
    </div>
  );
}

function GitHub({ h, s, reload }: { h: Hosting; s: Site; reload: () => void }) {
  const toast = useToast();
  const g = s.git;
  const [open, setOpen] = useState(false);
  const blank = () => ({ repo: g?.repo ?? "", branch: g?.branch ?? "main", dir: g?.dir ?? "", token: "", priv: g?.private ?? false, auto: g?.auto ?? true,
    mode: g?.mode ?? "auto", install: g?.install ?? "", build: g?.build ?? "", start: g?.start ?? "", previews: g?.previewsOn ?? false, images: s.images ?? true });
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const base = `/api/account/hosting/${h.id}/sites/${s.id}/git`;
  const run = async (fn: () => Promise<unknown>, ok: string) => { setBusy(true); try { await fn(); toast(ok); setOpen(false); reload(); } catch (x: any) { toast(x.message); } finally { setBusy(false); } };
  const copy = (t: string) => navigator.clipboard?.writeText(t).then(() => toast("Copied")).catch(() => {});
  if (!open && !g) return <div><button className="btn sm" disabled={!!h.job} onClick={() => { setF(blank()); setOpen(true); }}>Deploy from GitHub</button></div>;
  if (!open && g) return (
    <div className="card small stack" style={{ gap: 6, padding: 12 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <span style={{ overflowWrap: "anywhere" }}>GitHub: <a href={`https://github.com/${g.repo}/tree/${g.branch}`} target="_blank" rel="noopener noreferrer"><b>{g.repo}</b></a> · {g.branch}{g.dir ? ` · /${g.dir}` : ""}{g.private ? " · private" : ""}</span>
        <span className={`tag ${g.status === "live" ? "ok" : g.status === "failed" ? "bad" : "gold"}`}>{g.status === "live" ? "Deployed" : g.status === "failed" ? "Deploy failed" : g.status === "deploying" ? "Deploying…" : "Waiting"}</span>
      </div>
      {g.runtime && <span className="soft">{g.framework ?? "Website"} · {RUNTIME[g.runtime]}</span>}
      {g.sha && <span className="soft" style={{ overflowWrap: "anywhere" }}>Live: <code>{g.sha.slice(0, 7)}</code> {g.message}{g.deployedAt ? ` · ${when(g.deployedAt)}` : ""}</span>}
      {g.rolledBack && <span className="xs" style={{ color: "var(--warn)" }}>Rolled back — your next push goes live as usual (or press Deploy now for the newest commit).</span>}
      {g.error && <span className="xs" style={{ color: "var(--warn)" }}>{g.error}</span>}
      <span className="xs soft">{g.auto ? "Every push to this branch is built and goes live within about 3 minutes." : "Automatic deploys are off — press Deploy now after you push."}</span>
      {g.auto && g.hookUrl && (
        <details className="xs"><summary style={{ cursor: "pointer" }}>Make it instant (optional)</summary>
          <div className="stack" style={{ gap: 4, marginTop: 6 }}>
            <span>In GitHub open your repo → Settings → Webhooks → Add webhook, paste this as the Payload URL and save (leave everything else as it is):</span>
            <div className="row" style={{ gap: 6 }}><code style={{ userSelect: "all", overflowWrap: "anywhere" }}>{g.hookUrl}</code><button type="button" className="btn sm ghost" onClick={() => copy(g.hookUrl!)}>Copy</button></div>
          </div>
        </details>
      )}
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        {h.status === "active" && <button className="btn sm primary" disabled={busy || !!h.job} onClick={() => run(() => api("POST", `${base}/deploy`), "Deploy started")}>Deploy now</button>}
        {h.status === "active" && <button className="btn sm" disabled={busy} onClick={() => { setF(blank()); setOpen(true); }}>Settings</button>}
        <button className="btn sm ghost" disabled={busy} onClick={() => { if (confirm(`Disconnect ${g.repo}? The website stays as it is now${g.runtime && g.runtime !== "static" ? " (the app keeps running)" : ""}; preview links are removed.`)) run(() => api("DELETE", base), "Disconnected"); }}>Disconnect</button>
      </div>
      <details className="xs" open={g.deploys.length > 0 && g.deploys[0].status !== "ready"}><summary style={{ cursor: "pointer" }}>Deploys ({g.deploys.length})</summary>
        <div style={{ marginTop: 4 }}>{g.deploys.length ? g.deploys.map((d) => <DeployRow key={d.id} d={d} h={h} base={base} reload={reload} />) : <span className="muted">None yet.</span>}</div>
        <span className="muted">The newest 3 versions are kept on the server, so you can roll back to them in one click.</span>
      </details>
      <details className="xs"><summary style={{ cursor: "pointer" }}>Secret keys ({g.env.length})</summary><div style={{ marginTop: 6 }}><SecretKeys g={g} h={h} s={s} reload={reload} /></div></details>
      <details className="xs"><summary style={{ cursor: "pointer" }}>Preview links {g.previewsOn ? `(${g.previews.length})` : "(off)"}</summary>
        <div className="stack" style={{ gap: 6, marginTop: 6 }}>
          {!g.previewsOn && <span className="soft">Turn them on in Settings: every other branch of the repo (up to {g.previewsMax}) gets its own address to try changes before they go live. For websites that build to files (React, Vue, Astro…).</span>}
          {g.previewsOn && !g.previews.length && <span className="soft">Push a branch other than {g.branch} and its preview link appears here within a few minutes.</span>}
          {g.previews.map((p) => (
            <div key={p.branch} className="stack" style={{ gap: 2 }}>
              <span style={{ overflowWrap: "anywhere" }}><b>{p.branch}</b> · {p.status === "live" ? <a href={p.url} target="_blank" rel="noopener noreferrer">{p.url.replace("https://", "")}</a> : p.status === "failed" ? <span style={{ color: "var(--warn)" }}>failed</span> : "building…"}{p.sha ? <> · <code>{p.sha.slice(0, 7)}</code></> : null}</span>
              {p.error && <span style={{ color: "var(--warn)" }}>{p.error}</span>}
            </div>
          ))}
        </div>
      </details>
    </div>
  );
  return (
    <form className="card small stack" style={{ gap: 8, padding: 12 }} onSubmit={(e) => {
      e.preventDefault();
      if (!g && !confirm(`Deploy ${f.repo} to ${s.domain}? Everything in this website's folder is replaced by your project (a backup first is a good idea).`)) return;
      run(() => api("PUT", base, { repo: f.repo.trim(), branch: f.branch.trim(), dir: f.dir.trim(), token: f.priv ? f.token.trim() || undefined : undefined, removeToken: !f.priv, auto: f.auto,
        mode: f.mode, install: f.install.trim(), build: f.build.trim(), start: f.start.trim(), previews: f.previews, images: f.images }), g ? "Saved — deploying now" : "Connected — deploying now");
    }}>
      <b>Deploy {s.domain} from GitHub</b>
      <span className="soft">We build your project on every push (npm, pnpm or yarn; Python with pip) and put it live. Plain HTML/PHP, React, Vue, Vite, Astro and Angular become website files; Next.js, Nuxt, Express, Flask, FastAPI and Django run as an app. <a href="/hosting/github" target="_blank" rel="noopener noreferrer">Step-by-step guide</a></span>
      <input className="input" value={f.repo} onChange={(e) => setF({ ...f, repo: e.target.value })} placeholder="Repository, e.g. ada/my-website or its GitHub link" aria-label="Repository" required />
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <input className="input" style={{ flex: "1 1 140px", minWidth: 0 }} value={f.branch} onChange={(e) => setF({ ...f, branch: e.target.value })} placeholder="Branch (main)" aria-label="Branch" />
        <input className="input" style={{ flex: "1 1 140px", minWidth: 0 }} value={f.dir} onChange={(e) => setF({ ...f, dir: e.target.value })} placeholder="Folder to publish (found by itself)" aria-label="Folder to publish" />
      </div>
      <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={f.priv} onChange={(e) => setF({ ...f, priv: e.target.checked })} /> It&apos;s a private repository</label>
      {f.priv && (
        <div className="stack" style={{ gap: 4 }}>
          <input className="input" type="password" autoComplete="off" value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} placeholder={g?.private ? "Token saved — paste a new one to replace it" : "github_pat_…"} aria-label="GitHub token" />
          <span className="xs soft">Make one at <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">GitHub → Fine-grained tokens</a>: choose only this repository, and under Repository permissions set <b>Contents: Read-only</b>. We keep it encrypted and only use it to read your code.</span>
        </div>
      )}
      <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={f.auto} onChange={(e) => setF({ ...f, auto: e.target.checked })} /> Deploy automatically when I push</label>
      <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={f.images} onChange={(e) => setF({ ...f, images: e.target.checked })} /> Shrink images on every deploy (faster on mobile data)</label>
      <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={f.previews} onChange={(e) => setF({ ...f, previews: e.target.checked })} /> Preview link for every other branch</label>
      <details className="xs" open={!!(f.install || f.build || f.start || f.mode !== "auto")}><summary style={{ cursor: "pointer" }}>Build settings (optional — we detect them)</summary>
        <div className="stack" style={{ gap: 6, marginTop: 6 }}>
          <select className="input" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as Git["mode"] })} aria-label="How it runs">
            <option value="auto">Detect from my project</option><option value="static">Website files (HTML, PHP, or a build&apos;s output folder)</option><option value="app">An app that runs (Node.js or Python)</option>
          </select>
          <input className="input" value={f.install} onChange={(e) => setF({ ...f, install: e.target.value })} placeholder="Install command (e.g. npm ci)" aria-label="Install command" maxLength={500} />
          <input className="input" value={f.build} onChange={(e) => setF({ ...f, build: e.target.value })} placeholder="Build command (e.g. npm run build)" aria-label="Build command" maxLength={500} />
          <input className="input" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} placeholder="Start command for an app (e.g. npm start)" aria-label="Start command" maxLength={500} />
          <span className="soft">An app must listen on the port in the <code>PORT</code> setting (we set it). Builds get 15 minutes and 1.5 GB of memory; apps get your plan&apos;s memory and CPU.</span>
        </div>
      </details>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn sm primary" disabled={busy || !!h.job || f.repo.trim().length < 3 || (f.priv && !g?.private && !f.token.trim())}>{busy ? "Checking…" : g ? "Save and deploy" : "Connect and deploy"}</button>
        <button type="button" className="btn sm ghost" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}

// The free address (<name>.royalmancloud.com): change it to something you'd give out; the old one keeps working.
function Address({ h, s, reload }: { h: Hosting; s: Site; reload: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false), [name, setName] = useState(""), [busy, setBusy] = useState(false);
  if (!s.temporary) return null;
  const baseDomain = s.domain.split(".").slice(1).join(".");
  return (
    <div className="small stack" style={{ gap: 6 }}>
      {s.aliases.length > 0 && <span className="xs muted">Also opens at: {s.aliases.join(", ")}</span>}
      {!open ? <div><button className="btn sm ghost" disabled={!!h.job || h.status !== "active"} onClick={() => setOpen(true)}>Change free address</button></div> : (
        <form className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }} onSubmit={async (e) => {
          e.preventDefault(); setBusy(true);
          try { await api("PUT", `/api/account/hosting/${h.id}/sites/${s.id}/address`, { name }); toast(`Your website is now ${name}.${baseDomain}`); setOpen(false); reload(); }
          catch (x: any) { toast(x.message); } finally { setBusy(false); }
        }}>
          <input className="input" style={{ width: 180 }} value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 30))} placeholder="yourname" aria-label="New address" autoFocus />
          <span className="muted">.{baseDomain}</span>
          <button className="btn sm primary" disabled={busy || name.length < 3}>{busy ? "Changing…" : "Change"}</button>
          <button type="button" className="btn sm ghost" onClick={() => setOpen(false)}>Cancel</button>
          <span className="xs muted" style={{ flexBasis: "100%" }}>Your old address ({s.domain}) keeps working too, so links you've already shared don't break.</span>
        </form>
      )}
    </div>
  );
}

// Global CDN: Cloudflare keeps the website's pages close to visitors everywhere; cleared on every deploy.
const TTL: Record<number, string> = { 60: "1 minute", 600: "10 minutes", 3600: "1 hour", 86400: "1 day" };
function Cdn({ h, s, reload }: { h: Hosting; s: Site; reload: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const c = s.cdn;
  if (!c?.available || !s.live) return null;
  const url = `/api/account/hosting/${h.id}/sites/${s.id}/cdn`;
  const go = async (fn: () => Promise<unknown>, ok: string) => { setBusy(true); try { await fn(); toast(ok); reload(); } catch (x: any) { toast(x.message); } finally { setBusy(false); } };
  const what = c.kind === "app" ? "Your app's pages are kept when your app marks them cacheable (e.g. Next.js static pages); everything else always comes fresh."
    : c.kind === "wordpress" ? "Images, styles and scripts are kept; WordPress pages and the admin always come fresh."
      : "Your pages, images, styles and scripts are kept; PHP pages always come fresh.";
  return (
    <div className="small stack" style={{ gap: 6 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <span><b>Global CDN</b> {c.on ? <span className="tag ok">On</span> : <span className="tag">Off</span>}</span>
        {c.on && <span className="xs muted">{c.purgedAt ? `Cache cleared ${when(c.purgedAt)}` : ""}</span>}
      </div>
      <span className="xs soft">{c.on ? `Visitors anywhere get your website from a Cloudflare server near them. ${what} Pages are kept up to ${TTL[c.ttl]}, and cleared by themselves on every deploy — after an SFTP upload, press Clear cache.` : "Serve your website from Cloudflare servers near your visitors, everywhere in the world — faster pages, less load. Free on every plan."}</span>
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        <select className="input" style={{ width: "auto" }} value={c.ttl} disabled={busy || !!h.job || h.status !== "active"} aria-label="How long pages are kept"
          onChange={(e) => go(() => api("PUT", url, { on: c.on, ttl: Number(e.target.value) }), "Saved")}>
          {c.ttls.map((t) => <option key={t} value={t}>Keep pages {TTL[t] ?? `${t} s`}</option>)}
        </select>
        {c.on ? <>
          <button className="btn sm" disabled={busy} onClick={() => go(() => api("POST", `${url}/purge`), "Cache cleared — visitors get the newest version")}>Clear cache</button>
          <button className="btn sm ghost" disabled={busy || h.status !== "active"} onClick={() => go(() => api("PUT", url, { on: false }), "Global CDN off")}>Turn off</button>
        </> : <button className="btn sm primary" disabled={busy || h.status !== "active"} onClick={() => go(() => api("PUT", url, { on: true, ttl: c.ttl }), "Global CDN on")}>Turn on</button>}
      </div>
    </div>
  );
}

// Light-data: how fast the home page loads on a Nigerian 3G connection, with what to fix; shrink an SFTP site's images.
const kb = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
const GRADE_TAG = { A: "ok", B: "ok", C: "gold", D: "bad" } as const;
function Speed({ h, s, reload }: { h: Hosting; s: Site; reload: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!s.live) return null;
  const w = s.weight;
  const url = `/api/account/hosting/${h.id}/sites/${s.id}`;
  const go = async (fn: () => Promise<unknown>, ok: string) => { setBusy(true); try { await fn(); toast(ok); reload(); } catch (x: any) { toast(x.message); } finally { setBusy(false); } };
  const app = s.git?.runtime === "node" || s.git?.runtime === "python";
  return (
    <div className="small stack" style={{ gap: 6 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <span><b>Mobile data</b> {w ? <span className={`tag ${GRADE_TAG[w.grade]}`}>{w.grade} · {w.label}</span> : <span className="tag">Not tested</span>}</span>
        {w && <span className="xs muted">{kb(w.bytes)} · {w.requests} files · about {w.seconds} s on 3G · {when(w.at)}</span>}
      </div>
      {w && w.tips.length > 0 && <ul className="xs soft" style={{ margin: 0, paddingLeft: 18 }}>{w.tips.map((t) => <li key={t}>{t}</li>)}</ul>}
      {w && w.grade !== "A" && w.heaviest.length > 0 && <span className="xs muted" style={{ overflowWrap: "anywhere" }}>Heaviest: {w.heaviest.slice(0, 3).map((f) => `${f.path} (${kb(f.bytes)})`).join(", ")}</span>}
      {!w && <span className="xs soft">Most of your visitors pay for data. See how heavy your home page is and how long it takes on 3G.</span>}
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        <button className="btn sm" disabled={busy} onClick={() => go(() => api("POST", `${url}/speed`), "Tested")}>{busy ? "Testing…" : w ? "Test again" : "Test on 3G"}</button>
        {!app && !s.git && h.status === "active" && <button className="btn sm ghost" disabled={busy || !!h.job} onClick={() => {
          if (confirm("Shrink the photos in this website? JPG and PNG files over 40 KB are saved again smaller (they look the same on a phone). Press Back up now first if you want to keep the originals.")) go(() => api("POST", `${url}/shrink-images`), "Shrinking images…");
        }}>Shrink images</button>}
      </div>
    </div>
  );
}

// Uptime promise: this month so far, and refunds already paid into the wallet.
function Uptime({ h }: { h: Hosting }) {
  const u = h.uptime;
  if (!u) return null;
  const ok = u.uptime >= u.promise;
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0 }}>Uptime promise</h3>
        <span className={`tag ${ok ? "ok" : "gold"}`}>{u.uptime.toFixed(u.uptime === 100 ? 0 : 2)}% this month</span>
      </div>
      <span className="small soft">We promise your websites are online {u.promise}% of every month. If we miss it, money goes back into your wallet by itself on the 1st — {u.tiers.map(([below, pct]) => `${pct}% of the month's price under ${below}%`).join(", ")}. No forms, no asking.</span>
      {u.downtimeMin > 0 && <span className="xs muted">Down about {u.downtimeMin} minutes so far in {u.month}.</span>}
      {u.credits.map((c) => <span key={c.month} className="small">✓ {c.month}: up {c.uptime}% — ₦{c.naira.toLocaleString("en-NG")} credited to your wallet ({c.pct}%)</span>)}
    </div>
  );
}

// Backups: the plan's automatic ones plus "Back up now"; download any; restore files, databases or both.
function Backups({ h, reload }: { h: Hosting; reload: () => void }) {
  const toast = useToast();
  const [what, setWhat] = useState<Record<string, string>>({});
  const active = h.status === "active";
  const start = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast(ok); reload(); } catch (x: any) { toast(x.message); } };
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0 }}>Backups</h3>
        {active && <button className="btn sm" disabled={!!h.job} onClick={() => start(() => api("POST", `/api/account/hosting/${h.id}/backups`), "Backup started")}>Back up now</button>}
      </div>
      <span className="small soft">Automatic: {h.limits.backups}, at night. Each backup has every website's files and every database.</span>
      {h.backups.length === 0 && <span className="small muted">No backups yet — the first one is made tonight.</span>}
      {h.backups.map((b) => (
        <div key={b.id} className="row between" style={{ gap: 8, flexWrap: "wrap", paddingTop: 8, borderTop: "1px solid var(--border)" }}>
          <span className="small"><b>{when(b.createdAt)}</b> · {KIND[b.kind]} · {b.sizeMb < 1 ? "<1" : b.sizeMb.toFixed(0)} MB</span>
          <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            <a className="btn sm ghost" href={`/api/account/hosting/${h.id}/backups/${b.id}/download`}>Download</a>
            {active && <>
              <select className="input" style={{ width: "auto", padding: "4px 8px" }} value={what[b.id] ?? "all"} onChange={(e) => setWhat({ ...what, [b.id]: e.target.value })} aria-label="What to restore">
                <option value="all">Files + databases</option><option value="files">Files only</option><option value="databases">Databases only</option>
              </select>
              <button className="btn sm" disabled={!!h.job} onClick={() => {
                const w = what[b.id] ?? "all";
                if (confirm(`Restore the backup from ${when(b.createdAt)}? ${w === "databases" ? "Your databases" : w === "files" ? "All your website files" : "All your website files and databases"} will be replaced with that copy. We save a copy of how things are now first, so you can undo this.`))
                  start(() => api("POST", `/api/account/hosting/${h.id}/backups/${b.id}/restore`, { what: w }), "Restore started");
              }}>Restore</button>
            </>}
          </span>
        </div>
      ))}
    </div>
  );
}

// Logs: the newest 200 lines of a site's visits or errors, or the account's PHP errors.
function Logs({ h }: { h: Hosting }) {
  const toast = useToast();
  const [site, setSite] = useState(h.sites[0]?.id ?? "");
  const [log, setLog] = useState<"error" | "access" | "php" | "app">("error");
  const anyApp = h.sites.some((x) => x.git?.runtime === "node" || x.git?.runtime === "python");
  const [lines, setLines] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true);
    try { setLines((await api("GET", `/api/account/hosting/${h.id}/logs?log=${log}${log === "php" ? "" : `&site=${site}`}`)).lines); }
    catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <h3 style={{ margin: 0 }}>Logs</h3>
      <span className="small soft">See what your websites are doing — handy when a page shows an error.</span>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <select className="input" style={{ width: "auto" }} value={log} onChange={(e) => setLog(e.target.value as any)} aria-label="Which log">
          <option value="error">Website errors</option><option value="php">PHP errors</option><option value="access">Visits</option>{anyApp && <option value="app">App output (Node.js / Python)</option>}
        </select>
        {log !== "php" && (
          <select className="input" style={{ width: "auto", minWidth: 0, maxWidth: "100%" }} value={site} onChange={(e) => setSite(e.target.value)} aria-label="Which website">
            {h.sites.map((x) => <option key={x.id} value={x.id}>{x.domain}</option>)}
          </select>
        )}
        <button className="btn sm" disabled={busy} onClick={load}>{busy ? "Loading…" : lines ? "Refresh" : "Show"}</button>
      </div>
      {lines && (lines.length
        ? <pre className="xs" style={{ margin: 0, maxHeight: 360, overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere", background: "var(--surface-2)", padding: 10, borderRadius: 8 }}>{lines.join("\n")}</pre>
        : <span className="small muted">Nothing in this log yet.</span>)}
    </div>
  );
}

function Account({ h, reload }: { h: Hosting; reload: () => void }) {
  const toast = useToast();
  const router = useRouter();
  const [domain, setDomain] = useState("");
  const [dbName, setDbName] = useState("");
  const [busy, setBusy] = useState("");
  const act = async (key: string, fn: () => Promise<unknown>, ok: string) => { setBusy(key); try { await fn(); toast(ok); reload(); } catch (x: any) { toast(x.message); } finally { setBusy(""); } };
  const own = h.sites.filter((s) => !s.temporary);
  const active = h.status === "active";
  const daysLeft = h.paidUntil ? Math.ceil((new Date(h.paidUntil).getTime() - Date.now()) / 86400000) : null;
  useEffect(() => { if (!h.job) return; const t = setInterval(reload, 4000); return () => clearInterval(t); }, [h.job, reload]);
  const renew = () => { cart.add({ kind: "hosting", renewOf: h.id, planId: h.planId, cycle: h.cycle, label: `Renew ${h.plan} hosting · ${h.cycle === "annual" ? "1 year" : "1 month"}` }); router.push("/cart"); };

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="card stack" style={{ gap: 8 }}>
        <div className="row between" style={{ flexWrap: "wrap", gap: 8 }}>
          <h2 style={{ fontSize: 22, margin: 0 }}>{h.plan} hosting</h2>
          <span className={`tag ${active ? "ok" : h.status === "suspended" ? "bad" : "gold"}`}>{active ? "Live" : h.status === "suspended" ? "Paused" : "Setting up…"}</span>
        </div>
        {h.status === "suspended" && <div className="banner warn">{h.suspendReason === "unpaid" ? "Your hosting wasn't renewed, so your websites are paused. Your files and databases are safe — renew to bring everything back at once." : "This hosting is paused. Please contact support."}</div>}
        {h.job && <div className="banner">{JOB[h.job]}… This page updates by itself.</div>}
        {!h.job && h.jobError && <div className="banner warn">The last task didn't finish: {h.jobError}</div>}
        {(h.status === "pending_provisioning" || h.status === "provisioning") && <div className="banner">We're setting up your hosting. This usually takes a minute — we'll email you when it's ready.</div>}
        <div className="row small soft" style={{ gap: 16, flexWrap: "wrap" }}>
          <span>Paid until <b>{day(h.paidUntil)}</b>{daysLeft !== null && daysLeft <= 14 && daysLeft >= 0 ? ` (${daysLeft} days left)` : ""}</span>
          <span>{h.limits.sites} website{h.limits.sites > 1 ? "s" : ""} · {h.limits.storageGb} GB · {h.limits.ramMb >= 1024 ? `${h.limits.ramMb / 1024} GB` : `${h.limits.ramMb} MB`} RAM</span>
          {h.diskMb !== null && <span>Disk used: {(h.diskMb / 1024).toFixed(2)} of {h.limits.storageGb} GB</span>}
          <span>Traffic this month: {(h.trafficMb / 1024).toFixed(2)} of {h.limits.bandwidthGb} GB</span>
        </div>
        <div><button className="btn sm primary" onClick={renew}>Renew ({h.cycle === "annual" ? "1 year" : "1 month"})</button></div>
      </div>

      <div className="card stack" style={{ gap: 10 }}>
        <h3 style={{ margin: 0 }}>Your websites</h3>
        {h.sites.map((s) => (
          <div key={s.id} className="stack" style={{ gap: 6, paddingBottom: 10, borderBottom: "1px solid var(--border)" }}>
            <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
              <a href={`https://${s.domain}`} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 700, overflowWrap: "anywhere" }}>{s.domain}</a>
              <span className={`tag ${s.live ? "ok" : "gold"}`}>{s.temporary ? "Temporary address" : s.live ? "Live" : "Waiting for your DNS record"}</span>
            </div>
            {!s.temporary && !s.live && (
              <div className="small stack" style={{ gap: 6 }}>
                <span>At the company where you bought the domain (DNS settings), add one record:</span>
                <div className="card" style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 12px", padding: 10 }}>
                  <Row k="Type" v="CNAME" /><Row k="Name / Host" v={s.domain.split(".")[0]} /><Row k="Points to" v={h.cnameTarget} />
                </div>
                {s.cfError && <span className="xs" style={{ color: "var(--warn)" }}>Last check: {s.cfError}</span>}
                <div className="row" style={{ gap: 8 }}><button className="btn sm" disabled={!!busy} onClick={() => act(`chk${s.id}`, () => api("POST", `/api/account/hosting/${h.id}/sites/${s.id}/check`), "Checked")}>Check now</button></div>
              </div>
            )}
            <Address h={h} s={s} reload={reload} />
            <Speed h={h} s={s} reload={reload} />
            <Cdn h={h} s={s} reload={reload} />
            {active && !s.git && <WordPress h={h} s={s} reload={reload} />}
            {(active || s.git) && s.appStatus !== "installed" && s.appStatus !== "installing" && <GitHub h={h} s={s} reload={reload} />}
            {!s.temporary && active && <div><button className="btn sm ghost" disabled={!!busy} onClick={() => { if (confirm(`Remove ${s.domain}? Its files stay in your account.`)) act(`rm${s.id}`, () => api("DELETE", `/api/account/hosting/${h.id}/sites/${s.id}`), "Removed"); }}>Remove</button></div>}
          </div>
        ))}
        {active && own.length < h.limits.sites && (
          <form onSubmit={(e) => { e.preventDefault(); act("add", () => api("POST", `/api/account/hosting/${h.id}/sites`, { domain: domain.trim() }).then(() => setDomain("")), "Domain added — now add the DNS record"); }} className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <input className="input" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="www.yourbusiness.com.ng" aria-label="Your domain" style={{ flex: "1 1 220px", minWidth: 0 }} />
            <button className="btn sm primary" disabled={busy === "add" || domain.trim().length < 4}>{busy === "add" ? "Adding…" : "Add your domain"}</button>
          </form>
        )}
        <span className="xs muted">No domain yet? <Link href="/domains">Find one</Link>. Free HTTPS is included on every address.</span>
      </div>

      {h.sftp && (
        <div className="card stack" style={{ gap: 10 }}>
          <h3 style={{ margin: 0 }}>Upload your website (SFTP)</h3>
          <p className="small soft" style={{ margin: 0 }}>Use <a href="https://filezilla-project.org/" target="_blank" rel="noopener noreferrer">FileZilla</a> (computer) or any SFTP app. Put your files in <b>sites/&lt;your domain&gt;/public_html</b>.</p>
          <div className="small" style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 12px" }}>
            <Row k="Host" v={h.sftp.host} /><Row k="Port" v={String(h.sftp.port)} /><Row k="Username" v={h.sftp.user} /><Row k="Protocol" v="SFTP" />
          </div>
          {active && <div><Secret label="Set SFTP password" make={() => api("POST", `/api/account/hosting/${h.id}/sftp-password`)} /></div>}
        </div>
      )}

      {h.sftp && <Backups h={h} reload={reload} />}
      {h.status === "active" && <Uptime h={h} />}
      {h.sftp && h.sites.length > 0 && <Logs h={h} />}

      {h.database && (
        <div className="card stack" style={{ gap: 10 }}>
          <h3 style={{ margin: 0 }}>Databases (MySQL / MariaDB)</h3>
          <div className="small" style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 12px" }}>
            <Row k="Host" v={h.database.host} /><Row k="Username" v={h.database.user} /><Row k="Databases" v={h.databases.length ? h.databases.join(", ") : "none yet"} />
          </div>
          {active && (
            <>
              <form onSubmit={(e) => { e.preventDefault(); act("db", () => api("POST", `/api/account/hosting/${h.id}/databases`, { name: dbName.trim() }).then(() => setDbName("")), "Database created"); }} className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <span className="small">{h.database.prefix}</span>
                <input className="input" value={dbName} onChange={(e) => setDbName(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))} placeholder="shop" maxLength={16} aria-label="Database name" style={{ flex: "1 1 140px", minWidth: 0 }} />
                <button className="btn sm" disabled={busy === "db" || !dbName}>{busy === "db" ? "Creating…" : "Create database"}</button>
              </form>
              <div><Secret label="Set database password" make={() => api("POST", `/api/account/hosting/${h.id}/db-password`)} /></div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default function HostingPage() {
  const { data, error, reload } = useApi<Hosting[]>("/api/account/hosting", 30000);
  return (
    <>
      <h1 style={{ fontSize: 30 }}>Hosting</h1>
      {error && <div className="banner warn">{error}</div>}
      {data && data.length === 0 && <div className="card soft">You don't have web hosting yet. <Link href="/hosting">See hosting plans</Link>, or make a free website with our <Link href="/website-builder">website builder</Link>.</div>}
      {data?.map((h) => <Account key={h.id} h={h} reload={reload} />)}
    </>
  );
}
