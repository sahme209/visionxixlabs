/**
 * The workflow_dispatch contract every generated deploy template shares with V19. Pure.
 *
 * V19 starts a workflow target with four inputs: environment, commit, digest and v19_execution, plus
 * v19_variables (the environment's resolved variables as one JSON object) when the environment is tagged
 * workflow-variables:on (see governedDeploy.ts and the "workflow targets" docs). GitHub refuses a dispatch
 * that sends an input the workflow does not declare, or leaves out one it marks required, so every
 * generated template declares all five as optional, and loads v19_variables into the job's environment
 * when it is sent. Its own artifact input is optional too: when V19 dispatches, the template derives
 * what to deploy from the commit V19 checked (the image by digest, or the AMI or instance template the
 * build tagged with that commit). A person can still start the workflow by hand with the artifact.
 *
 * Deploys `inputs.commit`, not the workflow's own commit: for a rollback V19 starts the workflow from the
 * branch head and passes the earlier commit and digest.
 */

export type ArtifactSource = "image" | "ami" | "instance_template";

export interface DispatchArtifact {
  /** Workflow input a person can fill in when starting the workflow by hand. */
  input: "image" | "artifact";
  /** Environment variable the rest of the workflow reads. */
  variable: "IMAGE" | "ARTIFACT";
  description: string;
  source: ArtifactSource;
  /** Bash check run on the resolved value before anything uses it. */
  check: string;
}

/** The `inputs:` block, indented to sit under `workflow_dispatch:`. */
export function v19DispatchInputsYaml(artifact: DispatchArtifact | null): string {
  const field = (name: string, description: string) => `
      ${name}:
        description: ${description}
        required: false
        type: string`;
  return `
    inputs:${field("environment", "V19 environment (sent by V19)")}${field("commit", "Commit to deploy (sent by V19; defaults to this run's commit)")}${field("digest", "Build digest V19 checked for that commit (sent by V19)")}${field("v19_execution", "V19 deployment record (sent by V19)")}${field("v19_variables", "Environment variables as a JSON object (sent by V19 with workflow-variables:on)")}${artifact ? field(artifact.input, `${artifact.description}. Leave empty when V19 starts this workflow`) : ""}`;
}

const DERIVE: Record<ArtifactSource, string> = {
  image: `if [ -n "$INPUT_DIGEST" ]; then
            [ -n "$IMAGE_REPOSITORY" ] || { echo "Set the V19_IMAGE_REPOSITORY repository variable (for example ghcr.io/acme/api) so the image can be found by digest."; exit 1; }
            VALUE="$IMAGE_REPOSITORY@$INPUT_DIGEST"
          fi`,
  ami: `VALUE=$(aws ec2 describe-images --owners self --filters "Name=tag:v19-commit,Values=$DEPLOY_COMMIT" --query 'sort_by(Images,&CreationDate)[-1].ImageId' --output text)
          [ "$VALUE" != "None" ] || VALUE=""`,
  instance_template: `VALUE=$(gcloud compute instance-templates list --filter="properties.labels.v19-commit=$DEPLOY_COMMIT" --sort-by=~creationTimestamp --limit=1 --format='value(name)')`,
};

const WHERE: Record<ArtifactSource, string> = {
  image: "no image was given and V19 sent no digest",
  ami: "no AMI is tagged v19-commit=$DEPLOY_COMMIT; tag the AMI your build makes with the commit",
  instance_template: "no instance template is labelled v19-commit=$DEPLOY_COMMIT; label the template your build makes with the commit",
};

/**
 * First step(s) of the job: validate what V19 sent, settle the commit to deploy (DEPLOY_COMMIT) and, for
 * templates with an artifact, the artifact itself. AMI and instance-template lookups need cloud access,
 * so `beforeLookup` (the sign-in step) runs between the commit check and the artifact lookup.
 */
