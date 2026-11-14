# Hosting Forex AI on Royalman Cloud — brief for Claude Code

Written 14 November 2026 from the live Forex AI system, for whoever builds this in the Royalman
Cloud repo. Read this before `docs/SERVICES.md` § "Forex AI + MetaAPI": that section guessed at
four containers (`forex-api`, `forex-stream`, `forex-signals`, `forex-executor`). **The real app is
not built that way — use this file instead.**

Goal: when Royalman Cloud has real servers, Forex AI can move from Railway onto it safely, and
later offer a "Windows VPS for MT5" product. Nothing here is urgent: Forex AI runs fine on Railway
today. Do every phase on approval, as the README's rules say.

---

## 1. What Forex AI actually is (facts, don't redesign it)

| Part | Detail |
|---|---|
| Code | GitHub `praise-jude/forex-ai` — deploys from branch **`main`** |
| App | **One** Next.js 16 (Node 20+) process: web dashboard + API routes + the trading engine, all in the same process |
| Broker link | MetaApi cloud SDK, a long-lived websocket **inside that process** (region `london`; broker EBC, server `EBCFinancialGroupKY-Live01`) |
| Database | PostgreSQL (Drizzle). Holds settings, trade ledger, journal, risk state, "already sent" markers. **Everything durable is in the DB** — the disk is treated as throw-away |
| Mobile app | `praise-jude/forex-ai-mobile` (Expo). Talks to the server URL set in its Settings screen |
| Today's host | Railway, restart policy "always", sleep disabled |
| Alternative broker link already built | `mt5-bridge/` folder in the forex-ai repo: a Python service that runs **on a Windows machine next to a logged-in MT5 terminal** and replaces MetaApi. Runbook: `mt5-bridge/runbook.md` (written for Deriv — needs updating for EBC) |

Environment variable **names** it needs (values live in Railway; never put values in git):
`DATABASE_URL`, `DASHBOARD_ACCESS_PASSWORD`, `METAAPI_TOKEN`, `METAAPI_ACCOUNT_ID`,
`ALERT_WEBHOOK_URL` (Telegram), `EXPO_TOKEN`, plus trading settings such as `AUTOPILOT_SOURCES`,
`RISK_PER_TRADE_PCT`, `MAX_DAILY_LOSS_PCT`, `MAX_CONCURRENT_POSITIONS`, `MAX_CORRELATED_POSITIONS`,
`MAX_TRADES_PER_DAY`. Copy the full list from Railway (`railway variables`) at migration time.

Health endpoints (all need the dashboard Basic-auth password):
`/api/version` (deployed commit), `/api/connection-status` (`live` = broker connected),
`/api/engine-mode` (`live` / `analysis`), `/api/system-alerts`, `/api/maintenance`.

---

## 2. Rules that are special to a trading bot (the most important part)

1. **Never run two copies at once.** Two processes = two broker connections = every trade placed
   twice. This means the platform's normal deploy pipeline ("start new container alongside old →
   switch traffic") is **dangerous for Forex AI**. For this app: stop the old container fully,
   then start the new one. A few minutes of downtime is fine; a duplicate is not.
