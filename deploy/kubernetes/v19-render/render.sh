#!/usr/bin/env bash
# V19 render step: render a Helm chart or Kustomize overlay in CI and send the result to V19, so the
# Kubernetes change review and live drift read what the cluster will really get.
#
#   V19_URL=https://visionxixlabs.com V19_API_KEY=... \
#   render.sh helm deploy/chart -f deploy/chart/values-prod.yaml
#   render.sh kustomize deploy/overlays/prod
#
# Needs: helm or kustomize (or kubectl), curl and jq. Repository and commit come from GITHUB_REPOSITORY and
# GITHUB_SHA, or V19_REPOSITORY and V19_COMMIT. The key needs change:observe. Secret values are replaced by
# SHA-256 fingerprints on V19's side before anything is stored; send nothing you would not render in CI logs.
set -euo pipefail

renderer="${1:?usage: render.sh helm|kustomize <folder> [extra args]}"
source_dir="${2:?usage: render.sh helm|kustomize <folder> [extra args]}"
shift 2

: "${V19_URL:?set V19_URL}"
: "${V19_API_KEY:?set V19_API_KEY}"
repository="${V19_REPOSITORY:-${GITHUB_REPOSITORY:-}}"
commit="${V19_COMMIT:-${GITHUB_SHA:-$(git rev-parse HEAD)}}"
[ -n "$repository" ] || { echo "set V19_REPOSITORY (owner/name)" >&2; exit 2; }

out="$(mktemp)"
trap 'rm -f "$out" "$out.json"' EXIT
case "$renderer" in
  helm) helm template v19-render "$source_dir" "$@" > "$out" ;;
  kustomize)
    if command -v kustomize >/dev/null 2>&1; then kustomize build "$source_dir" "$@" > "$out"
    else kubectl kustomize "$source_dir" "$@" > "$out"; fi ;;
  *) echo "renderer must be helm or kustomize" >&2; exit 2 ;;
esac

jq -n --arg repository "$repository" --arg commit "$commit" --arg source "$source_dir" --arg renderer "$renderer" --rawfile manifests "$out" \
  '{repository: $repository, commit: $commit, source: $source, renderer: $renderer, manifests: $manifests}' > "$out.json"

curl --fail-with-body -sS -X POST "${V19_URL%/}/api/v1/kubernetes/rendered" \
  -H "Authorization: Bearer ${V19_API_KEY}" -H "Content-Type: application/json" \
  --data-binary "@$out.json"
echo
