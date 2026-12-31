// Royalman AI API: videos (routes in portal/devapi.js, migration 130). Vidora's Director films them on the same
// server (Vidora routes/service.ts /api/service/video, shared token VIDORA_SERVICE_TOKEN). The developer pays per
// second from the naira wallet before filming; scenes Vidora couldn't film are refunded when the result comes in.
// Only one place takes money: the Royalman wallet (owner's rule). fal and Gemini keys stay inside Vidora.
import crypto from "node:crypto";
import { walletMove } from "./vtu.js";

export const SCENE_SECONDS = 5;
export const MAX_SECONDS = 60;
export const RATIOS = ["9:16", "16:9", "1:1"];
export const RESOLUTIONS = { "480p": 1, "720p": 2 };
export const LANGUAGES = ["en", "pcm", "yo", "ig", "ha"];

export const videoPrice = (s, seconds, resolution) => Number(s.video_kobo_per_second) * seconds * (RESOLUTIONS[resolution] ?? 1);

// What the developer may ask for; returns { error } or the cleaned request.
export function readVideoRequest(body) {
  const b = body ?? {};
  const prompt = typeof b.prompt === "string" ? b.prompt.trim() : "";
  if (prompt.length < 5 || prompt.length > 3000) return { error: "send a prompt of 5 to 3000 characters describing the video" };
  const seconds = b.seconds === undefined ? 10 : Number(b.seconds);
  if (!Number.isInteger(seconds) || seconds < SCENE_SECONDS || seconds > MAX_SECONDS || seconds % SCENE_SECONDS) return { error: `seconds must be ${SCENE_SECONDS} to ${MAX_SECONDS}, in steps of ${SCENE_SECONDS} (one scene is ${SCENE_SECONDS} seconds)` };
  const ratio = String(b.ratio ?? "9:16");
  if (!RATIOS.includes(ratio)) return { error: "ratio must be 9:16 (TikTok, Reels, Shorts), 16:9 (YouTube) or 1:1" };
  const resolution = String(b.resolution ?? "480p");
  if (!RESOLUTIONS[resolution]) return { error: "resolution must be 480p or 720p" };
  const language = String(b.language ?? "en");
  if (!LANGUAGES.includes(language)) return { error: "language must be en, pcm (Pidgin), yo, ig or ha" };
  if (b.voice !== undefined && typeof b.voice !== "boolean") return { error: "voice must be true (a voice-over, the default) or false" };
  return { prompt, seconds, ratio, resolution, language, voice: b.voice ?? true };
}

export const newReference = () => `rcv_${crypto.randomBytes(12).toString("hex")}`;

