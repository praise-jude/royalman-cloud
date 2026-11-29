#!/usr/bin/env bash
# One-time server setup for web hosting (docs/HOSTING.md), AlmaLinux 8. Run as root from the repo checkout:
#   bash scripts/linux/hosting-setup.sh
# Safe to run again: every step checks before it changes anything. Nothing here is reachable from the internet
# directly: nginx listens on 127.0.0.1:8200 (the app router sends hosting sites to it), MariaDB on 127.0.0.1 only.
set -euo pipefail
APP=/srv/royalman/app
say() { printf '\n== %s\n' "$*"; }

say "Packages: nginx, PHP 8.2 (FPM + common extensions), MariaDB 10.11, ACL tools"
for m in php nginx mariadb; do dnf -y -q module reset "$m" >/dev/null 2>&1 || true; done
if dnf -q module list php 2>/dev/null | grep -q '^php *8\.2'; then dnf -y -q module enable php:8.2; else dnf -y -q module enable php:8.1; fi
dnf -y -q module enable mariadb:10.11   # nginx stays on the stream PHP 8.2 selects (1.14, maintained by AlmaLinux)
# Deploys from GitHub: builds run Node (already installed for the API) and Python 3.12 apps.
dnf -y -q install python3.12 python3.12-pip git >/dev/null || true
dnf -y -q install nginx php-fpm php-cli php-mysqlnd php-gd php-xml php-mbstring php-intl php-opcache php-pdo php-process \
  php-pecl-zip mariadb-server acl >/dev/null || dnf -y -q install nginx php-fpm php-cli php-mysqlnd php-gd php-xml php-mbstring php-intl php-opcache php-pdo mariadb-server acl
php -v | head -1; nginx -v 2>&1; mysql --version

say "Folders, the hostsftp group and the job queue"
getent group hostsftp >/dev/null || groupadd --system hostsftp
install -d -m 755 -o root -g root /srv/hosting
install -d -m 755 /etc/nginx/hosting.d /etc/php-fpm.d/accounts
install -d -m 700 -o royalman -g royalman /var/lib/royalman/host-jobs /var/lib/royalman/host-jobs/queue /var/lib/royalman/host-jobs/results
echo 'd /run/php-fpm 0755 root root -' > /etc/tmpfiles.d/royalman-php-fpm.conf
systemd-tmpfiles --create /etc/tmpfiles.d/royalman-php-fpm.conf

say "nginx: only 127.0.0.1:8200, real visitor IPs from Cloudflare (via the router)"
cat > /etc/nginx/nginx.conf <<'NGINX'
# Royalman Cloud web hosting (scripts/linux/hosting-setup.sh). Sites: /etc/nginx/hosting.d/<account>.conf
user nginx;
worker_processes auto;
worker_rlimit_nofile 8192;
error_log /var/log/nginx/error.log warn;
pid /run/nginx.pid;
include /usr/share/nginx/modules/*.conf;
events { worker_connections 2048; }
http {
  include /etc/nginx/mime.types;
  default_type application/octet-stream;
  log_format main '$remote_addr - $host [$time_local] "$request" $status $body_bytes_sent "$http_user_agent"';
  sendfile on; tcp_nopush on; keepalive_timeout 30; server_tokens off;
  server_names_hash_bucket_size 128; server_names_hash_max_size 4096;
  gzip on; gzip_types text/css application/javascript application/json image/svg+xml text/plain text/xml;
  set_real_ip_from 127.0.0.1; real_ip_header CF-Connecting-IP;
  # Unknown hosts get nothing.
  server { listen 127.0.0.1:8200 default_server; return 404; }
  include /etc/nginx/hosting.d/*.conf;
}
NGINX
nginx -t
systemctl enable --now nginx
systemctl reload nginx

say "PHP-FPM: one master per account (php-fpm@<account>), the shared default master is off"
# The unused shared master must never empty /run/php-fpm (every account's socket lives there) when a PHP package
# update restarts or stops it — that took every hosting site down on 2026-11-23. Set this before stopping it.
mkdir -p /etc/systemd/system/php-fpm.service.d
printf '[Service]
RuntimeDirectoryPreserve=yes
' > /etc/systemd/system/php-fpm.service.d/keep-run-dir.conf
systemctl daemon-reload
systemctl disable --now php-fpm 2>/dev/null || true
cat > /etc/systemd/system/php-fpm@.service <<'UNIT'
[Unit]
Description=PHP-FPM for hosting account %i
After=network.target
[Service]
Type=simple
ExecStart=/usr/sbin/php-fpm --nodaemonize --fpm-config /etc/php-fpm.d/accounts/%i.conf
ExecReload=/bin/kill -USR2 $MAINPID
Restart=on-failure
PrivateTmp=true
# /run/php-fpm is shared by every account and must survive any one of them stopping.
RuntimeDirectory=php-fpm
RuntimeDirectoryPreserve=yes
ProtectSystem=full
[Install]
WantedBy=multi-user.target
UNIT

say "MariaDB: local only, small memory footprint"
cat > /etc/my.cnf.d/royalman.cnf <<'CNF'
[mysqld]
bind-address = 127.0.0.1
innodb_buffer_pool_size = 256M
max_connections = 150
performance_schema = OFF
CNF
systemctl enable --now mariadb
mysql --batch -e "DELETE FROM mysql.global_priv WHERE User=''; DROP DATABASE IF EXISTS test; FLUSH PRIVILEGES;" || true

say "SFTP for customers: chrooted to their account, file transfer only, password login only for this group"
if ! grep -q 'Match Group hostsftp' /etc/ssh/sshd_config; then
  cp /etc/ssh/sshd_config /etc/ssh/sshd_config.bak-hosting
  cat >> /etc/ssh/sshd_config <<'SSHD'

# Royalman hosting customers (scripts/linux/hosting-setup.sh): SFTP only, locked in their own folder.
Match Group hostsftp
  ChrootDirectory %h
  ForceCommand internal-sftp -u 027
  PasswordAuthentication yes
  AllowTcpForwarding no
  X11Forwarding no
  PermitTunnel no
  AllowAgentForwarding no
SSHD
fi
sshd -t
systemctl reload sshd

say "Job runner: the API (no root) asks, hostctl.mjs (root) does"
cat > /etc/systemd/system/royalman-hostctl.service <<UNIT
[Unit]
Description=Royalman hosting jobs (root's copy of scripts/linux/hostctl.mjs, see deploy.mjs)
[Service]
Type=oneshot
ExecStart=/usr/bin/node /opt/royalman/root/scripts/linux/hostctl.mjs
UNIT
cat > /etc/systemd/system/royalman-hostctl.path <<'UNIT'
[Unit]
Description=Run hosting jobs when the API queues one
[Path]
DirectoryNotEmpty=/var/lib/royalman/host-jobs/queue
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now royalman-hostctl.path

say "Done"
systemctl is-active nginx mariadb royalman-hostctl.path
