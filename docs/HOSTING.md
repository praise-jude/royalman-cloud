# Web hosting: build plan

Owner asked on 2026-11-14 to build real web hosting so the Starter / Business / Professional plans can go on sale.
The VPS has 2 vCPU / 3.8 GB (Truehost; hosting needs at least 2); sales stay OFF (`settings.hosting_sales_open`) until stage H4.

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
- **Databases**: MariaDB; databases named `<user>_<name>`, one DB user per account (plus one per WordPress install,
  named after its database, so WordPress never needs the customer's own database password).
- **Addresses**: every site gets `h-<user>-<n>.royalmancloud.com` at once; own domains go through Cloudflare for SaaS
  (same as Site Builder: CNAME to `sites.royalmancloud.com`).
- **Disk**: ext4 without quotas, so usage is measured daily; over the limit → email, then uploads are blocked.
- **Traffic**: the daily usage check counts each site's nginx access log, keeps it as `<log>.1` and has nginx
  start a new one; totals add up per calendar month. Over the plan's allowance → one email a month (sites stay up).
- **Backups**: `/srv/hosting-backups/<user>/<stamp>-<kind>.tar.gz` (root:royalman 640, outside the account so a
  customer can't touch them; the API serves downloads). Each holds `sites/` and `databases/<db>.sql`. Taken at night
  (01:00–06:00 Lagos), one account at a time: daily or weekly by plan, kept as the plan says (`backupPolicy`), up to
  3 made by the customer per day. A restore first saves a `safety` backup, so it can be undone.
- **WordPress**: wp-cli (installed by hostctl on first use, SHA-512 checked) runs as the customer: downloads
  WordPress (checksums verified), writes wp-config.php, creates the admin. Only into an empty site folder.
- **Login protection**: `wp-login.php` and `xmlrpc.php` are limited to 10 requests a minute per visitor (burst 5,
  then 429), from `/etc/nginx/hosting.d/00-royalman-limits.conf`. SFTP/SSH guessing is handled by fail2ban (sshd jail).
- **Logs in the panel**: Account → Hosting → Logs shows the last 200 lines of a site's visits or errors, or PHP errors.
- **Disk guard**: nightly customer backups pause while the server disk is over 85% full; "Back up now" is refused
  over 90% (the maintenance check alerts the owner from 85%).
- **Root's code is root's**: every root service (deploy, maintenance, backups, hostctl) runs from
  `/opt/royalman/root` (root:root), which deploy.mjs fills from each fresh GitHub clone before anything runs as
  royalman, and swaps in with the rest of the deploy (rolled back with it). The repository and branch come from
  root's `/etc/royalman/deploy.env`, not the app's `.env.production`.
- **Root never works inside customer folders.** The customer can plant symlinks over SFTP, so anything in `sites/`
  or `tmp/` is done as the customer (`runuser`), and `logs/` (written by nginx and the PHP master, both root) is
  root's own, readable by the customer through an ACL. The daily usage check re-applies this to older accounts.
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

- 2026-11-18: H3 built — backups with download and restore, one-click WordPress, monthly traffic, long tasks in
  the background (one per account). Also fixed two H1 holes found while building it: root created new site folders
  inside the customer's `sites/` (a planted symlink could have handed the customer a system folder) and the
  customer owned `logs/`, which root writes to. Not yet run on the real server: that is part of the H4 test.

- 2026-11-14: plan written; VPS still shows 1 vCPU / 2 GB (upgrade not applied yet — needs a restart from the Truehost panel).
- 2026-11-15: H1 INSTALLED on the VPS (PHP 8.2.35, nginx 1.14.1, MariaDB 10.11.18, chrooted SFTP, royalman-hostctl.path). Real self-test passed: static + PHP site, PHP runs as the account, /etc/passwd and exec blocked, SFTP login works and is chrooted, shell refused, 512 MB / 50 % CPU limits applied, queue round trip 0.5 s as the royalman user, delete removes user/files/nginx/db. Fixes found by the real test: nginx server_names_hash_bucket_size, rollback of a rejected nginx config, pool group hostsftp, /run/php-fpm kept via RuntimeDirectoryPreserve. VPS still 1 vCPU / 2 GB.
