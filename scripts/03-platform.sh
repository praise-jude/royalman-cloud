#!/usr/bin/env bash
# Phase 3–5: lay out /srv/royalman, generate secrets that don't exist yet, start the core stack,
# install backup cron + host agent timer. Never overwrites an existing .env or secret.
# Run from the repo checkout: sudo ./scripts/03-platform.sh
set -euo pipefail
REPO=$(cd "$(dirname "$0")/.." && pwd)
ROOT=/srv/royalman
rnd() { openssl rand -base64 36 | tr -d '/+=' | cut -c1-40; }

sudo apt-get install -y jq restic openssl age
sudo install -d -m 755 "$ROOT" /backup /var/lib/node_exporter
sudo rsync -a --exclude node_modules --exclude .next --exclude .data "$REPO/" "$ROOT/"
cd "$ROOT/infra"
sudo install -d -m 700 env secrets
sudo install -d -m 700 -o 1000 -g 1000 env/apps

if [ ! -f .env ]; then
  sudo cp .env.example .env
  for k in POSTGRES_SUPERPASS REDIS_PASSWORD MINIO_ROOT_PASSWORD GRAFANA_ADMIN_PASSWORD DASHBOARD_DB_PASSWORD RESTIC_PASSWORD; do
    sudo sed -i "s|^$k=.*|$k=$(rnd)|" .env
  done
  sudo chmod 600 .env
  echo ">> Created infra/.env with random passwords. Fill ACME_EMAIL, APP_DOMAIN, B2_* now. Store RESTIC_PASSWORD offline too."
fi
if [ ! -f env/dashboard.env ]; then
  sudo cp "$ROOT/dashboard/api/.env.example" env/dashboard.env
  sudo sed -i "s|^INTERNAL_TOKEN=.*|INTERNAL_TOKEN=$(rnd)|; s|^DATABASE_URL=.*|# DATABASE_URL is set by docker-compose.yml|" env/dashboard.env
  sudo chmod 600 env/dashboard.env
  echo ">> Created infra/env/dashboard.env — set ALLOWED_ORIGINS/DASHBOARD_URL, SERVER_IPV4/6, WG_*."
fi
if [ ! -f secrets/dashboard-age.key ]; then
  sudo sh -c 'age-keygen -o secrets/dashboard-age.key 2>/dev/null'
  sudo chown 1000:1000 secrets/dashboard-age.key && sudo chmod 400 secrets/dashboard-age.key
  echo ">> Generated secrets/dashboard-age.key. BACK IT UP OFFLINE — without it stored secrets can't be decrypted."
fi
[ -f secrets/github-app.pem ] || { sudo touch secrets/github-app.pem; sudo chown 1000:1000 secrets/github-app.pem; sudo chmod 400 secrets/github-app.pem; }
for f in smtp_pass telegram_bot_token; do [ -f "secrets/$f" ] || { sudo touch "secrets/$f"; sudo chmod 600 "secrets/$f"; }; done

sudo docker compose --env-file .env up -d --build
sudo docker compose ps

# Backups 02:00 WAT nightly, restore test 03:30 on the 1st.
sudo tee /etc/cron.d/royalman >/dev/null <<EOF
TZ=Africa/Lagos
0 2 * * * root $ROOT/scripts/backup.sh >> /var/log/royalman-backup.log 2>&1
30 3 1 * * root $ROOT/scripts/restore-test.sh >> /var/log/royalman-backup.log 2>&1
EOF
sudo cp "$ROOT/infra/systemd/royalman-agent."{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now royalman-agent.timer

echo
echo "Next: create the first admin (prints a one-time password):"
echo "  cd $ROOT/infra && sudo docker compose exec dashboard-api node src/cli/create-admin.js you@example.com \"Your Name\""
echo "Then connect over WireGuard and open https://cloud.<APP_DOMAIN> (TOTP enrolment is forced at first sign-in)."
