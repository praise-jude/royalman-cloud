// Royalman AI API: images for developers, made with Runware models and paid from the naira wallet
// (routes in portal/devapi.js, migration 126). Runware allows reselling through our own API under its standard
// terms (support reply, 30 Dec 2026), as long as our Runware key stays private: customers only ever see their
// Royalman key, and nothing here sends the Runware key anywhere but api.runware.ai.
// Only models whose licence allows commercial use go in MODELS (check the model's page in Runware's docs first).
import crypto from "node:crypto";

// FLUX.1 [schnell]: Black Forest Labs, open source (Apache 2.0). Runware: runware:100@1, 128–2048 px in steps of 64.
export const MODELS = {
  "flux-schnell": { air: "runware:100@1", name: "FLUX.1 [schnell]", by: "Black Forest Labs", steps: 4, min: 128, max: 2048, step: 64 },
};
export const DEFAULT_MODEL = "flux-schnell";
export const FORMATS = { jpg: "JPG", png: "PNG", webp: "WEBP" };
export const MAX_IMAGES = 4;
// Prices in kobo per image; "large" is anything over 1 megapixel (1024×1024). The owner sets them in admin.
// platform_daily_kobo: all accounts together in a Lagos day, so a runaway app can't empty our Runware credit.
// video_kobo_per_second: AI video (lib/ai-video.js, made by Vidora) at 480p; 720p costs twice as much.
export const AI_DEFAULTS = { on_sale: false, price_kobo: 1500, price_large_kobo: 3000, daily_cap_kobo: 2_000_000, platform_daily_kobo: 10_000_000, video_on: false, video_kobo_per_second: 15000,
  // Voices (lib/ai-voice.js): their own switch, per 1,000 characters, and the least one request costs.
  voice_on: false, voice_kobo_per_1k: 10000, voice_min_kobo: 500 };

export async function aiSettings(db) {
  return { ...AI_DEFAULTS, ...((await db.query("SELECT value FROM settings WHERE key = 'ai_api'")).rows[0]?.value ?? {}) };
}
export const isLarge = (w, h) => w * h > 1024 * 1024;
export const priceEach = (s, w, h) => Number(isLarge(w, h) ? s.price_large_kobo : s.price_kobo);

// What the developer may ask for; returns { error } or the cleaned request.
export function readImageRequest(body) {
  const b = body ?? {};
  const model = String(b.model ?? DEFAULT_MODEL);
  const m = MODELS[model];
  if (!m) return { error: `unknown model — use one of: ${Object.keys(MODELS).join(", ")} (GET /api/v1/ai/models)` };
  const prompt = typeof b.prompt === "string" ? b.prompt.trim() : "";
  if (prompt.length < 2 || prompt.length > 3000) return { error: "send a prompt of 2 to 3000 characters" };
  const size = (v, name) => {
    const n = v === undefined ? 1024 : Number(v);
    return Number.isInteger(n) && n >= m.min && n <= m.max && n % m.step === 0 ? n : { error: `${name} must be ${m.min}–${m.max} and a multiple of ${m.step}` };
  };
  const width = size(b.width, "width"), height = size(b.height, "height");
  if (width.error) return width;
  if (height.error) return height;
  const count = b.count === undefined ? 1 : Number(b.count);
  if (!Number.isInteger(count) || count < 1 || count > MAX_IMAGES) return { error: `count must be 1 to ${MAX_IMAGES}` };
  const format = String(b.format ?? "webp").toLowerCase();
  if (!FORMATS[format]) return { error: "format must be jpg, png or webp" };
  let seed;
  if (b.seed !== undefined && b.seed !== null) {
    seed = Number(b.seed);
    if (!Number.isInteger(seed) || seed < 0 || seed > 2_147_483_647) return { error: "seed must be a whole number from 0 to 2147483647" };
  }
  return { model, prompt, width, height, count, format, seed };
}

// One call to Runware. Returns { images: [{ url, seed? }], cost (USD), rejected?, error? }; never throws.
export async function runwareImages(cfg, r, { fetchImpl = fetch } = {}) {
  const key = cfg.runware?.apiKey;
  if (!key) return { images: [], error: "not set up" };
  const m = MODELS[r.model];
  const task = { taskType: "imageInference", taskUUID: crypto.randomUUID(), model: m.air, positivePrompt: r.prompt, width: r.width, height: r.height,
    numberResults: r.count, steps: m.steps, outputType: "URL", outputFormat: FORMATS[r.format], includeCost: true, ...(r.seed !== undefined ? { seed: r.seed } : {}) };
  try {
    const res = await fetchImpl("https://api.runware.ai/v1", {
      method: "POST", signal: AbortSignal.timeout(90_000),
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify([task]),
    });
    const j = await res.json().catch(() => ({}));
    const data = (j.data ?? []).filter((d) => d.taskType === "imageInference" && typeof d.imageURL === "string");
    const images = data.map((d) => ({ url: d.imageURL, ...(d.seed !== undefined ? { seed: d.seed } : {}) }));
    const cost = data.reduce((a, d) => a + (Number(d.cost) || 0), 0);
    const errs = j.errors ?? [];
    const rejected = errs.some((e) => e.code === "rejectedContent");
    if (!images.length) return { images, cost, rejected, error: rejected ? "rejected" : String(errs[0]?.code ?? `http ${res.status}`).slice(0, 100) };
    return { images, cost, rejected };
  } catch (e) {
    return { images: [], cost: 0, error: e.name === "TimeoutError" ? "timeout" : "network" };
  }
}

