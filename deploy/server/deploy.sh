#!/usr/bin/env bash
# Deploy, roll back or inspect V19 on this server.
#   ./deploy.sh production <commit>   pull that commit's image, start it, wait for health; on failure,
#                                     go back to the previous image automatically
#   ./deploy.sh staging <commit>
#   ./deploy.sh rollback production   start the image that ran before the current one
#   ./deploy.sh status
# Image tags live in .env (PRODUCTION_TAG, STAGING_TAG) with the previous ones kept beside them.
set -euo pipefail
cd "$(dirname "$0")"
touch .env
get() { grep -E "^$1=" .env | tail -1 | cut -d= -f2- || true; }
put() { grep -vE "^$1=" .env > .env.tmp || true; echo "$1=$2" >> .env.tmp; mv .env.tmp .env; }

wait_healthy() { # service
  local id state
  for _ in $(seq 1 60); do
    id=$(docker compose ps -q "$1"); state=$(docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null || echo starting)
    [ "$state" = healthy ] && return 0
    [ "$state" = unhealthy ] && return 1
    sleep 5
  done
  return 1
}

start() { # stage tag
  local stage=$1 tag=$2 var services
  var=$(tr a-z A-Z <<<"$stage")_TAG
  docker pull "ghcr.io/sahme209/visionxixlabs:$tag" >/dev/null
  put "$var" "$tag"
  services="$stage"; [ "$stage" = production ] && services="production cron"
  docker compose up -d --remove-orphans $services caddy
  wait_healthy "$stage"
}

case "${1:-}" in
  production|staging)
    stage=$1; tag=${2:?commit required}
    [[ "$tag" =~ ^[0-9a-f]{40}$ ]] || { echo "commit must be a full 40-character SHA" >&2; exit 2; }
    var=$(tr a-z A-Z <<<"$stage")_TAG; prev=$(get "$var")
    if start "$stage" "$tag"; then
      [ -n "$prev" ] && [ "$prev" != "$tag" ] && put "PREVIOUS_$var" "$prev"
      echo "$stage is running $tag"
    else
      echo "$stage did not become healthy on $tag" >&2
      docker compose logs --no-color --tail 80 "$stage" >&2 || true
      if [ -n "$prev" ]; then start "$stage" "$prev" && echo "rolled $stage back to $prev" >&2; fi
      exit 1
    fi ;;
  rollback)
    stage=${2:?stage required}; var=$(tr a-z A-Z <<<"$stage")_TAG
    prev=$(get "PREVIOUS_$var"); cur=$(get "$var")
    [ -n "$prev" ] || { echo "no previous $stage image recorded" >&2; exit 1; }
    start "$stage" "$prev"; put "PREVIOUS_$var" "$cur"; echo "$stage rolled back to $prev" ;;
  status)
    grep -E "_TAG=" .env || true; docker compose ps ;;
  *) sed -n 2,8p "$0"; exit 2 ;;
esac
