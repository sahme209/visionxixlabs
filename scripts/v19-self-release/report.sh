#!/usr/bin/env bash
# Report one check result to V19 (best-effort when no key).
# Usage: v19-report.sh <checkKey> <stage> <passed|failed|error> [environment] [digest] [sigstore-bundle-file] [sbom-file]
set -euo pipefail
[ -n "${V19_API_KEY:-}" ] || { echo "V19_API_KEY not set; check $1=$3 not reported"; exit 0; }
body=$(jq -n --arg k "$1" --arg s "$2" --arg st "$3" --arg env "${4:-}" --arg d "${5:-}" --arg sha "$GITHUB_SHA" \
  --arg url "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID" --arg idem "run-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT-$1-${4:-none}" \
  --argjson bundle "$( [ -n "${6:-}" ] && cat "$6" || echo null )" --argjson sbom "$( [ -n "${7:-}" ] && cat "$7" || echo null )" \
  '{checkKey:$k, checkVersion:1, stage:$s, status:$st, releaseRef:$sha, runUrl:$url, idempotencyKey:$idem} + (if $env != "" then {environmentSlug:$env} else {} end) + (if $d != "" then {artifactDigest:$d} else {} end) + (if $bundle != null then {attestationBundle:$bundle} else {} end) + (if $sbom != null then {sbom:$sbom} else {} end)')
# Best-effort: evidence reporting never decides the release; the gates in the workflow do.
out=$(curl -sS -w '\n%{http_code}' -X POST "${V19_API_URL:-https://visionxixlabs.com}/api/v1/checks/results" -H "Authorization: Bearer $V19_API_KEY" -H "Content-Type: application/json" -d "$body" || true)
code=$(tail -n1 <<<"$out"); resp=$(sed '$d' <<<"$out")
if [ "$code" = "201" ] || [ "$code" = "200" ]; then echo "Reported $1=$3 to V19: $(jq -c '{recordedStatus,statusReason}' <<<"$resp" 2>/dev/null)"; else echo "::warning::V19 did not record $1 (HTTP $code): $(jq -r '.error // empty' <<<"$resp" 2>/dev/null)"; fi
