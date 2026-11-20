// Demo data = the sample data from design/Royalman Cloud Dashboard.dc.html.
// Only loaded when DEMO_MODE is on (never in production — loadConfig refuses that combination).
import crypto from "node:crypto";
import { hashPassword, sha256 } from "./lib/crypto.js";
import { setSetting } from "./routes/overview.js";
import { LABEL_APP, LABEL_ROLE, LABEL_SHA, webAlias } from "./docker/index.js";
import { envPreview } from "./routes/apps.js";

export const DEMO_PASSWORD = "royalman-demo-2026";
const GB = 2 ** 30, MB = 2 ** 20;
const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
const sha = (s) => s + crypto.createHash("sha1").update(s).digest("hex").slice(0, 33);

const APPS = [
  { id: "inventra", name: "Royal Inventra", stack: "Next.js 15", domain: "royalinventra.com.ng", repo: "praise-jude/mobile-inventra", cpu: 12, mem: 1.1 * GB, pct: 34, port: 3000, health: "/api/health", cur: "5be1c20", prev: "41d0a9e" },
  { id: "inventra-api", name: "Inventra API", stack: "Node 22", domain: "api.royalinventra.com.ng", repo: "praise-jude/inventra-api", cpu: 8, mem: 640 * MB, pct: 20, port: 4000, health: "/health", cur: "88b2f10", prev: "77e0c01" },
  { id: "forex", name: "Forex AI", stack: "Python 3.12 · WS", domain: "forex-ai.royalman.app", repo: "praise-jude/forex-ai", cpu: 21, mem: 2.4 * GB, pct: 60, port: 8000, health: "/health", cur: "c4e1a07", prev: "9a0b3f2" },
  { id: "wealthora", name: "Wealthora", stack: "Next.js 15", domain: "wealthora.royalman.app", repo: "praise-jude/wealthora", cpu: 5, mem: 780 * MB, pct: 24, port: 3000, health: "/api/health", cur: "e7f3a11", prev: "d1c2b30" },
  { id: "fraudshield", name: "FraudShield AI", stack: "FastAPI", domain: "fraudshield.royalman.app", repo: "praise-jude/fraudshield", cpu: 9, mem: 1.3 * GB, pct: 40, port: 8000, health: "/health", cur: "a2b9e66", prev: "f00d1e2" },
  { id: "vidora", name: "Vidora AI", stack: "Node 22 · worker", domain: "vidora.royalman.app", repo: "praise-jude/vidora-ai", cpu: 71, mem: 3.8 * GB, pct: 95, port: 3000, health: "/api/health", cur: "7d20e11", prev: "e01b9c4", status: "high_load",
    worker: "node worker.js", build: "npm ci && npm run build", start: "npm start", webLimits: "1 CPU · 1 GB", workerLimits: "4 CPU · 4 GB", storage: { Uploads: "minio://vidora-media", Used: "214 GB / 300 GB", Retention: "renders 90d" } },
  { id: "test", name: "Hello Royalman", stack: "Static", domain: "test.royalman.app", repo: "praise-jude/hello-site", cpu: 0, mem: 18 * MB, pct: 2, port: 8080, health: "/", cur: "01aa7f3", prev: null, status: "staging" },
];

