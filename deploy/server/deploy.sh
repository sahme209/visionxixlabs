#!/usr/bin/env bash
# Deploy, roll back or inspect V19 on this server.
#   ./deploy.sh production <commit> [sha256:digest]  pull that commit's image, start it, wait for health; on failure,
#                                     go back to the previous image automatically
#   ./deploy.sh staging <commit> [sha256:digest]     with a digest, an image with any other digest is refused
#   ./deploy.sh current <stage>       print the commit that stage runs (empty if none)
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

start() { # stage tag [digest]
  local stage=$1 tag=$2 want=${3:-} var services got
  var=$(tr a-z A-Z <<<"$stage")_TAG
  docker pull "ghcr.io/sahme209/visionxixlabs:$tag" >/dev/null || return 1
  if [ -n "$want" ]; then
    got=$(docker image inspect -f '{{join .RepoDigests " "}}' "ghcr.io/sahme209/visionxixlabs:$tag")
    grep -q "@$want" <<<"$got" || { echo "image $tag is not $want (registry has: $got)" >&2; return 3; }
  fi
  put "$var" "$tag"
  services="$stage"; [ "$stage" = production ] && services="production cron"
  docker compose up -d --remove-orphans $services caddy
  wait_healthy "$stage"
}

prune() { # keep only images some stage runs now or can roll back to; the small disk would fill otherwise
  local keep img
  keep=$(grep -E '^(PREVIOUS_)?(PRODUCTION|STAGING)_TAG=' .env | cut -d= -f2- | sort -u)
  docker image ls --format '{{.Repository}}:{{.Tag}}' ghcr.io/sahme209/visionxixlabs | while read -r img; do
    grep -qxF "${img##*:}" <<<"$keep" || docker image rm "$img" >/dev/null 2>&1 || true
  done
  docker image prune -f >/dev/null 2>&1 || true
}

case "${1:-}" in
  production|staging)
    stage=$1; tag=${2:?commit required}; digest=${3:-}
    [[ "$tag" =~ ^[0-9a-f]{40}$ ]] || { echo "commit must be a full 40-character SHA" >&2; exit 2; }
    [ -z "$digest" ] || [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "digest must be sha256:<64 hex>" >&2; exit 2; }
    var=$(tr a-z A-Z <<<"$stage")_TAG; prev=$(get "$var")
    rc=0; start "$stage" "$tag" "$digest" || rc=$?
    [ "$rc" = 3 ] && exit 3 # wrong image: nothing was started
    if [ "$rc" = 0 ]; then
      [ -n "$prev" ] && [ "$prev" != "$tag" ] && put "PREVIOUS_$var" "$prev"
      echo "$stage is running $tag"
      prune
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
  current)
    stage=${2:?stage required}; case "$stage" in production|staging) ;; *) exit 2;; esac
    get "$(tr a-z A-Z <<<"$stage")_TAG" ;;
  status)
    grep -E "_TAG=" .env || true; docker compose ps ;;
  *) sed -n 2,9p "$0"; exit 2 ;;
esac
