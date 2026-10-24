# Home server: media streaming, file sharing, community forum

All three run as separate compose projects behind Caddy, each on its own network, included in backups and monitoring. Pin image tags at install time.

## Media streaming: Jellyfin
- Free and open source, with no account tied to a vendor. Apps for Android, iOS, Android TV, Roku, and web.
- **Storage:** put media on a separate large disk (HDD is fine) mounted at `/srv/media`, mounted read-only into the container.
- **Transcoding:** Intel Quick Sync (`/dev/dri`) or an NVIDIA GPU makes it far smoother. Without one, limit 1080p transcodes to about 2 at once.
- **Bandwidth:** each remote 1080p stream uses about 8–10 Mbps of **upload**. On a home connection, check your upload speed first.
- **Legal:** only your own or licensed media.

```yaml
  jellyfin:
    image: jellyfin/jellyfin:10.10.3
    user: "1000:1000"
    volumes: ["jellyfin_config:/config", "jellyfin_cache:/cache", "/srv/media:/media:ro"]
    devices: ["/dev/dri:/dev/dri"]          # remove if no iGPU
    networks: [edge]
    restart: unless-stopped
```
Caddy: `media.<domain> { reverse_proxy jellyfin:8096 }`

## File sharing: Nextcloud
- Sync clients for desktop and mobile, phone photo auto-upload, share links with expiry, password and upload-only options, plus calendar and contacts.
- **Stack:** `nextcloud:30-apache` + Postgres (its own DB and role) + Redis for file locking + cron container. Add the optional Collabora/OnlyOffice for document editing.
- **Security:** 2FA for admins, server-side encryption, brute-force protection on, ClamAV app for public uploads, 7-day default expiry on share links.
- **Backups:** data volume and DB go into the nightly restic job (already in `scripts/backup.sh` paths; add the Nextcloud volume).
- Caddy: `files.<domain> { request_body { max_size 10GB } reverse_proxy nextcloud:80 }`, plus the `.well-known/caldav|carddav` redirects.

## Community forum: Discourse
- Official install is **discourse_docker** (its own launcher, not plain compose). It needs about 2 GB RAM, Postgres and Redis (bundled), and **working SMTP**, because signups require email.
- Run it on its own port behind Caddy: set `DISCOURSE_HOSTNAME`, expose `127.0.0.1:8090`, and turn off its built-in SSL so Caddy handles HTTPS.
- If you want something lighter: **Flarum** (PHP + MySQL — fits the Software stack screen) or **NodeBB** (Node + Postgres/Redis).
- Turn on Akismet or built-in spam protection, assign moderators, and set clear rules. Royal-VPN, Inventra, Forex AI and Vidora support can each be a category.
- Caddy: `community.<domain> { reverse_proxy 127.0.0.1:8090 }`

## Hardware notes for a home (Option A) box
- System on NVMe; media on 1–2 large HDDs. Use RAID1/ZFS mirror if the files matter. RAID is not a backup, so keep off-site copies for anything you can't lose. Media you can re-rip can be excluded.
- UPS required. With CGNAT or no static IP, use Cloudflare Tunnel or a small VPS relay over WireGuard for `media/files/community`.

## Phase
15. Home server: Nextcloud first (most useful, easiest to verify backups), then Jellyfin, then forum. Each: staging subdomain → test from outside → approved DNS.
