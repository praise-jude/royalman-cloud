#!/usr/bin/env bash
# Phase 1 hardening for Ubuntu Server 24.04 LTS. Run as a sudo user (not root).
# Idempotent. Backs up every file it changes. Does NOT disable password SSH
# unless LOCK_SSH=1 is set AFTER you have confirmed key login in another session.
set -euo pipefail
STAMP=$(date +%Y%m%d-%H%M%S)
backup() { [ -f "$1" ] && sudo cp -a "$1" "$1.bak.$STAMP" && echo "backed up $1"; }

sudo apt-get update
sudo apt-get install -y ufw fail2ban unattended-upgrades wireguard ca-certificates curl gnupg

# Automatic security updates
sudo dpkg-reconfigure -f noninteractive unattended-upgrades

# Docker Engine (official repo)
if ! command -v docker >/dev/null; then
  sudo install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $(. /etc/os-release; echo $VERSION_CODENAME) stable" \
    | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
  sudo apt-get update
  sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
fi

# Firewall: default deny, web + WireGuard public, SSH only from VPN subnet.
# Keep public SSH open until WireGuard is confirmed working (VPN_READY=1).
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp
sudo ufw allow 51820/udp
if [ "${VPN_READY:-0}" = "1" ]; then
  sudo ufw allow from 10.8.0.0/24 to any port 22 proto tcp
  sudo ufw delete allow OpenSSH 2>/dev/null || true
else
  sudo ufw allow OpenSSH
fi
sudo ufw --force enable
# NOTE: Docker bypasses UFW for published ports. Only Caddy publishes ports in our compose files.

# fail2ban for sshd
backup /etc/fail2ban/jail.local
sudo tee /etc/fail2ban/jail.local >/dev/null <<'EOF'
[sshd]
enabled = true
maxretry = 5
findtime = 10m
bantime = 1h
EOF
sudo systemctl enable --now fail2ban

# SSH
backup /etc/ssh/sshd_config
sudo sed -i 's/^#\?PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config
if [ "${LOCK_SSH:-0}" = "1" ]; then
  sudo sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
  sudo sed -i 's/^#\?KbdInteractiveAuthentication.*/KbdInteractiveAuthentication no/' /etc/ssh/sshd_config
fi
sudo sshd -t && sudo systemctl reload ssh

sudo mkdir -p /srv/royalman/{env,secrets} /backup
sudo chmod 700 /srv/royalman/secrets
echo "Phase 1 done. Verify: ssh in from a NEW terminal before closing this one."
