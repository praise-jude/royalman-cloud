// Packs everything the Ubuntu server needs to run the domain shop into one kit file, on this (Windows) PC:
// code (storefront, admin dashboard, API — no Forex AI), a dump of the live database, the API's settings and
// age key, and the Cloudflare Tunnel credentials. Copy the kit and server-setup.sh to the server, then run setup there.
//   node scripts/linux/pack-server-kit.mjs [output.tgz]
// The kit holds secrets: it goes straight to the server over scp and should be deleted afterwards.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = path.resolve(process.argv[2] || path.join(os.tmpdir(), "royalman-server-kit.tgz"));
const api = path.join(root, "dashboard", "api");
const PG = "C:/Program Files/PostgreSQL/16/bin";
const TAR = "C:/Windows/System32/tar.exe";
const run = (cmd, argv, opts = {}) => {
  const r = spawnSync(cmd, argv, { encoding: "utf8", maxBuffer: 1 << 30, ...opts });
  if (r.status !== 0) throw new Error(`${path.basename(cmd)} failed: ${(r.stderr || r.stdout || r.error?.message || "").trim().slice(-600)}`);
  return r.stdout;
};

const stage = fs.mkdtempSync(path.join(os.tmpdir(), "rckit-"));
try {
  // 1. code: tracked + new (not ignored) files of the three services and the Linux scripts
  const parts = ["dashboard/api", "dashboard/web", "portal/web", "scripts/linux"];
  const files = run("git", ["-C", root, "ls-files", "-co", "--exclude-standard", "--", ...parts]).split("\n").filter(Boolean);
  for (const f of files) {
    const src = path.join(root, f);
    if (!fs.existsSync(src)) continue; // deleted in the working tree
    const dst = path.join(stage, "code", f);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
  console.log(`code: ${files.length} files`);

  // 2. settings: the same production env, with the Windows-only parts switched off
  const envLines = fs.readFileSync(path.join(api, ".env.production"), "utf8").split(/\r?\n/);
  const override = { APP_RUNTIME: "native", ADMIN_MFA_REQUIRED: "true", SERVER_NAME: "royalman-vps", SERVER_OS: "Linux", SERVER_DESCRIPTION: "Truehost Cloud VPS 1" };
  const drop = new Set(["GIT_BIN"]);
  const seen = new Set();
  const env = envLines.flatMap((l) => {
    const k = /^([A-Z0-9_]+)=/.exec(l)?.[1];
    if (!k) return [l];
    if (drop.has(k)) return [];
    seen.add(k);
    return k in override ? [`${k}=${override[k]}`] : [l];
  });
  for (const [k, v] of Object.entries(override)) if (!seen.has(k)) env.push(`${k}=${v}`);
  fs.mkdirSync(path.join(stage, "secrets"), { recursive: true });
  fs.writeFileSync(path.join(stage, "secrets", ".env.production"), env.join("\n"));
  const ageKey = path.join(api, ".secrets", "age.key");
  if (!fs.existsSync(ageKey)) throw new Error(`missing ${ageKey} — sealed secrets in the database can't be opened without it`);
  fs.copyFileSync(ageKey, path.join(stage, "secrets", "age.key"));
  const dbUrl = /^DATABASE_URL=(.*)$/m.exec(env.join("\n"))?.[1];
  if (!dbUrl) throw new Error("DATABASE_URL missing from .env.production");
  console.log("settings: .env.production + age.key");

  // 3. database: custom-format dump made with the app's own role (password only via the environment)
  const u = new URL(dbUrl);
  run(path.join(PG, "pg_dump.exe"), ["-h", u.hostname, "-p", u.port || "5432", "-U", decodeURIComponent(u.username), "-d", u.pathname.slice(1), "-Fc", "--no-owner", "-f", path.join(stage, "royalman.dump")],
    { env: { ...process.env, PGPASSWORD: decodeURIComponent(u.password) } });
  console.log(`database: ${u.pathname.slice(1)} (${Math.round(fs.statSync(path.join(stage, "royalman.dump")).size / 1024)} KB)`);

  // 4. Cloudflare Tunnel: same tunnel, only the shop's hostnames (no hosted apps on the VPS)
  const cfDir = path.join(os.homedir(), ".cloudflared");
  const yml = fs.readFileSync(path.join(cfDir, "royalman.yml"), "utf8");
  const tunnelId = /^tunnel:\s*(\S+)/m.exec(yml)?.[1];
  if (!tunnelId) throw new Error("no tunnel id in ~/.cloudflared/royalman.yml");
  fs.mkdirSync(path.join(stage, "cloudflared"), { recursive: true });
  fs.copyFileSync(path.join(cfDir, `${tunnelId}.json`), path.join(stage, "cloudflared", `${tunnelId}.json`));
  fs.writeFileSync(path.join(stage, "cloudflared", "royalman.yml"), [
    "# Royalman Cloud tunnel on the Ubuntu VPS: internet -> Cloudflare -> this server. Only these hostnames are reachable.",
    `tunnel: ${tunnelId}`,
    `credentials-file: /etc/cloudflared/${tunnelId}.json`,
    "ingress:",
    "  - hostname: royalmancloud.com",
    "    service: http://127.0.0.1:3100",
    "  - hostname: www.royalmancloud.com",
    "    service: http://127.0.0.1:3100",
    "  # Hosted apps, admin.<domain> and status.<domain>: the app router (only deployed apps answer).",
    "  - hostname: \"*.royalmancloud.com\"",
    "    service: http://127.0.0.1:8100",
    "  - service: http_status:404",
    "",
  ].join("\n"));
  console.log(`tunnel: ${tunnelId}`);

  fs.writeFileSync(path.join(stage, "manifest.json"), JSON.stringify({ createdAt: new Date().toISOString(), fromComputer: os.hostname(), commit: run("git", ["-C", root, "rev-parse", "--short", "HEAD"]).trim() }, null, 2));
  run(TAR, ["-czf", out, "-C", stage, "."]);
  console.log(`\nKit: ${out} (${Math.round(fs.statSync(out).size / 1024 / 1024 * 10) / 10} MB) — contains secrets; delete it once the server is set up.`);
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
