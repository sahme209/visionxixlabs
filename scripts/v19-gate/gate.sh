#!/usr/bin/env bash
# V19 approval gate for any protected job, on GitHub or on V19 Code (Forgejo/Gitea).
#
# GitHub protects jobs with environment reviewers. Forgejo and Gitea have no environment reviewers, so on
# those servers a protected job calls this script before it touches anything, and a person approves the
# exact job in V19 (audited, with the commit and run in the request).
#
#   gate.sh request <job-name> <environment> <summary>   ask V19, wait for a person's decision
#   gate.sh outcome <succeeded|failed|abandoned> [detail]   report what happened after the decision
#
# The request names the run's commit, or V19_GATE_COMMIT when the job releases a different commit.
#
# Fails closed: no key, an API error, a refusal, an expiry, a timeout or an approval given by policy
# alone (no person) all stop the job. Nothing in this script can approve; only a person can, in V19.
set -euo pipefail
API="${V19_API_URL:-https://visionxixlabs.com}"
KEY="${V19_API_KEY:-}"
STATE="${RUNNER_TEMP:-/tmp}/v19-gate"

api() { # method path [body]
  local out code
  out=$(curl -sS --max-time 30 -w '\n%{http_code}' -X "$1" "$API$2" -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" ${3:+-d "$3"}) || return 1
  code=$(tail -n1 <<<"$out")
  sed '$d' <<<"$out"
  [[ "$code" =~ ^2 ]]
}

case "${1:-}" in
  request)
    [ "$#" -eq 4 ] || { echo "usage: gate.sh request <job-name> <environment> <summary>"; exit 2; }
    JOB="$2"; ENVIRONMENT="$3"; WHAT="$4"
    [ -n "$KEY" ] || { echo "::error::V19_API_KEY is not set, so V19 cannot approve this job. Nothing was changed."; exit 1; }
    [[ "$API" =~ ^https:// || "$API" =~ ^http://(localhost|127\.0\.0\.1)(:[0-9]+)?$ ]] || { echo "::error::V19_API_URL must use https"; exit 1; }
    [[ "$JOB" =~ ^[a-z0-9][a-z0-9-]{0,63}$ ]] || { echo "::error::invalid job name"; exit 1; }
    case "$ENVIRONMENT" in development|staging|production) ;; *) echo "::error::environment must be development, staging or production"; exit 1;; esac
    [ -n "$WHAT" ] && [ "${#WHAT}" -le 500 ] || { echo "::error::summary must be 1 to 500 characters"; exit 1; }
    SHA="${V19_GATE_COMMIT:-${GITHUB_SHA:-}}"   # the commit being released, when it is not the run's own
    [[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "::error::no source commit for this job"; exit 1; }
    REPO="${GITHUB_REPOSITORY:-}"; REF="${GITHUB_REF:-}"
    run_url="${GITHUB_SERVER_URL:-}/${REPO}/actions/runs/${GITHUB_RUN_ID:-}"
    summary="$WHAT. Commit ${SHA:0:12} on ${REF:-unknown ref}, started by ${GITHUB_ACTOR:-unknown}. Run: $run_url"
    body=$(jq -n --arg agent "$JOB" --arg env "$ENVIRONMENT" --arg target "$REPO@$SHA" --arg summary "$summary" \
      '{agentName:$agent, actionKind:"deploy", environment:$env, target:$target, summary:$summary}')
    resp=$(api POST /api/v1/governance/requests "$body") || { echo "::error::V19 did not accept the approval request: $(jq -r '.error // empty' <<<"$resp" 2>/dev/null)"; exit 1; }
    id=$(jq -r '.request.id // empty' <<<"$resp")
    [[ "$id" =~ ^[A-Za-z0-9_-]{1,64}$ ]] || { echo "::error::V19 returned no request id"; exit 1; }
    mkdir -p "$STATE"; printf '%s' "$id" > "$STATE/request-id"
    echo "Asked V19 to approve $JOB on $ENVIRONMENT (request $id). Approve or reject it in V19 under Agent gateway."
    echo "request_id=$id" >> "${GITHUB_OUTPUT:-/dev/null}"
    deadline=$(( $(date +%s) + ${V19_GATE_WAIT_SECONDS:-3300} ))
    poll_errors=0
    while :; do
      view=$(jq -c '.request // empty' <<<"$resp" 2>/dev/null || true)
      status=$(jq -r '.status // empty' <<<"$view" 2>/dev/null || true)
      if [ "$(jq -r '.mayProceed // false' <<<"$view" 2>/dev/null || echo false)" = true ]; then
        [ "$(jq -r '.policyDecision // empty' <<<"$view")" != allow ] || { echo "::error::V19 allowed this job by policy without a person. Protected jobs always need a person's approval."; exit 1; }
        echo "V19 approved $JOB ($status)."; exit 0
      fi
      case "$status" in
        pending|"") ;;
        *) echo "::error::V19 did not approve $JOB (status $status, reason $(jq -r '.reason // "none"' <<<"$view")). Nothing was changed."; exit 1 ;;
      esac
      [ "$(date +%s)" -lt "$deadline" ] || { echo "::error::No decision in V19 in time. Nothing was changed; re-run the job to ask again."; exit 1; }
      sleep "${V19_GATE_POLL_SECONDS:-20}"
      if resp=$(api GET "/api/v1/governance/requests/$id" 2>/dev/null); then poll_errors=0; else
        # A refused read (wrong key, missing scope) never turns into an approval: stop instead of waiting.
        err=$(jq -r '.error // empty' <<<"$resp" 2>/dev/null || true)
        case "$err" in missing_scope|unknown_token|token_expired|token_revoked|ip_not_allowed|commercial_access_required|not_found) echo "::error::V19 refused to show the decision on request $id ($err). The key needs governance:request. Nothing was changed."; exit 1;; esac
        poll_errors=$(( poll_errors + 1 ))
        [ "$poll_errors" -lt 15 ] || { echo "::error::V19 could not be reached for 15 checks in a row. Nothing was changed."; exit 1; }
        echo "::warning::Could not read request $id from V19 (${err:-no response}); trying again."
        resp='{}'
      fi
    done
    ;;
  outcome)
    OUTCOME="${2:-}"; DETAIL="${3:-}"
    case "$OUTCOME" in succeeded|failed|abandoned) ;; *) echo "outcome must be succeeded, failed or abandoned"; exit 2;; esac
    [ -n "$KEY" ] && [ -f "$STATE/request-id" ] || { echo "No V19 request to report on."; exit 0; }
    id=$(cat "$STATE/request-id")
    # Best-effort: the job already ran (or didn't); this only records it in V19.
    if api POST "/api/v1/governance/requests/$id/outcome" "$(jq -n --arg o "$OUTCOME" --arg d "$DETAIL" '{outcome:$o, detail:$d}')" >/dev/null; then
      echo "Reported $OUTCOME to V19 for request $id."
    else
      echo "::warning::V19 did not record the outcome for request $id."
    fi
    ;;
  *) echo "usage: gate.sh request <job-name> <environment> <summary> | gate.sh outcome <succeeded|failed|abandoned> [detail]"; exit 2 ;;
esac
