#!/usr/bin/env bash
# Managed PostgreSQL for customers (docs: portal /developers/postgres). A SEPARATE PostgreSQL 16 instance, apart from
# the platform's own database (port 5432, local only, untouched):
#   - data in /var/lib/pgsql/16/customers, service postgresql-customers, port 5433 open to the internet
#   - encrypted connections only (TLS; plain connections are refused), scram-sha-256 passwords
#   - a "provisioner" login with CREATEDB + CREATEROLE only, used by the API to create customer databases
#   - nightly dump of every customer database to /var/backups/royalman-customers (7 days kept)
# Safe to run again: existing data, the certificate and the provisioner password are kept.
#   sudo bash scripts/linux/pg-customers-setup.sh
set -euo pipefail
PGBIN=/usr/pgsql-16/bin
DATA=/var/lib/pgsql/16/customers
PORT=5433
HOSTNAME_DB=${HOSTNAME_DB:-db.royalmancloud.com}
ENVFILE=/srv/royalman/app/dashboard/api/.env.production
say() { printf '\n▶ %s\n' "$*"; }

say "Cluster in $DATA"
if [ ! -s "$DATA/PG_VERSION" ]; then
  install -d -o postgres -g postgres -m 700 "$DATA"
  runuser -u postgres -- "$PGBIN/initdb" -D "$DATA" --auth-local=peer --auth-host=scram-sha-256 --data-checksums --encoding=UTF8 --locale=C.UTF-8 >/dev/null
fi

say "TLS certificate (self-signed, 10 years; clients connect with sslmode=require)"
if [ ! -s "$DATA/server.crt" ]; then
  openssl req -new -x509 -days 3650 -nodes -newkey rsa:2048 -subj "/CN=$HOSTNAME_DB" -addext "subjectAltName=DNS:$HOSTNAME_DB" \
    -keyout "$DATA/server.key" -out "$DATA/server.crt" 2>/dev/null
  chown postgres:postgres "$DATA/server.key" "$DATA/server.crt"; chmod 600 "$DATA/server.key"
fi

say "Settings"
cat > "$DATA/conf.d.royalman.conf" <<CONF
# Royalman customer databases (written by pg-customers-setup.sh)
listen_addresses = '*'
port = $PORT
max_connections = 200
superuser_reserved_connections = 3
shared_buffers = 128MB
work_mem = 4MB
maintenance_work_mem = 64MB
password_encryption = scram-sha-256
ssl = on
ssl_cert_file = 'server.crt'
ssl_key_file = 'server.key'
ssl_min_protocol_version = 'TLSv1.2'
log_connections = off
log_line_prefix = '%m [%p] %h %u@%d '  # %h: the client address, so fail2ban can block password guessing
idle_in_transaction_session_timeout = '10min'
statement_timeout = '5min'
authentication_timeout = '20s'
CONF
grep -q "^include_if_exists = 'conf.d.royalman.conf'" "$DATA/postgresql.conf" || echo "include_if_exists = 'conf.d.royalman.conf'" >> "$DATA/postgresql.conf"
cat > "$DATA/pg_hba.conf" <<'HBA'
# Royalman customer databases: local admin by peer; from anywhere only over TLS with a password.
local   all   postgres                 peer
local   all   all                      reject
hostssl all   all   0.0.0.0/0          scram-sha-256
hostssl all   all   ::/0               scram-sha-256
host    all   all   0.0.0.0/0          reject
host    all   all   ::/0               reject
HBA
chown postgres:postgres "$DATA/conf.d.royalman.conf" "$DATA/pg_hba.conf"

say "Service postgresql-customers"
cat > /etc/systemd/system/postgresql-customers.service <<UNIT
[Unit]
Description=PostgreSQL 16 — Royalman customer databases (port $PORT)
After=network-online.target
Wants=network-online.target
[Service]
Type=notify
User=postgres
Group=postgres
Environment=PGDATA=$DATA
OOMScoreAdjust=-900
ExecStart=$PGBIN/postgres -D \${PGDATA}
ExecReload=/bin/kill -HUP \$MAINPID
KillMode=mixed
KillSignal=SIGINT
TimeoutSec=120
Restart=on-failure
MemoryMax=900M
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now postgresql-customers
systemctl reload postgresql-customers || true
for i in $(seq 1 20); do runuser -u postgres -- "$PGBIN/pg_isready" -q -p $PORT -h /run/postgresql && break; sleep 1; done

