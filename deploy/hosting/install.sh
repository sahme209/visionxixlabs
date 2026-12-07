#!/usr/bin/env bash
# Installs the V19 Hosting agent on a rented cloud server (Ubuntu 22.04/24.04, Arm or x86).
# The exact command, with a fresh one-time token, is shown in V19 → Hosting → Add server:
#
#   curl -fsSL https://raw.githubusercontent.com/sahme209/visionxixlabs/main/deploy/hosting/install.sh \
#     | sudo bash -s -- --token v19he_... --agent-sha256 <hash shown in V19> [--public-ip 203.0.113.7] [--email ops@example.com]
#
# What it does: installs Docker if missing, creates /opt/v19-hosting, starts Caddy (ports 80 and 443,
# automatic HTTPS certificates) and the agent container. The agent connects OUT to V19; nothing listens
# for V19 on this server. Run it again with a new token to reconnect a server.
#
# --runner-only: a machine that only runs test jobs (V19 Runner, switched on under V19 → Runners). No Caddy and
# no open ports. In both modes the cloud metadata address is blocked for test-job containers (bridge v19ci0).
set -euo pipefail

V19_URL="https://visionxixlabs.com"
TOKEN=""; AGENT_SHA256=""; PUBLIC_IP=""; EMAIL=""; RUNNER_ONLY=0
AGENT_URL="https://raw.githubusercontent.com/sahme209/visionxixlabs/main/deploy/hosting/agent.mjs"
while [ $# -gt 0 ]; do
  case "$1" in
    --token) TOKEN="$2"; shift 2 ;;
    --agent-sha256) AGENT_SHA256="$2"; shift 2 ;;
    --url) V19_URL="$2"; shift 2 ;;
    --agent-url) AGENT_URL="$2"; shift 2 ;;
    --public-ip) PUBLIC_IP="$2"; shift 2 ;;
    --email) EMAIL="$2"; shift 2 ;;
    --runner-only) RUNNER_ONLY=1; shift ;;
    *) echo "Unknown option: $1" >&2; exit 64 ;;
  esac
done
[[ "$TOKEN" =~ ^v19he_[A-Za-z0-9_-]{32}$ ]] || { echo "Pass the one-time token from V19 → Hosting: --token v19he_..." >&2; exit 64; }
[[ "$AGENT_SHA256" =~ ^[0-9a-f]{64}$ ]] || { echo "Pass --agent-sha256 exactly as V19 shows it." >&2; exit 64; }
[[ "$V19_URL" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?$ ]] || { echo "--url must be an https address" >&2; exit 64; }
[ "$(id -u)" -eq 0 ] || { echo "Run with sudo." >&2; exit 1; }

if ! command -v docker >/dev/null 2>&1; then
  echo "Installing Docker (official convenience script)..."
  curl -fsSL https://get.docker.com | sh
fi

DIR=/opt/v19-hosting
install -d -m 700 "$DIR" "$DIR/env"
install -d -m 755 "$DIR/caddy-data" "$DIR/caddy-config"

tmp="$(mktemp)"
curl -fsSL "$AGENT_URL" -o "$tmp"
got="$(sha256sum "$tmp" | cut -d' ' -f1)"
if [ "$got" != "$AGENT_SHA256" ]; then
  rm -f "$tmp"
  echo "The downloaded agent does not match the hash V19 showed ($got). Nothing was installed." >&2
  exit 1
fi
install -m 644 "$tmp" "$DIR/agent.mjs"; rm -f "$tmp"
# A new token means a new enrollment: forget any old credential.
rm -f "$DIR/credential"

docker network inspect v19-hosting >/dev/null 2>&1 || docker network create v19-hosting >/dev/null

# Test jobs run repository code: never let them reach the cloud's instance metadata (credentials on some clouds).
# The agent creates the v19ci0 bridge for them; this rule is re-applied at every boot by a small systemd unit.
cat > /usr/local/sbin/v19-ci-firewall <<'FW'
#!/bin/sh
iptables -C DOCKER-USER -i v19ci0 -d 169.254.0.0/16 -j DROP 2>/dev/null || iptables -I DOCKER-USER -i v19ci0 -d 169.254.0.0/16 -j DROP
FW
chmod 755 /usr/local/sbin/v19-ci-firewall
if command -v systemctl >/dev/null 2>&1; then
  cat > /etc/systemd/system/v19-ci-firewall.service <<'UNIT'
[Unit]
Description=Block cloud metadata for V19 test jobs
After=docker.service
Requires=docker.service
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/v19-ci-firewall
[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload && systemctl enable --now v19-ci-firewall.service >/dev/null 2>&1 || /usr/local/sbin/v19-ci-firewall || true
else
  /usr/local/sbin/v19-ci-firewall || true
fi

if [ "$RUNNER_ONLY" = 1 ]; then
  docker rm -f v19-hosting-agent >/dev/null 2>&1 || true
  docker run -d --name v19-hosting-agent --restart unless-stopped --network v19-hosting \
    -e V19_URL="$V19_URL" -e V19_ENROLLMENT_TOKEN="$TOKEN" -e V19_RUNNER_ONLY=1 \
    -v /var/run/docker.sock:/var/run/docker.sock -v "$DIR:/data" \
    node:22-alpine node /data/agent.mjs >/dev/null
  echo "V19 Runner agent started (no Caddy, no open ports). Switch it on for test jobs under V19 → Runners."
  echo "Logs: sudo docker logs -f v19-hosting-agent"
  exit 0
fi

# Oracle's Ubuntu images block 80/443 in iptables by default.
if command -v iptables >/dev/null 2>&1 && iptables -S INPUT 2>/dev/null | grep -q REJECT; then
  for p in 80 443; do iptables -C INPUT -p tcp --dport "$p" -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -p tcp --dport "$p" -j ACCEPT; done
  command -v netfilter-persistent >/dev/null 2>&1 && netfilter-persistent save >/dev/null 2>&1 || true
fi

if [ ! -f "$DIR/Caddyfile" ]; then
  printf '{\n  admin 0.0.0.0:2019 {\n    origins v19-hosting-caddy:2019\n  }\n}\n' > "$DIR/Caddyfile"
fi
docker rm -f v19-hosting-caddy >/dev/null 2>&1 || true
docker run -d --name v19-hosting-caddy --restart unless-stopped --network v19-hosting \
  -p 80:80 -p 443:443 -p 443:443/udp \
  -v "$DIR/Caddyfile:/etc/caddy/Caddyfile:ro" -v "$DIR/caddy-data:/data" -v "$DIR/caddy-config:/config" \
  caddy:2 >/dev/null

docker rm -f v19-hosting-agent >/dev/null 2>&1 || true
docker run -d --name v19-hosting-agent --restart unless-stopped --network v19-hosting \
  -e V19_URL="$V19_URL" -e V19_ENROLLMENT_TOKEN="$TOKEN" -e V19_PUBLIC_IP="$PUBLIC_IP" -e V19_ACME_EMAIL="$EMAIL" \
  -v /var/run/docker.sock:/var/run/docker.sock -v "$DIR:/data" \
  node:22-alpine node /data/agent.mjs >/dev/null

echo "V19 Hosting agent started. It should show as online in V19 → Hosting within a minute."
echo "Logs: sudo docker logs -f v19-hosting-agent"
