#!/usr/bin/env bash
# V19 governed deploy for GitHub Actions. Starts a deployment with POST /api/v1/deployments, waits for
# approval by retrying with the same Idempotency-Key (V19 returns the same deployment, never a second
# one), then follows GET /api/v1/deployments/{id} until it completes. Needs bash, curl and jq, which
# GitHub-hosted runners have. The API key is sent through a curl config on a file descriptor, so it
# never appears in a process list or the log.
set -euo pipefail

fail() { echo "::error title=V19 deploy::$1"; exit 1; }
out() { [ -n "${GITHUB_OUTPUT:-}" ] && printf '%s=%s\n' "$1" "$2" >> "$GITHUB_OUTPUT"; return 0; }
summary() { [ -n "${GITHUB_STEP_SUMMARY:-}" ] && printf '%s\n' "$1" >> "$GITHUB_STEP_SUMMARY"; return 0; }

command -v curl >/dev/null || fail "curl is required on the runner."
command -v jq >/dev/null || fail "jq is required on the runner."

: "${V19_API_KEY:?}" "${V19_ENVIRONMENT:?}" "${V19_REPOSITORY:?}" "${V19_IDEMPOTENCY_KEY:?}"
[ -n "$V19_API_KEY" ] || fail "api-key is empty. Store a V19 API key with the deploy:request scope as a secret and pass it in."
echo "::add-mask::$V19_API_KEY"

