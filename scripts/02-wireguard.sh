#!/usr/bin/env bash
# Phase 1b: team WireGuard server on the host (10.8.0.0/24, UDP 51820). Idempotent; backs up existing config.
# After this, add your first device from a shell (the dashboard isn't reachable until you're on the VPN):
#   sudo ./02-wireguard.sh add-first-peer "<device public key>"      → device gets 10.8.0.2
# Then confirm SSH over 10.8.0.1 works, and re-run 01-harden.sh with VPN_READY=1 to close public SSH.
set -euo pipefail
WG=/etc/wireguard/wg0.conf
STAMP=$(date +%Y%m%d-%H%M%S)
PUB_IF=$(ip route show default | awk '{print $5; exit}')

if [ "${1:-}" = add-first-peer ]; then
  [[ "${2:-}" =~ ^[A-Za-z0-9+/]{43}=$ ]] || { echo "usage: $0 add-first-peer <public-key>"; exit 1; }
  sudo wg set wg0 peer "$2" allowed-ips 10.8.0.2/32 && sudo wg-quick save wg0
  echo "Added. Device config: Address 10.8.0.2/32 · DNS 10.8.0.1 · Peer $(sudo cat /etc/wireguard/server.pub) · Endpoint <server-ip>:51820 · AllowedIPs 10.8.0.0/24"
  exit 0
fi

sudo apt-get install -y wireguard-tools
sudo install -d -m 700 /etc/wireguard
if [ ! -f /etc/wireguard/server.key ]; then
  umask 077; wg genkey | sudo tee /etc/wireguard/server.key >/dev/null
  sudo cat /etc/wireguard/server.key | wg pubkey | sudo tee /etc/wireguard/server.pub >/dev/null
fi
[ -f "$WG" ] && sudo cp -a "$WG" "$WG.bak.$STAMP"
if [ ! -f "$WG" ]; then
  sudo tee "$WG" >/dev/null <<EOF
[Interface]
Address = 10.8.0.1/24
ListenPort = 51820
PrivateKey = $(sudo cat /etc/wireguard/server.key)
SaveConfig = true
# Team devices reach the server and private services; internet egress through the tunnel is allowed (kill-switch clients).
PostUp = iptables -A FORWARD -i %i -j ACCEPT; iptables -t nat -A POSTROUTING -s 10.8.0.0/24 -o $PUB_IF -j MASQUERADE
PostDown = iptables -D FORWARD -i %i -j ACCEPT; iptables -t nat -D POSTROUTING -s 10.8.0.0/24 -o $PUB_IF -j MASQUERADE
EOF
  sudo chmod 600 "$WG"
fi
echo 'net.ipv4.ip_forward=1' | sudo tee /etc/sysctl.d/99-wireguard.conf >/dev/null && sudo sysctl -q --system
sudo systemctl enable --now wg-quick@wg0
# Split DNS for cloud.<domain>: answer on 10.8.0.1 only (dnsmasq), so the dashboard has no public record.
if ! command -v dnsmasq >/dev/null; then sudo apt-get install -y dnsmasq; fi
source /srv/royalman/infra/.env 2>/dev/null || true
sudo tee /etc/dnsmasq.d/royalman.conf >/dev/null <<EOF
listen-address=10.8.0.1
bind-interfaces
no-resolv
server=1.1.1.1
server=9.9.9.9
address=/cloud.${APP_DOMAIN:-example.com}/10.8.0.1
address=/grafana.${APP_DOMAIN:-example.com}/10.8.0.1
EOF
sudo systemctl restart dnsmasq
sudo ufw allow in on wg0 to 10.8.0.1 port 53
echo "WireGuard up. Server public key: $(sudo cat /etc/wireguard/server.pub)"
echo "Put it in infra/env/dashboard.env as WG_SERVER_PUBLIC_KEY, and WG_ENDPOINT=<public-ip>:51820."
