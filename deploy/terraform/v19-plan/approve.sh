#!/usr/bin/env bash
# V19 apply gate: send a saved Terraform or OpenTofu plan to V19, wait until a person approves exactly that plan in
# V19, and check the plan file did not change. Exit 0 means: apply this plan file now, and nothing else.
#
#   terraform -chdir=envs/prod plan -out=v19.tfplan -var-file=prod.tfvars
#   V19_URL=https://visionxixlabs.com V19_API_KEY=... V19_ENVIRONMENT=prod \
#   approve.sh envs/prod v19.tfplan && terraform -chdir=envs/prod apply v19.tfplan
#
# Needs: terraform or tofu, curl, jq and sha256sum. The key needs change:observe and governance:request.
# V19_ENVIRONMENT is required: an approval is always for one environment. V19_APPROVAL_WAIT_MINUTES (default 60)
# bounds the wait. V19_EXECUTION names the V19 deployment this run belongs to, when V19 started it.
# Exit 1: refused, no decision in time, V19 did not keep the plan, or the plan file changed after it was sent.
set -euo pipefail

dir="${1:?usage: approve.sh <folder Terraform ran in> <saved plan file>}"
planfile="${2:?usage: approve.sh <folder Terraform ran in> <saved plan file>}"
: "${V19_URL:?set V19_URL}"
: "${V19_API_KEY:?set V19_API_KEY}"
: "${V19_ENVIRONMENT:?set V19_ENVIRONMENT: V19 approves a plan for one environment}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repository="${V19_REPOSITORY:-${GITHUB_REPOSITORY:-}}"
commit="${V19_COMMIT:-${GITHUB_SHA:-$(git rev-parse HEAD)}}"
tool="${V19_TF_TOOL:-}"
if [ -z "$tool" ]; then if command -v terraform >/dev/null 2>&1; then tool=terraform; else tool=tofu; fi; fi
case "$tool" in terraform|tofu|opentofu) [ "$tool" = opentofu ] && tool=tofu ;; *) echo "V19_TF_TOOL must be terraform or tofu" >&2; exit 2 ;; esac

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
"$tool" -chdir="$dir" show -json "$planfile" > "$work/plan.json"
sent="$(sha256sum "$work/plan.json" | cut -d' ' -f1)"

digest="$(V19_REPOSITORY="$repository" V19_COMMIT="$commit" V19_TF_TOOL="$tool" bash "$here/plan.sh" "$dir" "$planfile" | jq -r '.digest // empty')"
[[ "$digest" =~ ^[0-9a-f]{64}$ ]] || { echo "V19 did not keep the plan, so it can't be approved. Do not apply." >&2; exit 1; }
workspace="$("$tool" -chdir="$dir" workspace show 2>/dev/null || echo default)"
jq -n --arg repository "$repository" --arg commit "$commit" --arg root "$dir" --arg workspace "$workspace" --arg environment "$V19_ENVIRONMENT" \
  --arg planDigest "$digest" --arg execution "${V19_EXECUTION:-}" \
  '{repository: $repository, commit: $commit, root: $root, workspace: $workspace, environment: $environment, planDigest: $planDigest, execution: $execution}' > "$work/ask.json"

deadline=$(( $(date +%s) + 60 * ${V19_APPROVAL_WAIT_MINUTES:-60} ))
while :; do
  answer="$(curl -sS --max-time 30 -X POST "${V19_URL%/}/api/v1/gates/terraform" -H "Authorization: Bearer ${V19_API_KEY}" \
    -H "Content-Type: application/json" --data-binary "@$work/ask.json" || echo '{}')"
  decision="$(echo "$answer" | jq -r '.decision // "unknown"')"
  echo "V19: $(echo "$answer" | jq -r '.message // .error // "no answer"')"
  [ "$decision" = approved ] && break
  [ "$decision" = refused ] && { echo "Do not apply this plan." >&2; exit 1; }
  [ "$(date +%s)" -lt "$deadline" ] || { echo "No decision in ${V19_APPROVAL_WAIT_MINUTES:-60} minutes. Do not apply." >&2; exit 1; }
  sleep "$(echo "$answer" | jq -r '.retryAfterSeconds // 15')"
done

"$tool" -chdir="$dir" show -json "$planfile" > "$work/again.json"
[ "$(sha256sum "$work/again.json" | cut -d' ' -f1)" = "$sent" ] || { echo "The plan file changed after it was sent. Do not apply." >&2; exit 1; }
echo "V19 approved plan ${digest:0:12}. Apply $planfile now, and nothing else."
