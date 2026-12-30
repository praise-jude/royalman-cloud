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
export const AI_DEFAULTS = { on_sale: false, price_kobo: 1500, price_large_kobo: 3000, daily_cap_kobo: 2_000_000 };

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

// Kobo charged today (Lagos day) to a customer's live AI images, for the daily safety limit.
export async function spentToday(db, customerId) {
  const { rows: [r] } = await db.query(`SELECT coalesce(sum(cost), 0)::bigint AS n FROM api_ai_images WHERE customer_id = $1 AND mode = 'live'
    AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos')`, [customerId]);
  return Number(r.n);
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
