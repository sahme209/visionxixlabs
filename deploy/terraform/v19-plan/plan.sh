#!/usr/bin/env bash
# V19 plan step: send a saved Terraform or OpenTofu plan to V19, so every approval for this commit shows what
# Terraform will really create, change, replace and destroy.
#
#   terraform -chdir=envs/prod plan -out=v19.tfplan -var-file=prod.tfvars
#   V19_URL=https://visionxixlabs.com V19_API_KEY=... V19_ENVIRONMENT=prod \
#   plan.sh envs/prod v19.tfplan
#
# Needs: terraform or tofu, curl and jq. Repository and commit come from GITHUB_REPOSITORY and GITHUB_SHA, or
# V19_REPOSITORY and V19_COMMIT. V19_ENVIRONMENT is the V19 environment slug this plan is for (a plan for staging
# says nothing about production). V19_TF_TOOL=terraform|tofu picks the tool (default: terraform when installed).
# The key needs change:observe. V19 keeps addresses, actions and changed attribute names, never a value, and never
# reads what Terraform marks sensitive; the plan JSON itself is not stored.
set -euo pipefail

dir="${1:?usage: plan.sh <folder Terraform ran in> <saved plan file>}"
planfile="${2:?usage: plan.sh <folder Terraform ran in> <saved plan file>}"

: "${V19_URL:?set V19_URL}"
: "${V19_API_KEY:?set V19_API_KEY}"
repository="${V19_REPOSITORY:-${GITHUB_REPOSITORY:-}}"
commit="${V19_COMMIT:-${GITHUB_SHA:-$(git rev-parse HEAD)}}"
[ -n "$repository" ] || { echo "set V19_REPOSITORY (owner/name)" >&2; exit 2; }

tool="${V19_TF_TOOL:-}"
if [ -z "$tool" ]; then if command -v terraform >/dev/null 2>&1; then tool=terraform; else tool=tofu; fi; fi
case "$tool" in terraform) name=terraform ;; tofu|opentofu) tool=tofu; name=opentofu ;; *) echo "V19_TF_TOOL must be terraform or tofu" >&2; exit 2 ;; esac

out="$(mktemp)"
trap 'rm -f "$out" "$out.json"' EXIT
"$tool" -chdir="$dir" show -json "$planfile" > "$out"
workspace="$("$tool" -chdir="$dir" workspace show 2>/dev/null || echo default)"

jq -n --arg repository "$repository" --arg commit "$commit" --arg root "$dir" --arg workspace "$workspace" \
  --arg environment "${V19_ENVIRONMENT:-}" --arg tool "$name" --slurpfile plan "$out" \
  '{repository: $repository, commit: $commit, root: $root, workspace: $workspace, environment: $environment, tool: $tool, plan: $plan[0]}' > "$out.json"

curl --fail-with-body -sS -X POST "${V19_URL%/}/api/v1/terraform/plans" \
  -H "Authorization: Bearer ${V19_API_KEY}" -H "Content-Type: application/json" \
  --data-binary "@$out.json"
echo
