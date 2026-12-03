#!/usr/bin/env bash
# V19 approval gate for publishing a desktop release (used only when V19 started the release).
#
#   gate.sh request <release-tag> <source-sha> <candidate-manifest-file>   ask V19, wait for a person's decision
#   gate.sh outcome <succeeded|failed|abandoned> [detail]                   report what happened after the decision
#
# The request names the exact verified candidate: tag, source commit, build run and the SHA-256 of the
# candidate manifest (which lists every installer's own SHA-256). Approving it in V19 approves those bytes.
# Fails closed: no key, an API error, a refusal, an expiry, a freeze or a timeout all stop the publication.
# Nothing in this script can approve; only a workspace owner or admin can, in V19.
set -euo pipefail
API="${V19_API_URL:-https://visionxixlabs.com}"
KEY="${V19_DESKTOP_RELEASE_API_KEY:-${V19_API_KEY:-}}"
STATE="${RUNNER_TEMP:-/tmp}/v19-desktop-release-gate"

api() { # method path [body]
  local out code
  out=$(curl -sS --max-time 30 -w '\n%{http_code}' -X "$1" "$API$2" -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" ${3:+-d "$3"}) || return 1
  code=$(tail -n1 <<<"$out")
  sed '$d' <<<"$out"
  [[ "$code" =~ ^2 ]]
}

case "${1:-}" in
  request)
    TAG="$2"; SHA="$3"; MANIFEST="$4"
    [ -n "$KEY" ] || { echo "::error::V19_API_KEY is not set, so V19 cannot approve this release. Nothing was published."; exit 1; }
    [[ "$TAG" =~ ^desktop-v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "::error::invalid release tag"; exit 1; }
    [[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "::error::invalid source commit"; exit 1; }
    [ -f "$MANIFEST" ] || { echo "::error::candidate manifest missing"; exit 1; }
    manifest_sha=$(sha256sum "$MANIFEST" | cut -d' ' -f1)
    assets=$(jq -r '.assets | length' "$MANIFEST")
    run_url="${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY:-}/actions/runs/${GITHUB_RUN_ID:-}"
    summary="Publish desktop $TAG to customers: $assets verified files (macOS signed and notarized, Windows, Linux, SBOM), built from commit ${SHA:0:12}. Candidate manifest sha256 $manifest_sha. Build run: $run_url (run ${GITHUB_RUN_ID:-0})"
    body=$(jq -n --arg target "${GITHUB_REPOSITORY:-sahme209/visionxixlabs}@$TAG ($SHA)" --arg summary "$summary" \
      '{agentName:"v19-desktop-release", actionKind:"deploy", environment:"production", target:$target, summary:$summary}')
    resp=$(api POST /api/v1/governance/requests "$body") || { echo "::error::V19 did not accept the approval request: $(jq -r '.error // empty' <<<"$resp" 2>/dev/null)"; exit 1; }
    id=$(jq -r '.request.id // empty' <<<"$resp")
    [[ "$id" =~ ^[A-Za-z0-9_-]{1,64}$ ]] || { echo "::error::V19 returned no request id"; exit 1; }
    mkdir -p "$STATE"; printf '%s' "$id" > "$STATE/request-id"
    echo "Asked V19 to approve $TAG (request $id). Approve or reject it in V19: Agent gateway, or the run map for this run."
    echo "request_id=$id" >> "${GITHUB_OUTPUT:-/dev/null}"
    deadline=$(( $(date +%s) + ${V19_GATE_WAIT_SECONDS:-20700} ))
    while :; do
      view=$(jq -c '.request // empty' <<<"$resp" 2>/dev/null || true)
      status=$(jq -r '.status // empty' <<<"$view"); proceed=$(jq -r '.mayProceed // false' <<<"$view")
      if [ "$proceed" = true ]; then
        [ "$(jq -r '.policyDecision // empty' <<<"$view")" != allow ] || { echo "::error::V19 allowed this release by policy without a person. Publishing customer installers always needs a person's approval."; exit 1; }
        echo "V19 approved $TAG ($status)${view:+: $(jq -r '.decisionNote // empty' <<<"$view")}"; exit 0
      fi
      case "$status" in
        pending|"") ;;
        *) echo "::error::V19 did not approve $TAG (status $status, reason $(jq -r '.reason // "none"' <<<"$view")). Nothing was published."; exit 1 ;;
      esac
      [ "$(date +%s)" -lt "$deadline" ] || { echo "::error::No decision in V19 before this job's time limit. Nothing was published; re-run the publish job to ask again."; exit 1; }
      sleep "${V19_GATE_POLL_SECONDS:-20}"
      if resp=$(api GET "/api/v1/governance/requests/$id" 2>/dev/null); then poll_errors=0; else
        # A refused read (wrong key, missing scope) never turns into an approval: stop instead of waiting hours.
        err=$(jq -r '.error // empty' <<<"$resp" 2>/dev/null || true)
        case "$err" in missing_scope|unknown_token|token_expired|token_revoked|ip_not_allowed|commercial_access_required|not_found) echo "::error::V19 refused to show the decision on request $id ($err). The key needs governance:read or governance:request. Nothing was published."; exit 1;; esac
        poll_errors=$(( ${poll_errors:-0} + 1 ))
        [ "$poll_errors" -lt 15 ] || { echo "::error::V19 could not be reached for 15 checks in a row. Nothing was published."; exit 1; }
        echo "::warning::Could not read request $id from V19 (${err:-no response}); trying again."
      fi
    done
    ;;
  outcome)
    OUTCOME="$2"; DETAIL="${3:-}"
    case "$OUTCOME" in succeeded|failed|abandoned) ;; *) echo "outcome must be succeeded, failed or abandoned"; exit 1;; esac
    [ -n "$KEY" ] && [ -f "$STATE/request-id" ] || { echo "No V19 request to report on."; exit 0; }
    id=$(cat "$STATE/request-id")
    # Best-effort: the publication already happened (or didn't); this only records it in V19.
    if api POST "/api/v1/governance/requests/$id/outcome" "$(jq -n --arg o "$OUTCOME" --arg d "$DETAIL" '{outcome:$o, detail:$d}')" >/dev/null; then
      echo "Reported $OUTCOME to V19 for request $id."
    else
      echo "::warning::V19 did not record the outcome for request $id."
    fi
    ;;
  *) echo "usage: gate.sh request <tag> <sha> <manifest> | gate.sh outcome <succeeded|failed|abandoned> [detail]"; exit 2 ;;
esac
