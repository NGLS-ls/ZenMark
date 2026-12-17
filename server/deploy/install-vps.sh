#!/usr/bin/env bash
set -euo pipefail

# ZenMark Self-Hosted Zero-Plaintext Sync Server Installer (1C/1G/20GB Debian/Ubuntu VPS)
# Usage:
#   sudo SYNC_DOMAIN=tw1.nglsls.site SYNC_USERNAME=admin SYNC_PASSWORD='YourStrongPassword!' bash install-vps.sh

DOMAIN="${SYNC_DOMAIN:-tw1.nglsls.site}"
USERNAME="${SYNC_USERNAME:-admin}"
PASSWORD="${SYNC_PASSWORD:-}"
QUOTA_BYTES="${SYNC_MAX_DATA_BYTES:-8589934592}" # 8 GB default for 20 GB disk
BIN_SRC="${SYNC_BIN_PATH:-./zenmark-sync-linux-amd64}"

if [[ "${EUID}" -ne 0 ]]; then
  echo "ERROR: Please run with sudo or as root." >&2
  exit 1
fi

if [[ ! -f "${BIN_SRC}" ]]; then
  echo "ERROR: Binary not found at ${BIN_SRC}. Cross-compile first with:" >&2
  echo "  GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o zenmark-sync-linux-amd64 ." >&2
  exit 1
fi

echo "==> [1/6] Capping systemd journald disk usage to 100M (20GB VPS guard)..."
mkdir -p /etc/systemd/journald.conf.d
cat >/etc/systemd/journald.conf.d/zenmark-size-limit.conf <<'EOF'
[Journal]
SystemMaxUse=100M
RuntimeMaxUse=32M
MaxRetentionSec=14day
EOF
systemctl restart systemd-journald || true

echo "==> [2/6] Creating dedicated system user and data directory..."
id -u zenmark >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin zenmark
mkdir -p /var/lib/zenmark-sync /var/log/caddy
chown -R zenmark:zenmark /var/lib/zenmark-sync
chmod 700 /var/lib/zenmark-sync

echo "==> [3/6] Installing zenmark-sync binary..."
install -m 0755 "${BIN_SRC}" /usr/local/bin/zenmark-sync

echo "==> [4/6] Configuring /etc/zenmark-sync.env..."
if [[ ! -f /etc/zenmark-sync.env ]]; then
  if [[ -z "${PASSWORD}" ]]; then
    if command -v openssl >/dev/null 2>&1; then
      PASSWORD="$(openssl rand -base64 18 | tr -dc 'A-Za-z0-9' | head -c 20)"
    else
      PASSWORD="$(head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 20)"
    fi
    GENERATED_PASSWORD="yes"
  else
    GENERATED_PASSWORD="no"
  fi
  JWT_SECRET="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  PASS_HASH="$(/usr/local/bin/zenmark-sync hash-password "${PASSWORD}")"

  cat >/etc/zenmark-sync.env <<EOF
SYNC_LISTEN=127.0.0.1:8787
SYNC_DATA_DIR=/var/lib/zenmark-sync
SYNC_USERNAME=${USERNAME}
SYNC_PASSWORD_HASH=${PASS_HASH}
SYNC_JWT_SECRET=${JWT_SECRET}
SYNC_MAX_DATA_BYTES=${QUOTA_BYTES}
SYNC_MAX_DOC_BYTES=10485760
SYNC_MAX_BLOB_BYTES=5242880
SYNC_ALLOW_ORIGIN=*
EOF
  chown root:zenmark /etc/zenmark-sync.env
  chmod 640 /etc/zenmark-sync.env

  if [[ "${GENERATED_PASSWORD}" == "yes" ]]; then
    echo "=========================================================="
    echo "  INITIAL LOGIN CREDENTIALS (SAVE THIS PASSWORD NOW!)"
    echo "  Server URL : https://${DOMAIN}"
    echo "  Username   : ${USERNAME}"
    echo "  Password   : ${PASSWORD}"
    echo "=========================================================="
  fi
else
  echo "    Existing /etc/zenmark-sync.env preserved."
fi

echo "==> [5/6] Installing systemd service..."
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
install -m 0644 "${SCRIPT_DIR}/zenmark-sync.service" /etc/systemd/system/zenmark-sync.service
systemctl daemon-reload
systemctl enable --now zenmark-sync

echo "==> [6/6] Installing / configuring Caddy HTTPS reverse proxy for ${DOMAIN}..."
if ! command -v caddy >/dev/null 2>&1; then
  apt-get update -qq
  apt-get install -y -qq debian-keyring debian-archive-keyring apt-transport-https curl gnupg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  apt-get update -qq
  apt-get install -y -qq caddy
fi

mkdir -p /etc/caddy /var/log/caddy
chown -R caddy:caddy /var/log/caddy || true
sed "s/tw1\.nglsls\.site/${DOMAIN}/g" "${SCRIPT_DIR}/Caddyfile" >/etc/caddy/Caddyfile
systemctl enable --now caddy
systemctl reload caddy || systemctl restart caddy

echo "==> Health check:"
sleep 1
curl -fsS http://127.0.0.1:8787/api/health
echo ""
echo "Done! Ensure TCP 80 and 443 are open in your GCP VPC firewall, then connect ZenMark to https://${DOMAIN}"
