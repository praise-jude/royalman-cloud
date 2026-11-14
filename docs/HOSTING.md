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
- 2026-11-14: H1 code done and tested (hosting-config.js, hostctl.mjs, hosting-setup.sh, lib/hosting.js provisioner, router → nginx, migration 016). Not installed on the server yet: run `bash scripts/linux/hosting-setup.sh` as root once the VPS shows 4 vCPU, then restart royalman-api. Sales stay off.
