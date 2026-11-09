# Royalman Cloud — Runbook

## Run the dashboard locally (no server, no Docker)
```
cd dashboard/api && npm ci && npm start          # :8080 · demo data in an in-memory Postgres (PGlite)
cd dashboard/web && npm ci && npm run dev        # :3000 · proxies /api to :8080
```
Sign in at http://localhost:3000 as `praise@royalman.ng` (admin), `tobi@royalman.ng` (developer) or `ada@royalman.ng` (read-only), password `royalman-demo-2026`. The admin enrols TOTP on first login (scan the QR with any authenticator). Demo data resets on every restart. Tests: `cd dashboard/api && npm test`.

## First install on a server (each phase needs owner approval)
1. Phase 0 — inspect only: specs, OS, open ports, existing sites, every repo. Write the inventory.
2. Phase 1 — `scripts/01-harden.sh`, then `scripts/02-wireguard.sh`; add your laptop with `02-wireguard.sh add-first-peer <pubkey>`; confirm `ssh user@10.8.0.1` works in a NEW terminal; re-run `VPN_READY=1 scripts/01-harden.sh`; then `LOCK_SSH=1` once key login is confirmed.
3. Phase 2–5 — fill `infra/.env` (domains, ACME email, B2), then `scripts/03-platform.sh`. Create the admin: `docker compose exec dashboard-api node src/cli/create-admin.js you@x "Name"`.
4. Phase 6 — deploy `test.<domain>` from the dashboard (Applications → New application, stack Static, port 8080, health `/`). DNS for it only after approval.
5. Phase 7 — acceptance checks below.

## Acceptance checks
| Check | How |
|---|---|
| Only 80, 443, 51820/udp public | from another machine: `nmap -Pn -p- <ip>` and `nmap -sU -p 51820 <ip>` |
| SSH only over VPN, key only | `ssh <ip>` from outside fails; `ssh 10.8.0.1` on VPN works; `ssh -o PubkeyAuthentication=no` fails |
| SSL A+ | ssllabs.com for each domain |
| Failing build keeps old version; rollback < 60 s | push a commit with a failing test; then Roll back and time it |
| Restore from B2 works | `scripts/restore-test.sh` → Backups shows "passed" |
| Read-only gets 403 on every mutation | covered by `npm test` (`acceptance: read-only…`) |
| Alerts within 5 min | `docker stop test-web-…` → Telegram/email; `fallocate` a big file to cross 85% |

## Day-to-day
- **Approvals** — Control Center. High-risk approvals need your authenticator code. Policy toggles decide what runs alone.
- **Bad deploy** — usually nothing to do: failed deploys never switch traffic. To undo a *successful* bad deploy: app → Roll back.
- **DB restore** — Databases → Restore… (always into `<db>_restore_MMDD`) → verify → Swap… (approval). Old DB kept as `<db>_old_<date>`.
- **MySQL restore (manual for now)** — `restic -r /backup/restic dump latest /backup/dumps/<date>/mysql_<container>.sql.gz | gunzip | docker exec -i <new-mysql-container> mysql -uroot -p`; verify; point the app at it.
- **Lost device** — VPN → Team → Revoke (immediate). Then rotate anything that device could reach.
- **Compromised credentials** — revoke WG peers, rotate SSH keys, rotate secrets (API services → Rotate, redeploy), review Security → Audit log.
- **Host agent stuck** — `systemctl status royalman-agent.timer`, `journalctl -u royalman-agent -n 50`.
- **Server lost** — new server → phases 1–3 → `restic -r $RESTIC_REPOSITORY restore latest --target /` for `/srv/royalman` → `docker compose up -d` → restore DBs → approved DNS change → verify.

## Monthly
Apply image updates (one stack at a time, staging first), check Backups "Last restore test", review capacity (move a product to a second node if CPU > 70% or RAM > 80% for a week), review Users and VPN devices.

## Home install (this Windows PC) — backups and restore
- **Automatic:** the supervisor (`scripts/windows/supervisor.mjs`) runs `scripts/windows/backup.mjs` whenever the last good backup is over 24 h old. Each run dumps the database + rebuild config, encrypts both with the backup key, writes them to `C:\RoyalmanBackups` and `OneDrive\Royalman Cloud Backups` (7 daily + 4 weekly kept), restores the new backup into a scratch database to prove it works, and reports to the dashboard (Overview → Backups, Backups screen).
- **Run one now:** `node scripts/windows/backup.mjs` · log: `dashboard/api/.logs/backup.log`
- **Backup key:** `dashboard/api/.secrets/backup.key`. A copy MUST be kept off this PC (password manager or printed). Without it the backups cannot be opened.
- **Restore (never overwrites live):** `node scripts/windows/restore.mjs` lists backups; `node scripts/windows/restore.mjs royalman-YYYYMMDD-HHMM` restores into a NEW database `royalman_restore_…`; add `--config` to also unpack the saved config files into `./restored-config/`.
- **New PC after a disaster:** install Node 22+, PostgreSQL 16 and cloudflared; copy the project; put your saved `backup.key` into `dashboard/api/.secrets/`; sign in to OneDrive so the backups sync down; run `restore.mjs <newest> --config`; copy the config files back into place; point `DATABASE_URL` at the restored database; run `scripts/windows/install-autostart.ps1` and sign out/in.

## Home install — maintenance & self-repair
- **Dashboard → Maintenance** shows every check (autostart, watchdog, database, disk, logs, sleep, services, backups, deploys, alerts), what was repaired, and "Needs you" items with the exact command to run. Admins switch each auto-fix on/off and can press **Run now**.
- **How it runs:** the supervisor runs `scripts/windows/maintenance.mjs` every 10 minutes (log: `dashboard/api/.logs/maintenance.log`). The **watchdog** task (`install-watchdog.ps1`, no admin) runs `maintenance.mjs --watchdog` every 5 minutes while signed in and starts the supervisor again if its heartbeat (`.logs/supervisor.json`) stops. Maintenance reinstalls the watchdog and the Startup shortcut itself if they go missing.
- **Needs admin, so it is reported, not fixed:** enabling the power-on task and starting the PostgreSQL service. Failed repairs are retried at most every 6 hours.

## Move to a new PC (e.g. the server desktop)
Everything (Royalman Cloud + hosted apps such as Forex AI, their databases, settings and the Cloudflare tunnel) moves as one encrypted file.
1. **Practice run (optional, old PC keeps running):** `node scripts/windows/move-export.mjs` → kit in `C:\RoyalmanBackups\move\`, password in `ROYALMAN-MOVE-PASSWORD.txt` on the old PC's desktop. On the new PC (Windows, Node.js 22+ installed): copy the kit + `move-import.mjs` into one folder, run `node move-import.mjs <kit> --check` (opens + unpacks only), then `node move-import.mjs <kit>` (installs PostgreSQL 16 / cloudflared / Python 3.12 if missing, restores databases, builds, sets autostart — does NOT start).
2. **Real move:** stop the OLD PC (kill the supervisor and delete "Royalman Cloud.lnk" from `shell:startup`), export again, then on the new PC `node move-import.mjs <new kit> --force --start`. `--force` refreshes code and renames earlier databases to `*_old_<time>` (never deletes).
3. On the new PC: install EBC's MT5 and log in once (Forex AI's bridge needs it). Delete the password file.
**Never run both PCs at once** — both would serve the sites and both could trade on the same MT5 account.
