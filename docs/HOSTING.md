# Web hosting: build plan

Owner asked on 2026-11-14 to build real web hosting so the Starter / Business / Professional plans can go on sale.
The VPS is being upgraded to 4 vCPU (Truehost); sales stay OFF (`settings.hosting_sales_open`) until stage H4.

## How it works

```
visitor ─▶ Cloudflare (HTTPS; customer domains via Cloudflare for SaaS) ─▶ tunnel ─▶ app router :8100
          app router: host is a hosting site? ─▶ nginx 127.0.0.1:8200 ─▶ php-fpm@<account> (its own limits) ─▶ files
```

- **Account** = one Linux user `h<6 chars>` with home `/srv/hosting/<user>/` (owned by root, for the SFTP chroot):
  `sites/<domain>/public_html`, `logs/`, `tmp/`, `backups/`. One account per hosting order.
- **Isolation and limits**: each account has its own PHP-FPM master `php-fpm@<user>.service` running as that user,
  with systemd `MemoryMax` / `CPUQuota` from the plan, `open_basedir` set to the home directory, and dangerous PHP
  functions disabled. nginx serves static files and passes PHP to the account's socket.
- **Files**: SFTP only (chrooted, `internal-sftp`, password auth only for the `hostsftp` group) at
  `ssh.royalmancloud.com:22` (DNS-only record). A web file manager can come later.
- **Databases**: MariaDB; databases named `<user>_<name>`, one DB user per account.
- **Addresses**: every site gets `h-<user>-<n>.royalmancloud.com` at once; own domains go through Cloudflare for SaaS
  (same as Site Builder: CNAME to `sites.royalmancloud.com`).
- **Disk**: ext4 without quotas, so usage is measured daily; over the limit → email, then uploads are blocked.
- **Privileges**: the API runs as `royalman` (no root). It writes a job file to `/var/lib/royalman/host-jobs/`; a
  root systemd path unit runs `scripts/linux/hostctl.mjs`, which accepts only a fixed set of jobs with strictly
  validated arguments, and writes the result back. Nothing customer-typed is ever passed to a shell.

## Stages

| Stage | What | Needs |
|---|---|---|
| H1 | Server stack (nginx, PHP-FPM, MariaDB, SFTP), `hostctl` root helper, job queue, create/suspend/delete account, add site, temporary address | upgraded VPS |
| H2 | Customer panel (Account → Hosting: sites, SFTP details, databases, usage), admin panel, paid order → automatic setup, renewals and expiry | H1 |
| H3 | One-click WordPress, daily/weekly backups with restore, disk and traffic monitoring | H2 |
| H4 | Size the plans to the real server, test end to end with a real payment, switch `hosting_sales_open` on | H3 + owner approval |

## Status

- 2026-11-14: plan written; VPS still shows 1 vCPU / 2 GB (upgrade not applied yet — needs a restart from the Truehost panel).
- 2026-11-15: H1 INSTALLED on the VPS (PHP 8.2.35, nginx 1.14.1, MariaDB 10.11.18, chrooted SFTP, royalman-hostctl.path). Real self-test passed: static + PHP site, PHP runs as the account, /etc/passwd and exec blocked, SFTP login works and is chrooted, shell refused, 512 MB / 50 % CPU limits applied, queue round trip 0.5 s as the royalman user, delete removes user/files/nginx/db. Fixes found by the real test: nginx server_names_hash_bucket_size, rollback of a rejected nginx config, pool group hostsftp, /run/php-fpm kept via RuntimeDirectoryPreserve. VPS still 1 vCPU / 2 GB.
