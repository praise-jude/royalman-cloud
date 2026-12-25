// Forex · MetaAPI, AI services and Home server screens.
import fs from "node:fs";
import { execFile } from "node:child_process";
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { LABEL_APP, LABEL_ROLE } from "../docker/index.js";
import { discourseLatest, jellyfinStatus, litellmStatus, nextcloudShares, nextcloudStopShare, queueDepths } from "../adapters/services.js";
import { getSetting, setSetting } from "./overview.js";

export const FOREX_RULES = [
  "METAAPI_TOKEN and broker passwords live only in the encrypted env file — never in git or the mobile app.",
  "Workers run as persistent containers (not serverless) with auto-restart and reconnect backoff.",
  "Order execution is off by default; each live account needs explicit opt-in plus max lot and daily loss limits.",
  "Demo accounts first. Live trading only after signals have been tested on demo.",
  "Alerts on disconnect > 60 s, failed order, or margin level below threshold.",
];
export const AI_RULES = [
  "API keys for AI providers live in API services and are only given to the AI gateway, not to each app.",
  "Personal and financial data (BVN, NIN, account numbers) is redacted before any cloud model; unredacted data only goes to self-hosted models.",
  "Each product has a monthly budget. Alert at 80%, hard stop at 100% until an Admin raises it.",
  "Prompts and responses are logged for 30 days with PII removed, for debugging and cost review.",
  "AI never places trades, moves money or deletes data on its own — those actions need a human or explicit rules.",
  "Self-hosted models run only on the private network; the GPU node has no public ports.",
];
export const HOME_RULES = [
  "Media server streams only your own or licensed content — no pirated films or music.",
  "Admin pages for all three are reachable only over WireGuard; users sign in with their own accounts.",
  "Nextcloud uses server-side encryption, 2FA for admins, and is included in nightly off-site backups.",
  "Shared links default to 7-day expiry; public uploads are virus-scanned (ClamAV).",
  "Forum needs working email (signup, password reset) and has spam protection and moderators.",
  "Media files live on a separate large HDD/volume so they never fill the system disk.",
];
const FOREX_SERVICES = {
  "forex-api": "REST + WebSocket for the app",
  "forex-stream": { metaapi: "Holds MetaAPI streaming connections, writes ticks to Timescale", mt5: "Polls MT5 terminals over WireGuard, writes ticks to Timescale" },
  "forex-signals": "AI analysis workers · BullMQ queue",
  "forex-executor": "Places orders · off by default, per-account opt-in",
};

