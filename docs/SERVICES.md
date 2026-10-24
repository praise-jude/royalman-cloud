# VPS, VPN and Forex (MetaAPI) services

## VPS service — sell to customers + internal use
**Two capacity sources behind one API**
- **Own hardware:** Proxmox VE 8 cluster (start with 1–2 nodes). The dashboard API calls the Proxmox REST API with a scoped API token (role limited to the `customers` pool). It clones from cloud-init templates (Ubuntu 24.04, Debian 12, Rocky 9, Windows Server 2022 — the Windows license is your responsibility). Each customer VM goes on its own VLAN/bridge with firewall rules turned on.
- **Reseller:** Hetzner Cloud API and DigitalOcean API, each behind a `Provider` interface (`create, resize, reboot, reinstall, snapshot, delete, console`). Tokens are stored encrypted, server-side only.

**Features (match the design):** create, resize (disk grows only), reboot, reinstall OS (typed confirm), snapshot, delete (typed confirm, final snapshot kept 7 days), noVNC/xterm.js console proxied through the dashboard (never expose the Proxmox UI publicly), and a nightly snapshot per VPS kept 7 days.

**Customer portal:** separate app at `my.<domain>`. Customers sign up, pay, and see only their own VPSs. Every API call checks `vps.customer_id = session.customer_id` on the server.

**Billing (Paystack):** reuse the Royal-VPN pattern from `server/index.js`. The client sends only a `planId`; the server looks up the price; `charge.success` is verified by the HMAC-SHA512 webhook. Provision **only after** webhook confirmation. Use Paystack Subscriptions for monthly renewals. If a payment fails: 3-day grace → suspend (power off) → delete after 14 days with an email at each step.

**Tables:** `customers, plans, vps (provider, provider_id, plan_id, customer_id|null, status), invoices, payments, snapshots, audit_log`.

**Legal/ops:** an acceptable-use policy (no spam/mining/abuse), an abuse contact, KYC for high-tier plans, and outbound port 25 blocked by default.

## VPN service
### Royal-VPN (customers) — existing repo `praise-jude/Royal-VPN`
Already built and working: Express + Postgres backend (`server/index.js`) currently on Railway. It has JWT auth, Paystack plans (Freemium / VIP ₦20,000, `PLAN_*_NGN` env), `GET /servers` that reads `REAL_SERVERS` env plus a per-node status agent on `:8081`, and `POST /vpn/server-config` that registers a WireGuard public key with a node's `/peer` endpoint.

**Keep it working.** Migration steps, each needing approval:
1. Deploy the backend as an app on this platform (staging), pointing at the same database. Verify the app against staging.
2. Turn new exit nodes (Lagos, Frankfurt, then London/Singapore/Sydney from `COMING_SOON_LOCATIONS`) into VPSs from the VPS service, running WireGuard + the existing status agent. Add each to `REAL_SERVERS`.
3. Cut the app's API URL over only after testing. Keep Railway running for 7 days.

**New features:**
- **Data limits:** add a `usage` table. Each node agent reports per-peer `wg show transfer` every minute, and the backend disables the peer when it's over its cap.
- **Device limits:** set per plan and enforce in `/vpn/server-config`.
- **Revoke device:** remove the peer from all nodes.
- **Kill switch:** this is client-side. Enable it in the app with AllowedIPs `0.0.0.0/0, ::/0` and the OS "block connections without VPN" setting.

### Team VPN (internal)
A WireGuard server on prod-01 (`10.8.0.0/24`, UDP 51820) for SSH, the dashboard and Grafana.
- **Add device:** the device generates its own keypair. The dashboard shows a one-time QR code with the config and does not store the private key; the QR expires in 10 minutes.
- **Revoke:** removes the peer immediately.
- **Monitoring:** per-device last handshake and usage.

## Forex AI + MetaAPI
MetaAPI (metaapi.cloud) is a **hosted** service. You don't install it — you connect to it. On this server you run:

| Container | Role |
|---|---|
| `forex-api` | REST + WebSocket for the Forex AI app |
| `forex-stream` | Persistent MetaAPI SDK streaming connections, writes ticks/positions to Postgres + TimescaleDB |
| `forex-signals` | AI analysis workers fed by a BullMQ/Redis queue |
| `forex-executor` | Places orders. **Off by default**; per-account opt-in with max lot size and daily loss limit |

- `METAAPI_TOKEN` and broker credentials stay in `env/forex.env` (sops-encrypted). They never go in git or the mobile app.
- Persistent containers with `restart: unless-stopped`, reconnect with exponential backoff, and a health check that fails if no tick arrives for 60 s.
- Alerts: disconnect > 60 s, order rejected, margin level below threshold.
- Test on demo accounts first.

**Option B — no third party:** self-hosted MT5 terminals on a Windows Server VPS (the "Forex MT5" plan) near the broker's servers (often London/NY4). `forex-stream` reaches them over WireGuard through an MT5 bridge (e.g. the official `MetaTrader5` Python package running on the Windows box). This means more maintenance: Windows updates and terminal restarts.

Inspect `praise-jude/forex-ai` and `forex-ai-mobile` before choosing. Keep whatever data source already works.
