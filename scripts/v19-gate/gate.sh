#!/usr/bin/env bash
# V19 approval gate for any protected job, on GitHub or on V19 Code (Forgejo/Gitea).
#
# GitHub protects jobs with environment reviewers. Forgejo and Gitea have no environment reviewers, so on
# those servers a protected job calls this script before it touches anything, and a person approves the
# exact job in V19 (audited, with the commit and run in the request).
#
#   gate.sh request <job-name> <environment> <summary>   ask V19, wait for a person's decision
#   gate.sh outcome <succeeded|failed|abandoned> [detail]   report what happened after the decision
#   gate.sh report-emergency [outcome] [detail]            re-send an emergency-change report V19 missed
#
# The request names the run's commit, or V19_GATE_COMMIT when the job releases a different commit.
#
# Fails closed: no key, an API error, a refusal, an expiry, a timeout or an approval given by policy
# alone (no person) all stop the job. Nothing in this script can approve; only a person can, in V19.
#
# Outage fallback (off unless a workspace owner turned it on): when V19_OUTAGE_FALLBACK holds a rule V19
# signed for this repository and environment, and V19_TRUSTED_KEY holds V19's published key
# (/api/trust/change-record-key), a job whose gate cannot reach V19 at all (no answer or a server error)
# for the rule's wait goes ahead as an emergency change. The gate records it in the job summary and
# reports it to V19 at `outcome`, where an owner or admin must review it. A V19 that answers (pending,
# rejected, expired, a refused key) is never an outage. Runbook: https://visionxixlabs.com/docs/break-glass
set -euo pipefail
API="${V19_API_URL:-https://visionxixlabs.com}"
KEY="${V19_API_KEY:-}"
STATE="${RUNNER_TEMP:-/tmp}/v19-gate"
mkdir -p "$STATE"
CODE_FILE="$STATE/last-code"