export async function seedDemo(db, sealer) {
  const { rows: [{ n }] } = await db.query("SELECT count(*)::int AS n FROM users");
  if (n > 0) return false;
  const pw = await hashPassword(DEMO_PASSWORD);

  const users = [
    ["praise@royalman.ng", "Praise Jude", "admin", null, "All applications"],
    ["tobi@royalman.ng", "Tobi Okafor", "developer", ["forex", "vidora"], "Forex AI, Vidora AI"],
    ["chioma@royalman.ng", "Chioma Eze", "developer", ["inventra", "inventra-api"], "Royal Inventra"],
    ["ada@royalman.ng", "Ada Bello", "readonly", null, "Monitoring"],
  ];
  const uid = {};
  for (const [email, name, role, scope, label] of users) {
    const { rows: [u] } = await db.query("INSERT INTO users (email, name, password_hash, role, app_scope, scope_label) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", [email, name, pw, role, scope, label]);
    uid[name.split(" ")[0]] = u.id;
  }

  for (const a of APPS) {
    await db.query(
      `INSERT INTO apps (id, name, repo, branch, domain, stack, container_port, health_path, build_cmd, start_cmd, worker_cmd, web_limits, worker_limits, storage, status, current_sha, previous_sha)
       VALUES ($1,$2,$3,'main',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [a.id, a.name, a.repo, a.domain, a.stack, a.port, a.health, a.build ?? null, a.start ?? null, a.worker ?? null, a.webLimits ?? "1 CPU · 2 GB", a.workerLimits ?? null,
        a.storage ? JSON.stringify(a.storage) : null, a.status ?? "running", sha(a.cur), a.prev ? sha(a.prev) : null]);
  }

  const deps = [
    ["vidora", "b77a210", "Credit hold before generation", "kept", 6 * 1440, 161], ["vidora", "e01b9c4", "Captions studio styles", "kept", 3 * 1440, 184],
    ["vidora", "7d20e11", "Director plan editor", "live", 1440, 178], ["vidora", "3d9e004", "Add storyboard regenerate endpoint", "failed", 300, 192],
    ["test", "01aa7f3", "First static page", "staging", 1300, 40], ["inventra-api", "88b2f10", "Batch stock adjustments", "live", 120, 95], ["forex", "c4e1a07", "Signal confidence calibration", "live", 12, 130],
  ];
  const STEP_NAMES = ["Fetch repo", "Install deps", "Run tests", "Build image", "Start new container", "Health check", "Switch traffic", "Keep previous"];
  for (const [app, s, msg, status, minAgo, secs] of deps) {
    const failedAt = status === "failed" ? 5 : null;
    const steps = STEP_NAMES.map((label, i) => ({ label, state: failedAt === null || i < failedAt ? "done" : i === failedAt ? "failed" : "cancelled" }));
    await db.query("INSERT INTO deployments (app_id, sha, message, status, steps, step, error, triggered_by, started_at, finished_at, log) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      [app, sha(s), msg, status, JSON.stringify(steps), failedAt ?? 8, failedAt ? "health check /api/health did not pass after 30 tries — previous version kept serving" : null,
        app === "forex" ? "Tobi Okafor" : "Praise Jude", ago(minAgo), new Date(Date.now() - minAgo * 60000 + secs * 1000).toISOString(), ""]);
  }

  const env = [
    ["DATABASE_URL", "postgres://vidora:demo-password@db-vidora:5432/vidora", "runtime"], ["REDIS_URL", "redis://redis-vidora:6379", "runtime"],
    ["S3_ENDPOINT", "http://minio:9000", "runtime"], ["S3_SECRET_KEY", "demo-secret", "secret"], ["VIDEO_PROVIDER_KEY", "demo-secret", "secret"],
    ["NEXT_PUBLIC_APP_URL", "https://vidora.royalman.app", "build"],
  ];
  for (const [k, v, scope] of env) await db.query("INSERT INTO env_vars (app_id, key, value_enc, preview, scope, updated_by) VALUES ('vidora',$1,$2,$3,$4,'Praise Jude')", [k, await sealer.seal(v), envPreview(v, scope, new Date("2026-09-12")), scope]);

  const doms = [
    ["royalmandigitalconcepts.com", null, "Company site", "OK", "Valid · 71d", 71], ["royalinventra.com.ng", "inventra", "Royal Inventra", "OK", "Valid · 64d", 64],
    ["api.royalinventra.com.ng", "inventra-api", "Inventra API", "OK", "Valid · 64d", 64], ["forex-ai.royalman.app", "forex", "Forex AI", "OK", "Valid · 52d", 52],
    ["wealthora.royalman.app", "wealthora", "Wealthora", "TXT missing", "Renews 9d", 9], ["fraudshield.royalman.app", "fraudshield", "FraudShield AI", "OK", "Valid · 80d", 80],
    ["vidora.royalman.app", "vidora", "Vidora AI", "OK", "Valid · 89d", 89], ["cloud.royalman.app", null, "This dashboard (VPN only)", "Private", "Internal CA", null],
    ["test.royalman.app", "test", "Hello Royalman", "Propagating", "Pending", null],
  ];
  for (const [host, appId, target, dns, sslLabel, days] of doms) {
    const isW = host.startsWith("wealthora");
    const check = {
      host, dns, sslLabel, ssl: days === null ? null : { daysLeft: days, issuer: "Let's Encrypt" },
      summary: isW ? "A record is correct, but the _acme-challenge TXT record for DNS-01 is missing, so renewal fails. Add it at your registrar — this dashboard won't change DNS for you."
        : dns === "Private" ? "Private name: reachable only over WireGuard (split DNS). No public record is expected."
        : dns === "Propagating" ? "Only 2 of 4 resolvers return 203.0.113.24 so far. Wait for the TTL to expire." : "Records resolve to prod-01 from 4 of 4 public resolvers.",
      records: [
        { type: "A", name: host, value: "203.0.113.24", ok: "✓ matches", status: "ok" }, { type: "AAAA", name: host, value: "2001:db8::24", ok: "✓ matches", status: "ok" },
        isW ? { type: "TXT", name: `_acme-challenge.${host}`, value: "(not found)", ok: "✕ missing", status: "bad" } : { type: "CAA", name: host, value: '0 issue "letsencrypt.org"', ok: "✓ present", status: "ok" },
      ],
    };
    await db.query("INSERT INTO domains (host, app_id, target_label, private, acme_dns01, last_check, last_checked_at) VALUES ($1,$2,$3,$4,$5,$6, now())", [host, appId, target, dns === "Private", isW, JSON.stringify(check)]);
  }

  const ints = [
    ["korapay", "Korapay", "KP", "Payments", "Card and bank transfer in NGN. Signed webhooks, verified server-side.", ["Domains", "VPS"], "KORAPAY_SECRET_KEY", "on"],
    ["flutterwave", "Flutterwave", "FW", "Payments", "Backup gateway and multi-currency (USD, GHS, KES).", ["Wealthora"], "FLW_SECRET_KEY", "todo"],
    ["metaapi", "MetaAPI", "MA", "Trading", "MT4/MT5 accounts, streaming prices and trades.", ["Forex AI"], "METAAPI_TOKEN", "on"],
    ["ai", "OpenAI / Anthropic", "AI", "AI", "Signal explanations, Director planning, fraud reasoning.", ["Forex AI", "Vidora", "FraudShield"], "AI_API_KEY", "on"],
    ["video", "Video generation provider", "VG", "AI", "Text/image-to-video jobs, with fallback provider.", ["Vidora"], "VIDEO_PROVIDER_KEY", "on"],
    ["elevenlabs", "ElevenLabs", "EL", "AI", "Voice-over and voice preview.", ["Vidora"], "ELEVENLABS_API_KEY", "todo"],
    ["supabase", "Supabase", "SB", "Data & auth", "Managed Postgres + auth, kept as-is.", ["Wealthora"], "SUPABASE_SERVICE_KEY", "on"],
    ["firebase", "Firebase", "FB", "Data & auth", "Push notifications (FCM) for mobile apps.", ["Inventra", "Royal-VPN"], "FIREBASE_SA_JSON", "warn"],
    ["kyc", "Smile ID / Dojah", "ID", "KYC", "BVN/NIN verification and ID checks.", ["Wealthora", "FraudShield"], "KYC_API_KEY", "todo"],
    ["termii", "Termii", "TM", "Messaging", "SMS + OTP for Nigerian numbers.", ["Inventra", "Wealthora"], "TERMII_API_KEY", "todo"],
    ["smtp", "Resend / SMTP", "EM", "Messaging", "Transactional email and alerts.", ["All apps"], "SMTP_PASS", "on"],
    ["telegram", "Telegram Bot", "TG", "Messaging", "Server alerts and Forex signal broadcasts.", ["Platform", "Forex AI"], "TELEGRAM_BOT_TOKEN", "on"],
    ["github", "GitHub App", "GH", "Infrastructure", "Repo access, push webhooks for auto-deploy.", ["Platform"], "GITHUB_APP_ID", "on"],
    ["hetzner", "Hetzner / DigitalOcean", "HZ", "Infrastructure", "Create VPSs for resale and VPN exit nodes.", ["VPS", "VPN"], "HETZNER_API_TOKEN", "on"],
    ["b2", "Backblaze B2", "B2", "Infrastructure", "Off-site encrypted backups.", ["Platform"], "B2_ACCOUNT_KEY", "on"],
    ["cloudflare", "Cloudflare", "CF", "Infrastructure", "DNS read API for diagnostics (read-only token).", ["Platform"], "CF_API_TOKEN", "warn"],
  ];
  const demoSecret = await sealer.seal("demo-not-a-real-key");
  for (const [id, name, ini, cat, what, apps, key, st] of ints) {
    await db.query("INSERT INTO integrations (id, name, initials, category, description, env_key, apps, value_enc, status, rotated_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      [id, name, ini, cat, what, key, apps, st === "todo" ? null : demoSecret, st, st === "todo" ? null : ago(20 * 1440), st === "warn" ? new Date(Date.now() + 12 * 86400000).toISOString() : null]);
  }

  for (const [id, name, path, auth, scope, hmac, rate, status] of [
    ["inventra", "Inventra API", "/inventra/v1", "JWT (app users)", null, false, 120, "LIVE"], ["forex-signals", "Forex Signals API", "/forex/v1/signals", "API key · paid tiers", "forex:read", false, 60, "LIVE"],
    ["fraudshield", "FraudShield Check", "/fraudshield/v1/score", "API key + HMAC", "fraud:score", true, 300, "LIVE"], ["vidora", "Vidora Generate", "/vidora/v1/jobs", "API key · credits", "vidora:jobs", false, 20, "BETA"],
    ["vpn", "Royal-VPN", "/vpn", "JWT (app users)", null, false, 30, "STAGING"],
  ]) await db.query("INSERT INTO public_apis (id, name, path_prefix, auth, required_scope, hmac_required, rate_per_min, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [id, name, path, auth, scope, hmac, rate, status]);

  for (const [label, prefix, scopes, calls] of [["Forex AI mobile app", "rk_live_7f2a", ["forex:read"], 412000], ["Partner · LendX (FraudShield)", "rk_live_c91e", ["fraud:score"], 88000], ["Inventra mobile app", "rk_live_04bd", ["inventra:*"], 903000], ["Test key · Tobi", "rk_test_a6d0", ["vidora:jobs"], 1200]]) {
    const { rows: [k] } = await db.query("INSERT INTO api_keys (label, prefix, key_hash, scopes, rate_per_min, created_by) VALUES ($1,$2,$3,$4,600,'Praise Jude') RETURNING id", [label, prefix, sha256(crypto.randomUUID()), scopes]);
    await db.query("INSERT INTO api_usage (key_id, day, calls, rejected) VALUES ($1, current_date, $2, $3)", [k.id, calls, Math.round(calls * 0.0015)]);
  }

  const plans = [["starter", "Starter", 1, 2, 40, 2, null, 8500, { hetzner: "cx22", digitalocean: "s-1vcpu-2gb" }], ["business", "Business", 2, 4, 80, 4, null, 16000, { hetzner: "cx32", digitalocean: "s-2vcpu-4gb" }],
    ["pro", "Pro", 4, 8, 160, 6, null, 32000, { hetzner: "cx42", digitalocean: "s-4vcpu-8gb" }], ["forex-mt5", "Forex MT5", 2, 4, 80, 4, "Windows · London", 24000, {}]];
  for (const [id, name, vcpu, ram, disk, tb, extra, price, types] of plans) await db.query("INSERT INTO vps_plans (id, name, vcpu, ram_gb, disk_gb, transfer_tb, extra, price_ngn, provider_types) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)", [id, name, vcpu, ram, disk, tb, extra, price, JSON.stringify(types)]);
  const cust = async (email, name) => (await db.query("INSERT INTO customers (email, name) VALUES ($1,$2) RETURNING id", [email, name])).rows[0].id;
  const [adebayo, greenfarm, tunde] = [await cust("adebayo@example.ng", "Adebayo"), await cust("greenfarm@client.ng", "Greenfarm"), await cust("tunde@example.ng", "Tunde")];
  for (const [name, ip, os, plan, pool, owner, customer, status] of [
    ["cust-adebayo-01", "196.46.x.21", "Ubuntu 24.04", "business", "Proxmox · Lagos", "customer", adebayo, "running"], ["cust-greenfarm-web", "196.46.x.22", "Debian 12", "starter", "Proxmox · Lagos", "customer", greenfarm, "running"],
    ["fx-mt5-london-01", "5.161.x.40", "Windows Server 2022", "forex-mt5", "DigitalOcean · London", "internal", null, "running"], ["vpn-exit-frankfurt", "49.12.x.88", "Ubuntu 24.04", "starter", "Hetzner · Frankfurt", "internal", null, "running"],
    ["cust-tunde-shop", "196.46.x.29", "Ubuntu 24.04", "starter", "Proxmox · Lagos", "customer", tunde, "stopped"], ["vidora-gpu-worker", "65.21.x.12", "Ubuntu 24.04", "pro", "Hetzner · Helsinki", "internal", null, "running"],
  ]) await db.query("INSERT INTO vps (name, provider, pool, provider_id, plan_id, customer_id, owner, os, ipv4, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [name, pool.startsWith("Proxmox") ? "proxmox" : pool.startsWith("Hetzner") ? "hetzner" : "digitalocean", pool, crypto.randomUUID().slice(0, 8), plan, customer, owner, os, ip, status]);
  await setSetting(db, "vps_pools", [
    { name: "Proxmox · Lagos", kind: "your hardware · 2 nodes · 48 cores", tag: "OWN", usedLabel: "RAM allocated 148 / 256 GB", pctLabel: "58%", pct: 58, note: "Room for ~30 more Starter VPSs" },
    { name: "Hetzner", kind: "reseller API · FSN / HEL", tag: "RESELL", usedLabel: "4 servers · ~€46 / month", pctLabel: "cost", pct: 30, note: "Created on demand, billed to you hourly" },
    { name: "DigitalOcean", kind: "reseller API · LON / FRA", tag: "RESELL", usedLabel: "1 server · $24 / month", pctLabel: "cost", pct: 12, note: "Used for the Windows MT5 plan" },
  ]);

  let s = 0;
  for (const [id, city, host, peers, status] of [["pilot-nyc1", "New York (pilot)", "existing pilot node", 42, "LIVE"], ["lag1", "Lagos", "Proxmox VM · Lagos", 18, "LIVE"], ["frankfurt", "Frankfurt", "vpn-exit-frankfurt", 27, "LIVE"], ["london", "London", "not provisioned", null, "SOON"], ["sin1", "Singapore", "not provisioned", null, "SOON"], ["syd1", "Sydney", "not provisioned", null, "SOON"]])
    await db.query("INSERT INTO vpn_nodes (id, city, host, peers, status, sort) VALUES ($1,$2,$3,$4,$5,$6)", [id, city, host, peers, status, s++]);
  s = 0;
  for (const [id, name, price, limits, env, subs] of [["free", "Freemium", "₦0", "Ads · 1 device · proposed 10 GB / month cap", "plan_id: free", "1,204 users"], ["vip", "VIP", "₦20,000", "No ads · 1 device · unlimited data", "PLAN_VIP_NGN", "86 subscribers"], ["family", "Family (proposed)", "set price", "5 devices · shared 500 GB / month", "PLAN_FAMILY_NGN", "not launched"]])
    await db.query("INSERT INTO vpn_plans (id, name, price, limits, env, subs, sort) VALUES ($1,$2,$3,$4,$5,$6,$7)", [id, name, price, limits, env, subs, s++]);
  for (const [name, user, ip, minAgo, gb] of [["Praise · MacBook Pro", "Praise", "10.8.0.2", 0, 3.1], ["Praise · iPhone", "Praise", "10.8.0.3", 120, 0.8], ["Tobi · ThinkPad", "Tobi", "10.8.0.4", 1440, 12.4], ["Chioma · Pixel 8", "Chioma", "10.8.0.5", 3 * 1440, 41], ["Old office PC", "Praise", "10.8.0.9", 47 * 1440, 0]])
    await db.query("INSERT INTO vpn_devices (name, user_id, ip, public_key, rx_bytes, tx_bytes, last_handshake) VALUES ($1,$2,$3,$4,$5,0,$6)", [name, uid[user], ip, crypto.randomBytes(32).toString("base64"), Math.round(gb * 1e9), ago(minAgo)]);

  for (const [id, name, mode, meta, region, status, live] of [
    ["exness-demo", "Exness · Demo", "metaapi", "MT5 · acc ••4412 · read-only", "MetaAPI london", "DEPLOYED", false], ["icm-live", "IC Markets · Live", "metaapi", "MT5 · acc ••0917 · trading", "MetaAPI london", "DEPLOYED", true],
    ["fxtm-demo", "FXTM · Demo", "metaapi", "MT4 · acc ••2280 · read-only", "MetaAPI new-york", "UNDEPLOYED", false],
    ["exness-demo-mt5", "Exness · Demo", "mt5", "MT5 terminal #1 · fx-mt5-london-01", "Windows VPS", "RUNNING", false], ["icm-live-mt5", "IC Markets · Live", "mt5", "MT5 terminal #2 · fx-mt5-london-01", "Windows VPS", "RUNNING", true],
    ["fxtm-demo-mt5", "FXTM · Demo", "mt5", "not set up", "—", "OFF", false],
  ]) await db.query("INSERT INTO forex_accounts (id, name, mode, meta, region, status, live) VALUES ($1,$2,$3,$4,$5,$6,$7)", [id, name, mode, meta, region, status, live]);

  s = 0;
  for (const [app, p, f, task, used, budget] of [["Forex AI", "Claude", "GPT", "Explain signals, daily market notes", 168, 250], ["Vidora AI", "Video provider + Claude", "Backup video provider", "Director plans, renders, captions", 301, 350],
    ["FraudShield AI", "Llama 3.1 8B (local)", "Claude (redacted only)", "Score and explain transactions", 42, 150], ["Royal Inventra", "Llama 3.1 8B (local)", "Gemini", "Sales insights, stock forecasts", 61, 150], ["Wealthora", "Gemini", "Claude", "Statement summaries, KYC doc reading", 40, 100]])
    await db.query("INSERT INTO ai_routes (app, primary_model, fallback_model, task, key_alias, budget_usd, spent_usd, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [app, p, f, task, app.toLowerCase().replace(/\W+/g, "-"), budget, used, s++]);
  await setSetting(db, "ai_stats", [
    { label: "AI spend · October", value: "$612", pct: 61, level: "gold", note: "of $1,000 monthly budget" }, { label: "Requests today", value: "48,920", pct: 45, level: "gold", note: "via the AI gateway" },
    { label: "GPU utilisation", value: "72%", pct: 72, level: "warn", note: "vidora-gpu-worker · 1× 24 GB" }, { label: "Fallbacks today", value: "214", pct: 8, level: "ok", note: "0.4% of requests rerouted" },
  ]);
  await setSetting(db, "ai_models", [
    { name: "Claude (Anthropic)", where: "CLOUD", use: "Reasoning: Director plans, fraud case summaries, signal explanations", lat: "p95 2.1s", status: "UP" },
    { name: "GPT (OpenAI)", where: "CLOUD", use: "Fallback for text; image understanding", lat: "p95 1.8s", status: "UP" },
    { name: "Gemini (Google)", where: "CLOUD", use: "Long documents, cheaper bulk tasks", lat: "p95 1.6s", status: "UP" },
    { name: "Llama 3.1 8B", where: "SELF-HOSTED", use: "Private data: Inventra and FraudShield fields that must not leave the server", lat: "p95 0.9s", status: "UP" },
    { name: "Whisper large-v3", where: "SELF-HOSTED", use: "Transcription for Vidora captions", lat: "~0.3× realtime", status: "UP" },
    { name: "bge-m3 embeddings", where: "SELF-HOSTED", use: "Search and similarity across products", lat: "p95 40ms", status: "UP" },
    { name: "Video generation", where: "CLOUD", use: "Vidora text/image-to-video, with a backup provider", lat: "~45s / clip", status: "DEGRADED" },
  ]);
  await setSetting(db, "ai_queues", [
    { name: "vidora:render", app: "Vidora AI", waiting: 6, avg: "48s", status: "BUSY" }, { name: "vidora:transcribe", app: "Vidora AI · Whisper", waiting: 0, avg: "11s", status: "OK" },
    { name: "forex:signals", app: "Forex AI", waiting: 2, avg: "3.2s", status: "OK" }, { name: "fraud:score", app: "FraudShield AI", waiting: 0, avg: "180ms", status: "OK" },
    { name: "embed:index", app: "All products", waiting: 1200, avg: "40ms", status: "BACKFILL" },
  ]);

  await setSetting(db, "home", {
    apps: [
      { key: "jellyfin", ini: "JF", name: "Media streaming", app: "Jellyfin 10.10", what: "Stream your films, music and videos to phones, TVs and browsers. Hardware transcoding when available.", url: "media.royalman.app", stats: [{ k: "Users", v: "9" }, { k: "Streams now", v: "2" }, { k: "Library", v: "1.8 TB" }] },
      { key: "nextcloud", ini: "NC", name: "File sharing", app: "Nextcloud 30", what: "Private Dropbox/Google Drive: sync folders, share links, phone photo backup, office docs.", url: "files.royalman.app", stats: [{ k: "Users", v: "14" }, { k: "Files", v: "212k" }, { k: "Used", v: "640 GB" }] },
      { key: "discourse", ini: "DC", name: "Community forum", app: "Discourse", what: "Forum for your customers and users — product support, announcements, discussions.", url: "community.royalman.app", stats: [{ k: "Members", v: "1,382" }, { k: "Topics", v: "406" }, { k: "Today", v: "57 posts" }] },
    ],
    mediaLibs: [{ name: "Movies", path: "/srv/media/movies", items: "312", size: "1.2 TB" }, { name: "Music", path: "/srv/media/music", items: "8,940", size: "96 GB" }, { name: "Family videos", path: "/srv/media/family", items: "1,104", size: "410 GB" }, { name: "Training & courses", path: "/srv/media/training", items: "86", size: "120 GB" }],
    shares: [
      { id: "s1", name: "Inventra pitch deck.pdf", who: "Public link", expires: new Date(Date.now() + 6 * 86400000).toISOString(), mode: "PASSWORD" },
      { id: "s2", name: "Client logos / Greenfarm", who: "greenfarm@client.ng", expires: new Date(Date.now() + 2 * 86400000).toISOString(), mode: "UPLOAD ONLY" },
      { id: "s3", name: "Team / Contracts", who: "4 team members", expires: null, mode: "INTERNAL" },
      { id: "s4", name: "Event photos 2026", who: "Public link", expires: new Date(Date.now() + 8 * 3600000).toISOString(), mode: "VIEW ONLY" },
    ],
    topics: [{ cat: "Royal-VPN", title: "Which server is fastest from Port Harcourt?", replies: "23" }, { cat: "Inventra", title: "Feature request: barcode printing", replies: "41" }, { cat: "Forex AI", title: "How to read the confidence score on signals", replies: "17" }, { cat: "News", title: "Vidora AI Director mode is live", replies: "64" }, { cat: "Support", title: "Korapay payment pending after 10 minutes", replies: "8" }],
  });

  for (const [name, engine, appLabel, loc, time, note, size, conns] of [
    ["inventra", "PostgreSQL 16", "Royal Inventra + API", "private", "02:00", "Shared by web + API with separate roles (inventra_web, inventra_api).", "3.2 GB", "18/100"],
    ["forex", "PostgreSQL 16 + Timescale", "Forex AI", "private", "02:15", "Signals hypertable · 30d raw ticks retention.", "11.8 GB", "34/100"],
    ["wealthora", "Supabase (managed)", "Wealthora", "external", "nightly dump", "Kept on Supabase by choice. Nightly pg_dump copied here for safety.", "—", "—"],
    ["fraudshield", "PostgreSQL 16", "FraudShield AI", "private", "02:30", "Encrypted columns for PII via pgcrypto.", "2.4 GB", "9/100"],
    ["vidora", "PostgreSQL 16 + Redis 7", "Vidora AI", "private", "02:45", "Redis holds the job queue (BullMQ) with AOF persistence.", "1.6 GB", "41/100"],
  ]) await db.query("INSERT INTO databases (name, engine, app_label, location, backup_time, note, size_label, conns_label) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [name, engine, appLabel, loc, time, note, size, conns]);

  const today = new Date(); today.setHours(0, 0, 0, 0);
  const at = (dayOffset, hh, mm) => new Date(today.getTime() + dayOffset * 86400000 + (hh * 60 + mm) * 60000).toISOString();
  for (const [what, dest, size, status, ok, when] of [
    ["Uploads (minio)", "B2 only", "+4.1 GB", "Retried · OK", true, at(-1, 4, 12)], ["All databases", "local + B2", "18.8 GB", "Verified", true, at(-1, 2, 49)],
    ["Wealthora (Supabase dump)", "B2", "880 MB", "Verified", true, at(0, 2, 20)], ["Server config", "local + B2", "42 MB", "Verified", true, at(0, 3, 2)],
    ["Uploads (minio)", "B2 only", "+3.8 GB", "Verified", true, at(0, 3, 40)], ["All databases", "local + B2", "19.0 GB", "Verified", true, at(0, 2, 51)],
  ]) await db.query("INSERT INTO backup_runs (what, dest, size_label, status, ok, finished_at) VALUES ($1,$2,$3,$4,$5,$6)", [what, dest, size, status, ok, when]);
  await setSetting(db, "restore_test", { ok: true, at: "2026-10-14T03:30:00Z", detail: "restored inventra into scratch container, app connected" });

  await setSetting(db, "host_report", {
    at: new Date().toISOString(),
    checks: [
      ["SSH keys only", "PasswordAuthentication no", true], ["Root login disabled", "PermitRootLogin no", true], ["SSH via WireGuard only", "ufw allow from 10.8.0.0/24 to any port 22", true],
      ["Firewall default deny", "ufw default deny incoming", true], ["fail2ban active", "sshd, caddy-auth jails", true], ["Unattended security updates", "unattended-upgrades enabled", true],
      ["Admin MFA enforced", "TOTP · 4/4 users enrolled", true], ["Secrets encrypted", "sops + age · no secrets in git", true],
      ["Containers non-root", "6 of 7 apps · vidora-worker runs as root", false], ["Docker socket not exposed", "no tcp://2375 · socket not mounted", true],
    ].map(([title, detail, ok]) => ({ title, detail, ok })),
    ports: [
      { port: "80/tcp", what: "Caddy → redirect to HTTPS", state: "Public" }, { port: "443/tcp", what: "Caddy reverse proxy", state: "Public" },
      { port: "51820/udp", what: "WireGuard admin VPN", state: "Public" }, { port: "22/tcp", what: "SSH", state: "VPN only" }, { port: "5432 · 6379 · 9000", what: "Postgres · Redis · MinIO", state: "Private" },
    ],
    fail2ban: { recentBans: { attempts: 14, source: "185.220.x.x" } },
  });
  const cpuSeries = Array.from({ length: 48 }, (_, i) => ({ t: Date.now() - (47 - i) * 1800000, v: Math.round(28 + 22 * Math.sin(i / 5) + (i % 7) * 3 + (i > 27 && i < 31 ? 26 : 0)) }));
  await setSetting(db, "demo_host", { cpuPct: 46, cores: 8, load: ["3.1", "3.4", "2.9"], memUsed: 18.4e9, memTotal: 32e9, swapUsed: 0, diskUsed: 612e9, diskTotal: 1000e9, diskGrowthPerDay: 4.2e9, netOutBps: 84e6, netMonthBytes: 2.1e12, netMonthCap: 20e12, cpuSeries });

  for (const [minAgo, who, action, target, detail] of [
    [5 * 1440, "Praise Jude", "user.invite", "ada@royalman.ng", { role: "readonly" }], [1500, "system", "security.ban", "185.220.101.4", { reason: "14 SSH failures" }],
    [1440, "Tobi Okafor", "app.deploy", "forex", { sha: "c4e1a07" }], [80, "Praise Jude", "app.env.set", "vidora", { key: "VIDEO_PROVIDER_KEY" }], [48, "Praise Jude", "app.rollback", "vidora", { to: "7d20e11" }],
  ]) await db.query("INSERT INTO audit_log (at, user_id, actor, action, target, detail) VALUES ($1,$2,$3,$4,$5,$6)", [ago(minAgo), who === "system" ? null : uid[who.split(" ")[0]], who, action, target, JSON.stringify(detail)]);
  await db.query(
    `INSERT INTO approvals (kind, title, summary, payload, risk, dedupe_key, requested_by, requested_by_id)
     VALUES ('dns.change', 'DNS change for test.royalman.app', $1, $2, 'high', 'dns.change:test.royalman.app', 'Praise Jude', $3)`,
    ["Point the staging site at prod-01 — A test.royalman.app → 203.0.113.24; AAAA test.royalman.app → 2001:db8::24",
      JSON.stringify({ host: "test.royalman.app", reason: "Point the staging site at prod-01", records: [{ type: "A", name: "test.royalman.app", value: "203.0.113.24", ttl: 300 }, { type: "AAAA", name: "test.royalman.app", value: "2001:db8::24", ttl: 300 }] }), uid.Praise]);
  return true;
}

// Mock Docker state lives in memory, so it is rebuilt on every start in demo mode.
export async function seedMockContainers(db, docker) {
  if (docker.kind !== "mock" || docker.containers.size) return;
  const { rows } = await db.query("SELECT id, current_sha, previous_sha FROM apps WHERE current_sha IS NOT NULL");
  for (const row of rows) {
    const a = APPS.find((x) => x.id === row.id) ?? { id: row.id, cpu: 1, mem: 64 * MB, pct: 10, port: 3000, health: "/health" };
    a.cur = row.current_sha.slice(0, 7);
    a.prev = row.previous_sha;
    const img = `royalman/${a.id}`;
    const lim = (a.mem / a.pct) * 100;
    const lines = a.id === "vidora" ? [
      { text: "[worker] job 8809 provider timeout → retry 1/3", stream: "stderr" }, { text: "[caddy] tls renewed vidora.royalman.app" },
      { text: "[web] POST /api/generate 202 112ms queued=6" }, { text: "[web] GET /api/projects 200 38ms" },
      { text: "[worker] memory 3.71 GB / 4.00 GB limit", stream: "stderr" }, { text: "[worker] job 8812 render scene 3/4 — 41s" },
    ] : [{ text: `[web] listening on :${a.port}` }, { text: `[web] GET ${a.health} 200 3ms` }];
    docker.seedContainer(`${a.id}-web-${a.cur}`, { [LABEL_APP]: a.id, [LABEL_ROLE]: "web", [LABEL_SHA]: a.cur }, { image: `${img}:${a.cur}`, aliases: [`${a.id}-web-${a.cur}`, webAlias(a.id)], stats: { cpuPct: a.cpu, memBytes: a.mem, memLimit: lim }, lines });
    docker.images.add(`${img}:current`);
    if (a.prev) docker.images.add(`${img}:previous`);
  }
}

// Demo storefront catalogue. Prices are PLACEHOLDERS for local testing, not real wholesale quotes.
export async function seedCatalog(db, provider = "simulator") {
  await db.query("INSERT INTO domain_providers (id, name, kind, mode, enabled, notes) VALUES ('simulator','Local simulator','simulator','sandbox',true,'Development only — refused in production') ON CONFLICT DO NOTHING");
  let s = 0;
  for (const [tld, key, wr, wn, wt, rr, rn, rt, promo] of [
    ["com", "domcno", 1500000, 1650000, 1500000, 1850000, 1990000, 1850000, 1200000], ["net", "dotnet", 1750000, 1900000, 1750000, 2150000, 2290000, 2150000, null],
    ["org", "domorg", 1600000, 1750000, 1600000, 1990000, 2150000, 1990000, null], ["com.ng", "dotcomng", 600000, 600000, 600000, 850000, 850000, 850000, null],
    ["ng", "dotng", 1500000, 1500000, 1500000, 1990000, 1990000, 1990000, null],
  ]) {
    // ResellerClub doesn't offer .ng / .com.ng on this account (checked 2026-10-20) — those stay off until a NiRA registrar is added.
    const offered = provider === "simulator" || !tld.endsWith("ng");
    await db.query("INSERT INTO domain_extensions (tld, provider_id, enabled, provider_product_key, sort, requirements) VALUES ($1,$5,$6,$2,$3,$4) ON CONFLICT DO NOTHING",
      [tld, key, s++, tld.endsWith("ng") ? "NiRA rules apply; registrant details must be accurate." : null, provider, offered]);
    await db.query(`INSERT INTO domain_prices (tld, wholesale_register, wholesale_renew, wholesale_transfer, retail_register, retail_renew, retail_transfer, min_markup_pct, promo_register, promo_ends_at, updated_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,10,$8,$9,'seed') ON CONFLICT DO NOTHING`, [tld, wr, wn, wt, rr, rn, rt, promo, promo ? new Date(Date.now() + 30 * 86400000).toISOString() : null]);
  }
  s = 0;
  for (const [id, name, desc, sites, gb, ram, cpu, bw, backups, features, m, a] of [
    ["starter", "Starter", "One website with SSL, for personal and small business sites.", 1, 10, 512, 0.5, 100, "Weekly", ["Free SSL", "1 website", "File upload (SFTP)", "One-click WordPress"], 250000, 2500000],
    ["business", "Business", "Several sites with daily backups.", 5, 30, 1024, 1, 300, "Daily · 7 days kept", ["Free SSL", "Up to 5 websites", "Daily backups", "Priority support"], 600000, 6000000],
    ["professional", "Professional", "Higher limits for busy sites, with monitoring.", 15, 80, 2048, 2, 1000, "Daily · 14 days kept", ["Free SSL", "Up to 15 websites", "Daily backups, 14 days kept", "Uptime monitoring"], 1200000, 12000000],
  ]) await db.query("INSERT INTO hosting_plans (id, name, description, sites, storage_gb, ram_mb, cpu, bandwidth_gb, backups, features, price_monthly, price_annual, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT DO NOTHING",
    [id, name, desc, sites, gb, ram, cpu, bw, backups, features, m, a, s++]);
}
