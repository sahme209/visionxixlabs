#!/usr/bin/env bash
# V19 change watch for Google Cloud: sends this project's Admin Activity audit log (successful changes)
# to V19 so it can flag production changes no V19 deployment explains. No V19 API key is stored in
# Google Cloud: Pub/Sub signs each delivery with a Google OIDC token for a service account in this project.
#
# Usage (Cloud Shell works):  bash v19-change-watch.sh <PROJECT_ID> <V19_WORKSPACE_ID>
# Remove everything again:    bash v19-change-watch.sh <PROJECT_ID> <V19_WORKSPACE_ID> --remove
#
# Creates in <PROJECT_ID>: Pub/Sub topic and push subscription "v19-change-watch", a Logging sink
# "v19-change-watch" (Admin Activity entries only), and a service account "v19-change-watch" with no
# roles on the project (it is only used to sign deliveries). Pub/Sub and Logging charge per volume;
# Admin Activity logs are usually a few MB a month. Then tag the V19 environment cloud:gcp-<PROJECT_ID>.
set -euo pipefail

PROJECT="${1:?usage: v19-change-watch.sh PROJECT_ID V19_WORKSPACE_ID [--remove]}"
WORKSPACE="${2:?usage: v19-change-watch.sh PROJECT_ID V19_WORKSPACE_ID [--remove]}"
MODE="${3:-}"
ENDPOINT="${V19_ENDPOINT:-https://visionxixlabs.com/api/v1/changes/observed/gcp}"
NAME="v19-change-watch"
SA="${NAME}@${PROJECT}.iam.gserviceaccount.com"

[[ "$PROJECT" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]] || { echo "Not a project ID: $PROJECT" >&2; exit 2; }
[[ "$WORKSPACE" =~ ^[A-Za-z0-9_-]{6,64}$ ]] || { echo "Not a V19 workspace ID: $WORKSPACE" >&2; exit 2; }
g() { gcloud --project="$PROJECT" --quiet "$@"; }

if [[ "$MODE" == "--remove" ]]; then
  g logging sinks delete "$NAME" || true
  g pubsub subscriptions delete "$NAME" || true
  g pubsub topics delete "$NAME" || true
  g iam service-accounts delete "$SA" || true
  echo "Removed the V19 change watch from $PROJECT."
  exit 0
fi

g services enable pubsub.googleapis.com logging.googleapis.com iam.googleapis.com
g iam service-accounts describe "$SA" >/dev/null 2>&1 || g iam service-accounts create "$NAME" --display-name="V19 change watch (signs deliveries only)"
g pubsub topics describe "$NAME" >/dev/null 2>&1 || g pubsub topics create "$NAME"

# Pub/Sub's own service agent must be able to mint tokens for the signing account.
NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')"
g iam service-accounts add-iam-policy-binding "$SA" \
  --member="serviceAccount:service-${NUMBER}@gcp-sa-pubsub.iam.gserviceaccount.com" \
  --role="roles/iam.serviceAccountTokenCreator" >/dev/null

FILTER='logName="projects/'"$PROJECT"'/logs/cloudaudit.googleapis.com%2Factivity" AND severity<ERROR'
if g logging sinks describe "$NAME" >/dev/null 2>&1; then
  g logging sinks update "$NAME" "pubsub.googleapis.com/projects/${PROJECT}/topics/${NAME}" --log-filter="$FILTER"
else
  g logging sinks create "$NAME" "pubsub.googleapis.com/projects/${PROJECT}/topics/${NAME}" --log-filter="$FILTER"
fi
WRITER="$(g logging sinks describe "$NAME" --format='value(writerIdentity)')"
g pubsub topics add-iam-policy-binding "$NAME" --member="$WRITER" --role="roles/pubsub.publisher" >/dev/null

PUSH=(--push-endpoint="$ENDPOINT" --push-auth-service-account="$SA" --push-auth-token-audience="v19-change-watch:${WORKSPACE}" --ack-deadline=30 --message-retention-duration=7d --min-retry-delay=10s --max-retry-delay=600s)
if g pubsub subscriptions describe "$NAME" >/dev/null 2>&1; then
  g pubsub subscriptions update "$NAME" "${PUSH[@]}"
else
  g pubsub subscriptions create "$NAME" --topic="$NAME" "${PUSH[@]}"
fi

echo "Done. Changes in $PROJECT now reach V19 workspace $WORKSPACE."
echo "Tag the V19 production environment cloud:gcp-${PROJECT}, and add deployer:<service account> for the identity your deployments use."
