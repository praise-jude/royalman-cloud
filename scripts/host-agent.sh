#!/usr/bin/env bash
# Royalman host agent — runs every 15 s from systemd (royalman-agent.timer) as root on the host.
# Does what a container must never do: `wg set` peers, DB restores/swaps, reading sshd/ufw/fail2ban state.
# Talks only to the dashboard API on 127.0.0.1:8081 with INTERNAL_TOKEN. Requires: curl, jq, wireguard-tools.
set -euo pipefail
API=http://127.0.0.1:8081/api/internal
TOKEN=$(grep -E '^INTERNAL_TOKEN=' /srv/royalman/infra/env/dashboard.env | cut -d= -f2-)
source /srv/royalman/infra/.env
WG=${WG_IFACE:-wg0}
PG=royalman-core-postgres-1
STATE=/var/lib/royalman-agent; mkdir -p "$STATE"
call() { curl -fsS -m 20 -H "x-internal-token: $TOKEN" -H 'content-type: application/json' "$@"; }
done_task() { call -X POST "$API/tasks/$1" -d "$(jq -nc --argjson ok "$2" --arg r "$3" '{ok:$ok,result:$r}')" >/dev/null; }

valid_key() { [[ "$1" =~ ^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw480]=$ ]]; }
valid_ip() { [[ "$1" =~ ^10\.8\.0\.([2-9]|[1-9][0-9]|1[0-9][0-9]|2[0-4][0-9]|25[0-4])$ ]]; }
valid_db() { [[ "$1" =~ ^[a-z0-9_]{1,63}$ ]]; }

run_task() {
  local id=$1 kind=$2 payload=$3
  case "$kind" in
    wg.add_peer)
      local key ip; key=$(jq -r .publicKey <<<"$payload"); ip=$(jq -r .ip <<<"$payload")
      valid_key "$key" && valid_ip "$ip" || { done_task "$id" false "invalid key or ip"; return; }
      wg set "$WG" peer "$key" allowed-ips "$ip/32" && wg-quick save "$WG" && done_task "$id" true "peer $ip added" ;;
    wg.remove_peer)
      local key; key=$(jq -r .publicKey <<<"$payload")
      valid_key "$key" || { done_task "$id" false "invalid key"; return; }
      wg set "$WG" peer "$key" remove && wg-quick save "$WG" && done_task "$id" true "peer removed" ;;
    db.restore)
      # Into a NEW database only. Source: the newest local restic snapshot (falls back to B2).
      local db target engine work file; db=$(jq -r .db <<<"$payload"); target=$(jq -r .target <<<"$payload"); engine=$(jq -r .engine <<<"$payload")
      valid_db "$db" && valid_db "$target" && [[ "$target" == "${db}_restore_"* ]] || { done_task "$id" false "invalid names"; return; }
      [ "$engine" = postgres ] || { done_task "$id" false "MySQL restores are manual for now — see docs/RUNBOOK.md"; return; }
      export RESTIC_PASSWORD B2_ACCOUNT_ID B2_ACCOUNT_KEY
      work=$(mktemp -d)
      restic -r /backup/restic restore latest --target "$work" --include "/backup/dumps/*/pg_$db.dump" >/dev/null 2>&1 \
        || restic -r "$RESTIC_REPOSITORY" restore latest --target "$work" --include "/backup/dumps/*/pg_$db.dump" >/dev/null
      file=$(find "$work" -name "pg_$db.dump" | sort | tail -1)
      if [ -z "$file" ]; then rm -rf "$work"; done_task "$id" false "no dump of $db in latest snapshot"; return; fi
      if docker exec "$PG" psql -U "$POSTGRES_SUPERUSER" -Atc "select 1 from pg_database where datname='$target'" | grep -q 1; then
        rm -rf "$work"; done_task "$id" false "$target already exists"; return; fi
      docker exec "$PG" createdb -U "$POSTGRES_SUPERUSER" -O "$db" "$target" 2>/dev/null || docker exec "$PG" createdb -U "$POSTGRES_SUPERUSER" "$target"
      local out; out=$(docker exec -i "$PG" pg_restore -U "$POSTGRES_SUPERUSER" -d "$target" --no-owner --role="$db" < "$file" 2>&1) || true
      rm -rf "$work"
      local n; n=$(docker exec "$PG" psql -U "$POSTGRES_SUPERUSER" -d "$target" -Atc "select count(*) from information_schema.tables where table_schema='public'")
      [ "$n" -gt 0 ] && done_task "$id" true "restored into $target ($n tables). Verify, then use Swap." || done_task "$id" false "restore produced no tables: ${out:0:500}" ;;
    db.swap)
      local db from old; db=$(jq -r .db <<<"$payload"); from=$(jq -r .from <<<"$payload"); old="${db}_old_$(date +%m%d%H%M)"
      valid_db "$db" && valid_db "$from" && [[ "$from" == "${db}_restore_"* ]] || { done_task "$id" false "invalid names"; return; }
      docker exec "$PG" psql -U "$POSTGRES_SUPERUSER" -v ON_ERROR_STOP=1 -c \
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('$db','$from') AND pid <> pg_backend_pid();" \
        -c "ALTER DATABASE \"$db\" RENAME TO \"$old\";" -c "ALTER DATABASE \"$from\" RENAME TO \"$db\";" >/dev/null \
        && done_task "$id" true "$db now serves the restored copy; previous kept as $old (apps reconnect automatically)" \
        || done_task "$id" false "swap failed — nothing renamed or partially renamed; check manually" ;;
    *) done_task "$id" false "unknown task kind $kind" ;;
  esac
}

