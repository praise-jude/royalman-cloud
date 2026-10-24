// A. Integrations registry (third-party keys: write-only, age-sealed, injected only into listed apps).
// B. API gateway for your own public APIs: keys rk_live_/rk_test_ (shown once, SHA-256 stored),
//    scopes, per-key + per-IP token buckets (429 + Retry-After), daily metering, optional HMAC signing.
//    Caddy calls GET /api/gateway/verify via forward_auth for every api.<domain> request.
import crypto from "node:crypto";
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { randomToken, safeEqual, sha256 } from "../lib/crypto.js";

const CACHE_TTL_MS = 30_000; // revocation takes effect within 30 s

export default async function apiServiceRoutes(app, { ctx }) {
  const { db, sealer, limiter, deployer } = ctx;

  // ---------- Integrations ----------
  app.get("/api/integrations", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query("SELECT id, name, initials, category, description, env_key, apps, status, rotated_at, expires_at, value_enc IS NOT NULL AS has_value FROM integrations ORDER BY category, name");
    return rows.map((r) => ({
      id: r.id, name: r.name, ini: r.initials, cat: r.category, what: r.description, envKey: r.env_key, apps: r.apps,
      status: r.status, hasValue: r.has_value, rotatedAt: r.rotated_at, expiresAt: r.expires_at,
      expiresInDays: r.expires_at ? Math.ceil((new Date(r.expires_at) - Date.now()) / 86400000) : null,
    }));
  });

  app.put("/api/integrations/:id", { config: { perm: "integrations.manage" } }, async (req, reply) => {
    const b = z.object({ value: z.string().min(1).max(65536), expiresAt: z.string().datetime().optional(), redeploy: z.boolean().default(false) }).parse(req.body);
    const { rows: [i] } = await db.query("UPDATE integrations SET value_enc = $2, status = 'on', rotated_at = now(), expires_at = $3 WHERE id = $1 RETURNING name, env_key, apps",
      [req.params.id, await sealer.seal(b.value), b.expiresAt ?? null]);
    if (!i) return reply.code(404).send({ error: "no such integration" });
    const names = i.apps.map((x) => x.toLowerCase());
    const { rows: affected } = await db.query("SELECT * FROM apps WHERE status IN ('running','staging','high_load')");
    const targets = affected.filter((a) => names.includes("all apps") || names.includes(a.id) || names.includes(a.name.toLowerCase()));
    await audit(db, req, "integration.rotate", i.env_key, { apps: i.apps });
    let redeploy = null;
    if (b.redeploy && targets.length) {
      redeploy = await ctx.automation.request({ kind: "integration.redeploy", title: `Redeploy ${targets.map((a) => a.name).join(", ")} with new ${i.env_key}`, summary: "Zero-downtime redeploys so the rotated key takes effect.", payload: { appIds: targets.map((a) => a.id) }, dedupeKey: `integration.redeploy:${req.params.id}`, req });
    }
    return { ok: true, apps: targets.map((a) => a.id), redeploy: redeploy && (redeploy.status === "pending" ? { pending: true, approvalId: redeploy.approvalId } : redeploy.result) };
  });
  ctx.automation.register("integration.redeploy", async ({ appIds }, actor) => {
    const redeployed = [];
    for (const id of appIds) {
      const { rows: [a] } = await db.query("SELECT * FROM apps WHERE id = $1", [id]);
      if (!a || deployer.isRunning(id)) continue;
      await deployer.deploy(a, actor);
      redeployed.push(id);
    }
    return { redeployed };
  });

  // ---------- Gateway admin ----------
  app.get("/api/gateway", { config: { perm: "read" } }, async () => {
    const { rows: apis } = await db.query("SELECT * FROM public_apis ORDER BY name");
    const { rows: keys } = await db.query(
      `SELECT k.id, k.label, k.prefix, k.scopes, k.rate_per_min, k.created_at, k.revoked_at, k.last_used_at, k.hmac_secret_enc IS NOT NULL AS hmac,
              COALESCE(u.calls, 0)::bigint AS calls_today, COALESCE(u.rejected, 0)::bigint AS rejected_today
       FROM api_keys k LEFT JOIN api_usage u ON u.key_id = k.id AND u.day = current_date ORDER BY k.revoked_at NULLS FIRST, k.created_at`);
    const { rows: [tot] } = await db.query("SELECT COALESCE(sum(calls),0)::bigint AS calls, COALESCE(sum(rejected),0)::bigint AS rejected FROM api_usage WHERE day = current_date");
    return {
      totals: { callsToday: Number(tot.calls), rejectedToday: Number(tot.rejected), activeKeys: keys.filter((k) => !k.revoked_at).length },
      apis: apis.map((a) => ({ id: a.id, name: a.name, path: a.path_prefix, auth: a.auth, rate: `${a.rate_per_min}/min`, status: a.status, scope: a.required_scope, hmac: a.hmac_required })),
      keys: keys.map((k) => ({ id: k.id, who: k.label, prefix: k.prefix + "…", scope: k.scopes.join(", "), ratePerMin: k.rate_per_min, hmac: k.hmac, revoked: !!k.revoked_at, callsToday: Number(k.calls_today), rejectedToday: Number(k.rejected_today), lastUsedAt: k.last_used_at })),
    };
  });

  app.post("/api/gateway/keys", { config: { perm: "gateway.manage" } }, async (req, reply) => {
    const b = z.object({
      label: z.string().min(2).max(80), scopes: z.array(z.string().regex(/^[a-z-]+:(\*|[a-z-]+)$/)).min(1),
      ratePerMin: z.number().int().min(1).max(100000).default(60), env: z.enum(["live", "test"]).default("live"), hmac: z.boolean().default(false),
    }).parse(req.body);
    const key = `rk_${b.env}_${randomToken(24)}`;
    const hmacSecret = b.hmac ? randomToken(32) : null;
    const { rows: [k] } = await db.query(
      "INSERT INTO api_keys (label, prefix, key_hash, hmac_secret_enc, scopes, rate_per_min, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
      [b.label, key.slice(0, 12), sha256(key), hmacSecret ? await sealer.seal(hmacSecret) : null, b.scopes, b.ratePerMin, req.user.name]);
    await audit(db, req, "gateway.key_issue", b.label, { prefix: key.slice(0, 12), scopes: b.scopes });
    return reply.code(201).send({ id: k.id, key, hmacSecret, note: "Shown once. Only a SHA-256 hash is stored." });
  });

  app.post("/api/gateway/keys/:id/revoke", { config: { perm: "gateway.manage" } }, async (req, reply) => {
    const { confirm } = z.object({ confirm: z.literal("revoke", { message: "type revoke to confirm" }) }).parse(req.body ?? {});
    void confirm;
    const { rows: [k] } = await db.query("UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING label, prefix, key_hash", [req.params.id]).catch(() => ({ rows: [] }));
    if (!k) return reply.code(404).send({ error: "no active key" });
    keyCache.delete(k.key_hash);
    await audit(db, req, "gateway.key_revoke", k.label, { prefix: k.prefix });
    return { ok: true };
  });

  // ---------- Gateway forward-auth (Caddy) ----------
  const keyCache = new Map(); // hash → { at, key }
  let apiCache = { at: 0, list: [] };
  const loadApis = async () => {
    if (Date.now() - apiCache.at < CACHE_TTL_MS) return apiCache.list;
    const { rows } = await db.query("SELECT * FROM public_apis ORDER BY length(path_prefix) DESC");
    apiCache = { at: Date.now(), list: rows };
    return rows;
  };
  const loadKey = async (hash) => {
    const c = keyCache.get(hash);
    if (c && Date.now() - c.at < CACHE_TTL_MS) return c.key;
    const { rows: [k] } = await db.query("SELECT * FROM api_keys WHERE key_hash = $1 AND revoked_at IS NULL", [hash]);
    if (k?.hmac_secret_enc) k.hmacSecret = await sealer.open(k.hmac_secret_enc);
    keyCache.set(hash, { at: Date.now(), key: k ?? null });
    return k ?? null;
  };
  const meter = (keyId, rejected) => db.query(
    `INSERT INTO api_usage (key_id, day, calls, rejected) VALUES ($1, current_date, $2, $3)
     ON CONFLICT (key_id, day) DO UPDATE SET calls = api_usage.calls + EXCLUDED.calls, rejected = api_usage.rejected + EXCLUDED.rejected`,
    [keyId, rejected ? 0 : 1, rejected ? 1 : 0]).catch(() => {});

  app.get("/api/gateway/verify", { config: { public: true } }, async (req, reply) => {
    const uri = String(req.headers["x-forwarded-uri"] || "/");
    const method = String(req.headers["x-forwarded-method"] || "GET");
    const path = uri.split("?")[0];
    const api = (await loadApis()).find((a) => path === a.path_prefix || path.startsWith(a.path_prefix.replace(/\/\*$/, "").replace(/\/$/, "") + "/"));
    if (!api) return reply.code(404).send({ error: "unknown API" });
    const ip = String(req.headers["x-forwarded-for"] || req.ip).split(",")[0].trim();

    const ipBucket = await limiter.take(`ip:${api.id}:${ip}`, api.rate_per_min);
    if (!ipBucket.ok) return reply.code(429).header("retry-after", String(ipBucket.retryAfterSec)).send({ error: "rate limited" });

    // JWT-protected APIs are verified by the product itself; the gateway applies IP limits only.
    if (api.auth.toLowerCase().startsWith("jwt")) return reply.code(200).send({ ok: true });

    const auth = String(req.headers.authorization || "");
    const presented = req.headers["x-api-key"] || (auth.startsWith("Bearer rk_") ? auth.slice(7) : "");
    if (!presented || !/^rk_(live|test)_[\w-]{20,}$/.test(presented)) return reply.code(401).send({ error: "API key required" });
    const key = await loadKey(sha256(String(presented)));
    if (!key) return reply.code(401).send({ error: "invalid or revoked key" });

    const product = api.required_scope?.split(":")[0];
    const scopeOk = !api.required_scope || key.scopes.includes(api.required_scope) || key.scopes.includes(`${product}:*`);
    if (!scopeOk) { meter(key.id, true); return reply.code(403).send({ error: `key lacks scope ${api.required_scope}` }); }

    if (api.hmac_required) {
      const ts = Number(req.headers["x-timestamp"]);
      const sig = String(req.headers["x-signature"] || "");
      if (!key.hmacSecret || !ts || Math.abs(Date.now() / 1000 - ts) > 300) { meter(key.id, true); return reply.code(401).send({ error: "signed request required (x-timestamp, x-signature)" }); }
      const want = crypto.createHmac("sha256", key.hmacSecret).update(`${ts}.${method}.${uri}`).digest("hex");
      if (!safeEqual(sig, want)) { meter(key.id, true); return reply.code(401).send({ error: "bad signature" }); }
    }

    const bucket = await limiter.take(`key:${key.id}`, key.rate_per_min);
    if (!bucket.ok) { meter(key.id, true); return reply.code(429).header("retry-after", String(bucket.retryAfterSec)).send({ error: "rate limited" }); }

    meter(key.id, false);
    db.query("UPDATE api_keys SET last_used_at = now() WHERE id = $1", [key.id]).catch(() => {});
    return reply.code(200).header("x-key-id", key.id).header("x-key-scopes", key.scopes.join(",")).send({ ok: true });
  });
}
