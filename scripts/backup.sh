#!/usr/bin/env bash
# Nightly backup: per-database dumps (Postgres + MySQL) + MinIO + config → restic (local and B2).
# Cron (installed by 03-platform.sh): 0 2 * * * /srv/royalman/scripts/backup.sh >> /var/log/royalman-backup.log 2>&1
# Reports each run to the dashboard (Backups screen) and to Prometheus (BackupFailed / BackupMissing alerts).
set -euo pipefail
source /srv/royalman/infra/.env
export RESTIC_PASSWORD B2_ACCOUNT_ID B2_ACCOUNT_KEY
AGENT_TOKEN=$(grep -E '^INTERNAL_TOKEN=' /srv/royalman/infra/env/dashboard.env | cut -d= -f2- || true)
TEXTFILE=/var/lib/node_exporter/royalman_backup.prom
DUMP=/backup/dumps/$(date +%F); mkdir -p "$DUMP"; chmod 700 /backup/dumps
STARTED=$(date +%s)
RUNS='[]'

report() {  # what dest size status ok
  RUNS=$(jq -c --arg w "$1" --arg d "$2" --arg s "$3" --arg st "$4" --argjson ok "$5" '. + [{what:$w,dest:$d,size:$s,status:$st,ok:$ok}]' <<<"$RUNS")
}
finish() {
  local rc=$?
  [ -n "${NC:-}" ] && docker exec -u www-data "$NC" php occ maintenance:mode --off >/dev/null 2>&1 || true
  mkdir -p "$(dirname "$TEXTFILE")"
  {
    echo "royalman_backup_success $([ $rc -eq 0 ] && echo 1 || echo 0)"
    echo "royalman_backup_duration_seconds $(( $(date +%s) - STARTED ))"
    [ $rc -eq 0 ] && echo "royalman_backup_last_success_timestamp $(date +%s)" || grep last_success "$TEXTFILE.prev" 2>/dev/null || true
  } > "$TEXTFILE.tmp" && cp -f "$TEXTFILE.tmp" "$TEXTFILE.prev" && mv -f "$TEXTFILE.tmp" "$TEXTFILE"
  [ $rc -ne 0 ] && report "Nightly backup" "local + B2" "" "FAILED (exit $rc)" false
  if [ -n "$AGENT_TOKEN" ]; then
    curl -fsS -m 10 -X POST http://127.0.0.1:8081/api/internal/backup-runs -H "x-internal-token: $AGENT_TOKEN" -H 'content-type: application/json' -d "$RUNS" >/dev/null || echo "warn: could not report to dashboard"
  fi
  echo "backup $([ $rc -eq 0 ] && echo ok || echo FAILED) $(date -Is)"
}
trap finish EXIT

# ---- PostgreSQL: one custom-format dump per database ----
PG=royalman-core-postgres-1
for db in $(docker exec "$PG" psql -U "$POSTGRES_SUPERUSER" -Atc \
  "select datname from pg_database where not datistemplate and datname <> 'postgres'"); do
  docker exec "$PG" pg_dump -U "$POSTGRES_SUPERUSER" -Fc "$db" > "$DUMP/pg_$db.dump"
done
docker exec "$PG" pg_dumpall -U "$POSTGRES_SUPERUSER" --globals-only > "$DUMP/pg_globals.sql"

# ---- MySQL: every container labelled royalman.backup=mysqldump (Software stack MySQL projects) ----
for c in $(docker ps --filter label=royalman.backup=mysqldump --format '{{.Names}}'); do
  docker exec "$c" sh -c 'exec mysqldump --single-transaction --routines --triggers --all-databases -uroot -p"$MYSQL_ROOT_PASSWORD"' \
    | gzip > "$DUMP/mysql_$c.sql.gz"
done

# ---- Nextcloud: maintenance mode keeps files and DB consistent during the copy ----
NC=$(docker ps --filter label=com.docker.compose.service=nextcloud --format '{{.Names}}' | head -1)
[ -n "$NC" ] && docker exec -u www-data "$NC" php occ maintenance:mode --on >/dev/null
DUMP_SIZE=$(du -sh "$DUMP" | cut -f1)

PATHS=("$DUMP" /srv/royalman/infra /srv/royalman/env
  /var/lib/docker/volumes/royalman-core_minio_data/_data
  /var/lib/docker/volumes/royalman-core_caddy_data/_data)
for v in nextcloud_nextcloud_data jellyfin_jellyfin_config; do
  [ -d "/var/lib/docker/volumes/$v/_data" ] && PATHS+=("/var/lib/docker/volumes/$v/_data")
done

for repo in /backup/restic "$RESTIC_REPOSITORY"; do
  restic -r "$repo" snapshots >/dev/null 2>&1 || restic -r "$repo" init
  restic -r "$repo" backup "${PATHS[@]}" --tag nightly --exclude-caches
  restic -r "$repo" forget --keep-daily 7 --keep-weekly 4 --keep-monthly 12 --prune
  restic -r "$repo" check --read-data-subset=5%
done
[ -n "$NC" ] && docker exec -u www-data "$NC" php occ maintenance:mode --off >/dev/null

report "All databases" "local + B2" "$DUMP_SIZE" "Verified" true
report "Uploads + config" "local + B2" "$(du -sh /var/lib/docker/volumes/royalman-core_minio_data/_data 2>/dev/null | cut -f1)" "Verified" true

find /backup/dumps -maxdepth 1 -type d -mtime +3 -exec rm -rf {} +
