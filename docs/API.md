# API services

## A. Integrations: third-party APIs your products use
Each integration is a record with these fields: `name, category, env_key, apps[] (which containers receive it), status, rotated_at, expires_at`. Values are encrypted with sops+age, written only to the listed apps' env files, and are write-only in the UI. When a key is rotated, the affected apps redeploy.

| Integration | Category | Env key | Used by | Notes |
|---|---|---|---|---|
| Korapay | Payments | `KORAPAY_SECRET_KEY` | Domain shop, VPS billing | Server-side price lookup; HMAC-SHA256 webhook (`x-korapay-signature`) and every charge re-verified with Korapay before an invoice is marked paid |
| Flutterwave | Payments | `FLW_SECRET_KEY` | Wealthora (optional) | Backup / multi-currency; verify `verif-hash` header |
| MetaAPI | Trading | `METAAPI_TOKEN` | Forex AI (forex-stream) | Persistent streaming connection, see SERVICES.md |
| OpenAI / Anthropic | AI | `AI_API_KEY` | Forex AI, Vidora, FraudShield | Per-app keys so usage and cost are split |
| Video provider(s) | AI | `VIDEO_PROVIDER_KEY` | Vidora worker | Keep the current provider; add a fallback provider later |
| ElevenLabs | AI | `ELEVENLABS_API_KEY` | Vidora | Voice studio |
| Supabase | Data & auth | `SUPABASE_SERVICE_KEY` | Wealthora | Keep managed; service key only on the server |
| Firebase (FCM) | Push | `FIREBASE_SA_JSON` | Inventra, Royal-VPN | Service-account JSON stored as a file secret |
| Smile ID / Dojah | KYC | `KYC_API_KEY` | Wealthora, FraudShield | BVN/NIN; store minimal PII, encrypt it |
| Termii | SMS/OTP | `TERMII_API_KEY` | Inventra, Wealthora | Nigerian sender ID registration required |
| Resend / SMTP | Email | `SMTP_PASS` | All | SPF/DKIM/DMARC records in DNS plan |
| Telegram Bot | Alerts | `TELEGRAM_BOT_TOKEN` | Platform, Forex AI | |
| GitHub App | Infra | `GITHUB_APP_ID` + PEM | Platform | Push webhooks → deploy |
| Hetzner / DigitalOcean | Infra | `HETZNER_API_TOKEN`, `DIGITALOCEAN_TOKEN` | VPS, VPN | |
| Backblaze B2 | Infra | `B2_ACCOUNT_KEY` | Backups | Use an application key limited to one bucket |
| Cloudflare | Infra | `CF_API_TOKEN` | Domains diagnostics | **Read-only** zone token; dashboard never edits DNS |

Inspect each repo before adding anything. Only list integrations an app actually uses, and do not swap providers without approval.

## B. API gateway: APIs you offer
- **Routing:** Caddy routes `api.<domain>/<product>/v1/*` to each product's API container.
- **Gateway middleware:** a small service in the dashboard API (or Caddy + a forward-auth endpoint) handles:
  - **Auth:** JWT for app users; API keys `rk_live_…` / `rk_test_…` for partners. Only a SHA-256 hash of the key is stored, and the key is shown once.
  - **Scopes:** per key, e.g. `forex:read`, `fraud:score`, `vidora:jobs`, `inventra:*`.
  - **Rate limits:** per key and per IP (Redis token bucket). Over-limit requests get `429` with a `Retry-After` header.
  - **Usage metering:** requests per key per day go to Postgres and feed paid tiers / Vidora credits.
  - **Request signing:** HMAC-signed requests for high-value partners (FraudShield).
- **Docs:** each product ships an OpenAPI 3.1 file, served at `docs.<domain>`.
- **Monitoring:** Prometheus metrics per route (requests, p95 latency, 4xx/5xx). Alert when the 5xx rate stays above 2% for 5 minutes.
- **Revoking:** revoking a key takes effect immediately (cache TTL ≤ 30 s) and is written to the audit log.

## Phase
13. API services: build the integrations registry first (Integrations tab), then gateway auth, rate limits and metering for one API (Forex Signals), then roll out to the others.
