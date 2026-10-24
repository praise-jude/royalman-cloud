# Royalman Private Cloud — Plan

## 1. Architecture
```
                Internet
                   │  80/443                     51820/udp
                   ▼                                 ▼
             ┌───────────┐                    ┌────────────┐
             │   Caddy   │  auto-HTTPS        │ WireGuard  │  admin only
             └─────┬─────┘                    └─────┬──────┘
     ┌─────────────┼──────────────┬───────────┐     │  SSH, dashboard,
     ▼             ▼              ▼           ▼     │  Grafana
 inventra-web  forex-api+ws  vidora-web   wealthora │
 inventra-api  forex-worker  vidora-worker  …       │
     │             │              │                 │
     └──── per-app private Docker networks ─────────┘
                   │
   ┌───────────┬───┴──────┬──────────┐
   ▼           ▼          ▼          ▼
 Postgres 16  Redis 7   MinIO     Prometheus/Grafana
 (role+db     (queues)  (uploads) node-exporter, cAdvisor
  per app)
                   │
            restic ──► local disk  +  Backblaze B2 (off-site, encrypted)
```
Each product = its own compose project (`infra/apps/<name>.compose.yml`), its own Docker network, its own `.env`, its own Postgres role/database, its own MinIO bucket + access key, and CPU/RAM limits. Caddy joins each app network only to reach that app's web container.

## 2. Hosting options
**A — Physical server at premises.** Pros: no monthly rental, full hardware control, big disks cheap. Cons: Nigerian power/ISP reliability, needs UPS + inverter/solar, static public IP often unavailable (CGNAT) — then you need a tunnel (Cloudflare Tunnel or a small VPS relay over WireGuard), physical security, you repair hardware. Startup: ₦1.5M–₦4M (used Dell R730/HP DL380 or a Ryzen tower, 64 GB RAM, 2×2 TB NVMe mirrored, UPS). Running: power + business fibre with static IP.

**B — Rented dedicated server / VPS (recommended to start).** Pros: datacentre power and network, static IPv4/IPv6, rescue console, scale by upgrading. Cons: monthly cost, data outside your premises. Examples to price at time of purchase: Hetzner AX-line dedicated (8 cores / 64 GB / 2×1 TB NVMe), or a 8 vCPU / 32 GB VPS. Rough: US$50–120/month server + US$5–15/month off-site backup storage + domain fees.

Recommendation: start on B, keep A as a later option for bulk storage or a second node. A domain alone is not hosting — you need one of these.

Vidora AI video processing: if it renders locally (ffmpeg, models) it will dominate CPU/RAM; plan a separate worker node or keep generation on external providers.

## 3. Capacity (single node, 8 cores / 32–64 GB)
Comfortable together: company site, Inventra web+API, Wealthora, FraudShield API, test sites, Postgres, Redis, MinIO, monitoring. Watch: Forex AI workers (constant CPU), Vidora workers (bursty heavy). Move to a second node when sustained CPU > 70% or RAM > 80% for a week, or when one product needs a GPU. No "unlimited" hosting.

## 4. DNS plan (approve before applying)
| Record | Name | Value |
|---|---|---|
| A / AAAA | `royalmandigitalconcepts.com`, `www` | server IPv4 / IPv6 |
| A / AAAA | `royalinventra.com.ng`, `api.royalinventra.com.ng` | server |
| A / AAAA | `forex-ai`, `wealthora`, `fraudshield`, `vidora` .`<your-domain>` | server |
| A | `cloud.<your-domain>` | **WireGuard IP 10.8.0.1** via split DNS, or omit public record |
| CAA | each apex | `0 issue "letsencrypt.org"` |
| TXT | SPF/DKIM/DMARC | from your email provider |
Lower TTL to 300 a day before cutover; raise to 3600 after.

## 5. Security model
Public: 80, 443, 51820/udp. Everything else private. SSH keys only, no root login, SSH reachable only from WireGuard subnet. UFW default deny. fail2ban for sshd. unattended-upgrades for security patches. Containers run as non-root, `no-new-privileges`, read-only rootfs where possible, memory/CPU limits. Dashboard reaches Docker only via a socket proxy. Secrets: sops+age encrypted in git, decrypted to `.env` (600) on server. Admin MFA. Audit log of every dashboard action. Backups encrypted (restic) before leaving the server.

## 6. Backups & DR
restic nightly: `pg_dumpall` (per-db dumps), MinIO buckets, `/srv/royalman` config, Caddy data. Retention 7 daily / 4 weekly / 12 monthly. Targets: local `/backup` + Backblaze B2. Monthly automated restore test into a scratch container. Runbooks:
- **Server lost:** provision new server → run Phase 1–3 scripts → `restic restore latest` → start stacks → point DNS (approved) → verify.
- **Accidental deletion:** restore the single file/bucket/db from the latest snapshot into a new location, verify, swap.
- **DB corruption:** restore dump into `<db>_restore`, verify, switch app `DATABASE_URL`, keep corrupted copy.
- **Bad deploy:** dashboard Roll back (re-tags `:previous`), or `docker compose up -d` with previous tag.
- **Compromised credentials:** revoke WireGuard peer, rotate SSH keys, rotate all secrets with sops, review audit log, redeploy.
- **DNS failure:** registrar access with 2FA, documented records in this file, secondary DNS provider optional.

## 7. Phases
0. Inspect only: server specs, OS, open ports, existing sites, every repo (framework, DB, env vars, external services). Produce inventory.
1. Server prep & secure access — `scripts/01-harden.sh`, WireGuard.
2. Firewall, DNS (approved), Caddy, HTTPS.
3. Docker platform + Prometheus/Grafana/alerts (email + optional Telegram).
4. Dashboard + GitHub App deployment engine.
5. Databases, MinIO, backups, restore test.
6. Deploy `test.<domain>` static site end-to-end.
7. Test: security scan (nmap from outside), restore, load (k6), rollback.
8. Migrate products one at a time, staging first, cutover only with approval, keep old hosting live 7 days.
9. Maintenance docs: monthly updates, cert checks, capacity review, "deploy a new app" guide.

## 8. Acceptance criteria
- `nmap` from outside shows only 80, 443, 51820/udp.
- SSH fails from public IP, succeeds over WireGuard with key only.
- All domains A+ on SSL Labs; HTTP redirects to HTTPS.
- Deploy of a failing build leaves the old version serving; rollback < 60 s.
- Restore test from B2 to a fresh container succeeds and app connects.
- Read-only user receives 403 from the API on every mutating endpoint.
- Alert arrives within 5 min of: app down, disk > 85%, backup failure, cert < 14 days.
