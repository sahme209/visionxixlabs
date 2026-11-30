#!/usr/bin/env bash
# Health check one V19 deployment: key pages and APIs answer as expected. Reports to V19.
# Usage: health.sh <base-url> <environment>.
set -euo pipefail
BASE="${1%/}"; ENVIRONMENT="$2"
# Preview and staged builds sit behind Vercel deployment protection, which V19 does not weaken.
# For them, require Vercel to report the deployment Ready; the live site gets the full page checks.
if [ "$ENVIRONMENT" != "production" ] && [ -z "${VERCEL_AUTOMATION_BYPASS_SECRET:-}" ]; then
  out=$(npx --yes "${VERCEL_CLI:-vercel@50.1.6}" inspect "$BASE" --token "$VERCEL_TOKEN" ${VERCEL_ORG_ID:+--scope "$VERCEL_ORG_ID"} 2>&1 || true)
  state=$(awk '/status/ {print $NF; exit}' <<<"$out")
  echo "Vercel reports $BASE as: ${state:-unknown}"
  [ -n "$state" ] || { echo "vercel inspect said:"; tail -n 5 <<<"$out"; }
  if [ "$state" = "Ready" ]; then bash "$(dirname "$0")/report.sh" stage-health verify passed "$ENVIRONMENT"; exit 0; fi
  bash "$(dirname "$0")/report.sh" stage-health verify failed "$ENVIRONMENT"; exit 1
fi
hdr=(); [ -n "${VERCEL_AUTOMATION_BYPASS_SECRET:-}" ] && hdr=(-H "x-vercel-protection-bypass: $VERCEL_AUTOMATION_BYPASS_SECRET")
fail=0
expect() { # path expected-status
  local code; code=$(curl -s -o /dev/null -w '%{http_code}' ${hdr[@]+"${hdr[@]}"} --max-time 30 "$BASE$1" || echo 000)
  if [ "$code" = "$2" ]; then echo "ok   $code $1"; else echo "FAIL $code $1 (wanted $2)"; fail=1; fi
}
for attempt in 1 2 3; do
  fail=0
  expect / 200; expect /plans 200; expect /terms 200; expect /docs/releaseops 200; expect /auth/signin 200
  expect "/api/desktop/download?platform=mac-arm" 302
  expect "/api/desktop/environments/service-targets?environmentId=x" 401
  overall=$(curl -s ${hdr[@]+"${hdr[@]}"} --max-time 30 "$BASE/api/status" | jq -r '.overall // "unknown"' 2>/dev/null || echo unknown)
  echo "status overall: $overall"; [ "$overall" = "major_outage" ] && fail=1
  [ "$fail" = 0 ] && break
  sleep 20
done
if [ "$fail" = 0 ]; then bash "$(dirname "$0")/report.sh" stage-health verify passed "$ENVIRONMENT"; else bash "$(dirname "$0")/report.sh" stage-health verify failed "$ENVIRONMENT"; exit 1; fi