// Spending limits. Days and months are Lagos time; only live images count (test keys spend pretend money).
const since = (unit) => `(date_trunc('${unit}', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos')`;
// Images, videos and voices all count towards the limits.
const spent = async (db, unit, customerId) => {
  const where = `mode = 'live' AND created_at >= ${since(unit)}${customerId ? " AND customer_id = $1" : ""}`;
  return Number((await db.query(`SELECT (SELECT coalesce(sum(cost), 0) FROM api_ai_images WHERE ${where}) + (SELECT coalesce(sum(cost), 0) FROM api_ai_videos WHERE ${where})
    + (SELECT coalesce(sum(cost), 0) FROM api_ai_voices WHERE ${where}) AS n`,
    customerId ? [customerId] : [])).rows[0].n);
};
export const spentToday = (db, customerId) => spent(db, "day", customerId);
export const spentThisMonth = (db, customerId) => spent(db, "month", customerId);
export const platformSpentToday = (db) => spent(db, "day", null);
export const lagosDay = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 10);

// The limits on one account: its own daily limit (if lower) under ours, and its own monthly limit.
export async function accountLimits(db, s, customerId) {
  const { rows: [own] } = await db.query("SELECT daily_kobo, monthly_kobo FROM api_ai_limits WHERE customer_id = $1", [customerId]);
  const max = Number(s.daily_cap_kobo);
  const ownDaily = own?.daily_kobo != null ? Number(own.daily_kobo) : null;
  return { maxDaily: max, ownDaily, daily: ownDaily != null ? Math.min(ownDaily, max) : max, monthly: own?.monthly_kobo != null ? Number(own.monthly_kobo) : null };
}

// Before charging `total` kobo: null if it may go ahead, else { status, error, platform? }.
export async function checkLimits(db, s, customerId, total) {
  const naira = (k) => `₦${(k / 100).toLocaleString("en-NG")}`;
  const l = await accountLimits(db, s, customerId);
  const today = await spentToday(db, customerId);
  if (today + total > l.daily) return { status: 429, error: l.ownDaily != null && l.ownDaily < l.maxDaily
    ? `this would pass the daily AI limit you set (${naira(l.daily)}, ${naira(today)} used today) — raise it in your account under Developer → AI spending limits, or try again tomorrow`
    : `this would pass your daily AI limit of ${naira(l.daily)} — try again tomorrow or contact support to raise it` };
  if (l.monthly != null) {
    const month = await spentThisMonth(db, customerId);
    if (month + total > l.monthly) return { status: 429, error: `this would pass the monthly AI limit you set (${naira(l.monthly)}, ${naira(month)} used this month) — raise it in your account under Developer → AI spending limits` };
  }
  const cap = Number(s.platform_daily_kobo);
  if (cap > 0 && (await platformSpentToday(db)) + total > cap) return { status: 503, platform: true, error: "the AI API has reached its limit for today — please try again tomorrow" };
  return null;
}

