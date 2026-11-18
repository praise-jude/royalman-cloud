#!/usr/bin/env bash
# Sets up the Royalman domain shop on a fresh VPS (Ubuntu 22.04/24.04, or AlmaLinux/Rocky/RHEL 8–9) from a kit made
# by pack-server-kit.mjs.
#   sudo bash server-setup.sh royalman-server-kit.tgz             install + start the site locally (NOT public yet)
#   sudo bash server-setup.sh royalman-server-kit.tgz --go-live   ...and start the Cloudflare Tunnel (royalmancloud.com)
#   sudo bash server-setup.sh --go-live                           only start the tunnel (after a successful install)
# Re-running is safe: code and packages are refreshed; an existing database is kept unless --fresh-db is given
# (then it is renamed <db>_old_<time>, never dropped).
# Only start the tunnel when no other machine runs it: two connectors would split visitors between two databases.
set -euo pipefail

KIT=""; GO_LIVE=0; FRESH_DB=0
for a in "$@"; do
  case "$a" in
    --go-live) GO_LIVE=1 ;;
    --fresh-db) FRESH_DB=1 ;;
    -*) echo "unknown option $a" >&2; exit 1 ;;
    *) KIT="$a" ;;
  esac
done

APP=/srv/royalman/app
API=$APP/dashboard/api
STAMP=$(date +%Y%m%d-%H%M%S)
step() { echo; echo "==> $*"; }
as_app() { runuser -u royalman -- env HOME=/srv/royalman bash -c "$1"; }

[ "$(id -u)" = 0 ] || { echo "run as root (sudo bash $0 ...)" >&2; exit 1; }
. /etc/os-release
case "$ID" in
  ubuntu) OSF=deb ;;
  almalinux|rocky|rhel|centos) OSF=rpm; EL=${VERSION_ID%%.*} ;;
  *) echo "this script is for Ubuntu 22.04/24.04 or AlmaLinux/Rocky/RHEL 8–9 (found $PRETTY_NAME)" >&2; exit 1 ;;
esac
if [ "$OSF" = rpm ]; then
  PG_BIN=/usr/pgsql-16/bin; PG_SERVICE=postgresql-16; PG_DATA=/var/lib/pgsql/16/data
else
  PG_BIN=/usr/lib/postgresql/16/bin; PG_SERVICE=postgresql
fi
export PATH="$PG_BIN:$PATH"

go_live() {
  step "starting the Cloudflare Tunnel (royalmancloud.com -> this server)"
  [ -f /etc/cloudflared/royalman.yml ] || { echo "no /etc/cloudflared/royalman.yml — run the install with the kit first" >&2; exit 1; }
  curl -fsS -o /dev/null http://127.0.0.1:3100/ || { echo "the storefront isn't answering on 127.0.0.1:3100 — not going live" >&2; exit 1; }
  systemctl enable --now royalman-tunnel
  sleep 8
  systemctl is-active --quiet royalman-tunnel && echo "tunnel running. Check https://royalmancloud.com in a minute." || { journalctl -u royalman-tunnel -n 30 --no-pager; exit 1; }
}

if [ -z "$KIT" ]; then
  [ "$GO_LIVE" = 1 ] && { go_live; exit 0; }
  echo "usage: sudo bash $0 <royalman-server-kit.tgz> [--go-live] [--fresh-db]" >&2; exit 1
fi
[ -f "$KIT" ] || { echo "kit not found: $KIT" >&2; exit 1; }

step "system packages, firewall, automatic security updates"
if [ "$OSF" = deb ]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get install -y -q ca-certificates curl gnupg ufw fail2ban unattended-upgrades rsync git
  dpkg-reconfigure -f noninteractive unattended-upgrades
  ufw default deny incoming
  ufw default allow outgoing
  ufw allow OpenSSH   # the site needs no open ports: the tunnel connects outwards
  ufw --force enable
  F2B_BACKEND=auto
