// Push-to-deploy without a public webhook: every AUTO_DEPLOY_POLL_MS each deployed app's branch is checked on
// GitHub (`git ls-remote`, using this machine's git credentials for private repos). A new commit is deployed
// through the normal "app.deploy" action (policy, audit, Control Center) — the same path as the Deploy button.
// A commit whose deploy failed is not retried by itself; push a fix or press Deploy.
// Apps opt out with stack_config.autoDeploy = false. Drafts and stopped apps are skipped.
// Inside an app's no-deploy hours (lib/always-on.js) the new commit waits; the first check after the window deploys it.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { deployBlock } from "../lib/always-on.js";

const run = promisify(execFile);

export function startAutoDeploy({ db, deployer, automation, cfg, log }) {
  const git = cfg.gitBin || "git";
  async function remoteSha(app) {
    const token = cfg.github?.readToken;
    const url = token ? `https://x-access-token:${token}@github.com/${app.repo}.git` : `https://github.com/${app.repo}.git`;
    const { stdout } = await run(git, ["ls-remote", url, `refs/heads/${app.branch}`], { timeout: 60_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } })
      .catch((e) => { throw new Error(String(e.stderr || e.message).replaceAll(token || "\u0000", "***")); });
    return stdout.split(/\s+/)[0] || null;
  }
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const { rows } = await db.query("SELECT * FROM apps WHERE status NOT IN ('draft','stopped') AND COALESCE(stack_config->>'autoDeploy', 'true') <> 'false'");
      for (const a of rows) {
        if (deployer.isRunning(a.id) || deployBlock(a)) continue;
        const sha = await remoteSha(a).catch((e) => { log?.warn({ app: a.id, err: e.message.slice(0, 200) }, "auto-deploy: could not read GitHub"); return null; });
        if (!sha || sha === a.current_sha) continue;
        const { rows: [last] } = await db.query("SELECT sha, status FROM deployments WHERE app_id = $1 AND kind = 'deploy' ORDER BY started_at DESC LIMIT 1", [a.id]);
        if (last?.sha === sha && last.status === "failed") continue;
        await automation.request({
          kind: "app.deploy", title: `Deploy ${a.name} ${sha.slice(0, 7)} (new commit on ${a.branch})`, summary: `Auto-deploy: ${a.repo}@${a.branch} moved to ${sha.slice(0, 7)}.`,
          payload: { appId: a.id }, dedupeKey: `app.deploy:${a.id}`, req: { user: { id: null, name: "github:auto-deploy" }, ip: "127.0.0.1" }, source: "automation",
        }).catch((e) => log?.warn({ app: a.id, err: e.message }, "auto-deploy request failed"));
      }
    } finally {
      busy = false;
    }
  }
  const timer = setInterval(() => tick().catch(() => {}), cfg.autoDeployPollMs);
  setTimeout(() => tick().catch(() => {}), 20_000);
  return { tick, stop: () => clearInterval(timer) };
}