say "Provisioner login (CREATEDB + CREATEROLE only)"
if ! grep -q '^CUSTOMER_PG_PROVISIONER_URL=' "$ENVFILE"; then
  PW=$(openssl rand -base64 36 | tr -dc 'A-Za-z0-9' | head -c 40)
  runuser -u postgres -- "$PGBIN/psql" -p $PORT -h /run/postgresql -v ON_ERROR_STOP=1 -q <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'provisioner') THEN CREATE ROLE provisioner LOGIN CREATEDB CREATEROLE PASSWORD '$PW';
  ELSE ALTER ROLE provisioner LOGIN CREATEDB CREATEROLE PASSWORD '$PW'; END IF;
END \$\$;
REVOKE ALL ON DATABASE postgres FROM PUBLIC;
GRANT CONNECT ON DATABASE postgres TO provisioner;
SQL
fi
# Read database sizes (pg_database_size needs this once customers' databases refuse CONNECT to others).
runuser -u postgres -- "$PGBIN/psql" -p $PORT -h /run/postgresql -q -c "GRANT pg_read_all_stats TO provisioner" >/dev/null
if ! grep -q '^CUSTOMER_PG_PUBLIC_HOST=' "$ENVFILE"; then
  printf '\n# Managed PostgreSQL for customers (scripts/linux/pg-customers-setup.sh)\nCUSTOMER_PG_PROVISIONER_URL=postgres://provisioner:%s@127.0.0.1:%s/postgres?sslmode=require\nCUSTOMER_PG_PUBLIC_HOST=%s\nCUSTOMER_PG_PUBLIC_PORT=%s\n' "$PW" "$PORT" "$HOSTNAME_DB" "$PORT" >> "$ENVFILE"
fi
# Nobody but the provisioner may connect to the maintenance databases.
runuser -u postgres -- "$PGBIN/psql" -p $PORT -h /run/postgresql -q -c "REVOKE CONNECT ON DATABASE template1 FROM PUBLIC" >/dev/null || true

say "Firewall: port $PORT"
if command -v firewall-cmd >/dev/null && firewall-cmd --state >/dev/null 2>&1; then
  firewall-cmd -q --permanent --add-port=$PORT/tcp && firewall-cmd -q --reload
fi

say "Fail2ban: block addresses that keep guessing database passwords (10 failures in 10 minutes → 1 hour)"
if command -v fail2ban-client >/dev/null; then
  cat > /etc/fail2ban/filter.d/royalman-postgres.conf <<'F2B'
[Definition]
failregex = ^\S+ \S+ \S+ \[\d+\] <HOST> \S*@\S* FATAL:  password authentication failed
            ^\S+ \S+ \S+ \[\d+\] <HOST> \S*@\S* FATAL:  no pg_hba.conf entry
            ^\S+ \S+ \S+ \[\d+\] <HOST> \S*@\S* FATAL:  pg_hba.conf rejects connection
ignoreregex =
F2B
  cat > /etc/fail2ban/jail.d/royalman-postgres.local <<F2B
[royalman-postgres]
enabled  = true
port     = $PORT
filter   = royalman-postgres
logpath  = $DATA/log/*.log
maxretry = 10
findtime = 600
bantime  = 3600
F2B
  systemctl reload fail2ban || systemctl restart fail2ban
fi

say "Nightly backups of customer databases"
cat > /etc/cron.daily/royalman-customer-db-backup <<CRON
#!/bin/sh
# Every customer database, one file each, 7 days kept (written by pg-customers-setup.sh).
set -e
install -d -m 700 -o postgres /var/backups/royalman-customers
for db in \$(runuser -u postgres -- $PGBIN/psql -p $PORT -h /run/postgresql -Atc "SELECT datname FROM pg_database WHERE datname LIKE 'c\\\\_%'"); do
  runuser -u postgres -- $PGBIN/pg_dump -p $PORT -h /run/postgresql -Fc -f /var/backups/royalman-customers/\$db-\$(date +%F).dump \$db
done
find /var/backups/royalman-customers -name '*.dump' -mtime +7 -delete
CRON
chmod 755 /etc/cron.daily/royalman-customer-db-backup

say "Done. Restart the API so it reads CUSTOMER_PG_PROVISIONER_URL: systemctl restart royalman-api"