else
  dnf install -y -q epel-release
  dnf install -y -q ca-certificates curl rsync tar git firewalld fail2ban dnf-automatic
  # security updates only, applied automatically
  sed -i 's/^upgrade_type *=.*/upgrade_type = security/; s/^apply_updates *=.*/apply_updates = yes/' /etc/dnf/automatic.conf
  systemctl enable --now dnf-automatic.timer
  systemctl enable --now firewalld
  firewall-cmd -q --permanent --add-service=ssh   # the site needs no open ports: the tunnel connects outwards
  firewall-cmd -q --permanent --remove-service=cockpit 2>/dev/null || true
  firewall-cmd -q --reload
  F2B_BACKEND=systemd
fi
cat > /etc/fail2ban/jail.local <<EOF
[sshd]
enabled = true
backend = $F2B_BACKEND
maxretry = 5
findtime = 10m
bantime = 1h
EOF
systemctl enable --now fail2ban
systemctl restart fail2ban

step "swap (2 GB RAM is tight for building the websites)"
if [ "$(free -m | awk '/^Swap:/{print $2}')" -lt 1900 ]; then
  SWAPF=/swapfile-royalman
  [ -f $SWAPF ] || dd if=/dev/zero of=$SWAPF bs=1M count=2048 status=none
  chmod 600 $SWAPF
  swapon --show=NAME --noheadings | grep -qx $SWAPF || { mkswap $SWAPF > /dev/null && swapon $SWAPF; }
  grep -q "^$SWAPF" /etc/fstab || echo "$SWAPF none swap sw 0 0" >> /etc/fstab
fi
free -m | awk '/^(Mem|Swap):/{print "  " $1 " " $2 " MB"}'

step "Node.js 22"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  if [ "$OSF" = deb ]; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
    apt-get install -y -q nodejs
  else
    curl -fsSL https://rpm.nodesource.com/setup_22.x | bash -
    dnf install -y -q nodejs
  fi
fi
node --version

step "PostgreSQL 16"
if ! [ -x "$PG_BIN/postgres" ]; then
  if [ "$OSF" = deb ]; then
    install -d /usr/share/postgresql-common/pgdg
    curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc
    echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $VERSION_CODENAME-pgdg main" > /etc/apt/sources.list.d/pgdg.list
    apt-get update -q
    apt-get install -y -q postgresql-16
  else
    dnf install -y -q "https://download.postgresql.org/pub/repos/yum/reporpms/EL-$EL-x86_64/pgdg-redhat-repo-latest.noarch.rpm"
    dnf -qy module disable postgresql
    dnf install -y -q postgresql16-server
  fi
fi
if [ "$OSF" = rpm ] && [ ! -f "$PG_DATA/PG_VERSION" ]; then
  PGSETUP_INITDB_OPTIONS="--auth-local=peer --auth-host=scram-sha-256" "$PG_BIN/postgresql-16-setup" initdb
fi
# Some VPS images map "localhost" only to ::1; the API and the storefront use 127.0.0.1, so make both explicit.
grep -qE '^127\.0\.0\.1\s.*\blocalhost\b' /etc/hosts || sed -i '1i 127.0.0.1   localhost localhost.localdomain' /etc/hosts
PG_CONF=$([ "$OSF" = rpm ] && echo "$PG_DATA/postgresql.conf" || echo /etc/postgresql/16/main/postgresql.conf)
grep -q "^listen_addresses = '127.0.0.1,::1'" "$PG_CONF" || echo "listen_addresses = '127.0.0.1,::1'" >> "$PG_CONF"
systemctl enable "$PG_SERVICE"
systemctl restart "$PG_SERVICE"

step "cloudflared"
if ! command -v cloudflared >/dev/null; then
  if [ "$OSF" = deb ]; then
    install -d -m 0755 /usr/share/keyrings
    curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
    echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" > /etc/apt/sources.list.d/cloudflared.list
    apt-get update -q
    apt-get install -y -q cloudflared
  else
    curl -fsSL https://pkg.cloudflare.com/cloudflared.repo -o /etc/yum.repos.d/cloudflared.repo
    dnf install -y -q cloudflared
  fi
fi
CLOUDFLARED=$(command -v cloudflared)
cloudflared --version

