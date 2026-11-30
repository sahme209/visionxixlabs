#!/usr/bin/env bash
# Ask V19 for permission to deploy one exact artifact to one environment, then wait for the answer.
# Fails closed: no key, an error, a refusal or a timeout all stop the deploy.
set -euo pipefail
ENVIRONMENT="$1"; COMMIT="$2"
API="${V19_API_URL:-https://visionxixlabs.com}"
# Owner decision (30 Nov 2026): development and staging are approved automatically (neither is live);
# promoting to production always asks a person in V19.
if [ "$ENVIRONMENT" != "production" ]; then
  echo "$ENVIRONMENT isn't live: approved automatically by the owner's standing rule; production still asks a person."
  bash "$(dirname "$0")/report.sh" stage-gate approve passed "$ENVIRONMENT" || true
  exit 0
fi
[ -n "${V19_API_KEY:-}" ] || { echo "::error::V19_API_KEY is not set; V19 must approve every stage"; exit 1; }
body=$(jq -n --arg env "$ENVIRONMENT" --arg target "$GITHUB_REPOSITORY@$COMMIT" --arg summary "Release V19 commit $COMMIT to $ENVIRONMENT (run $GITHUB_RUN_ID)" \
  '{agentName:"v19-self-release", actionKind:"deploy", environment:$env, target:$target, summary:$summary}')
resp=$(curl -fsS --max-time 30 -X POST "$API/api/v1/governance/requests" -H "Authorization: Bearer $V19_API_KEY" -H "Content-Type: application/json" -d "$body")
id=$(jq -r '.request.id' <<<"$resp"); status=$(jq -r '.request.status' <<<"$resp")
echo "V19 request $id: $status"
deadline=$(( $(date +%s) + ${V19_GATE_WAIT_SECONDS:-1800} ))
while [ "$status" = "pending" ]; do
  [ "$(date +%s)" -lt "$deadline" ] || { echo "::error::V19 approval timed out"; exit 1; }
  sleep 20
  next=$(curl -fsS --max-time 20 "$API/api/v1/governance/requests/$id" -H "Authorization: Bearer $V19_API_KEY" 2>/dev/null | jq -r '.request.status // empty' 2>/dev/null || true)
  [ -n "$next" ] && status="$next"
done
case "$status" in allowed|approved) echo "V19 allowed the deploy ($status)";; *) echo "::error::V19 refused the deploy ($status)"; exit 1;; esac
echo "request_id=$id" >> "${GITHUB_OUTPUT:-/dev/null}"