# ---- 1. queued tasks ----
call -X POST "$API/tasks/claim" -d '{}' | jq -c '.[]' | while read -r t; do
  run_task "$(jq -r .id <<<"$t")" "$(jq -r .kind <<<"$t")" "$(jq -c .payload <<<"$t")" || done_task "$(jq -r .id <<<"$t")" false "agent error"
done

# ---- 2. WireGuard stats (every run) ----
if command -v wg >/dev/null && ip link show "$WG" >/dev/null 2>&1; then
  wg show "$WG" dump | tail -n +2 | jq -Rsc 'split("\n") | map(select(length>0) | split("\t") | {publicKey:.[0], latestHandshake:(.[4]|tonumber), rx:(.[5]|tonumber), tx:(.[6]|tonumber)})' \
    | call -X POST "$API/wg-stats" -d @- >/dev/null || true
fi

# ---- 3. host hardening report (every 5 minutes) ----
if [ ! -f "$STATE/report" ] || [ $(( $(date +%s) - $(stat -c %Y "$STATE/report") )) -ge 300 ]; then
  touch "$STATE/report"
  sshd_val() { sshd -T 2>/dev/null | awk -v k="$1" '$1==k{print $2}'; }
  ufw_status=$(ufw status verbose 2>/dev/null || true)
  check() { jq -nc --arg t "$1" --arg d "$2" --argjson ok "$3" '{title:$t,detail:$d,ok:$ok}'; }
  b() { [ "$1" = 1 ] && echo true || echo false; }
  pw=$(sshd_val passwordauthentication); root=$(sshd_val permitrootlogin)
  ssh_vpn=$(grep -qE '22/tcp .*ALLOW IN +10\.8\.0\.0/24' <<<"$ufw_status" && ! grep -qE '^22/tcp .*ALLOW IN +Anywhere|OpenSSH .*ALLOW IN +Anywhere' <<<"$ufw_status" && echo 1 || echo 0)
  deny=$(grep -q 'Default: deny (incoming)' <<<"$ufw_status" && echo 1 || echo 0)
  f2b=$(systemctl is-active --quiet fail2ban && echo 1 || echo 0)
  uu=$(systemctl is-enabled --quiet unattended-upgrades 2>/dev/null && echo 1 || echo 0)
  root_ctrs=$(docker ps --filter label=royalman.app --format '{{.Names}}' | while read -r c; do u=$(docker inspect -f '{{.Config.User}}' "$c"); [ -z "$u" ] || [ "$u" = root ] || [ "$u" = 0 ] && echo "$c"; done | paste -sd, -)
  tcp_sock=$(ss -ltn | grep -qE ':2375 |:2376 ' && echo 1 || echo 0)
  checks=$(jq -sc . <<EOF
$(check "SSH keys only" "PasswordAuthentication ${pw:-?}" "$(b $([ "$pw" = no ] && echo 1 || echo 0))")
$(check "Root login disabled" "PermitRootLogin ${root:-?}" "$(b $([ "$root" = no ] && echo 1 || echo 0))")
$(check "SSH via WireGuard only" "ufw allow from 10.8.0.0/24 to any port 22" "$(b $ssh_vpn)")
$(check "Firewall default deny" "ufw default deny incoming" "$(b $deny)")
$(check "fail2ban active" "sshd jail" "$(b $f2b)")
$(check "Unattended security updates" "unattended-upgrades" "$(b $uu)")
$(check "Containers non-root" "${root_ctrs:-all app containers run as non-root}" "$(b $([ -z "$root_ctrs" ] && echo 1 || echo 0))")
$(check "Docker socket not exposed" "no tcp://2375 · socket only in docker-proxy" "$(b $([ "$tcp_sock" = 0 ] && echo 1 || echo 0))")
EOF
)
  # Listening sockets on non-loopback addresses = what the internet could reach (before UFW).
  ports=$(ss -H -ltnu | awk '$5 !~ /^(127\.|\[::1\]|10\.8\.0\.)/ {print $1" "$5}' | sed -E 's/.*[:.]([0-9]+)$/&/' | awk '{n=split($2,a,":"); print a[n]"/"$1}' | sort -u \
    | jq -Rsc 'split("\n")|map(select(length>0))|map({port:., what:(if test("^(80|443)/") then "Caddy" elif test("^51820/") then "WireGuard" elif test("^22/") then "SSH (UFW limits to VPN)" else "check this" end), state:(if test("^(80|443|51820)/") then "Public" elif test("^22/") then "VPN only" else "OPEN" end)})')
  bans=$(fail2ban-client status sshd 2>/dev/null | awk -F: '/Total failed/{gsub(/ /,"",$2); f=$2} /Banned IP list/{split($2,a," "); ip=a[1]} END{if (f>0) printf "{\"attempts\":%d,\"source\":\"%s\"}", f, (ip?ip:"various")}')
  jq -nc --argjson c "$checks" --argjson p "${ports:-[]}" --argjson b "${bans:-null}" '{checks:$c, ports:$p, fail2ban:{recentBans:$b}}' \
    | call -X POST "$API/host-report" -d @- >/dev/null || true
fi