// One call to Vidora's service API. Returns { ok, status, body }; never throws.
export async function vidora(ctx, method, path, body) {
  const v = ctx.cfg.vidora ?? {};
  if (!v.token) return { ok: false, status: 503, body: { error: "not connected" } };
  try {
    const res = await (ctx.vidoraFetch ?? fetch)(`${v.url}/api/service${path}`, {
      method, signal: AbortSignal.timeout(method === "POST" ? 60_000 : 15_000),
      headers: { "x-royalman-token": v.token, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { ok: res.ok, status: res.status, body: await res.json().catch(() => ({})) };
  } catch (e) {
    return { ok: false, status: 0, body: { error: e.name === "TimeoutError" ? "timeout" : "network" } };
  }
}

// Ask Vidora how a working video is going; when it has finished, settle it: refund unfilmed scenes (or everything).
// Safe to run twice: only a row still 'working' is settled, inside one transaction.
export async function syncVideo(ctx, row) {
  if (row.status !== "working" || row.mode !== "live") return row;
  const r = await vidora(ctx, "GET", `/video/${row.reference}`);
  const { db } = ctx;
  if (r.status === 404 && Date.now() - new Date(row.created_at) > 10 * 60_000) return settle(ctx, row, { status: "failed", scenesDone: 0, error: "the video was lost — you weren't charged" });
  if (!r.ok) return row;
  const v = r.body;
  if (v.status === "FAILED") return settle(ctx, row, { status: "failed", scenesDone: 0, error: "the video couldn't be made — you weren't charged", title: v.title, scenes: v.scenes });
  if (v.status === "COMPLETED") {
    const scenes = Number(v.scenes) || row.seconds / SCENE_SECONDS;
    const done = Math.max(0, Math.min(scenes, Number(v.scenesFilmed) || 0));
    if (!v.ready || done === 0) return settle(ctx, row, { status: "failed", scenesDone: 0, error: "the video couldn't be made — you weren't charged", title: v.title, scenes });
    return settle(ctx, row, { status: done < scenes ? "partial" : "done", scenesDone: done, scenes, title: v.title, error: done < scenes ? `${scenes - done} scene(s) couldn't be filmed and were refunded` : null });
  }
  const progress = Math.max(0, Math.min(99, Number(v.progress) || 0));
  return (await db.query("UPDATE api_ai_videos SET progress = $2, title = COALESCE($3, title), scenes = COALESCE($4, scenes) WHERE id = $1 AND status = 'working' RETURNING *",
    [row.id, progress, v.title ?? null, Number(v.scenes) || null])).rows[0] ?? row;
}

async function settle(ctx, row, { status, scenesDone, scenes, title, error }) {
  const total = Number(row.cost);
  const n = scenes || row.seconds / SCENE_SECONDS;
  const keep = status === "failed" ? 0 : Math.round(total * (scenesDone / n));
  const refund = total - keep;
  return ctx.db.tx(async (t) => {
    const { rows: [u] } = await t.query(
      `UPDATE api_ai_videos SET status = $2, scenes_done = $3, scenes = $4, title = COALESCE($5, title), error = $6, cost = $7, progress = CASE WHEN $2 = 'failed' THEN progress ELSE 100 END, finished_at = now()
       WHERE id = $1 AND status = 'working' RETURNING *`, [row.id, status, scenesDone, n, title ?? null, error, keep]);
    if (!u) return (await t.query("SELECT * FROM api_ai_videos WHERE id = $1", [row.id])).rows[0];
    if (refund > 0) await walletMove(t, row.customer_id, refund, "refund", status === "failed" ? "Refund: AI video not made" : `Refund: ${n - scenesDone} AI video scene(s) not filmed`);
    return u;
  });
}

// Admin worker: settle videos nobody is asking about (every 2 minutes, a few at a time), so refunds never wait on the
// developer's app.
export function createVideoSweep(ctx) {
  let last = 0;
  return async () => {
    if (!ctx.cfg.vidora?.token || Date.now() - last < (ctx.cfg.env === "test" ? 0 : 120_000)) return [];
    last = Date.now();
    const { rows } = await ctx.db.query("SELECT * FROM api_ai_videos WHERE status = 'working' AND mode = 'live' AND created_at < now() - interval '2 minutes' ORDER BY created_at LIMIT 5");
    for (const row of rows) await syncVideo(ctx, row).catch((e) => ctx.log?.warn?.({ err: e.message }, "ai video sweep"));
    return [];
  };
}

export const videoOut = (row, portalUrl, extra = {}) => ({
  id: row.id, status: row.status, progress: row.status === "working" ? row.progress : 100, prompt: row.prompt, title: row.title ?? null,
  seconds: row.seconds, ratio: row.ratio, resolution: row.resolution, language: row.language, voice: row.voice, cost: Number(row.cost), createdAt: row.created_at,
  ...(row.error ? { error: row.error } : {}),
  ...(["done", "partial"].includes(row.status) && row.mode === "live" ? { url: `${(portalUrl || "").replace(/\/$/, "")}/api/v1/ai/videos/${row.id}/file`, note: "Download it with your API key in the Authorization header, and save the file." } : {}),
  ...extra,
});
