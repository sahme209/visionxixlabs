/**
 * The GitHub Actions workflow a tenant adds so V19 can deploy an exact image digest to ECS
 * (build once, deploy the same bytes everywhere). Pure string template; no secrets.
 *
 * V19 dispatches it with the service target's role, region, cluster, service and container,
 * plus `image` = <imageRepository>@sha256:<digest> taken from the build-once check result CI
 * reported for the commit. The workflow:
 *   1. assumes the role through GitHub OIDC (no stored AWS keys);
 *   2. refuses an image that isn't pinned by digest;
 *   3. copies the service's current task definition, replaces only the named container's image,
 *      and registers that as a new revision;
 *   4. updates the service to it and waits for ECS steady state;
 *   5. if it doesn't stabilize, redeploys the previous task definition (which was itself pinned
 *      when deployed by this workflow) and fails.
 */
export const AWS_ECS_IMAGE_DEPLOY_WORKFLOW_FILENAME = "v19-deploy-aws-ecs-image.yml";

export const AWS_ECS_IMAGE_DEPLOY_WORKFLOW_TEMPLATE = `name: V19 AWS ECS image deploy

on:
  workflow_dispatch:
    inputs:
      role_arn:
        required: true
        type: string
      region:
        required: true
        type: string
      cluster:
        required: true
        type: string
      service:
        required: true
        type: string
      container:
        required: true
        type: string
      image:
        description: Image pinned by digest (repository@sha256:...)
        required: true
        type: string

permissions:
  id-token: write
  contents: read

concurrency:
  group: v19-ecs-\${{ inputs.role_arn }}-\${{ inputs.region }}-\${{ inputs.cluster }}-\${{ inputs.service }}
  cancel-in-progress: false

jobs:
  deploy:
    runs-on: ubuntu-latest
    env:
      AWS_MAX_ATTEMPTS: "1"
      ECS_CLUSTER: \${{ inputs.cluster }}
      ECS_SERVICE: \${{ inputs.service }}
      CONTAINER: \${{ inputs.container }}
      IMAGE: \${{ inputs.image }}
    steps:
      - name: Refuse an image that is not pinned by digest
        run: |
          if ! printf '%s' "$IMAGE" | grep -Eq '^[A-Za-z0-9./_:-]+@sha256:[a-f0-9]{64}$'; then
            echo "::error::image must be repository@sha256:<64 hex>"; exit 1
          fi

      - name: Configure AWS credentials (OIDC, no stored keys)
        uses: aws-actions/configure-aws-credentials@e1253824e5c10ff9df46874f81ed3ec929e19cfd # v6.3.0; reviewed full commit
        with:
          disable-retry: true
          translate-env-variables: false
          role-to-assume: \${{ inputs.role_arn }}
          aws-region: \${{ inputs.region }}

      - name: Register a task definition revision with the pinned image
        id: register
        run: |
          PREVIOUS_TASK_DEF=$(aws ecs describe-services --cluster "$ECS_CLUSTER" --services "$ECS_SERVICE" --query 'services[0].taskDefinition' --output text)
          echo "previous_task_def=$PREVIOUS_TASK_DEF" >> "$GITHUB_OUTPUT"
          aws ecs describe-task-definition --task-definition "$PREVIOUS_TASK_DEF" --query taskDefinition > current.json
          if ! jq -e --arg c "$CONTAINER" '.containerDefinitions | any(.name == $c)' current.json >/dev/null; then
            echo "::error::container $CONTAINER is not in the task definition"; exit 1
          fi
          jq --arg c "$CONTAINER" --arg img "$IMAGE" '
            .containerDefinitions |= map(if .name == $c then .image = $img else . end)
            | del(.taskDefinitionArn, .revision, .status, .requiresAttributes, .compatibilities, .registeredAt, .registeredBy, .deregisteredAt)
          ' current.json > next.json
          NEW_TASK_DEF=$(aws ecs register-task-definition --cli-input-json file://next.json --query 'taskDefinition.taskDefinitionArn' --output text)
          echo "new_task_def=$NEW_TASK_DEF" >> "$GITHUB_OUTPUT"

      - name: Deploy the new revision
        env:
          NEW_TASK_DEF: \${{ steps.register.outputs.new_task_def }}
        run: |
          aws ecs update-service --cluster "$ECS_CLUSTER" --service "$ECS_SERVICE" --task-definition "$NEW_TASK_DEF" --output text >/dev/null

      - name: Wait for the new deployment to stabilize
        id: wait
        continue-on-error: true
        run: aws ecs wait services-stable --cluster "$ECS_CLUSTER" --services "$ECS_SERVICE"

      - name: Roll back - deployment did not stabilize
        if: steps.wait.outcome == 'failure'
        env:
          PREVIOUS_TASK_DEF: \${{ steps.register.outputs.previous_task_def }}
        run: |
          echo "::error::Deployment did not stabilize. Rolling back to the previous task definition."
          aws ecs update-service --cluster "$ECS_CLUSTER" --service "$ECS_SERVICE" --task-definition "$PREVIOUS_TASK_DEF" --output text >/dev/null
          aws ecs wait services-stable --cluster "$ECS_CLUSTER" --services "$ECS_SERVICE"
          exit 1

      - name: Deployment stabilized
        if: steps.wait.outcome == 'success'
        run: echo "Deployed $IMAGE to $ECS_SERVICE."
`;