2. **Restarts must be calm.** After every boot the app starts in ANALYSIS (no trading) and switches
   itself back to LIVE after ~3 minutes of stable broker connection. If it boots **3 times in
   30 minutes**, it assumes a crash loop and **stays in ANALYSIS until the owner re-enables LIVE**.
   So: restart policy with backoff (e.g. Docker `restart: unless-stopped` plus a health check that
   doesn't kill it on a slow start), and never restart it in a loop.
3. **No deploys or restarts during trading windows:** London breakout 07:00–11:00 UTC on weekdays
   (and 00:00–04:00 UTC if the Tokyo breakout is ever switched on). Weekends are the safe time.
4. **Never sleep / scale to zero.** It must run 24/7.
5. **Location: Europe, close to London** (MetaApi's `london` region and the broker). Lagos is the
   wrong place for this workload.
6. **Backups must include the database** (trade history and settings live only there).

---

## 3. What Royalman Cloud needs before it can host Forex AI

> **Status (branch `forex-always-on`, 14 Nov 2026):** the platform side of Phase B and Phase C is built and tested
> (`dashboard/api/test/always-on.test.js`). On an app's **Settings → Always on** card, "Set up as trading bot"
> turns on, in one step:
> - **single-instance deploys**: the new version is built while the old one serves, then the old process is stopped
>   completely (process group gone) before the new one starts. A failed health check stops the new one and starts the
>   old one again; if the new one won't stop, the old one is *not* started. The crash watchdog is held off during the
>   switch, and a copy left half-started by an API crash is stopped at boot. Docker pipeline: refuses these apps.
> - **5-minute health grace** and **no deploys / rollbacks / restarts Mon–Fri 07:00–11:00 UTC**; a push inside the
>   window is deployed by auto-deploy once it ends. Stop is always allowed.
> - **monitor** every 5 min on `/api/connection-status`, `/api/engine-mode`, `/api/system-alerts` (rules in § Phase C),
>   alerting Telegram + email + the app's own `ALERT_WEBHOOK_URL`, and once more when resolved. Weekend disconnects
>   don't alert. A refused password pauses the monitor (Forex AI alerts on every failed sign-in).
>
> Already in the platform before this: per-app private Postgres with nightly encrypted backups and a weekly restore test,
> crash restarts with backoff + crash-loop alerts, disk/backup alerts (`scripts/linux/maintenance.mjs`).
> **Still open:** Phase A (the server itself), sops/age-encrypted env *files* (env values are already encrypted at rest
> in the platform database), 14-day log retention policy (app logs are kept per release and never rotated yet),
> Phase D, the move (§ 4) and § 5.

### Phase A — a real server (Royalman Cloud Phase 0/1)
- Buy a Linux VPS in **Europe** (Hetzner, or Truehost "Cloud VPS 2": 2 vCPU / 4 GB / 100 GB SSD,
  Europe/USA, ~$11.47/mo on 3-year billing — checked 14 Nov 2026). 2 vCPU / 4 GB is enough for
  Forex AI + its Postgres.
- Run the existing `scripts/01-harden.sh`, WireGuard, Caddy, Postgres, backups (as the README plans).

### Phase B — an "always-on app" type in the platform
Add an app type to the deploy engine for long-running stateful apps like Forex AI:
- **Single-instance deploy mode** (rule 2.1): stop → start, never overlap. Make it a per-app
  setting, default off for normal websites, **on** for Forex AI.
- Restart with backoff, health check on `/api/connection-status` with a long start grace (5 min).
- A "maintenance window" setting that **blocks deploys** during chosen UTC hours (rule 2.3).
- Its own Postgres database + nightly `pg_dump` in `scripts/backup.sh`, with a monthly restore test.
- Encrypted env file (sops/age, as the README rules say) for the variables in §1.
- Logs kept at least 14 days (Railway only keeps the current container's logs — a real gap today).

### Phase C — monitoring and alerts
- Every 5 minutes check `/api/connection-status`, `/api/engine-mode`, `/api/system-alerts`.
- Send alerts to the same Telegram as `ALERT_WEBHOOK_URL`: app down, broker disconnected > 10 min
  on a weekday, mode stuck in ANALYSIS > 15 min on a weekday, disk > 80 %, backup failed.
- A simple status page for the owner.

### Phase D — "Windows VPS for MT5" (removes the MetaApi dependency)
This is the product the site already lists as "a Windows plan for MT5 traders".
- Windows Server 2022, 2 vCPU / 4 GB, Europe (near the broker), RDP access, nightly snapshot.
- Image includes: MT5 terminal set to auto-start, Python 3.12, NSSM, and the Forex AI
  `mt5-bridge` installed as a Windows service.
- Connect it to the Forex AI server over **WireGuard** (not public internet), so Forex AI reads
  `MT5_BRIDGE_URL` / `MT5_BRIDGE_SECRET` over the private network.
- First run it with an **EBC demo account** for at least a week alongside the live system; switch
  live only after it matches. Update `mt5-bridge/runbook.md` for EBC first.
- This same image can later be sold to customers as the Windows MT5 plan.

---

## 4. Moving Forex AI from Railway (only when A–C are done and approved)
1. Do it on a **weekend**.
2. Copy the DB: the production database is only reachable through `railway ssh` — run
   `pg_dump` there, restore into the new Postgres, compare row counts.
3. Copy every env variable from Railway.
4. Start Forex AI on the new server in **ANALYSIS** mode (no trading). **Keep Railway's copy
   stopped or locked** so both are never LIVE (rule 2.1).
5. Let it run in ANALYSIS for 2–3 weekdays; compare its signals with what Railway would have done.
6. Switch the mobile app's server URL (Settings) and the dashboard bookmark.
7. Switch to LIVE on a weekend; keep Railway's project (stopped) for 7 days as a rollback.

---

## 5. royalmancloud.com website improvements (to support this later)
- Publish the VPS plans only when Phase A is real (the site correctly says "not on sale yet").
- A dedicated **"Windows VPS for MT5 traders"** page: specs, location (city), price in ₦, what's
  pre-installed, uptime target, and a clear risk notice (hosting only — no trading advice or
  promised returns).
- Add a street address next to BN 8040965, and a support email shown in plain text.
- A public **status page** (uptime of web hosting, VPS, VPN).
- An **acceptable-use / no-financial-advice** clause in the Terms for trading customers.
- Later, if clients copy trades: get legal advice first (trading for others / selling signals is
  regulated in Nigeria — SEC). Keep "hosting" and "trading" as separate products.

---

## 6. Done means (acceptance checks)
- [ ] A staging copy of Forex AI runs on the Royalman server in ANALYSIS for 3 weekdays with no crash loop.
- [ ] A deploy during a blocked window is refused; a deploy outside it never runs two copies.
- [ ] Killing the container brings it back with backoff, and it returns to LIVE by itself only after a stable connection.
- [ ] Nightly DB backup exists and a restore into a fresh database works.
- [ ] Telegram receives a test "broker disconnected" alert.
- [ ] (Phase D) the demo MT5 bridge's `/health` reads `connected: true` over WireGuard, and its balance and positions match the MT5 terminal exactly.
