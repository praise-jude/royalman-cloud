// Fetching source: GitHub App installation tokens + shallow git clone, and packing a build context.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import tar from "tar-stream";

const run = promisify(execFile);
const b64url = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");

export function githubAppJwt(appId, privateKeyPem, now = Math.floor(Date.now() / 1000)) {
  const head = b64url({ alg: "RS256", typ: "JWT" });
  const body = b64url({ iat: now - 60, exp: now + 540, iss: String(appId) });
  const sig = crypto.sign("RSA-SHA256", Buffer.from(`${head}.${body}`), privateKeyPem).toString("base64url");
  return `${head}.${body}.${sig}`;
}

async function installationToken(cfg, repo) {
  const { appId, privateKeyPath } = cfg.github;
  if (!appId || !privateKeyPath) return null;
  const jwt = githubAppJwt(appId, fs.readFileSync(privateKeyPath, "utf8"));
  const h = { authorization: `Bearer ${jwt}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" };
  const inst = await fetch(`https://api.github.com/repos/${repo}/installation`, { headers: h });
  if (!inst.ok) throw new Error(`GitHub App is not installed on ${repo} (${inst.status})`);
  const { id } = await inst.json();
  const tok = await fetch(`https://api.github.com/app/installations/${id}/access_tokens`, { method: "POST", headers: h, body: JSON.stringify({ repositories: [repo.split("/")[1]], permissions: { contents: "read" } }) });
  if (!tok.ok) throw new Error(`could not mint installation token (${tok.status})`);
  return (await tok.json()).token;
}

export function createGitSource(cfg) {
  return {
    async fetch(app, deployId, onLine) {
      if (!/^[\w.-]+\/[\w.-]+$/.test(app.repo)) throw new Error(`invalid repo "${app.repo}"`);
      if (!/^[\w./-]+$/.test(app.branch)) throw new Error(`invalid branch "${app.branch}"`);
      const dir = path.join(cfg.workDir, app.id, deployId);
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      const token = (await installationToken(cfg, app.repo)) || cfg.github?.readToken || null;
      const url = token ? `https://x-access-token:${token}@github.com/${app.repo}.git` : `https://github.com/${app.repo}.git`;
      onLine?.(`git clone --depth 1 --branch ${app.branch} github.com/${app.repo}`);
      // Without a GitHub App, private repos are read with this machine's git credentials (e.g. `gh auth setup-git`).
      const git = cfg.gitBin || "git";
      await run(git, ["clone", "--depth", "1", "--branch", app.branch, url, dir], { timeout: 300_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } })
        .catch((e) => { throw new Error(String(e.stderr || e.message).replaceAll(token || "\u0000", "***")); });
      const { stdout } = await run(git, ["-C", dir, "log", "-1", "--format=%H%x00%s"]);
      const [sha, message] = stdout.trim().split("\0");
      return { dir, sha, message, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
    },
  };
}

export function createMockSource() {
  return {
    async fetch(app, _deployId, onLine) {
      onLine?.(`git clone --depth 1 --branch ${app.branch} github.com/${app.repo}`);
      const sha = crypto.randomBytes(20).toString("hex");
      return { dir: null, sha, message: `Deploy ${app.branch}`, cleanup: () => {} };
    },
  };
}

const SKIP = new Set([".git", "node_modules", ".next", "__pycache__", ".venv", "vendor"]);

// Packs a directory into a tar buffer for POST /build. Adds a generated Dockerfile if given.
export async function packContext(dir, extraFiles = {}) {
  const pack = tar.pack();
  const chunks = [];
  pack.on("data", (c) => chunks.push(c));
  const done = new Promise((res, rej) => { pack.on("end", res); pack.on("error", rej); });
  const walk = (rel) => {
    for (const ent of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      if (SKIP.has(ent.name)) continue;
      const r = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) walk(r);
      else if (ent.isFile() && !(r in extraFiles)) {
        const full = path.join(dir, r);
        pack.entry({ name: r, mode: fs.statSync(full).mode & 0o777 }, fs.readFileSync(full));
      }
    }
  };
  if (dir) walk("");
  for (const [name, content] of Object.entries(extraFiles)) pack.entry({ name }, content);
  pack.finalize();
  await done;
  return Buffer.concat(chunks);
}
