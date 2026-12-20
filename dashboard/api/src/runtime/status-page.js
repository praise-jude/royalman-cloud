// Read-only deploy status at status.<APPS_BASE_DOMAIN>, served by the app router, so a developer can check a
// push from their laptop without the VPN-only dashboard. Shows each app's live commit, whether it answers, the
// newest commit on its GitHub branch (waiting / building / live), recent deploys with the failing step and log,
// and recent error lines from the live app's log. Nothing on it can change anything.
// Basic auth with STATUS_PASSWORD (any user name); unset → the page does not exist. 10 wrong passwords from one
// address lock it out for 15 minutes. ?format=json returns the same data for scripts.
import crypto from "node:crypto";
import fs from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { MARK_PNG_DATA_URI } from "../lib/brand-mark.js";

const run = promisify(execFile);
const short = (sha) => (sha || "").slice(0, 7);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const hash = (s) => crypto.createHash("sha256").update(String(s)).digest();
const ERROR_LINE = /\b(error|fail|failed|unhandled|exception|refused|timed out|timeout)\b/i;
const NOISE = /^\s+at |^===|DeprecationWarning|^\s*.{0,20}$/;

export function createStatusPage(cfg, { db, runtime }) {
  const want = cfg.statusPassword ? hash(cfg.statusPassword) : null;
  const fails = new Map(); // ip → { n, until }
  const remote = new Map(); // app id → { sha, at }

  function authorized(req) {
    const ip = String(req.headers["cf-connecting-ip"] || req.socket.remoteAddress);
    const f = fails.get(ip);
    if (f && f.until > Date.now()) return "locked";
    const m = /^Basic (.+)$/i.exec(req.headers.authorization || "");
    const pass = m ? Buffer.from(m[1], "base64").toString("utf8").split(":").slice(1).join(":") : null;
    if (pass !== null && crypto.timingSafeEqual(hash(pass), want)) { fails.delete(ip); return "ok"; }
    if (pass !== null) {
      const n = (f?.n ?? 0) + 1;
      fails.set(ip, { n: n >= 10 ? 0 : n, until: n >= 10 ? Date.now() + 15 * 60_000 : 0 });
    }
    return "ask";
  }

  // Newest commit on the app's branch, cached for a minute (the same lookup auto-deploy makes).
  async function remoteSha(app) {
    const c = remote.get(app.id);
    if (c && Date.now() - c.at < 60_000) return c.sha;
    const sha = await run(cfg.gitBin || "git", ["ls-remote", `https://github.com/${app.repo}.git`, `refs/heads/${app.branch}`], { timeout: 20_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } })
      .then(({ stdout }) => stdout.split(/\s+/)[0] || null).catch(() => null);
    remote.set(app.id, { sha, at: Date.now() });
    return sha;
  }

  function logErrors(appId, sha) {
    try {
      const file = runtime.logFile(appId, sha), size = fs.statSync(file).size, len = Math.min(size, 256 * 1024);
      const buf = Buffer.alloc(len), fd = fs.openSync(file, "r");
      try { fs.readSync(fd, buf, 0, len, size - len); } finally { fs.closeSync(fd); }
      return buf.toString("utf8").split(/\r?\n/).filter((l) => ERROR_LINE.test(l) && !NOISE.test(l)).slice(-15).map((l) => l.slice(0, 400));
    } catch { return []; }
  }

  async function collect() {
    const { rows: apps } = await db.query("SELECT id, name, repo, branch, status, current_sha FROM apps WHERE status <> 'draft' ORDER BY name");
    return Promise.all(apps.map(async (a) => {
      const { rows: deploys } = await db.query(
        "SELECT sha, message, kind, status, steps, error, log, triggered_by, started_at, finished_at FROM deployments WHERE app_id = $1 ORDER BY started_at DESC LIMIT 6", [a.id]);
      const port = runtime.portOf(a.id);
      const [answering, latest] = await Promise.all([port ? runtime.probe(port, runtime.current(a.id)?.healthPath || "/") : false, a.repo ? remoteSha(a) : null]);
      const building = deploys.find((d) => d.status === "running");
      let push = "unknown";
      if (latest && latest === a.current_sha) push = "live";
      else if (latest && building?.sha === latest) push = "building";
      else if (latest && deploys.find((d) => d.sha === latest)?.status === "failed") push = "failed";
      else if (latest) push = "waiting";
      return {
        id: a.id, name: a.name, repo: a.repo, branch: a.branch, url: cfg.appsBaseDomain ? `https://${a.id}.${cfg.appsBaseDomain}` : null,
        stopped: a.status === "stopped", answering, liveSha: a.current_sha, latestSha: latest, push,
        deploys: deploys.map((d, i) => ({
          sha: d.sha, message: d.message, kind: d.kind, status: d.status, by: d.triggered_by, startedAt: d.started_at, finishedAt: d.finished_at, error: d.error,
          failedStep: (d.steps || []).find((s) => s.state === "failed")?.label ?? null,
          runningStep: (d.steps || []).find((s) => s.state === "running")?.label ?? null,
          logTail: i === 0 && d.status !== "live" ? String(d.log || "").split(/\r?\n/).slice(-40).join("\n") : undefined,
        })),
        errors: a.current_sha ? logErrors(a.id, a.current_sha) : [],
      };
    }));
  }

  const PUSH = {
    live: ["ok", "Your latest push is live"], building: ["busy", "Your latest push is being built"], waiting: ["busy", "New push found; deploy starts within 2 minutes"],
    failed: ["bad", "Your latest push failed to deploy; the previous version is still live"], unknown: ["mute", "Could not read GitHub"],
  };
  const when = (t) => (t ? new Date(t).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "");
  const took = (d) => (d.finishedAt ? `${Math.round((new Date(d.finishedAt) - new Date(d.startedAt)) / 1000)}s` : "running");
  const commit = (a, sha) => (sha ? `<a href="https://github.com/${esc(a.repo)}/commit/${esc(sha)}"><code>${short(sha)}</code></a>` : "—");

  function html(apps) {
    const card = (a) => {
      const [tone, text] = a.stopped ? ["mute", "Stopped"] : PUSH[a.push];
      const last = a.deploys[0];
      return `<section class="card">
  <h2>${esc(a.name)} ${a.url ? `<a class="small" href="${esc(a.url)}">${esc(a.url.replace("https://", ""))}</a>` : ""}</h2>
  <p class="pill ${tone}">${esc(text)}</p>
  <dl>
    <dt>Live commit</dt><dd>${commit(a, a.liveSha)}</dd>
    <dt>Latest on ${esc(a.branch)}</dt><dd>${commit(a, a.latestSha)}</dd>
    <dt>App answering</dt><dd class="${a.answering ? "okt" : "badt"}">${a.answering ? "Yes" : "No"}</dd>
  </dl>
  ${last && last.status === "running" ? `<p>Building now: <b>${esc(last.runningStep || "starting")}</b></p>` : ""}
  ${last && last.status === "failed" ? `<p class="badt">Failed at <b>${esc(last.failedStep || "?")}</b>: ${esc(last.error)}</p>` : ""}
  ${last?.logTail ? `<details${last.status === "failed" ? " open" : ""}><summary>Deploy log (last 40 lines)</summary><pre>${esc(last.logTail)}</pre></details>` : ""}
  <h3>Recent deploys</h3>
  <div class="scroll"><table><tr><th>Commit</th><th>Result</th><th>Started</th><th>Took</th><th>By</th></tr>
  ${a.deploys.map((d) => `<tr><td>${commit(a, d.sha)}${d.kind === "rollback" ? " (rollback)" : ""}</td><td class="${d.status === "live" ? "okt" : d.status === "failed" ? "badt" : ""}">${esc(d.status)}</td><td>${when(d.startedAt)}</td><td>${took(d)}</td><td>${esc(d.by)}</td></tr>`).join("") || `<tr><td colspan="5">No deploys yet</td></tr>`}
  </table></div>
  <h3>Recent errors in the app log</h3>
  ${a.errors.length ? `<pre>${esc(a.errors.join("\n"))}</pre>` : `<p class="mute">None in the last part of the log.</p>`}
</section>`;
    };
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="30"><link rel="icon" type="image/png" href="${MARK_PNG_DATA_URI}"><title>Deploy Status · Royalman Cloud</title><style>
:root{--bg:#f6f7f9;--card:#fff;--fg:#1b1f24;--mute:#68707a;--line:#e3e6ea;--ok:#127a3e;--okbg:#e3f5ea;--bad:#b42318;--badbg:#fde8e7;--busy:#8a5a00;--busybg:#fff3d6;--code:#f0f2f5}
@media (prefers-color-scheme:dark){:root{--bg:#0f1216;--card:#171b21;--fg:#e6e9ed;--mute:#9099a4;--line:#2a3039;--ok:#5ad08a;--okbg:#12301f;--bad:#ff8a80;--badbg:#3a1614;--busy:#f2c45a;--busybg:#352a0e;--code:#0b0e12}}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}
main{max-width:900px;margin:0 auto;padding:20px 16px}h1{font-size:20px;margin:0 0 4px;display:flex;align-items:center;gap:10px}h1 img{width:34px;height:34px}h2{font-size:18px;margin:0 0 8px}h3{font-size:14px;margin:18px 0 6px;color:var(--mute)}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px;margin:16px 0}a{color:inherit}.small{font-size:13px;font-weight:400;color:var(--mute)}
.pill{display:inline-block;padding:4px 10px;border-radius:999px;font-weight:600;margin:0 0 10px}.ok{background:var(--okbg);color:var(--ok)}.bad{background:var(--badbg);color:var(--bad)}.busy{background:var(--busybg);color:var(--busy)}.mute{color:var(--mute)}
.okt{color:var(--ok)}.badt{color:var(--bad)}dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 16px;margin:0}dt{color:var(--mute)}dd{margin:0}
pre{background:var(--code);border:1px solid var(--line);border-radius:6px;padding:10px;overflow-x:auto;font-size:12px;white-space:pre-wrap;word-break:break-word}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:13px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);white-space:nowrap}th{color:var(--mute);font-weight:500}
</style></head><body><main><h1><img src="${MARK_PNG_DATA_URI}" alt="" width="34" height="34">Deploy status</h1><p class="mute">Updated ${when(new Date())} · refreshes every 30 seconds · read-only</p>
${apps.map(card).join("\n") || "<p>No applications.</p>"}</main></body></html>`;
  }

  return async function handle(req, res) {
    const send = (code, type, body, extra = {}) => { res.writeHead(code, { "content-type": type, "cache-control": "no-store", "x-robots-tag": "noindex", ...extra }); res.end(body); };
    if (!want) return send(404, "text/plain; charset=utf-8", "Not found.");
    const auth = authorized(req);
    if (auth === "locked") return send(429, "text/plain; charset=utf-8", "Too many wrong passwords. Try again in 15 minutes.");
    if (auth !== "ok") return send(401, "text/plain; charset=utf-8", "Sign in to see deploy status.", { "www-authenticate": 'Basic realm="Royalman deploy status", charset="UTF-8"' });
    if (req.method !== "GET" && req.method !== "HEAD") return send(405, "text/plain; charset=utf-8", "Read-only.");
    try {
      const apps = await collect();
      if (new URL(req.url, "http://x").searchParams.get("format") === "json") return send(200, "application/json", JSON.stringify({ at: new Date(), apps }, null, 2));
      send(200, "text/html; charset=utf-8", html(apps));
    } catch (e) {
      send(500, "text/plain; charset=utf-8", `Status unavailable: ${e.message}`);
    }
  };
}