api() { # method path [body]; leaves the HTTP status in $STATE/last-code (000 = no answer)
  local out code
  out=$(curl -sS --max-time 30 -w '\n%{http_code}' -X "$1" "$API$2" -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" ${3:+-d "$3"}) || { printf '000' > "$CODE_FILE"; return 1; }
  code=$(tail -n1 <<<"$out")
  printf '%s' "$code" > "$CODE_FILE"
  sed '$d' <<<"$out"
  [[ "$code" =~ ^2 ]]
}
last_code() { cat "$CODE_FILE" 2>/dev/null || echo 000; }
# V19 is unreachable when it gave no answer or a server error. Any other answer means it is up.
outage() { local c; c=$(last_code); [[ "$c" == 000 || "$c" =~ ^5 ]]; }
iso() { jq -rn --argjson s "$1" '$s | todate'; }

FALLBACK_WAIT=""; FALLBACK_FILE=""; FALLBACK_ID=""
# Loads the outage fallback rule when it is signed by V19's key and covers this repository and environment.
load_fallback() { # repository environment
  local file="${V19_OUTAGE_FALLBACK:-}" trusted="${V19_TRUSTED_KEY:-}" d="$STATE/fallback" rule now
  [ -n "$file" ] || return 0
  [[ "$file" == \{* ]] || file=$(base64 -d <<<"$file" 2>/dev/null || true)
  off() { echo "::warning::Outage fallback is off for this job: $1"; return 0; }
  [ -n "$trusted" ] || { off "V19_OUTAGE_FALLBACK is set but V19_TRUSTED_KEY is not."; return 0; }
  jq -e '.format == "v19.signed_outage_fallback_rule" and (.rule | type == "string") and .signature.alg == "Ed25519"' >/dev/null 2>&1 <<<"$file" || { off "the rule is not a V19 signed outage fallback rule."; return 0; }
  [ "$(jq -r '.signature.publicKey' <<<"$file")" = "$trusted" ] || { off "the rule was not signed by the key in V19_TRUSTED_KEY."; return 0; }
  mkdir -p "$d"
  jq -j '.rule' <<<"$file" > "$d/rule.json"
  jq -r '.signature.value' <<<"$file" | base64 -d > "$d/sig.bin" 2>/dev/null || true
  # SubjectPublicKeyInfo for a raw Ed25519 key: fixed 12-byte prefix, then the 32 key bytes.
  { printf '\x30\x2a\x30\x05\x06\x03\x2b\x65\x70\x03\x21\x00'; base64 -d <<<"$trusted" 2>/dev/null; } > "$d/key.der"
  if ! { openssl pkey -pubin -inform DER -in "$d/key.der" -out "$d/key.pem" 2>/dev/null && openssl pkeyutl -verify -pubin -inkey "$d/key.pem" -rawin -in "$d/rule.json" -sigfile "$d/sig.bin" >/dev/null 2>&1; }; then
    off "the rule's signature does not verify."; return 0
  fi
  rule=$(cat "$d/rule.json"); now=$(date +%s)
  jq -e '.format == "v19.outage_fallback_rule" and .version == 1 and (.waitMinutes | type == "number" and . >= 5 and . <= 240 and . == floor)' >/dev/null 2>&1 <<<"$rule" || { off "the rule is malformed."; return 0; }
  [ "$(jq -r '.expiresAt | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601' <<<"$rule")" -gt "$now" ] || { off "the rule expired on $(jq -r '.expiresAt' <<<"$rule"). Ask a workspace owner for a new one."; return 0; }
  [ "$(jq -r '.issuedAt | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601' <<<"$rule")" -le $(( now + 300 )) ] || { off "the rule is not valid yet."; return 0; }
  jq -e --arg r "$(tr '[:upper:]' '[:lower:]' <<<"$1")" '.repositories | index($r) != null' >/dev/null <<<"$rule" || { off "the rule does not cover $1."; return 0; }
  jq -e --arg e "$2" '.environments | index($e) != null' >/dev/null <<<"$rule" || { off "the rule does not cover $2."; return 0; }
  FALLBACK_WAIT=$(jq -r '.waitMinutes' <<<"$rule"); FALLBACK_ID=$(jq -r '.ruleId' <<<"$rule"); FALLBACK_FILE="$file"
  echo "Outage fallback is on (rule $FALLBACK_ID, until $(jq -r '.expiresAt' <<<"$rule")): if V19 can't be reached for $FALLBACK_WAIT minutes, this job goes ahead and is recorded as an emergency change."
}

# Report the emergency change saved in $STATE/emergency.json, retrying while V19 is still unreachable.
report_emergency() { # outcome detail
  local body tries="${V19_GATE_REPORT_TRIES:-5}" i resp
  body=$(jq -c --arg o "${1:-}" --arg d "${2:-}" '. + {outcome: (if $o == "" then null else $o end), detail: (if $d == "" then null else $d end)}' "$STATE/emergency.json")
  for (( i = 1; i <= tries; i++ )); do
    if resp=$(api POST /api/v1/governance/emergency-changes "$body"); then
      echo "Reported the emergency change to V19 ($(jq -r '.id // empty' <<<"$resp")$(jq -r 'if (.flags // []) | length > 0 then ", flagged: " + (.flags | join(", ")) else "" end' <<<"$resp")). An owner or admin must review it in V19 under Agent gateway."
      return 0
    fi
    outage || { echo "::error::V19 refused the emergency-change report: $(jq -r '.error // empty' <<<"$resp" 2>/dev/null). Tell a workspace owner; the record is below."; break; }
    [ "$i" -lt "$tries" ] && sleep "${V19_GATE_REPORT_RETRY_SECONDS:-30}"
  done
  echo "::warning::V19 has not recorded this emergency change yet. Re-run 'scripts/v19-gate/gate.sh report-emergency' with the same RUNNER_TEMP, or give this record to a workspace owner:"
  cat "$STATE/emergency.json" | jq -c 'del(.rule)'
  return 1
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
    rm -f "$STATE/request-id" "$STATE/emergency.json"
    load_fallback "$REPO" "$ENVIRONMENT"
    deadline=$(( $(date +%s) + ${V19_GATE_WAIT_SECONDS:-3300} ))
    unreachable_since=""   # first failed call since V19 last answered at all
    id=""

    # V19 has been unreachable too long: go ahead under the fallback rule, or keep waiting, or stop.
    outage_step() {
      local now; now=$(date +%s)
      [ -n "$unreachable_since" ] || unreachable_since=$now
      if [ -n "$FALLBACK_WAIT" ] && [ $(( now - unreachable_since )) -ge $(( FALLBACK_WAIT * 60 )) ]; then
        jq -n --arg rule "$FALLBACK_FILE" --arg repository "$REPO" --arg environment "$ENVIRONMENT" --arg job "$JOB" --arg commit "$SHA" --arg ref "$REF" \
          --arg actor "${GITHUB_ACTOR:-}" --arg runUrl "$run_url" --arg requestId "$id" --arg since "$(iso "$unreachable_since")" --arg at "$(iso "$now")" --arg err "HTTP $(last_code)" \
          '{rule:$rule, repository:$repository, environment:$environment, job:$job, commit:$commit, ref:$ref, actor:$actor, runUrl:$runUrl, requestId:(if $requestId == "" then null else $requestId end), unreachableSince:$since, allowedAt:$at, lastError:$err}' > "$STATE/emergency.json"
        echo "::warning::EMERGENCY CHANGE: V19 could not be reached for $(( (now - unreachable_since) / 60 )) minutes, so $JOB goes ahead on $ENVIRONMENT under outage fallback rule $FALLBACK_ID without a person's decision. It will be reported to V19 for review."
        { echo "## Emergency change: V19 was unreachable"
          echo "$JOB ran on **$ENVIRONMENT** without a V19 decision under outage fallback rule \`$FALLBACK_ID\`."
          echo "V19 was unreachable from $(iso "$unreachable_since") to $(iso "$now") (last answer: HTTP $(last_code))."
          echo "Commit \`$SHA\`. An owner or admin must review it in V19 under Agent gateway once it is reported."; } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
        echo "emergency=true" >> "${GITHUB_OUTPUT:-/dev/null}"
        exit 0
      fi
      if [ -z "$FALLBACK_WAIT" ]; then return 1; fi   # no fallback: the caller fails closed as before
      if [ "$now" -ge "$deadline" ] && [ "$now" -ge $(( unreachable_since + FALLBACK_WAIT * 60 )) ]; then
        echo "::error::No decision in V19 in time. Nothing was changed; re-run the job to ask again."; exit 1
      fi
      echo "::warning::V19 can't be reached (HTTP $(last_code)) for $(( (now - unreachable_since) / 60 )) of $FALLBACK_WAIT minutes; trying again."
      return 0
    }

    until resp=$(api POST /api/v1/governance/requests "$body"); do
      if outage && outage_step; then sleep "${V19_GATE_POLL_SECONDS:-20}"; continue; fi
      echo "::error::V19 did not accept the approval request: $(jq -r '.error // empty' <<<"$resp" 2>/dev/null)"; exit 1
    done
    unreachable_since=""
    id=$(jq -r '.request.id // empty' <<<"$resp")
    [[ "$id" =~ ^[A-Za-z0-9_-]{1,64}$ ]] || { echo "::error::V19 returned no request id"; exit 1; }
    printf '%s' "$id" > "$STATE/request-id"
    echo "Asked V19 to approve $JOB on $ENVIRONMENT (request $id). Approve or reject it in V19 under Agent gateway."
    echo "request_id=$id" >> "${GITHUB_OUTPUT:-/dev/null}"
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
      # While V19 is unreachable the fallback rule's wait decides, not this job's wait limit.
      if [ -z "$unreachable_since" ] || [ -z "$FALLBACK_WAIT" ]; then
        [ "$(date +%s)" -lt "$deadline" ] || { echo "::error::No decision in V19 in time. Nothing was changed; re-run the job to ask again."; exit 1; }
      fi
      sleep "${V19_GATE_POLL_SECONDS:-20}"
      if resp=$(api GET "/api/v1/governance/requests/$id" 2>/dev/null); then poll_errors=0; unreachable_since=""; else
        # A refused read (wrong key, missing scope) never turns into an approval: stop instead of waiting.
        err=$(jq -r '.error // empty' <<<"$resp" 2>/dev/null || true)
        case "$err" in missing_scope|unknown_token|token_expired|token_revoked|ip_not_allowed|commercial_access_required|not_found) echo "::error::V19 refused to show the decision on request $id ($err). The key needs governance:request. Nothing was changed."; exit 1;; esac
        if outage && [ -n "$FALLBACK_WAIT" ]; then outage_step; resp='{}'; continue; fi
        outage || unreachable_since=""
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
    if [ -n "$KEY" ] && [ -f "$STATE/emergency.json" ]; then
      # Best-effort like any outcome: the job already ran. A missed report stays in the log and the job summary.
      report_emergency "$OUTCOME" "$DETAIL" || true
      exit 0
    fi
    [ -n "$KEY" ] && [ -f "$STATE/request-id" ] || { echo "No V19 request to report on."; exit 0; }
    id=$(cat "$STATE/request-id")
    # Best-effort: the job already ran (or didn't); this only records it in V19.
    if api POST "/api/v1/governance/requests/$id/outcome" "$(jq -n --arg o "$OUTCOME" --arg d "$DETAIL" '{outcome:$o, detail:$d}')" >/dev/null; then
      echo "Reported $OUTCOME to V19 for request $id."
    else
      echo "::warning::V19 did not record the outcome for request $id."
    fi
    ;;
  report-emergency)
    OUTCOME="${2:-}"; DETAIL="${3:-}"
    case "$OUTCOME" in ""|succeeded|failed|abandoned) ;; *) echo "outcome must be succeeded, failed or abandoned"; exit 2;; esac
    [ -n "$KEY" ] || { echo "::error::V19_API_KEY is not set."; exit 1; }
    [ -f "$STATE/emergency.json" ] || { echo "No emergency change to report in $STATE."; exit 0; }
    report_emergency "$OUTCOME" "$DETAIL"
    ;;
  *) echo "usage: gate.sh request <job-name> <environment> <summary> | gate.sh outcome <succeeded|failed|abandoned> [detail] | gate.sh report-emergency [outcome] [detail]"; exit 2 ;;
esac
