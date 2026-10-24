#!/usr/bin/env bash
# Monthly automated restore test (acceptance: "restore test from B2 to a fresh container succeeds and app connects").
# Restores the newest Postgres dump for $DB from the OFF-SITE repo into a throwaway container, checks it has tables,
# then reports the result to the dashboard (Backups → Last restore test). Never touches live databases.
# Cron: 30 3 1 * * /srv/royalman/scripts/restore-test.sh >> /var/log/royalman-backup.log 2>&1
set -euo pipefail
source /srv/royalman/infra/.env
export RESTIC_PASSWORD B2_ACCOUNT_ID B2_ACCOUNT_KEY
DB=${1:-dashboard}
AGENT_TOKEN=$(grep -E '^INTERNAL_TOKEN=' /srv/royalman/infra/env/dashboard.env | cut -d= -f2-)
WORK=$(mktemp -d); NAME=restore-test-$$
cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT
send() { curl -fsS -m 10 -X POST http://127.0.0.1:8081/api/internal/restore-test -H "x-internal-token: $AGENT_TOKEN" -H 'content-type: application/json' -d "$(jq -nc --argjson ok "$1" --arg d "$2" '{ok:$ok,detail:$d}')" >/dev/null || true; }

restic -r "$RESTIC_REPOSITORY" restore latest --target "$WORK" --include "/backup/dumps/*/pg_$DB.dump"
FILE=$(find "$WORK" -name "pg_$DB.dump" | sort | tail -1)
[ -n "$FILE" ] || { send false "no dump for $DB in latest B2 snapshot"; exit 1; }

docker run -d --name "$NAME" --network none -e POSTGRES_PASSWORD=scratch postgres:16-alpine >/dev/null
for _ in $(seq 30); do docker exec "$NAME" pg_isready -U postgres >/dev/null 2>&1 && break; sleep 2; done
docker exec "$NAME" createdb -U postgres scratch
docker exec -i "$NAME" pg_restore -U postgres -d scratch --no-owner --no-privileges < "$FILE"
TABLES=$(docker exec "$NAME" psql -U postgres -d scratch -Atc "select count(*) from information_schema.tables where table_schema='public'")
if [ "$TABLES" -gt 0 ]; then send true "restored $DB from B2 into scratch container: $TABLES tables"; echo "restore test ok ($TABLES tables)";
else send false "restored $DB but found no tables"; exit 1; fi
