#!/usr/bin/env bash
# Deploy, roll back or inspect V19 on this server.
#   ./deploy.sh production <commit> [sha256:digest]  pull that commit's image, start it, wait for health; on failure,
#                                     go back to the previous image automatically
#   ./deploy.sh staging <commit> [sha256:digest]     with a digest, an image with any other digest is refused
#   ./deploy.sh current <stage>       print the commit that stage runs (empty if none)
#   ./deploy.sh rollback production   start the image that ran before the current one
#   ./deploy.sh status
#   ./deploy.sh hosts "<production hosts>" "<staging hosts>" ["<redirect hosts>"]  set the web addresses
#                                     Caddy answers on (", "-separated); redirect hosts answer 308 to the first
#                                     production host (e.g. www -> apex); restarts Caddy only when they changed
# Image tags live in .env (PRODUCTION_TAG, STAGING_TAG) with the previous ones kept beside them.
# V19_IMAGE=<registry>/<path> (from the release workflow) switches the registry, e.g. to V19 Code's own;
# it is kept in .env so rollbacks and docker compose use the same one. Default: GitHub's registry.
set -euo pipefail
cd "$(dirname "$0")"
touch .env
get() { grep -E "^$1=" .env | tail -1 | cut -d= -f2- || true; }
put() { grep -vE "^$1=" .env > .env.tmp || true; echo "$1=$2" >> .env.tmp; mv .env.tmp .env; }
if [ -n "${V19_IMAGE:-}" ]; then
  [[ "$V19_IMAGE" =~ ^[a-z0-9.:-]+/[a-z0-9._/-]+$ ]] || { echo "V19_IMAGE must be <registry>/<path>" >&2; exit 2; }
  [ "$(get V19_IMAGE)" = "$V19_IMAGE" ] || put V19_IMAGE "$V19_IMAGE"
fi
IMAGE=$(get V19_IMAGE); IMAGE=${IMAGE:-ghcr.io/sahme209/visionxixlabs}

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
  docker pull "$IMAGE:$tag" >/dev/null || return 1
  if [ -n "$want" ]; then
    got=$(docker image inspect -f '{{join .RepoDigests " "}}' "$IMAGE:$tag")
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
  docker image ls --format '{{.Repository}}:{{.Tag}}' "$IMAGE" | while read -r img; do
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
  hosts)
    re='^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(, [a-z0-9]([a-z0-9.-]*[a-z0-9])?)*$'
    prod=${2:-}; stg=${3:-}; redir=${4:-}
    [[ "$prod" =~ $re && "$stg" =~ $re ]] || { echo "hosts must be host names separated by ', '" >&2; exit 2; }
    [ -z "$redir" ] || [[ "$redir" =~ $re ]] || { echo "redirect hosts must be host names separated by ', '" >&2; exit 2; }
    for h in ${redir//, / }; do
      if grep -qxF "$h" <<<"${prod//, /$'\n'}"$'\n'"${stg//, /$'\n'}"; then
        echo "$h cannot both serve the site and redirect" >&2; exit 2
      fi
    done
    canonical=${prod%%,*}
    site=sites/redirects.caddy
    want=""
    [ -z "$redir" ] || want=$(printf '# Written by deploy.sh hosts: these addresses send every visitor to %s.\n%s {\n\tredir https://%s{uri} 308\n}\n' "$canonical" "$redir" "$canonical")
    have=$(cat "$site" 2>/dev/null || true)
    if [ "$(get PRODUCTION_HOSTS)" = "$prod" ] && [ "$(get STAGING_HOSTS)" = "$stg" ] && [ "$have" = "$want" ]; then
      echo "web addresses unchanged"; exit 0
    fi
    put PRODUCTION_HOSTS "$prod"; put STAGING_HOSTS "$stg"
    mkdir -p sites
    if [ -n "$want" ]; then printf '%s\n' "$want" > "$site.tmp" && mv "$site.tmp" "$site"; else rm -f "$site"; fi
    echo "production answers on: $prod; staging on: $stg; redirected to $canonical: ${redir:-none}"
    # Caddy reads hosts and site files at start; only restart it if it is already running.
    if [ -n "$(docker compose ps -q caddy 2>/dev/null)" ]; then docker compose up -d --force-recreate caddy; fi ;;
  status)
    grep -E "_TAG=" .env || true; docker compose ps ;;
  *) sed -n 2,12p "$0"; exit 2 ;;
esac