export default async function serviceRoutes(app, { ctx }) {
  const { db, docker, cfg, redis } = ctx;

  // ---------- Forex ----------
  app.get("/api/forex", { config: { perm: "read" } }, async () => {
    const mode = await getSetting(db, "forex_mode", "metaapi");
    const { rows: accounts } = await db.query("SELECT * FROM forex_accounts WHERE mode = $1 ORDER BY live, name", [mode]);
    // Forex AI is one app on this server since 2026-12-03 (forex-ai.service, /srv/forex-ai — moved from Railway). The
    // old four-container plan (FOREX_SERVICES) only shows where those containers really exist.
    let services;
    if (fs.existsSync("/etc/systemd/system/forex-ai.service")) {
      const active = await new Promise((r) => execFile("systemctl", ["is-active", "forex-ai"], { timeout: 5000 }, (_e, out) => r(String(out || "").trim())));
      let answers = false;
      try { answers = (await fetch("http://127.0.0.1:3400/", { redirect: "manual", signal: AbortSignal.timeout(5000) })).status < 500; } catch { /* not answering */ }
      const report = (await getSetting(db, "maintenance_report", null))?.checks?.find((c) => c.key === "forex");
      let dep = null; try { dep = JSON.parse(fs.readFileSync("/var/lib/royalman/forex-deploy.json", "utf8")); } catch { /* not set up */ }
      services = [
        { name: "forex-ai", what: "The whole app — dashboard, AI analysis, autopilot and trading · forex.royalmancloud.com", status: active === "active" && answers ? "RUNNING" : active === "active" ? "NOT ANSWERING" : "STOPPED" },
        { name: "broker link", what: report ? report.detail : "MetaAPI → EBC (checked every 10 minutes)", status: !report ? "CHECKING" : report.status === "ok" ? "CONNECTED" : report.status === "bad" ? "DISCONNECTED" : "UNKNOWN" },
        { name: "auto-updates", what: dep?.live ? `Live: ${dep.live.slice(0, 7)} · ${dep.message ?? ""}${dep.failed && dep.failed !== dep.live ? ` · last update ${dep.failed.slice(0, 7)} failed (old version kept)` : ""}` : "New commits on GitHub main install by themselves", status: dep?.live ? "ON" : "OFF" },
      ];
    } else {
      const containers = await docker.listContainers({ [LABEL_APP]: "forex" });
      const state = Object.fromEntries(containers.map((c) => [c.Labels?.[LABEL_ROLE] || (c.Names?.[0] || "").replace(/^\//, "").replace(/-[0-9a-f]{7}.*$/, ""), (c.State || "").toLowerCase()]));
      services = Object.entries(FOREX_SERVICES).map(([name, what]) => {
        const st = state[name];
        const status = name === "forex-executor" && !cfg.forexExecutionEnabled ? "PAUSED" : st === "running" ? "RUNNING" : st ? st.toUpperCase() : cfg.demo ? "RUNNING" : "NOT DEPLOYED";
        return { name, what: typeof what === "string" ? what : what[mode], status };
      });
    }
    return {
      mode, accounts: accounts.map((a) => ({ id: a.id, name: a.name, meta: a.meta, region: a.region, status: a.status, live: a.live, executorEnabled: a.executor_enabled, maxLot: a.max_lot, dailyLossLimit: a.daily_loss_limit })),
      services, rules: FOREX_RULES, executionEnabledGlobally: cfg.forexExecutionEnabled,
    };
  });

  app.post("/api/forex/mode", { config: { perm: "forex.manage" } }, async (req) => {
    const { mode } = z.object({ mode: z.enum(["metaapi", "mt5"]) }).parse(req.body);
    await setSetting(db, "forex_mode", mode);
    await audit(db, req, "forex.mode", mode);
    return { ok: true };
  });

  // Per-account opt-in. Even when enabled here, nothing trades unless FOREX_EXECUTION_ENABLED=true on the server.
  app.post("/api/forex/accounts/:id/executor", { config: { perm: "forex.manage" } }, async (req, reply) => {
    const b = z.object({ enabled: z.boolean(), confirm: z.string().optional(), maxLot: z.number().positive().max(100).optional(), dailyLossLimit: z.number().positive().optional() }).parse(req.body);
    const { rows: [a] } = await db.query("SELECT * FROM forex_accounts WHERE id = $1", [req.params.id]);
    if (!a) return reply.code(404).send({ error: "no such account" });
    if (!b.enabled) {
      // Switching off is always immediate.
      await db.query("UPDATE forex_accounts SET executor_enabled = false WHERE id = $1", [a.id]);
      await audit(db, req, "forex.executor_off", a.id);
      return { ok: true };
    }
    if (b.confirm !== a.id) return reply.code(400).send({ error: `type ${a.id} to confirm` });
    if (!b.maxLot || !b.dailyLossLimit) return reply.code(400).send({ error: "max lot size and daily loss limit are required" });
    const r = await ctx.automation.request({
      kind: "forex.executor_on", title: `Enable live order execution on ${a.name}`,
      summary: `Max lot ${b.maxLot}, daily loss limit ${b.dailyLossLimit}. ${a.live ? "LIVE money account." : "Demo account."} Orders still need FOREX_EXECUTION_ENABLED=true on the server.`,
      payload: { accountId: a.id, maxLot: b.maxLot, dailyLossLimit: b.dailyLossLimit }, dedupeKey: `forex.executor_on:${a.id}`, req,
    });
    return reply.code(202).send({ pending: r.status === "pending", approvalId: r.approvalId });
  });
  ctx.automation.register("forex.executor_on", async ({ accountId, maxLot, dailyLossLimit }) => {
    await db.query("UPDATE forex_accounts SET executor_enabled = true, max_lot = $2, daily_loss_limit = $3 WHERE id = $1", [accountId, maxLot, dailyLossLimit]);
    return { ok: true, effective: cfg.forexExecutionEnabled };
  });

  // ---------- AI ----------
  // What Royalman Cloud's own AI features cost (lib/ai-usage.js): by feature and model, and per day.
  app.get("/api/ai-usage", { config: { perm: "read" } }, async (req) => {
    const { aiUsageReport } = await import("../lib/ai-usage.js");
    return aiUsageReport(ctx.db, Number(req.query?.days) || 30, Number(ctx.cfg.pricing?.fx) || 0);
  });
  // Monthly dollar cap per AI feature: at the cap the feature pauses until the 1st; Telegram at 80% and at the cap.
  {
    const { createAiCapAlert } = await import("../lib/ai-usage.js");
    ctx.automation?.addCheck?.(createAiCapAlert(ctx));
  }
  app.put("/api/ai-usage/caps", { config: { perm: "billing.manage" } }, async (req) => {
    const { AI_FEATURES, aiCaps } = await import("../lib/ai-usage.js");
    const b = z.object({ caps: z.partialRecord(z.enum(Object.keys(AI_FEATURES)), z.number().min(0).max(100_000).nullable()) }).parse(req.body);
    const before = await aiCaps(db);
    const caps = { ...before.caps };
    for (const [f, v] of Object.entries(b.caps)) { if (v) caps[f] = v; else delete caps[f]; }
    // A changed cap may alert again this month; the others keep their "already told you" marks.
    const alerted = Object.fromEntries(Object.entries(before.alerted).filter(([k]) => caps[k.split(":")[0]] === before.caps[k.split(":")[0]]));
    await db.query("INSERT INTO settings (key, value) VALUES ('ai_caps', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ caps, alerted })]);
    await audit(db, req, "ai_caps.settings", "settings", { caps });
    return { caps };
  });
  app.get("/api/ai", { config: { perm: "read" } }, async () => {
    const live = await litellmStatus(cfg.litellm).catch(() => null);
    const { rows: routes } = await db.query("SELECT * FROM ai_routes ORDER BY sort, app");
    const queueCfg = await getSetting(db, "ai_queues", []);
    const depths = await queueDepths(redis, queueCfg.map((q) => q.name)).catch(() => null);
    const models = await getSetting(db, "ai_models", []);
    const stats = await getSetting(db, "ai_stats", null);
    return {
      source: live ? "litellm" : "stored",
      stats,
      models: live?.models.length ? live.models.map((m) => ({ name: m.alias, where: ["ollama", "vllm", "openai-compatible"].some((p) => m.provider.includes(p)) ? "SELF-HOSTED" : "CLOUD", use: m.model, lat: "", status: "UP" })) : models,
      routes: routes.map((r) => {
        const spent = live?.spendByAlias[r.key_alias]?.spend ?? Number(r.spent_usd);
        return { app: r.app, primary: r.primary_model, fallback: r.fallback_model, task: r.task, spent, budget: Number(r.budget_usd) };
      }),
      queues: queueCfg.map((q) => ({ ...q, ...(depths?.[q.name] ? { waiting: depths[q.name].wait, active: depths[q.name].active, failed: depths[q.name].failed } : {}) })),
      rules: AI_RULES,
    };
  });

  app.post("/api/ai/routes/:app/budget", { config: { perm: "ai.manage" } }, async (req, reply) => {
    const { budgetUsd } = z.object({ budgetUsd: z.number().positive().max(100000) }).parse(req.body);
    const { rows: [r0] } = await db.query("SELECT * FROM ai_routes WHERE app = $1", [req.params.app]);
    if (!r0) return reply.code(404).send({ error: "no such route" });
    // Lowering a budget only reduces spend, so it never waits for approval.
    if (budgetUsd <= Number(r0.budget_usd)) {
      await db.query("UPDATE ai_routes SET budget_usd = $2 WHERE app = $1", [r0.app, budgetUsd]);
      await audit(db, req, "ai.budget", r0.app, { budgetUsd });
      return { ok: true };
    }
    const r = await ctx.automation.request({ kind: "ai.budget", title: `Raise ${r0.app} AI budget to $${budgetUsd}/month`, summary: `Currently $${r0.budget_usd}, spent $${r0.spent_usd} this month.`, payload: { app: r0.app, budgetUsd }, dedupeKey: `ai.budget:${r0.app}`, req });
    return reply.code(r.status === "pending" ? 202 : 200).send(r.status === "pending" ? { pending: true, approvalId: r.approvalId } : r.result);
  });
  ctx.automation.register("ai.budget", async ({ app: name, budgetUsd }) => {
    await db.query("UPDATE ai_routes SET budget_usd = $2 WHERE app = $1", [name, budgetUsd]);
    return { ok: true, note: "Also update max_budget on the product's LiteLLM virtual key" };
  });

  // ---------- Home server ----------
  app.get("/api/home", { config: { perm: "read" } }, async () => {
    const h = cfg.home;
    const [jf, shares, forum] = await Promise.all([
      jellyfinStatus(h.jellyfin).catch(() => null), nextcloudShares(h.nextcloud).catch(() => null), discourseLatest(h.discourse).catch(() => null),
    ]);
    const stored = await getSetting(db, "home", { apps: [], mediaLibs: [], shares: [], topics: [] });
    const apps = stored.apps.map((a) => {
      if (a.key === "jellyfin" && jf) return { ...a, stats: [{ k: "Users", v: String(jf.users) }, { k: "Streams now", v: String(jf.streaming) }, a.stats[2]] };
      if (a.key === "discourse" && forum) return { ...a, stats: [{ k: "Members", v: String(forum.members ?? "—") }, { k: "Topics", v: String(forum.topicsCount ?? "—") }, { k: "Today", v: `${forum.postsToday ?? 0} posts` }] };
      return a;
    });
    return {
      apps,
      mediaLibs: jf ? jf.libraries.map((l) => ({ name: l.name, path: l.path, items: "—", size: "—" })) : stored.mediaLibs,
      shares: shares ?? stored.shares,
      topics: forum?.topics ?? stored.topics,
      rules: HOME_RULES,
      live: { jellyfin: !!jf, nextcloud: !!shares, discourse: !!forum },
    };
  });

  app.delete("/api/home/shares/:id", { config: { perm: "home.manage" } }, async (req) => {
    if (cfg.home.nextcloud.url) await nextcloudStopShare(cfg.home.nextcloud, req.params.id);
    else {
      const stored = await getSetting(db, "home", { shares: [] });
      stored.shares = stored.shares.filter((s) => s.id !== req.params.id);
      await setSetting(db, "home", stored);
    }
    await audit(db, req, "home.share_stop", req.params.id);
    return { ok: true };
  });
}