step "unpacking the kit"
id royalman >/dev/null 2>&1 || useradd --system --home-dir /srv/royalman --create-home --shell /usr/sbin/nologin royalman
KITDIR=$(mktemp -d)
trap 'rm -rf "$KITDIR"' EXIT
tar -xzf "$KIT" -C "$KITDIR"
cat "$KITDIR/manifest.json"; echo
mkdir -p "$APP"
# code is replaced; runtime data (.data-live, .logs, node_modules, builds) is kept between runs
rsync -a "$KITDIR/code/" "$APP/"
install -d -m 700 "$API/.secrets"
install -m 600 "$KITDIR/secrets/.env.production" "$API/.env.production"
install -m 600 "$KITDIR/secrets/age.key" "$API/.secrets/age.key"
chown -R royalman:royalman /srv/royalman
install -d -m 755 /etc/cloudflared
install -m 600 "$KITDIR"/cloudflared/*.json /etc/cloudflared/
install -m 644 "$KITDIR/cloudflared/royalman.yml" /etc/cloudflared/royalman.yml

step "database"
# Role, password and database name come from DATABASE_URL; the password only ever travels inside SQL on stdin.
cat > "$KITDIR/db.mjs" <<'EOF'
// Prints "<db> <role>" or, with "sql", the statements that create the role with its password (fed to psql on stdin).
const env = (await import("node:fs")).readFileSync(process.argv[2], "utf8");
const u = new URL(/^DATABASE_URL=(.*)$/m.exec(env)[1]);
const db = u.pathname.slice(1), role = decodeURIComponent(u.username), pw = decodeURIComponent(u.password);
const lit = (s) => `'${s.replace(/'/g, "''")}'`, ident = (s) => `"${s.replace(/"/g, '""')}"`;
if (process.argv[3] !== "sql") console.log(db, role);
else console.log(`DO $$BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = ${lit(role)}) THEN CREATE ROLE ${ident(role)} LOGIN; END IF; END$$;
ALTER ROLE ${ident(role)} LOGIN PASSWORD ${lit(pw)};`);
EOF
read -r DB_NAME DB_ROLE < <(node "$KITDIR/db.mjs" "$API/.env.production")
pg() { local cmd=$1; shift; runuser -u postgres -- "$PG_BIN/$cmd" "$@"; }
node "$KITDIR/db.mjs" "$API/.env.production" sql | pg psql -q -v ON_ERROR_STOP=1
db_exists=$(pg psql -Atc "SELECT 1 FROM pg_database WHERE datname = '$DB_NAME'")
if [ "$db_exists" = 1 ] && [ "$FRESH_DB" = 1 ]; then
  systemctl stop royalman-api 2>/dev/null || true
  pg psql -q -v ON_ERROR_STOP=1 -c "ALTER DATABASE \"$DB_NAME\" RENAME TO \"${DB_NAME}_old_$STAMP\""
  echo "kept the previous database as ${DB_NAME}_old_$STAMP"
  db_exists=""
fi
if [ "$db_exists" = 1 ]; then
  echo "database $DB_NAME already exists — kept as is (use --fresh-db to replace it from the kit)"
else
  pg psql -q -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$DB_NAME\" OWNER \"$DB_ROLE\""
  install -m 644 "$KITDIR/royalman.dump" /tmp/royalman-$STAMP.dump
  pg pg_restore -d "$DB_NAME" --no-owner --role="$DB_ROLE" /tmp/royalman-$STAMP.dump
  rm -f /tmp/royalman-$STAMP.dump
  echo "restored: $(pg psql -Atc "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'" "$DB_NAME") tables"
fi

step "installing packages and building the websites (slow on a small server)"
as_app "cd '$API' && npm ci --omit=dev --no-audit --no-fund"
for web in "$APP/portal/web" "$APP/dashboard/web"; do
  as_app "cd '$web' && rm -f .next-slot && npm ci --no-audit --no-fund && NODE_ENV=production npm run build"
done

step "services"
unit() { # name, description, workdir, exec, [after]
  cat > "/etc/systemd/system/$1.service" <<EOF
[Unit]
Description=$2
After=network-online.target ${5:-}
Wants=network-online.target

[Service]
User=royalman
WorkingDirectory=$3
Environment=NODE_ENV=production
ExecStart=$4
Restart=always
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full

[Install]
WantedBy=multi-user.target
EOF
}
NODE=$(command -v node)

step "root's own copy of the scripts root runs (never run from the app folder, which royalman can change)"
# deploy.mjs refreshes it from each fresh GitHub clone; this is the first copy, from the checkout being set up.
ROOT_CODE=/opt/royalman/root
install -d -m 755 -o root -g root /opt/royalman
rm -rf "$ROOT_CODE" && install -d -m 755 "$ROOT_CODE/scripts" "$ROOT_CODE/dashboard/api/src/lib"
cp -r "$APP/scripts/linux" "$ROOT_CODE/scripts/linux"
cp "$APP/dashboard/api/src/lib/hosting-config.js" "$ROOT_CODE/dashboard/api/src/lib/"
chown -R root:root "$ROOT_CODE" && chmod -R go-w "$ROOT_CODE"
# Which repository and branch root deploys: root's file, so the app's .env.production can't redirect it.
install -d -m 755 /etc/royalman
[ -f /etc/royalman/deploy.env ] || grep -E '^DEPLOY_(REPO|BRANCH)=' "$API/.env.production" > /etc/royalman/deploy.env || true
chmod 644 /etc/royalman/deploy.env

unit royalman-api "Royalman API (admin :8080 + customer :8090)" "$API" "$NODE --env-file=.env.production src/index.js" "$PG_SERVICE.service"
unit royalman-storefront "Royalman storefront (:3100)" "$APP/portal/web" "$NODE node_modules/next/dist/bin/next start -p 3100 -H 127.0.0.1" royalman-api.service
unit royalman-dashboard "Royalman admin dashboard (:3000, reach it over an SSH tunnel)" "$APP/dashboard/web" "$NODE node_modules/next/dist/bin/next start -p 3000 -H 127.0.0.1" royalman-api.service
cat > /etc/systemd/system/royalman-tunnel.service <<EOF
[Unit]
Description=Royalman Cloudflare Tunnel (royalmancloud.com -> 127.0.0.1:3100)
After=network-online.target royalman-storefront.service
Wants=network-online.target

[Service]
ExecStart=$CLOUDFLARED --no-autoupdate tunnel --config /etc/cloudflared/royalman.yml run
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
# Hosted apps (APP_RUNTIME=native) run in their own process groups; restarting the API must not stop them.
mkdir -p /etc/systemd/system/royalman-api.service.d
printf '[Service]\nKillMode=process\n' > /etc/systemd/system/royalman-api.service.d/apps.conf
systemctl daemon-reload
systemctl enable royalman-api royalman-storefront royalman-dashboard
systemctl restart royalman-api royalman-storefront royalman-dashboard

step "daily database backup (kept 14 days in /var/backups/royalman, encrypted copy sent off-server)"
cat > /etc/cron.daily/royalman-db-backup <<EOF
#!/bin/sh
set -e
install -d -m 700 -o postgres /var/backups/royalman
# the shop's database and every hosted app's database (app_*), one file each
for db in \$(runuser -u postgres -- $PG_BIN/psql -Atc "SELECT datname FROM pg_database WHERE datname = '$DB_NAME' OR datname LIKE 'app\\\\_%'"); do
  runuser -u postgres -- $PG_BIN/pg_dump -Fc -f /var/backups/royalman/\$db-\$(date +%F).dump \$db
done
find /var/backups/royalman -name '*.dump' -mtime +14 -delete
# off-server copy (needs BACKUP_AGE_RECIPIENT + Telegram in the API's .env.production)
$(command -v node) /opt/royalman/root/scripts/linux/backup-offsite.mjs || true
EOF
chmod 755 /etc/cron.daily/royalman-db-backup

step "maintenance checks (every 10 minutes, reported in the admin dashboard)"
cat > /etc/systemd/system/royalman-maintenance.service <<EOF
[Unit]
Description=Royalman maintenance check (scripts/linux/maintenance.mjs)
After=royalman-api.service

[Service]
Type=oneshot
ExecStart=$NODE $ROOT_CODE/scripts/linux/maintenance.mjs
TimeoutStartSec=300
EOF
cat > /etc/systemd/system/royalman-maintenance.timer <<'EOF'
[Unit]
Description=Run the Royalman maintenance check every 2 minutes (a full check every 10, or when requested)

[Timer]
OnBootSec=3min
OnUnitActiveSec=2min

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now royalman-maintenance.timer

step "weekly backup restore test (Sundays) and server clock on Lagos time"
timedatectl set-timezone Africa/Lagos 2>/dev/null || true
cat > /etc/systemd/system/royalman-backup-verify.service <<EOF
[Unit]
Description=Restore the newest backup into a scratch database and check it (scripts/linux/backup-verify.mjs)
After=$PG_SERVICE.service

[Service]
Type=oneshot
ExecStart=$NODE $ROOT_CODE/scripts/linux/backup-verify.mjs
TimeoutStartSec=3600
EOF
cat > /etc/systemd/system/royalman-backup-verify.timer <<'EOF'
[Unit]
Description=Weekly backup restore test (Sunday 04:30, after the nightly backup)

[Timer]
OnCalendar=Sun 04:30
Persistent=true

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now royalman-backup-verify.timer

step "push-to-deploy (new commits on DEPLOY_BRANCH, default main, go live by themselves)"
cat > /etc/systemd/system/royalman-deploy.service <<EOF
[Unit]
Description=Deploy new Royalman Cloud commits from GitHub (scripts/linux/deploy.mjs)
After=royalman-api.service

[Service]
Type=oneshot
ExecStart=$NODE $ROOT_CODE/scripts/linux/deploy.mjs
TimeoutStartSec=3600
EOF
cat > /etc/systemd/system/royalman-deploy.timer <<'EOF'
[Unit]
Description=Check GitHub for new Royalman Cloud commits every 5 minutes

[Timer]
OnCalendar=*:0/5
RandomizedDelaySec=30

[Install]
WantedBy=timers.target
EOF
# "Deploy now" in the admin dashboard drops a request file here; this starts the deploy at once.
install -d -m 755 -o royalman -g royalman /var/lib/royalman/deploys
cat > /etc/systemd/system/royalman-deploy.path <<'EOF'
[Unit]
Description=Start a Royalman Cloud deploy when the admin dashboard asks for one

[Path]
PathExists=/var/lib/royalman/deploys/request
Unit=royalman-deploy.service

[Install]
WantedBy=paths.target
EOF
systemctl daemon-reload
[ -f /root/.ssh/royalman_deploy ] || ssh-keygen -q -t ed25519 -N "" -C "royalman-vps-deploy (read-only)" -f /root/.ssh/royalman_deploy
if GIT_SSH_COMMAND="ssh -i /root/.ssh/royalman_deploy -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new" git ls-remote git@github.com:praise-jude/royalman-cloud.git >/dev/null 2>&1; then
  systemctl enable --now royalman-deploy.timer royalman-deploy.path
else
  echo "  push-to-deploy is off until this read-only key is added to the repo (GitHub → Settings → Deploy keys):"
  echo "  $(cat /root/.ssh/royalman_deploy.pub)"
  echo "  then: systemctl enable --now royalman-deploy.timer"
fi

step "health check"
ok=1
for i in $(seq 1 30); do curl -fsS -o /dev/null http://127.0.0.1:8090/api/health && break; sleep 2; done
for check in "customer API|http://127.0.0.1:8090/api/health" "storefront|http://127.0.0.1:3100/" "admin dashboard|http://127.0.0.1:3000/"; do
  name=${check%%|*}; url=${check#*|}
  for i in $(seq 1 30); do curl -fsS -o /dev/null "$url" && break; sleep 2; done
  if curl -fsS -o /dev/null "$url"; then echo "  ok    $name"; else echo "  FAIL  $name ($url)"; ok=0; fi
done
if [ "$ok" != 1 ]; then
  echo; echo "Something isn't answering. Logs: journalctl -u royalman-api -u royalman-storefront -u royalman-dashboard -n 80"
  exit 1
fi

if [ "$GO_LIVE" = 1 ]; then go_live; else
  echo
  echo "Installed and running on this server only (not public yet)."
  echo "When NO other machine runs Royalman Cloud, make it public with:  sudo bash $0 --go-live"
fi
