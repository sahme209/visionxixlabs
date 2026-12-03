#!/usr/bin/env bash
# Runs V19 Code's Forgejo beside the website stack (deploy/server, in /opt/v19) on the same machine.
#   cp env.example .env     # FORGE_HOST, with DNS already pointing at this machine
#   ./enable-on-server.sh   # start Forgejo, add its site to the website's Caddy, reload Caddy
#   ./enable-on-server.sh off   # remove the site and stop Forgejo (data volume kept)
# Website deploys keep working whether or not this has run.
set -euo pipefail
cd "$(dirname "$0")"
V19_DIR=${V19_DIR:-/opt/v19}
site="$V19_DIR/sites/forge.caddy"
compose=(docker compose -f docker-compose.yml -f docker-compose.shared.yml)
reload() { (cd "$V19_DIR" && docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile); }

if [ "${1:-}" = off ]; then
  rm -f "$site"; reload; "${compose[@]}" stop forgejo; echo "forge site removed; Forgejo stopped"; exit 0
fi

host=$(grep -E '^FORGE_HOST=' .env 2>/dev/null | tail -1 | cut -d= -f2- || true)
[[ "$host" =~ ^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$ && "$host" == *.* ]] || { echo "set FORGE_HOST in .env to a host name" >&2; exit 2; }
docker network inspect v19_default >/dev/null 2>&1 || { echo "the website stack (deploy/server) is not running here" >&2; exit 2; }

"${compose[@]}" up -d forgejo
install -d -m 750 "$V19_DIR/sites"
sed "s/__FORGE_HOST__/$host/" forge.caddy.template > "$site.tmp"
# Check the website Caddyfile with this site added before switching it on.
if ! docker run --rm -e PRODUCTION_HOSTS=production.invalid -e STAGING_HOSTS=staging.invalid \
    -v "$V19_DIR/Caddyfile:/etc/caddy/Caddyfile:ro" -v "$site.tmp:/etc/caddy/sites/forge.caddy:ro" \
    caddy:2.10.2-alpine caddy validate --config /etc/caddy/Caddyfile >/dev/null; then
  rm -f "$site.tmp"; echo "Caddy rejected the forge site; nothing changed" >&2; exit 1
fi
mv "$site.tmp" "$site"
reload
echo "Forgejo is at https://$host"
