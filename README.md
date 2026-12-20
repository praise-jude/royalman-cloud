<p align="center"><img src="design/brand/royalman-cloud-logo.png" alt="Royalman Cloud — Web Hosting &amp; Domains" width="280"></p>

# Royalman Private Cloud — Handoff for Claude Code

## Build status (2026-10-20)
| Area | State |
|---|---|
| `dashboard/api` | **Built.** Fastify 5, Postgres (PGlite locally), argon2id + TOTP, RBAC, audit log, deploy engine, Control Center (approvals + automation), all screens' endpoints. `npm test` → 20/20. |
| `dashboard/web` | **Built.** Next.js 15, every design screen + Control Center + login/TOTP enrolment. `npm run build` passes. |
| `infra/`, `scripts/` | **Ready to apply** after Phase 0 on a real server (none bought yet): compose, Caddyfile, alerts, backups (+MySQL), restore test, host agent, WireGuard. |
| Domain/hosting/billing platform | **Plan only** — `docs/HOSTING_PLATFORM_PLAN.md`, waiting on provider decisions. |
| Home server / AI gateway / Forex compose files | Snippets in `docs/`; compose files not yet written. |

Run it locally and operate it: `docs/RUNBOOK.md`.

Give this folder to Claude Code with:

> Read `README.md`. Implement Royalman Private Cloud phase by phase. Start with Phase 0 (inspect only) and stop for my approval before every phase.

## What's in here
| Path | What it is |
|---|---|
| `design/Royalman Cloud Dashboard.dc.html` | Clickable hi-fi design of the hosting dashboard (open in a browser). Design reference only — rebuild it in Next.js. `support.js` is its prototype runtime. |
| `infra/docker-compose.yml` | Core platform stack: Caddy, Postgres, Redis, MinIO, Prometheus, Grafana, node-exporter, cAdvisor, dashboard API/UI. |
| `infra/caddy/Caddyfile` | Reverse proxy: per-domain routing, auto-HTTPS, headers, upload limits, VPN-only dashboard. |
| `infra/apps/example-app.compose.yml` | Template for adding one product as its own isolated stack. |
| `infra/.env.example` | Every variable the platform needs. Copy to `.env`; never commit `.env`. |
| `infra/stacks/` | Software stack templates: Nginx or Apache, PHP / Python / Node.js / Ruby, MySQL or PostgreSQL, with site configs. |
| `scripts/01-harden.sh` | Phase 1 server hardening (idempotent, backs up configs first). |
| `scripts/backup.sh` | restic backup of DBs, uploads, config to local + off-site. |
| `docs/SERVICES.md` | VPS service (Proxmox + Hetzner/DO reseller, Paystack billing, customer portal), VPN service (Royal-VPN migration + team WireGuard), Forex AI + MetaAPI hosting. |
| `docs/HOME.md` | Home server: Jellyfin media streaming, Nextcloud file sharing, Discourse community forum. |
| `docs/AI.md` | AI services: AI gateway (LiteLLM), cloud + self-hosted models, GPU node, budgets, PII redaction, AI queues. |
| `docs/API.md` | API services: integrations registry (Paystack, MetaAPI, AI, KYC, SMS…) + API gateway for your own public APIs. |
| `docs/PLAN.md` | Architecture, hardware/cost options, DNS plan, security model, DR runbook, phases, acceptance criteria. |

These infra files are **starting points written without access to your server or repos**. Claude Code must inspect each repo and the server (Phase 0) and adapt them — never apply blindly to production.

## Non-negotiable rules for the implementer
1. Phase 0 is read-only: inventory the machine, repos, current hosting, DNS. Change nothing.
2. Back up every config file before editing (`/etc/ssh/sshd_config` → `sshd_config.bak.<date>`).
3. Don't disable SSH password auth until key login is confirmed working in a second session.
4. Never change production DNS, cut over a domain, or shut down existing hosting without explicit approval.
5. Never publish database, Redis, MinIO, or Docker socket ports. Only 80, 443, and 51820/udp (WireGuard) are public.
6. No secrets in git. Use `.env` files with `chmod 600`, encrypted with sops+age in the repo.
7. Deployments never touch databases or uploaded-file volumes; keep the previous image for rollback.
8. Keep working managed services (Supabase, Paystack, Firebase) unless the owner approves migration.
9. Never report success without verifying (health check, `curl -I https://…`, logs).

## Dashboard (from the design)
Next.js 15 (App Router) UI + a small API service (Node/Fastify or Go) that is the **only** component allowed to talk to Docker — through a socket proxy (`tecnativa/docker-socket-proxy`) limited to the endpoints it needs, never the raw socket. Auth: email + password (argon2id) + required TOTP for Admin; sessions in Postgres; RBAC checked in the API on every request. Reachable only over WireGuard at `cloud.<your-domain>`.

Screens (all in the design file): Overview, Software stack, VPS service, VPN service, Forex · MetaAPI, AI services, Home server, API services, Applications, Application detail (pipeline, logs, deployments, env, settings), Domains & SSL (with DNS diagnosis — read-only), Databases, Backups, Security, Users & permissions. Destructive actions (stop, restore) use a typed-confirmation modal; restore always restores into a **new** database first.

Visual tokens: bg `#0C0D10`, sidebar `#0F1014`, surface `#14161B`, border `rgba(255,255,255,.07)`, text `#ECEDEF`, muted `rgba(236,237,239,.45)`, accent gold `#E9B949` (hover `#F4CF74`, on-accent `#17130A`), ok `#3DDC97`, warn `#F5A524`, danger `#FF6B5B`. Font: Helvetica Neue / system sans; monospace for numbers, SHAs, ports, env keys. Radii 8–14px, no shadows, 1px borders.

Deploy pipeline steps shown in the UI (implement in this order): fetch repo → install deps → run tests → build image → start new container alongside old → health check → switch Caddy upstream → keep previous image tagged `:previous`. Failure at any step leaves the old version serving.

## Software stack (Software stack screen)
Per project, the owner picks: **web server** (Nginx, Apache — Caddy is always the HTTPS edge in front), **database** (PostgreSQL, MySQL, or none/managed), **languages** (PHP 8.3-FPM, Python 3.12, Node.js 22 LTS, Ruby 3.3 — any combination), and **Git + GitHub** (always on). The screen generates a compose file from `infra/stacks/stack-templates.compose.yml`. Security & maintenance is always on for every stack: SSL (Let's Encrypt via Caddy), firewall (UFW + fail2ban), backups (restic → B2, includes `mysqldump` for MySQL projects), automatic security updates. Update `scripts/backup.sh` to dump MySQL databases with `mysqldump --single-transaction` when a MySQL project exists.

## Added phases (after Phase 8)
10. VPS service: Proxmox node + provider adapters, then customer portal + Paystack. Internal-only first.
11. VPN: move Royal-VPN backend here (staging → approved cutover), add exit nodes, data limits; team WireGuard is already Phase 1.
12. Forex: deploy forex-api/stream/signals with MetaAPI on demo accounts; executor stays off until approved.
13. API services — see `docs/API.md`.
14. AI services — see `docs/AI.md`.
15. Home server — see `docs/HOME.md`.
See `docs/SERVICES.md`.