export function v19ResolveSteps(artifact: DispatchArtifact | null, beforeLookup = ""): string {
  const commit = `      - name: Check what V19 sent
        env:
          INPUT_COMMIT: \${{ inputs.commit }}
          INPUT_DIGEST: \${{ inputs.digest }}
          INPUT_ENVIRONMENT: \${{ inputs.environment }}
          INPUT_EXECUTION: \${{ inputs.v19_execution }}
        run: |
          [ -z "$INPUT_COMMIT" ] || [[ "$INPUT_COMMIT" =~ ^[0-9a-f]{40}$ ]] || { echo "commit must be a full 40-character commit SHA."; exit 1; }
          [ -z "$INPUT_DIGEST" ] || [[ "$INPUT_DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "digest must look like sha256:<64 hex characters>."; exit 1; }
          [ -z "$INPUT_ENVIRONMENT" ] || [[ "$INPUT_ENVIRONMENT" =~ ^[a-z0-9][a-z0-9-]{0,62}$ ]] || { echo "environment is not a V19 environment name."; exit 1; }
          [ -z "$INPUT_EXECUTION" ] || [[ "$INPUT_EXECUTION" =~ ^[A-Za-z0-9_-]{1,64}$ ]] || { echo "v19_execution is not a V19 deployment record."; exit 1; }
          echo "DEPLOY_COMMIT=\${INPUT_COMMIT:-$GITHUB_SHA}" >> "$GITHUB_ENV"
          echo "DEPLOY_ENVIRONMENT=$INPUT_ENVIRONMENT" >> "$GITHUB_ENV"
          echo "Deploying commit \${INPUT_COMMIT:-$GITHUB_SHA}\${INPUT_ENVIRONMENT:+ to $INPUT_ENVIRONMENT}\${INPUT_EXECUTION:+ (V19 deployment $INPUT_EXECUTION)}."
${LOAD_VARIABLES_STEP}`;
  if (!artifact) return commit + beforeLookup;
  const v = artifact.variable;
  return commit + beforeLookup + `      - name: Resolve what to deploy
        env:
          INPUT_VALUE: \${{ inputs.${artifact.input} }}
          INPUT_DIGEST: \${{ inputs.digest }}${artifact.source === "image" ? "\n          IMAGE_REPOSITORY: ${{ vars.V19_IMAGE_REPOSITORY }}" : ""}
        run: |
          VALUE="$INPUT_VALUE"
          if [ -z "$VALUE" ]; then
          ${DERIVE[artifact.source]}
          fi
          [ -n "$VALUE" ] || { echo "Nothing to deploy: ${WHERE[artifact.source]}."; exit 1; }${artifact.source === "image" ? `
          if [ -n "$INPUT_DIGEST" ] && [[ "$VALUE" != *"@$INPUT_DIGEST" ]]; then echo "The image is not the digest V19 checked ($INPUT_DIGEST)."; exit 1; fi` : ""}
          ${v}="$VALUE"
          ${artifact.check}
          echo "${v}=$VALUE" >> "$GITHUB_ENV"
          echo "Deploying ${artifact.input} $VALUE."
`;
}

/**
 * Loads v19_variables into the job's environment. Names must be plain identifiers and may not replace
 * runner or workflow variables; each value is written with a random heredoc delimiter, so a value with
 * newlines can never add a variable of its own.
 */
export const LOAD_VARIABLES_STEP = `      - name: Load V19 variables
        if: \${{ inputs.v19_variables != '' }}
        env:
          INPUT_VARIABLES: \${{ inputs.v19_variables }}
          V19_EXECUTION: \${{ inputs.v19_execution }}
          V19_SECRETS_KEY: \${{ secrets.V19_SECRETS_KEY }}
          V19_URL: \${{ vars.V19_URL || 'https://visionxixlabs.com' }}
        run: |
          set -o pipefail
          jq -e 'type == "object" and all(.[]; type == "string")' <<<"$INPUT_VARIABLES" >/dev/null || { echo "v19_variables must be a JSON object of strings."; exit 1; }
          # Values of secret://v19/<name> are read from V19's secrets store for this deployment and masked.
          secrets='{}'
          if jq -e 'any(.[]; test("^secret://v19/"))' <<<"$INPUT_VARIABLES" >/dev/null; then
            [ -n "$V19_SECRETS_KEY" ] || { echo "Variables point at V19 secrets; add a V19_SECRETS_KEY repository secret (an API key with secrets:read)."; exit 1; }
            [[ "$V19_EXECUTION" =~ ^[A-Za-z0-9_-]{1,100}$ ]] || { echo "No V19 deployment id to read secrets for."; exit 1; }
            secrets=$(curl -fsS --max-time 20 -H "Authorization: Bearer $V19_SECRETS_KEY" "$V19_URL/api/v1/deployments/$V19_EXECUTION/secrets" | jq -c '.data.secrets') || { echo "V19 secrets could not be read."; exit 1; }
            while IFS= read -r line; do [ -n "$line" ] && echo "::add-mask::$line"; done < <(jq -r '.[] | split("\\n")[]' <<<"$secrets")
          fi
          loaded=()
          while IFS= read -r key; do
            [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]{0,99}$ ]] || { echo "Skipping a variable whose name can't be an environment variable."; continue; }
            case "$key" in GITHUB_*|RUNNER_*|ACTIONS_*|INPUT_*|DEPLOY_*|PATH|HOME|SHELL|ENV|BASH_ENV|NODE_OPTIONS|LD_*|DYLD_*|V19_SECRETS_KEY) echo "Skipping reserved name $key."; continue;; esac
            value=$(jq -r --arg k "$key" '.[$k]' <<<"$INPUT_VARIABLES")
            if [[ "$value" =~ ^secret://v19/([a-z0-9][a-z0-9._-]{0,62})$ ]]; then
              name="\${BASH_REMATCH[1]}"
              jq -e --arg n "$name" 'has($n)' <<<"$secrets" >/dev/null || { echo "V19 secret $name was not found for this environment."; exit 1; }
              value=$(jq -r --arg n "$name" '.[$n]' <<<"$secrets")
            fi
            delimiter="v19_$(openssl rand -hex 16)"
            { echo "$key<<$delimiter"; printf '%s\\n' "$value"; echo "$delimiter"; } >> "$GITHUB_ENV"
            loaded+=("$key")
          done < <(jq -r 'keys[]' <<<"$INPUT_VARIABLES")
          echo "Loaded V19 variables: \${loaded[*]}"
`;

/** `with:` lines for actions/checkout so the dispatched commit (not the branch head) is what gets deployed. */
export const CHECKOUT_DISPATCHED_COMMIT = `          ref: \${{ inputs.commit || github.sha }}`;
