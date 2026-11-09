// Protects the admin dashboard's public hostname with Cloudflare Access before the tunnel routes it.
//   node scripts/windows/setup-cloudflare-access.mjs owner@example.com [second@example.com ...]
// Needs CF_API_TOKEN in dashboard/api/.env.production (Account · Access: Apps and Policies · Edit); CF_ACCOUNT_ID is
// optional (looked up from the token). Idempotent: an existing Access app for the hostname is updated, not duplicated.
// Then add the cloud.<domain> rule to ~/.cloudflared/royalman.yml (above the wildcard) and restart the tunnel.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readEnvFile } from "./alerts.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const env = readEnvFile(path.join(root, "dashboard", "api", ".env.production"));
const host = new URL(env.DASHBOARD_URL || "https://cloud.royalmancloud.com").hostname;
const emails = process.argv.slice(2).filter((a) => a.includes("@"));
if (!env.CF_API_TOKEN) { console.error("CF_API_TOKEN is empty in dashboard/api/.env.production"); process.exit(1); }
if (!emails.length) { console.error("usage: node setup-cloudflare-access.mjs you@example.com [...]"); process.exit(1); }

const cf = async (method, p, body) => {
  const r = await fetch(`https://api.cloudflare.com/client/v4${p}`, { method, headers: { authorization: `Bearer ${env.CF_API_TOKEN}`, "content-type": "application/json" }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  const j = await r.json().catch(() => ({}));
  if (!j.success) throw new Error(`${method} ${p} -> ${r.status} ${(j.errors || []).map((e) => `${e.code}: ${e.message}`).join("; ")}`);
  return j.result;
};

const tok = await cf("GET", "/user/tokens/verify").catch(() => null) ?? await cf("GET", "/accounts?per_page=5").then(() => ({ status: "active" }));
console.log("token:", tok.status);
let account = env.CF_ACCOUNT_ID;
if (!account) {
  const accounts = await cf("GET", "/accounts?per_page=50");
  if (accounts.length !== 1) throw new Error(`token sees ${accounts.length} accounts; set CF_ACCOUNT_ID in .env.production`);
  account = accounts[0].id;
  console.log("account:", accounts[0].name);
}

const policy = { name: "Owner", decision: "allow", include: emails.map((email) => ({ email: { email } })) };
const app = { name: "Royalman Admin", domain: host, type: "self_hosted", session_duration: "24h", app_launcher_visible: false, auto_redirect_to_identity: false };
const existing = (await cf("GET", `/accounts/${account}/access/apps?per_page=100`)).find((a) => a.domain === host || a.self_hosted_domains?.includes(host));
const saved = existing ? await cf("PUT", `/accounts/${account}/access/apps/${existing.id}`, { ...existing, ...app }) : await cf("POST", `/accounts/${account}/access/apps`, app);
console.log(`${existing ? "updated" : "created"} Access app "${saved.name}" for ${host}`);

// One allow policy listing exactly these emails (replaces an earlier "Owner" policy on this app).
const policies = await cf("GET", `/accounts/${account}/access/apps/${saved.id}/policies`);
const owner = policies.find((p) => p.name === policy.name);
if (owner) await cf("PUT", `/accounts/${account}/access/apps/${saved.id}/policies/${owner.id}`, { ...policy, precedence: owner.precedence });
else await cf("POST", `/accounts/${account}/access/apps/${saved.id}/policies`, { ...policy, precedence: 1 });
console.log(`policy "${policy.name}": allow ${emails.join(", ")}`);
fs.mkdirSync(path.join(root, "dashboard", "api", ".logs"), { recursive: true });
fs.writeFileSync(path.join(root, "dashboard", "api", ".logs", "cloudflare-access.json"), JSON.stringify({ at: new Date().toISOString(), host, appId: saved.id, account, emails }, null, 2));