// After a charge: email the developer once when they pass 80% of a limit (per day or month), and tell the owner
// once a day when all accounts together pass 80% or reach the platform limit (blocked: a request was just refused for it).
export async function limitAlerts(ctx, s, customerId, { blocked = false } = {}) {
  const { db } = ctx;
  const naira = (k) => `₦${(k / 100).toLocaleString("en-NG")}`;
  const l = await accountLimits(db, s, customerId);
  const day = lagosDay();
  const mail = async (key, subject, body) => {
    const { rows } = await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,'ai_limit',$2,$3,$4) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id", [customerId, subject, body, key]);
    if (rows.length) await ctx.mailer?.deliver(rows[0].id).catch(() => {});
  };
  const page = `${(ctx.cfg.portalUrl || "").replace(/\/$/, "")}/account/developer`;
  const today = await spentToday(db, customerId);
  if (today >= 0.8 * l.daily) await mail(`ai_limit:${customerId}:${day}`, "Your AI API spending is near today's limit",
    `Your apps have spent ${naira(today)} on AI images and videos today, out of a daily limit of ${naira(l.daily)}. When the limit is reached, new image requests are refused until tomorrow (Lagos time), so nothing more is charged.\n\nIf this is more than you expected, check your apps and keys. You can change your own limits here: ${page}`);
  if (l.monthly != null) {
    const month = await spentThisMonth(db, customerId);
    if (month >= 0.8 * l.monthly) await mail(`ai_limit_m:${customerId}:${day.slice(0, 7)}`, "Your AI API spending is near your monthly limit",
      `Your apps have spent ${naira(month)} on AI images and videos this month, out of the monthly limit you set of ${naira(l.monthly)}. When it's reached, new image requests are refused until next month.\n\nChange your limits here: ${page}`);
  }
  const cap = Number(s.platform_daily_kobo);
  if (cap > 0) {
    const all = await platformSpentToday(db);
    const level = blocked || all >= cap ? 2 : all >= 0.8 * cap ? 1 : 0;
    if (level) {
      const prev = (await db.query("SELECT value FROM settings WHERE key = 'ai_api_platform_alert'")).rows[0]?.value ?? {};
      if (prev.day !== day || Number(prev.level) < level) {
        await db.query("INSERT INTO settings (key, value) VALUES ('ai_api_platform_alert', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ day, level })]);
        await ctx.automation?.notify?.(level === 2
          ? `🔴 AI API stopped for today: all accounts together have spent ${naira(all)} (your limit is ${naira(cap)} a day). If this is real demand, raise it in Admin → API services; it starts again at midnight.`
          : `🟡 AI API: all accounts together have spent ${naira(all)} today, 80% of your ${naira(cap)} daily limit. Check Admin → API services if that's unexpected.`)?.catch?.(() => {});
      }
    }
  }
}

export const imageOut = (row, extra = {}) => ({ id: row.id, status: row.status, model: row.model, width: row.width, height: row.height,
  images: row.images, cost: Number(row.cost), createdAt: row.created_at,
  ...(row.images?.length ? { note: "Image links work for 7 days: save the files you want to keep." } : {}), ...extra });

// Our Runware balance in USD (accountManagement getDetails), for the admin page and the low-balance alert.
export async function runwareBalance(cfg, { fetchImpl = fetch } = {}) {
  const key = cfg.runware?.apiKey;
  if (!key) throw new Error("no Runware key on the server");
  const res = await fetchImpl("https://api.runware.ai/v1", {
    method: "POST", signal: AbortSignal.timeout(10_000),
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify([{ taskType: "accountManagement", taskUUID: crypto.randomUUID(), operation: "getDetails" }]),
  });
  const j = await res.json().catch(() => ({}));
  const d = (j.data ?? []).find((x) => x.taskType === "accountManagement");
  if (!res.ok || !d || !Number.isFinite(Number(d.balance))) throw new Error(`Runware: ${j.errors?.[0]?.code ?? res.status}`);
  return { usd: Number(d.balance), todayUsd: Number(d.usage?.today?.credits ?? 0) };
}

// Every 30 minutes: save the balance and tell the owner (Telegram, like the other suppliers) when it gets low,
// once per level, so the AI API never stops because Runware ran out.
export function createRunwareBalanceAlert(ctx, { warnUsd = 5, criticalUsd = 1 } = {}) {
  let last = 0;
  return async () => {
    if (!ctx.cfg.runware?.apiKey || Date.now() - last < (ctx.cfg.env === "test" ? 0 : 1_800_000)) return [];
    last = Date.now();
    let b;
    try { b = await (ctx.runwareBalance ?? runwareBalance)(ctx.cfg); } catch (e) { ctx.log?.warn?.({ err: e.message }, "runware balance"); return []; }
    const { db } = ctx;
    const prev = (await db.query("SELECT value FROM settings WHERE key = 'runware_balance'")).rows[0]?.value ?? {};
    const rank = { ok: 0, warn: 1, critical: 2 };
    const level = b.usd < criticalUsd ? "critical" : b.usd < warnUsd ? "warn" : "ok";
    const before = prev.alerted ?? "ok";
    if (rank[level] > rank[before]) {
      await ctx.automation?.notify?.(level === "critical"
        ? `🔴 Runware credit is $${b.usd.toFixed(2)}: the AI API stops making images at $0. Top up now: runware.ai → Billing.`
        : `🟡 Runware credit is low: $${b.usd.toFixed(2)}. Top up soon at runware.ai → Billing so the AI API keeps working.`);
    }
    const alerted = level === "ok" ? "ok" : rank[level] > rank[before] ? level : before;
    await db.query("INSERT INTO settings (key, value) VALUES ('runware_balance', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
      [JSON.stringify({ usd: b.usd, todayUsd: b.todayUsd, checkedAt: new Date().toISOString(), alerted })]);
    return [];
  };
}
