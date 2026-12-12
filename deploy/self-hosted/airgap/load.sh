#!/bin/sh
# Load an air-gapped V19 bundle on a machine WITHOUT internet (run inside the unpacked v19/ folder).
#
#   sh load.sh                         check every file, then docker load the images (compose installs)
#   sh load.sh --registry reg:5000     also push them to your own registry (Kubernetes installs), then
#                                      helm install with --set global.imageRegistry=reg:5000
# Refuses to load anything if a single file doesn't match SHA256SUMS.
set -eu
cd "$(dirname "$0")"
REGISTRY=""
[ "${1:-}" = "--registry" ] && REGISTRY="${2:?--registry needs host[:port]}"

sha256sum -c --quiet SHA256SUMS || { echo "Bundle check FAILED: a file does not match SHA256SUMS. Nothing loaded." >&2; exit 2; }
echo "Bundle check passed ($(wc -l < SHA256SUMS) files)."

while read -r file ref id; do
  docker load -i "images/$file" > /dev/null
  got=$(docker image inspect --format '{{.Id}}' "$ref")
  [ "$got" = "$id" ] || { echo "Loaded $ref but its content ID is $got, expected $id." >&2; exit 3; }
  echo "loaded $ref"
  if [ -n "$REGISTRY" ]; then
    # Same rule as the Helm chart: drop the source registry, keep the path, prefix yours.
    path=$(echo "$ref" | sed -E 's#^[^/]*[.:][^/]*/##; s#^localhost/##')
    case "$path" in */*) ;; *) path="library/$path" ;; esac
    target="$REGISTRY/$path"
    docker tag "$ref" "$target"
    docker push "$target" > /dev/null
    echo "pushed $target"
  fi
done < images.txt
[ -n "$REGISTRY" ] && echo "Install with: helm install v19 helm/v19 --set global.imageRegistry=$REGISTRY ..."
echo "Done."