ENDPOINT="${V19_ENDPOINT:-https://visionxixlabs.com}"
ENDPOINT="${ENDPOINT%/}"
if [[ ! "$ENDPOINT" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?$ && ! "$ENDPOINT" =~ ^http://(localhost|127\.0\.0\.1)(:[0-9]+)?$ ]]; then
  fail "endpoint must be an https:// address with no path (http is allowed only for localhost)."
fi
[[ "$V19_ENVIRONMENT" =~ ^[a-z0-9][a-z0-9-]{0,62}$ ]] || fail "environment must be a V19 environment slug, for example production."
[[ "$V19_REPOSITORY" =~ ^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$ ]] || fail "repository must look like owner/name."
REF_KIND="${V19_REF_KIND:-branch}"
[[ "$REF_KIND" == "branch" || "$REF_KIND" == "tag" ]] || fail "ref-kind must be branch or tag."
TIMEOUT_MINUTES="${V19_TIMEOUT_MINUTES:-60}"
POLL_SECONDS="${V19_POLL_SECONDS:-15}"
[[ "$TIMEOUT_MINUTES" =~ ^[0-9]+$ && "$TIMEOUT_MINUTES" -ge 1 && "$TIMEOUT_MINUTES" -le 1440 ]] || fail "timeout-minutes must be a whole number from 1 to 1440."
[[ "$POLL_SECONDS" =~ ^[0-9]+$ && "$POLL_SECONDS" -ge 1 && "$POLL_SECONDS" -le 300 ]] || fail "poll-seconds must be a whole number from 1 to 300."
KEY="$V19_IDEMPOTENCY_KEY"
[ "${#KEY}" -ge 8 ] && [ "${#KEY}" -le 200 ] || fail "idempotency-key (with the environment added) must be 8 to 200 characters."
DEADLINE=$(( $(date +%s) + TIMEOUT_MINUTES * 60 ))

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# api METHOD PATH [BODYFILE] -> prints the HTTP status (000 on a network error); body in $WORK/body.
api() {
  local method="$1" path="$2" data="${3:-}"
  local args=(-sS -o "$WORK/body" -w '%{http_code}' -X "$method" --max-time 30 -H "Accept: application/json")
  if [ -n "$data" ]; then args+=(-H "Content-Type: application/json" -H "Idempotency-Key: $KEY" --data-binary "@$data"); fi
  : > "$WORK/body"
  curl "${args[@]}" --config <(printf 'header = "Authorization: Bearer %s"\n' "$V19_API_KEY") "$ENDPOINT$path" 2>"$WORK/curl.err" || true
}
field() { jq -r "$1 // empty" "$WORK/body" 2>/dev/null || true; }
explain() { local e d; e="$(field .error)"; d="$(field '.message // .detail // .hint')"; printf '%s%s' "${e:-unexpected response}" "${d:+: $d}"; }
transient() { [[ "$1" == "000" || "$1" == "429" || "$1" == "503" ]]; }
out_of_time() { [ "$(date +%s)" -ge "$DEADLINE" ]; }

jq -n --arg repository "$V19_REPOSITORY" --arg environment "$V19_ENVIRONMENT" --arg ref "${V19_REF:-main}" \
  --arg refKind "$REF_KIND" --arg ticket "${V19_CHANGE_TICKET:-}" \
  '{repository: $repository, environment: $environment, ref: $ref, refKind: $refKind} + (if $ticket == "" then {} else {changeTicket: $ticket} end)' > "$WORK/request.json"

echo "Requesting a V19 deployment of $V19_REPOSITORY@${V19_REF:-main} to $V19_ENVIRONMENT."
announced=""
while :; do
  code="$(api POST /api/v1/deployments "$WORK/request.json")"
  if [[ "$code" == 2* ]]; then break; fi
  if [ "$code" = "409" ] && [ "$(field .error)" = "deploy_approval_required" ]; then
    approval="$(field .approvalRequestId)"
    out approval-request-id "$approval"
    if [ "${V19_WAIT_FOR_APPROVAL:-true}" != "true" ]; then
      fail "This deployment needs $(field .requiredApprovals) approval(s) for commit $(field .commitSha). Approve it in V19 (request ${approval:-unknown}), then re-run this job."
    fi
    if [ -z "$announced" ]; then
      echo "::notice title=V19 deploy::Waiting for $(field .requiredApprovals) approval(s) of commit $(field .commitSha) in V19 (request ${approval:-unknown}). The person who owns this API key cannot approve it."
      summary "Waiting for approval in V19: request \`${approval:-unknown}\`, commit \`$(field .commitSha)\`."
      announced=1
    fi
  elif transient "$code"; then
    echo "V19 is not reachable right now (HTTP $code); trying again with the same key."
  else
    fail "V19 refused the deployment (HTTP $code): $(explain)"
  fi
  out_of_time && fail "Timed out after $TIMEOUT_MINUTES minute(s) waiting for approval. Re-running this job keeps the same request."
  sleep "$POLL_SECONDS"
done

id="$(field .data.execution.id)"
[ -n "$id" ] || fail "V19 accepted the request but returned no deployment id."
status="$(field .data.execution.status)"
out deployment-id "$id"
out status "$status"
out workflow-url "$(field .data.execution.workflowUrl)"
[ "$(field .data.replayed)" = "true" ] && echo "V19 returned the deployment this run already started ($id); nothing new was deployed."
echo "V19 deployment $id started (status ${status:-unknown})."
summary "V19 deployment \`$id\` of \`$V19_REPOSITORY@${V19_REF:-main}\` to \`$V19_ENVIRONMENT\`."

if [ "${V19_WAIT_FOR_COMPLETION:-true}" != "true" ]; then exit 0; fi

while :; do
  code="$(api GET "/api/v1/deployments/$id")"
  if [[ "$code" == 2* ]]; then
    status="$(field .data.status)"
    out status "$status"
    url="$(field .data.workflowUrl)"; [ -n "$url" ] && out workflow-url "$url"
    if [ "$status" = "completed" ]; then
      conclusion="$(field .data.conclusion)"
      out conclusion "$conclusion"
      rollback="$(field .data.rollbackStatus)"
      summary "Result: **${conclusion:-unknown}**${rollback:+ (rollback: $rollback)}${url:+ · [workflow run]($url)}"
      [ "$conclusion" = "success" ] || fail "Deployment $id finished with ${conclusion:-no conclusion}${rollback:+ (rollback: $rollback)}."
      echo "Deployment $id succeeded."
      exit 0
    fi
  elif ! transient "$code"; then
    fail "Could not read deployment $id (HTTP $code): $(explain)"
  fi
  out_of_time && fail "Timed out after $TIMEOUT_MINUTES minute(s); deployment $id is still ${status:-running}. Check it in V19."
  sleep "$POLL_SECONDS"
done
