#!/bin/sh
# Make an air-gapped V19 bundle on a machine WITH internet. Carry the one .tar it writes across the
# gap and run load.sh there. Nothing in the bundle phones home.
#
#   sh bundle.sh <V19 image>            e.g. ghcr.io/sahme209/visionxixlabs@sha256:... (pin a digest)
#   V19_AIRGAP_OLLAMA=1 sh bundle.sh ...   also bring the local AI server image
#
# The bundle holds: every image (docker save), the compose kit, the Helm chart, images.txt (each
# image reference with its content ID) and SHA256SUMS over all of it.
set -eu
V19_IMAGE="${1:?usage: bundle.sh <V19 image reference>}"
HERE=$(cd "$(dirname "$0")" && pwd)
KIT=$(dirname "$HERE")
CHART="$(dirname "$KIT")/helm/v19"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
OUT="${V19_AIRGAP_OUT:-$PWD}/v19-airgap-$STAMP.tar"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

IMAGES="$V19_IMAGE docker.io/library/postgres:17.6-bookworm"
[ "${V19_AIRGAP_OLLAMA:-}" = "1" ] && IMAGES="$IMAGES docker.io/ollama/ollama:0.12.3"

mkdir -p "$WORK/v19/images" "$WORK/v19/compose" "$WORK/v19/helm"
: > "$WORK/v19/images.txt"
i=0
for ref in $IMAGES; do
  i=$((i + 1))
  docker image inspect "$ref" > /dev/null 2>&1 || docker pull "$ref"
  id=$(docker image inspect --format '{{.Id}}' "$ref")
  # docker load can't restore a digest reference, so a pinned image travels under a tag naming it.
  case "$ref" in *@sha256:*) tagged="${ref%@*}:airgap-$(echo "${ref#*@sha256:}" | cut -c1-12)"; docker tag "$ref" "$tagged"; ref="$tagged" ;; esac
  docker save "$ref" -o "$WORK/v19/images/$i.tar"
  echo "$i.tar $ref $id" >> "$WORK/v19/images.txt"
  echo "saved $ref"
done

cp "$KIT/docker-compose.yml" "$KIT/docker-compose.airgap.yml" "$KIT/.env.example" "$KIT/backup.sh" "$KIT/restore.sh" "$WORK/v19/compose/"
echo "V19_IMAGE=$(head -n1 "$WORK/v19/images.txt" | cut -d' ' -f2)" >> "$WORK/v19/compose/.env.example"
cp "$HERE/load.sh" "$WORK/v19/"
cp -R "$CHART" "$WORK/v19/helm/v19"

(cd "$WORK/v19" && find . -type f ! -name SHA256SUMS | LC_ALL=C sort | xargs sha256sum > SHA256SUMS)
tar -C "$WORK" -cf "$OUT" v19
echo "Bundle: $OUT"
sha256sum "$OUT"
