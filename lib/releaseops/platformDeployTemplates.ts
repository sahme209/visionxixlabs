/**
 * More deployment workflow templates (parity: Helm, Kustomize, Azure Web Apps, Azure Container Apps,
 * Kubernetes Services and Ingresses, AWS Auto Scaling groups, AWS SAM, Google Cloud Functions, Google managed instance groups, and plain
 * virtual machines over SSH, plus the Serverless Framework, Cloud Foundry and a GitOps repository image
 * commit). Pure.
 *
 * Same model as the Kubernetes and serverless templates: a GitHub Actions workflow the team commits to its
 * own repository, dispatched by V19 only after the environment's policy, checks, rings, change window and
 * approvals pass. Cloud access uses short-lived OIDC federation; cluster and SSH access stay in repository
 * secrets. V19 holds no credentials. Every template checks health and rolls back by itself on failure.
 * Only official CLIs and official actions pinned by full commit SHA are used. Every input is validated
 * here, and the dispatched artifact is validated inside the workflow before it reaches a shell.
 */

import { CHECKOUT_DISPATCHED_COMMIT, v19DispatchInputsYaml, v19ResolveSteps, type DispatchArtifact } from "./v19DispatchInputs";

export type PlatformTarget = "helm" | "kustomize" | "k8s_service_ingress" | "azure_web_app" | "azure_container_apps" | "aws_asg" | "aws_sam" | "serverless_framework" | "aws_cloudformation" | "aws_s3" | "terraform" | "gitops_image" | "cloud_foundry" | "gcp_functions" | "gcp_mig" | "ssh_vm";
export const PLATFORM_TARGETS: ReadonlyArray<{ id: PlatformTarget; label: string; summary: string; needs: string }> = [
  { id: "helm", label: "Helm chart", summary: "helm upgrade --install with --atomic and --wait: a release that does not become ready is rolled back to the previous revision automatically, and the release history is printed for the evidence.", needs: "name (release), namespace, path (chart folder in the repository)" },
  { id: "kustomize", label: "Kustomize", summary: "Set the image in a Kustomize overlay, apply it, wait for the Deployment, and undo the rollout if it does not become ready.", needs: "name (Deployment), namespace, path (overlay folder), imageName (image name in the base manifests)" },
  { id: "k8s_service_ingress", label: "Kubernetes Service and Ingress", summary: "Build a Service (port 80 to your container port) and, with a host, an Ingress with optional class and TLS secret, from form fields. The applied manifest and its difference from what is running go to the job summary. The run checks the Service has ready endpoints and the host answers the health path through the Ingress, and puts back what was there before if not.", needs: "name (Service), namespace, port (container port), selector (label such as app=api), host, ingressClass and tlsSecret (optional), healthPath" },
  { id: "azure_web_app", label: "Azure Web Apps", summary: "Deploy the container to a staging slot, check its health endpoint, then swap it into production; swap back to roll back.", needs: "name, resourceGroup, healthPath" },
  { id: "azure_container_apps", label: "Azure Container Apps", summary: "Create a new revision, send it a share of traffic, watch its health, then send it all traffic; traffic goes back to the previous revision if it is unhealthy. Needs multiple-revision mode.", needs: "name, resourceGroup" },
  { id: "aws_asg", label: "AWS Auto Scaling group", summary: "Add a launch template version with the new AMI and start an instance refresh with automatic rollback; the refresh rolls back by itself if instances fail health checks.", needs: "name (Auto Scaling group), region" },
  { id: "aws_sam", label: "AWS SAM", summary: "Build and deploy the SAM application from the dispatched commit through a CloudFormation change set; a failed stack update rolls back automatically.", needs: "name (stack), region, path (template folder)" },
  { id: "serverless_framework", label: "Serverless Framework", summary: "Run serverless deploy from the dispatched commit with the V19 environment as the stage (dev when started by hand); CloudFormation rolls a failed update back by itself, and the stack's outputs are reported to the V19 deployment. Version 4 needs a SERVERLESS_ACCESS_KEY secret; version 3 does not.", needs: "name (service name in serverless.yml), region, path (service folder), runtime (Serverless Framework version, for example 3.39.0)" },
  { id: "aws_cloudformation", label: "AWS CloudFormation", summary: "Create or update a stack from a template in the dispatched commit through a change set, with per-environment parameters from <template>.<environment>.json (a JSON object of name to value) when present; a failed update rolls back by itself. The stack's outputs are reported to the V19 deployment for the next stage.", needs: "name (stack), region, path (template file)" },
  { id: "aws_s3", label: "AWS S3 static files", summary: "Sync a build folder from the dispatched commit to a bucket (deleting files the release no longer has) and record which commit is live; a V19 rollback syncs the earlier commit's files.", needs: "name (bucket), region, path (build output folder)" },
  { id: "terraform", label: "Terraform", summary: "Install a signature-checked Terraform, plan the folder from the dispatched commit with that environment's <environment>.tfvars and <environment>.tfbackend when present, write the plan to the job summary and apply exactly that plan. A V19 rollback applies the earlier commit's configuration. Non-sensitive outputs are reported to the V19 deployment.", needs: "name (stack label), path (Terraform folder), runtime (Terraform version, for example 1.9.8), cloud (aws, azure, gcp or none) and region for aws" },
  { id: "gitops_image", label: "GitOps repository (Argo CD or Flux)", summary: "Commit the image V19 checked to a GitOps repository, in a Kustomize overlay or a Helm values file, as one commit that names the V19 deployment. Optionally wait until Argo CD has synced exactly that commit and reports it healthy, and revert the commit by itself if it does not. A V19 rollback commits the earlier image.", needs: "name (Argo CD application), gitopsRepo (owner/repo), gitopsBranch, path (overlay folder or values .yaml file), imageName (for an overlay) or valuesKey (for a values file)" },
  { id: "cloud_foundry", label: "Cloud Foundry (Tanzu Application Service)", summary: "Push the app from the dispatched commit with a rolling deployment, using manifest.yml and vars-<environment>.yml when present; the previous instances keep serving until the new ones are healthy, and a failed push is cancelled so they stay in place. The app is labelled with the commit.", needs: "name (app), path (app folder), cfOrg, cfSpace; V19_CF_API variable and CF_USERNAME, CF_PASSWORD secrets" },
  { id: "gcp_functions", label: "Google Cloud Functions", summary: "Deploy a 2nd gen function from the dispatched commit, check it is active, and send traffic back to the previous revision if it is not.", needs: "name, region, runtime, path (source folder)" },
  { id: "gcp_mig", label: "Google managed instance group", summary: "Roll the group to a new instance template one instance at a time with no capacity lost, wait until it is stable, and roll back to the previous template if it is not.", needs: "name (instance group), region" },
  { id: "ssh_vm", label: "Virtual machine (SSH)", summary: "Copy the release to a new folder on the server, switch the current link, restart the service and check its health; switch back and restart if the check fails. Host keys are verified.", needs: "host, user, appDir, service, port, healthPath, path (build output folder)" },
];

export interface PlatformTemplateInput {
  target: PlatformTarget; name?: string; namespace?: string; region?: string; resourceGroup?: string; path?: string; imageName?: string; valuesKey?: string;
  runtime?: string; gitopsRepo?: string; gitopsBranch?: string; cfOrg?: string; cfSpace?: string; selector?: string; ingressClass?: string; tlsSecret?: string; cloud?: "aws" | "azure" | "gcp" | "none"; host?: string; user?: string; appDir?: string; service?: string; port?: number; healthPath?: string; canaryPercent?: number; observeMinutes?: number;
}
export type PlatformTemplateResult = { ok: true; filename: string; yaml: string } | { ok: false; error: string };

// Official actions pinned by full commit SHA (tag in comment), never by tag alone.
const CHECKOUT = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1";
const AWS_CREDENTIALS = "aws-actions/configure-aws-credentials@45666896f5d8e0f10ae255413f3a4cdd03bdc8f5 # v6.3.1";
const GCP_AUTH = "google-github-actions/auth@7c6bc770dae815cd3e89ee6cdf493a5fab2cc093 # v3.0.0";
const AZURE_LOGIN = "azure/login@a641126d1b8aa4d1fa005f4f92df94a3a4c4c906 # v3.1.0";

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]{0,51}[a-z0-9])?$/;
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;
const REGION = /^[a-z0-9-]{2,30}$/;
const RG = /^[A-Za-z0-9._()-]{1,90}$/;
const REPO_PATH = /^(?!.*\.\.)(?!\/)[A-Za-z0-9._/-]{1,200}$/;
const HEALTH = /^\/[A-Za-z0-9/_.-]{0,100}$/;
const HOST = /^(?=.{1,253}$)[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
const UNIX_USER = /^[a-z_][a-z0-9_-]{0,31}$/;
const ABS_DIR = /^(?!.*\.\.)\/[A-Za-z0-9._/-]{1,150}$/;
const UNIT = /^[A-Za-z0-9@._-]{1,100}$/;
const VALUES_KEY = /^[A-Za-z][A-Za-z0-9]{0,40}(\.[A-Za-z][A-Za-z0-9]{0,40}){0,3}$/;
const IMAGE_NAME = /^[a-z0-9]([a-z0-9._/:-]{0,200})$/;
const RUNTIME = /^[a-z]+[0-9]{1,4}$/;
const STACK = /^[A-Za-z][A-Za-z0-9-]{0,127}$/;
const BUCKET = /^(?!xn--)(?!.*\.\.)[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const TF_VERSION = /^1\.\d{1,2}\.\d{1,2}$/;
// HashiCorp's release signing key (https://www.hashicorp.com/security). The workflow refuses any other key.
const HASHICORP_KEY_FINGERPRINT = "C874011F0AB405110D02105534365D9472D7468F";
const TEMPLATE_FILE = /\.(ya?ml|json|template)$/;
const GITHUB_REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const BRANCH = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*\.lock$)[A-Za-z0-9._/-]{1,100}(?<!\/)$/;
const VALUES_FILE = /\.ya?ml$/;
const SELECTOR = /^([a-z0-9]([-a-z0-9.]{0,61}[a-z0-9])?\/)?[A-Za-z0-9]([-A-Za-z0-9_.]{0,61}[A-Za-z0-9])?=[A-Za-z0-9]([-A-Za-z0-9_.]{0,61}[A-Za-z0-9])?$/;
const SLS_VERSION = /^[34]\.\d{1,3}\.\d{1,3}$/;
const CF_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const IMAGE_CHECK = `[[ "$ARTIFACT" =~ ^[a-z0-9]([a-z0-9._/:-]{0,250})(@sha256:[0-9a-f]{64})?$ ]] || { echo "Image reference is not allowed."; exit 1; }`;
const AMI_CHECK = `[[ "$ARTIFACT" =~ ^ami-[0-9a-f]{8,17}$ ]] || { echo "Enter an AMI id such as ami-0123456789abcdef0."; exit 1; }`;
const TEMPLATE_CHECK = `[[ "$ARTIFACT" =~ ^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$ ]] || { echo "Enter an instance template name."; exit 1; }`;

const image = (check: string): DispatchArtifact => ({ input: "artifact", variable: "ARTIFACT", description: "Container image to deploy (prefer a digest)", source: "image", check });
const ARTIFACT: Record<PlatformTarget, DispatchArtifact | null> = {
  helm: image(IMAGE_CHECK),
  kustomize: image(IMAGE_CHECK),
  k8s_service_ingress: null,
  azure_web_app: image(IMAGE_CHECK),
  azure_container_apps: image(IMAGE_CHECK),
  aws_asg: { input: "artifact", variable: "ARTIFACT", description: "AMI id to roll out (V19 finds the AMI tagged v19-commit with the commit)", source: "ami", check: AMI_CHECK },
  aws_sam: null,
  serverless_framework: null,
  aws_cloudformation: null,
  aws_s3: null,
  terraform: null,
  gitops_image: image(IMAGE_CHECK),
  cloud_foundry: null,
  gcp_functions: null,
  gcp_mig: { input: "artifact", variable: "ARTIFACT", description: "Instance template to roll out (V19 finds the template labelled v19-commit with the commit)", source: "instance_template", check: TEMPLATE_CHECK },
  ssh_vm: null,
};

/**
 * Reports named outputs to the V19 deployment so the next stage can read them (deploy:outputs key in a
 * V19_OUTPUTS_KEY secret). Skipped, not failed, when the run has no V19 deployment or the repository has
 * no key. `collect` is a shell pipeline that prints {"outputs": {name: value}}.
 */
function reportOutputs(what: string, collect: string): string {
  return `      - name: Report ${what} outputs to V19
        env:
          EXECUTION: \${{ inputs.v19_execution }}
          V19_OUTPUTS_KEY: \${{ secrets.V19_OUTPUTS_KEY }}
          V19_URL: \${{ vars.V19_URL || 'https://visionxixlabs.com' }}
        run: |
          if [ -z "$EXECUTION" ] || [ -z "$V19_OUTPUTS_KEY" ]; then echo "Not reporting outputs: needs a V19 deployment and a V19_OUTPUTS_KEY secret (an API key with deploy:outputs)."; exit 0; fi
          [[ "$EXECUTION" =~ ^[A-Za-z0-9_-]{1,64}$ ]] || { echo "v19_execution is not a V19 deployment record."; exit 1; }
          ${collect} > "$RUNNER_TEMP/v19-outputs.json"
          if [ "$(jq '.outputs | length' "$RUNNER_TEMP/v19-outputs.json")" -eq 0 ]; then echo "There are no outputs to report."; exit 0; fi
          curl -fsS --max-time 20 -X POST -H "Authorization: Bearer $V19_OUTPUTS_KEY" -H 'Content-Type: application/json' --data @"$RUNNER_TEMP/v19-outputs.json" "$V19_URL/api/v1/deployments/$EXECUTION/outputs" > /dev/null
          echo "Reported $(jq '.outputs | length' "$RUNNER_TEMP/v19-outputs.json") output(s) to V19."
`;
}

const clamp = (v: number | undefined, d: number, lo: number, hi: number) => Math.min(Math.max(Math.trunc(Number.isFinite(v) ? (v as number) : d), lo), hi);

export function platformDeployWorkflow(input: PlatformTemplateInput): PlatformTemplateResult {
  const target = PLATFORM_TARGETS.find((t) => t.id === input.target);
  if (!target) return { ok: false, error: `Choose one of: ${PLATFORM_TARGETS.map((t) => t.id).join(", ")}.` };
  const observe = clamp(input.observeMinutes, 5, 1, 60);
  const percent = clamp(input.canaryPercent, 10, 1, 50);
  const name = input.name ?? "";
  const k8s = input.target === "helm" || input.target === "kustomize" || input.target === "k8s_service_ingress";
  const nameOk = k8s ? DNS_LABEL.test(name) : input.target === "ssh_vm" ? true : input.target === "cloud_foundry" ? CF_NAME.test(name) : input.target === "aws_cloudformation" ? STACK.test(name) : input.target === "aws_s3" ? BUCKET.test(name) : NAME.test(name);
  if (!nameOk) return { ok: false, error: k8s ? "The name must be a Kubernetes name: lowercase letters, digits and hyphens." : input.target === "aws_cloudformation" ? "The stack name starts with a letter and uses letters, digits and hyphens." : input.target === "aws_s3" ? "Enter the bucket name: lowercase letters, digits, dots and hyphens." : "The name may use letters, digits, hyphens and underscores." };
  if (k8s && !DNS_LABEL.test(input.namespace ?? "")) return { ok: false, error: "Enter the Kubernetes namespace." };
  if ((["aws_asg", "aws_sam", "serverless_framework", "aws_cloudformation", "aws_s3", "gcp_functions", "gcp_mig"].includes(input.target) || (input.target === "terraform" && input.cloud === "aws")) && !REGION.test(input.region ?? "")) return { ok: false, error: "Enter a region such as us-east-1 or europe-west1." };
  if (input.target.startsWith("azure_") && !RG.test(input.resourceGroup ?? "")) return { ok: false, error: "Enter the Azure resource group." };
  const needsPath = ["helm", "kustomize", "aws_sam", "serverless_framework", "aws_cloudformation", "aws_s3", "terraform", "gitops_image", "cloud_foundry", "gcp_functions", "ssh_vm"].includes(input.target);
  const path = input.path ?? (input.target === "aws_sam" || input.target === "serverless_framework" || input.target === "cloud_foundry" || input.target === "gcp_functions" || input.target === "ssh_vm" || input.target === "terraform" ? "." : "");
  if (input.target === "aws_cloudformation" && !(REPO_PATH.test(path) && TEMPLATE_FILE.test(path))) return { ok: false, error: "The path is the template file in the repository, such as infra/stack.yaml." };
  if (needsPath && path !== "." && !REPO_PATH.test(path)) return { ok: false, error: "The path is a folder in the repository, such as charts/api, without .. or a leading /." };
  const health = input.healthPath ?? "/health";
  if (!HEALTH.test(health)) return { ok: false, error: "The health path must start with / and use only letters, digits and / _ . -" };

  const artifact = ARTIFACT[input.target];
  const tfCloud = input.target === "terraform" ? (input.cloud ?? "none") : null;
  if (tfCloud && !["aws", "azure", "gcp", "none"].includes(tfCloud)) return { ok: false, error: "Choose the cloud Terraform signs in to: aws, azure, gcp or none." };
  const gitops = input.target === "gitops_image";
  if (gitops && (!REPO_PATH.test(path) || path === ".")) return { ok: false, error: "The path is the overlay folder or values .yaml file in the GitOps repository, such as apps/api/prod or apps/api/values-prod.yaml." };
  const cf = input.target === "cloud_foundry";
  const cloud = !k8s && !gitops && !cf && input.target !== "ssh_vm" && tfCloud !== "none";
  const label = input.target === "ssh_vm" ? `${input.host ?? ""}` : input.namespace ? `${input.namespace}/${name}` : name;
  const header = `name: V19 ${target.label} deploy (${label})

# Generated by V19. Dispatched by V19 after its policy, checks and approvals pass.
# ${cf ? "Cloud Foundry access stays here: set the V19_CF_API repository variable and add CF_USERNAME and CF_PASSWORD secrets for a space-scoped deploy user." : gitops ? "GitOps repository access stays here: add a V19_GITOPS_TOKEN repository secret (a fine-grained token with contents: write on that one repository). Argo CD waiting is optional: V19_ARGOCD_SERVER variable and V19_ARGOCD_TOKEN secret (read-only)." : cloud ? "Cloud access uses short-lived OIDC federation set up in your cloud account; no keys are stored." : tfCloud === "none" ? "Provider credentials come from your Terraform backend and providers' own configuration; V19 holds none." : input.target === "ssh_vm" ? "Server access stays here: add SSH_PRIVATE_KEY and SSH_KNOWN_HOSTS repository secrets." : `Cluster access stays here: add a KUBE_CONFIG repository secret scoped to namespace ${input.namespace}.`}
on:
  workflow_dispatch:${v19DispatchInputsYaml(artifact)}

permissions:
  contents: read${cloud ? "\n  id-token: write" : ""}

concurrency:
  group: v19-${input.target.replace(/_/g, "-")}-${(input.target === "ssh_vm" ? input.host ?? "" : name).toLowerCase()}
  cancel-in-progress: false

jobs:
  deploy:
    runs-on: ubuntu-latest
    timeout-minutes: ${observe + 40}
    env:
      NAME: ${input.target === "ssh_vm" ? "release" : name}
    steps:
`;
  const checkout = `      - name: Check out the dispatched commit
        uses: ${CHECKOUT}
        with:
${CHECKOUT_DISPATCHED_COMMIT}
          persist-credentials: false
`;
  const kube = `      - name: Configure cluster access
        env:
          KUBE_CONFIG: \${{ secrets.KUBE_CONFIG }}
        run: |
          [ -n "$KUBE_CONFIG" ] || { echo "Add the KUBE_CONFIG repository secret."; exit 1; }
          mkdir -p "$HOME/.kube" && printf '%s' "$KUBE_CONFIG" > "$HOME/.kube/config" && chmod 600 "$HOME/.kube/config"
`;
  const aws = `      - name: Assume the deploy role (OIDC)
        uses: ${AWS_CREDENTIALS}
        with:
          role-to-assume: \${{ vars.V19_AWS_DEPLOY_ROLE_ARN }}
          aws-region: ${input.region}
`;
  const gcp = `      - name: Authenticate (Workload Identity Federation)
        uses: ${GCP_AUTH}
        with:
          workload_identity_provider: \${{ vars.V19_GCP_WORKLOAD_IDENTITY_PROVIDER }}
          service_account: \${{ vars.V19_GCP_DEPLOY_SERVICE_ACCOUNT }}
`;
  const azure = `      - name: Sign in to Azure (OIDC)
        uses: ${AZURE_LOGIN}
        with:
          client-id: \${{ vars.V19_AZURE_CLIENT_ID }}
          tenant-id: \${{ vars.V19_AZURE_TENANT_ID }}
          subscription-id: \${{ vars.V19_AZURE_SUBSCRIPTION_ID }}
`;
  // AMI and instance-template lookups need cloud access, so their sign-in runs before the lookup.
  const signInFirst = input.target === "aws_asg" ? aws : input.target === "gcp_mig" ? gcp : "";
  const ok = (body: string, file: string): PlatformTemplateResult => ({ ok: true, filename: `v19-${file}.yml`, yaml: header + v19ResolveSteps(artifact, signInFirst) + body });
  const ns = input.namespace;

  switch (input.target) {
    case "helm": {
      const key = input.valuesKey ?? "image";
      if (!VALUES_KEY.test(key)) return { ok: false, error: "The values key is a dotted chart value such as image or api.image." };
      return ok(checkout + kube + `      - name: Upgrade the release (rolls back by itself if it does not become ready)
        env:
          NS: ${ns}
          CHART: ${path}
        run: |
          [[ "\${ARTIFACT##*/}" == *:* || "$ARTIFACT" == *@sha256:* ]] || { echo "Give the image a tag or a digest."; exit 1; }
          if [[ "$ARTIFACT" == *@sha256:* ]]; then REPO="\${ARTIFACT%@*}"; SET="--set-string ${key}.digest=\${ARTIFACT#*@}"; else REPO="\${ARTIFACT%:*}"; SET="--set-string ${key}.tag=\${ARTIFACT##*:}"; fi
          helm dependency build "$CHART" || true
          helm upgrade --install "$NAME" "$CHART" --namespace "$NS" --atomic --wait --timeout ${observe + 5}m --history-max 20 --set-string ${key}.repository="$REPO" $SET
      - name: Record the release history
        if: always()
        env:
          NS: ${ns}
        run: helm history "$NAME" --namespace "$NS" --max 5 || true
`, `helm-${ns}-${name}`);
    }
    case "kustomize": {
      const imageName = input.imageName ?? "";
      if (!IMAGE_NAME.test(imageName)) return { ok: false, error: "Enter the image name used in the base manifests, such as ghcr.io/acme/api." };
      return ok(checkout + kube + `      - name: Set the image and apply the overlay
        env:
          NS: ${ns}
          OVERLAY: ${path}
          IMAGE_NAME: ${imageName}
        run: |
          (cd "$OVERLAY" && kustomize edit set image "$IMAGE_NAME=$ARTIFACT")
          kubectl apply -k "$OVERLAY" --namespace "$NS"
      - name: Wait for the Deployment and undo if it does not become ready
        env:
          NS: ${ns}
        run: |
          if ! kubectl -n "$NS" rollout status "deployment/$NAME" --timeout=${observe + 5}m; then
            echo "Rollout did not become ready; undoing."
            kubectl -n "$NS" rollout undo "deployment/$NAME"
            exit 1
          fi
`, `kustomize-${ns}-${name}`);
    }
    case "k8s_service_ingress": {
      const port = clamp(input.port, 8080, 1, 65535);
      const selector = input.selector ?? `app=${name}`;
      const host = input.host ?? "";
      const ingressClass = input.ingressClass ?? "";
      const tlsSecret = input.tlsSecret ?? "";
      if (!SELECTOR.test(selector)) return { ok: false, error: "The selector is one label such as app=api or app.kubernetes.io/name=api." };
      if (host && !HOST.test(host)) return { ok: false, error: "Enter the Ingress host name, such as api.acme.com, or leave it empty for a Service only." };
      if (ingressClass && !DNS_LABEL.test(ingressClass)) return { ok: false, error: "The ingress class is a Kubernetes name such as nginx." };
      if (tlsSecret && (!DNS_LABEL.test(tlsSecret) || !host)) return { ok: false, error: "The TLS secret is a Kubernetes name and needs an Ingress host." };
      const [selKey, selValue] = selector.split("=");
      const ingress = host ? `
          ---
          apiVersion: networking.k8s.io/v1
          kind: Ingress
          metadata:
            name: ${name}
            namespace: ${ns}
            labels: { app.kubernetes.io/managed-by: v19 }
            annotations: { v19.dev/commit: "$DEPLOY_COMMIT" }
          spec:${ingressClass ? `\n            ingressClassName: ${ingressClass}` : ""}${tlsSecret ? `\n            tls: [{ hosts: [${host}], secretName: ${tlsSecret} }]` : ""}
            rules:
              - host: ${host}
                http:
                  paths:
                    - { path: /, pathType: Prefix, backend: { service: { name: ${name}, port: { number: 80 } } } }` : "";
      return ok(kube + `      - name: Write the Service${host ? " and Ingress" : ""}
        run: |
          cat > "$RUNNER_TEMP/v19-network.yaml" <<V19
          apiVersion: v1
          kind: Service
          metadata:
            name: ${name}
            namespace: ${ns}
            labels: { app.kubernetes.io/managed-by: v19 }
            annotations: { v19.dev/commit: "$DEPLOY_COMMIT" }
          spec:
            type: ClusterIP
            selector: { ${selKey}: ${selValue} }
            ports:
              - { name: http, port: 80, targetPort: ${port}, protocol: TCP }${ingress}
          V19
      - name: Show what changes and save what is there now
        env:
          NS: ${ns}
        run: |
          {
            echo "### Applied manifest for $NAME at commit $DEPLOY_COMMIT"
            echo '\`\`\`yaml'; cat "$RUNNER_TEMP/v19-network.yaml"; echo '\`\`\`'
            echo "### Difference from what is running"
            echo '\`\`\`diff'; kubectl diff -f "$RUNNER_TEMP/v19-network.yaml" || true; echo '\`\`\`'
          } >> "$GITHUB_STEP_SUMMARY"
          : > "$RUNNER_TEMP/v19-previous.yaml"
          for kind in service${host ? " ingress" : ""}; do
            if kubectl -n "$NS" get "$kind" "$NAME" > /dev/null 2>&1; then
              { echo "---"; kubectl -n "$NS" get "$kind" "$NAME" -o yaml; } >> "$RUNNER_TEMP/v19-previous.yaml"
            else
              echo "$kind" >> "$RUNNER_TEMP/v19-new-kinds"
            fi
          done
      - name: Apply, check the Service has endpoints${host ? " and the host answers" : ""}, or put back what was there
        env:
          NS: ${ns}
          HOST: "${host}"
          HEALTH: ${health}
        run: |
          restore() {
            echo "$1; putting back what was there."
            if [ -s "$RUNNER_TEMP/v19-previous.yaml" ]; then kubectl apply -f "$RUNNER_TEMP/v19-previous.yaml" || true; fi
            if [ -f "$RUNNER_TEMP/v19-new-kinds" ]; then while read -r kind; do kubectl -n "$NS" delete "$kind" "$NAME" --ignore-not-found; done < "$RUNNER_TEMP/v19-new-kinds"; fi
            exit 1
          }
          kubectl apply -f "$RUNNER_TEMP/v19-network.yaml" || restore "Apply failed"
          for i in $(seq 1 ${observe * 6}); do
            READY=$(kubectl -n "$NS" get endpointslices -l "kubernetes.io/service-name=$NAME" -o jsonpath='{range .items[*].endpoints[*]}{.conditions.ready}{"\\n"}{end}' | grep -c true || true)
            if [ "$READY" -gt 0 ]; then break; fi
            [ "$i" -lt ${observe * 6} ] || restore "The Service has no ready endpoints; check the selector ${selector}"
            sleep 10
          done
          echo "The Service has $READY ready endpoint(s)."
          if [ -n "$HOST" ]; then
            for i in $(seq 1 ${observe * 6}); do
              ADDRESS=$(kubectl -n "$NS" get ingress "$NAME" -o jsonpath='{.status.loadBalancer.ingress[0].ip}{.status.loadBalancer.ingress[0].hostname}')
              if [ -n "$ADDRESS" ] && curl -fsS -o /dev/null --max-time 10 --connect-to "$HOST::$ADDRESS:" "${tlsSecret ? "https" : "http"}://$HOST$HEALTH" 2>/dev/null; then echo "$HOST answers on $ADDRESS."; exit 0; fi
              [ "$i" -lt ${observe * 6} ] || restore "$HOST did not answer \${HEALTH} through the Ingress"
              sleep 10
            done
          fi
`, `k8s-network-${ns}-${name}`);
    }
    case "azure_web_app":
      return ok(azure + `      - name: Deploy to the staging slot
        env:
          RG: ${input.resourceGroup}
        run: |
          az webapp config container set --name "$NAME" --resource-group "$RG" --slot staging --container-image-name "$ARTIFACT" > /dev/null
          az webapp restart --name "$NAME" --resource-group "$RG" --slot staging
      - name: Check the staging slot for ${observe} minutes
        env:
          RG: ${input.resourceGroup}
        run: |
          HOST=$(az webapp show --name "$NAME" --resource-group "$RG" --slot staging --query defaultHostName --output tsv)
          for i in $(seq 1 ${observe}); do
            sleep 60
            CODE=$(curl -s -o /dev/null -w '%{http_code}' "https://$HOST${health}")
            if [ "$CODE" != "200" ]; then echo "Staging health check returned $CODE; not swapping."; exit 1; fi
          done
      - name: Swap staging into production
        env:
          RG: ${input.resourceGroup}
        run: az webapp deployment slot swap --name "$NAME" --resource-group "$RG" --slot staging --target-slot production
`, `azure-web-app-${name}`);
    case "azure_container_apps":
      return ok(azure + `      - name: Create a new revision
        id: rev
        env:
          RG: ${input.resourceGroup}
        run: |
          PREVIOUS=$(az containerapp show --name "$NAME" --resource-group "$RG" --query properties.latestReadyRevisionName --output tsv)
          az containerapp update --name "$NAME" --resource-group "$RG" --image "$ARTIFACT" --revision-suffix "v19-$GITHUB_RUN_ID" > /dev/null
          NEW="$NAME--v19-$GITHUB_RUN_ID"
          echo "previous=$PREVIOUS" >> "$GITHUB_OUTPUT"; echo "new=$NEW" >> "$GITHUB_OUTPUT"
      - name: Send ${percent}% of traffic and watch for ${observe} minutes
        env:
          RG: ${input.resourceGroup}
          PREVIOUS: \${{ steps.rev.outputs.previous }}
          NEW: \${{ steps.rev.outputs.new }}
        run: |
          az containerapp ingress traffic set --name "$NAME" --resource-group "$RG" --revision-weight "$PREVIOUS=${100 - percent}" "$NEW=${percent}" > /dev/null
          for i in $(seq 1 ${observe}); do
            sleep 60
            HEALTH=$(az containerapp revision show --name "$NAME" --resource-group "$RG" --revision "$NEW" --query properties.healthState --output tsv)
            if [ "$HEALTH" != "Healthy" ]; then
              echo "Revision is $HEALTH; sending all traffic back."
              az containerapp ingress traffic set --name "$NAME" --resource-group "$RG" --revision-weight "$PREVIOUS=100" "$NEW=0" > /dev/null
              exit 1
            fi
          done
      - name: Send all traffic to the new revision
        env:
          RG: ${input.resourceGroup}
          PREVIOUS: \${{ steps.rev.outputs.previous }}
          NEW: \${{ steps.rev.outputs.new }}
        run: az containerapp ingress traffic set --name "$NAME" --resource-group "$RG" --revision-weight "$NEW=100" "$PREVIOUS=0" > /dev/null
`, `azure-container-apps-${name}`);
    case "aws_asg":
      return ok(`      - name: Add a launch template version with the new AMI
        id: lt
        run: |
          LT=$(aws autoscaling describe-auto-scaling-groups --auto-scaling-group-names "$NAME" --query 'AutoScalingGroups[0].LaunchTemplate.LaunchTemplateId' --output text)
          [ "$LT" != "None" ] && [ -n "$LT" ] || { echo "The group must use a launch template."; exit 1; }
          VERSION=$(aws ec2 create-launch-template-version --launch-template-id "$LT" --source-version '$Latest' --launch-template-data "{\\"ImageId\\":\\"$ARTIFACT\\"}" --query 'LaunchTemplateVersion.VersionNumber' --output text)
          echo "lt=$LT" >> "$GITHUB_OUTPUT"; echo "version=$VERSION" >> "$GITHUB_OUTPUT"
      - name: Refresh instances with automatic rollback
        env:
          LT: \${{ steps.lt.outputs.lt }}
          VERSION: \${{ steps.lt.outputs.version }}
        run: |
          ID=$(aws autoscaling start-instance-refresh --auto-scaling-group-name "$NAME" --desired-configuration "{\\"LaunchTemplate\\":{\\"LaunchTemplateId\\":\\"$LT\\",\\"Version\\":\\"$VERSION\\"}}" --preferences '{"MinHealthyPercentage":100,"MaxHealthyPercentage":110,"InstanceWarmup":120,"AutoRollback":true,"SkipMatching":true}' --query InstanceRefreshId --output text)
          while true; do
            sleep 30
            STATUS=$(aws autoscaling describe-instance-refreshes --auto-scaling-group-name "$NAME" --instance-refresh-ids "$ID" --query 'InstanceRefreshes[0].Status' --output text)
            echo "Instance refresh: $STATUS"
            case "$STATUS" in
              Successful) exit 0;;
              Failed|Cancelled|RollbackSuccessful|RollbackFailed|Baseline*) echo "The refresh did not succeed ($STATUS)."; exit 1;;
            esac
          done
`, `aws-asg-${name}`);
    case "aws_sam":
      return ok(checkout + aws + `      - name: Build and deploy the stack (a failed update rolls back by itself)
        env:
          TEMPLATE_DIR: ${path}
          REGION: ${input.region}
        run: |
          cd "$TEMPLATE_DIR"
          sam build
          sam deploy --stack-name "$NAME" --region "$REGION" --resolve-s3 --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM --no-confirm-changeset --no-fail-on-empty-changeset --tags "v19:commit=$DEPLOY_COMMIT"
          STATUS=$(aws cloudformation describe-stacks --stack-name "$NAME" --region "$REGION" --query 'Stacks[0].StackStatus' --output text)
          case "$STATUS" in *_COMPLETE) [[ "$STATUS" != *ROLLBACK* ]] || { echo "Stack is $STATUS."; exit 1; };; *) echo "Stack is $STATUS."; exit 1;; esac
`, `aws-sam-${name}`);
    case "serverless_framework": {
      const version = input.runtime ?? "3.39.0";
      if (!SLS_VERSION.test(version)) return { ok: false, error: "Enter a Serverless Framework version such as 3.39.0 or 4.4.0." };
      return ok(checkout + aws + `      - name: Deploy with the Serverless Framework (a failed update rolls back by itself)
        env:
          SERVICE_DIR: ${path}
          REGION: ${input.region}
          SLS_VERSION: ${version}
          SERVERLESS_ACCESS_KEY: \${{ secrets.SERVERLESS_ACCESS_KEY }}
        run: |
          cd "$SERVICE_DIR"
          compgen -G "serverless.*" > /dev/null || { echo "No serverless configuration in $SERVICE_DIR at commit $DEPLOY_COMMIT."; exit 1; }
          if [[ "$SLS_VERSION" == 4.* ]] && [ -z "$SERVERLESS_ACCESS_KEY" ]; then echo "Serverless Framework 4 needs a SERVERLESS_ACCESS_KEY secret; use version 3 to deploy without one."; exit 1; fi
          if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; fi
          STAGE="\${DEPLOY_ENVIRONMENT:-dev}"
          echo "STAGE=$STAGE" >> "$GITHUB_ENV"
          npx --yes "serverless@$SLS_VERSION" deploy --stage "$STAGE" --region "$REGION" --conceal
          STATUS=$(aws cloudformation describe-stacks --stack-name "$NAME-$STAGE" --region "$REGION" --query 'Stacks[0].StackStatus' --output text)
          case "$STATUS" in *_COMPLETE) [[ "$STATUS" != *ROLLBACK* ]] || { echo "Stack is $STATUS."; exit 1; };; *) echo "Stack is $STATUS."; exit 1;; esac
          echo "### $NAME ($STAGE) deployed from commit $DEPLOY_COMMIT: $STATUS" >> "$GITHUB_STEP_SUMMARY"
${reportOutputs("the service", `aws cloudformation describe-stacks --stack-name "$NAME-$STAGE" --region "${input.region}" --query 'Stacks[0].Outputs' --output json \\
            | jq -c '{outputs: ((. // []) | map({key: .OutputKey, value: .OutputValue}) | from_entries)}'`)}`, `serverless-${name.toLowerCase()}`);
    }
    case "aws_cloudformation":
      return ok(checkout + aws + `      - name: Deploy the stack (a failed update rolls back by itself)
        env:
          TEMPLATE: ${path}
          REGION: ${input.region}
        run: |
          [ -f "$TEMPLATE" ] || { echo "$TEMPLATE is not in commit $DEPLOY_COMMIT."; exit 1; }
          PARAMS=()
          if [ -n "$DEPLOY_ENVIRONMENT" ] && [ -f "\${TEMPLATE%.*}.$DEPLOY_ENVIRONMENT.json" ]; then
            echo "Using parameters from \${TEMPLATE%.*}.$DEPLOY_ENVIRONMENT.json"
            mapfile -t KV < <(jq -r 'to_entries[] | "\\(.key)=\\(.value)"' "\${TEMPLATE%.*}.$DEPLOY_ENVIRONMENT.json")
            [ "\${#KV[@]}" -eq 0 ] || PARAMS=(--parameter-overrides "\${KV[@]}")
          fi
          aws cloudformation deploy --template-file "$TEMPLATE" --stack-name "$NAME" --region "$REGION" --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM --no-fail-on-empty-changeset --tags "v19-commit=$DEPLOY_COMMIT" "\${PARAMS[@]}"
          STATUS=$(aws cloudformation describe-stacks --stack-name "$NAME" --region "$REGION" --query 'Stacks[0].StackStatus' --output text)
          case "$STATUS" in *_COMPLETE) [[ "$STATUS" != *ROLLBACK* ]] || { echo "Stack is $STATUS."; exit 1; };; *) echo "Stack is $STATUS."; exit 1;; esac
          {
            echo "### Stack $NAME at commit $DEPLOY_COMMIT: $STATUS"
            aws cloudformation describe-stacks --stack-name "$NAME" --region "$REGION" --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output text | sed 's/^/    /'
          } >> "$GITHUB_STEP_SUMMARY"
${reportOutputs("the stack", `aws cloudformation describe-stacks --stack-name "$NAME" --region "${input.region}" --query 'Stacks[0].Outputs' --output json \\
            | jq -c '{outputs: ((. // []) | map({key: .OutputKey, value: .OutputValue}) | from_entries)}'`)}`, `aws-cloudformation-${name}`);
    case "aws_s3":
      return ok(checkout + aws + `      - name: Sync the release to the bucket
        env:
          BUILD: ${path}
          REGION: ${input.region}
        run: |
          [ -d "$BUILD" ] || { echo "$BUILD is not a folder in commit $DEPLOY_COMMIT."; exit 1; }
          aws s3 sync "$BUILD/" "s3://$NAME/" --region "$REGION" --delete --exclude ".v19/*" --only-show-errors
          printf '{"commit":"%s","environment":"%s","run":"%s"}\\n' "$DEPLOY_COMMIT" "$DEPLOY_ENVIRONMENT" "$GITHUB_RUN_ID" > "$RUNNER_TEMP/release.json"
          aws s3 cp "$RUNNER_TEMP/release.json" "s3://$NAME/.v19/release.json" --region "$REGION" --only-show-errors
          LIVE=$(aws s3 cp "s3://$NAME/.v19/release.json" - --region "$REGION" | jq -r .commit)
          [ "$LIVE" = "$DEPLOY_COMMIT" ] || { echo "The bucket reports commit $LIVE, not $DEPLOY_COMMIT."; exit 1; }
          echo "### s3://$NAME now serves commit $DEPLOY_COMMIT" >> "$GITHUB_STEP_SUMMARY"
`, `aws-s3-${name}`);
    case "terraform": {
      const version = input.runtime ?? "1.9.8";
      if (!TF_VERSION.test(version)) return { ok: false, error: "Enter a Terraform version such as 1.9.8." };
      const signIn = tfCloud === "aws" ? aws : tfCloud === "azure" ? azure : tfCloud === "gcp" ? gcp : "";
      return ok(checkout + signIn + `      - name: Install Terraform ${version} (signature checked)
        env:
          TF_VERSION: ${version}
        run: |
          cd "$RUNNER_TEMP"
          BASE="https://releases.hashicorp.com/terraform/$TF_VERSION"
          curl -fsSL -O "$BASE/terraform_\${TF_VERSION}_linux_amd64.zip" -O "$BASE/terraform_\${TF_VERSION}_SHA256SUMS" -O "$BASE/terraform_\${TF_VERSION}_SHA256SUMS.sig"
          curl -fsSL https://www.hashicorp.com/.well-known/pgp-key.txt -o hashicorp.asc
          export GNUPGHOME="$RUNNER_TEMP/gnupg"; mkdir -m 700 -p "$GNUPGHOME"
          gpg --batch --quiet --import hashicorp.asc
          gpg --batch --with-colons --fingerprint | grep -q '^fpr:::::::::${HASHICORP_KEY_FINGERPRINT}:' || { echo "The HashiCorp signing key did not match."; exit 1; }
          gpg --batch --verify "terraform_\${TF_VERSION}_SHA256SUMS.sig" "terraform_\${TF_VERSION}_SHA256SUMS"
          grep " terraform_\${TF_VERSION}_linux_amd64.zip$" "terraform_\${TF_VERSION}_SHA256SUMS" | sha256sum -c -
          mkdir -p "$RUNNER_TEMP/bin" && unzip -o -q "terraform_\${TF_VERSION}_linux_amd64.zip" -d "$RUNNER_TEMP/bin"
          echo "$RUNNER_TEMP/bin" >> "$GITHUB_PATH"
      - name: Plan and apply exactly that plan
        env:
          DIR: ${path}
          TF_IN_AUTOMATION: "1"
          TF_INPUT: "0"
          EXECUTION: \${{ inputs.v19_execution }}
          V19_PLAN_KEY: \${{ secrets.V19_PLAN_KEY }}
          V19_URL: \${{ vars.V19_URL || 'https://visionxixlabs.com' }}
          V19_APPROVAL_WAIT_MINUTES: \${{ vars.V19_APPROVAL_WAIT_MINUTES || '60' }}
        run: |
          cd "$DIR"
          BACKEND=(); VARS=()
          if [ -n "$DEPLOY_ENVIRONMENT" ] && [ -f "$DEPLOY_ENVIRONMENT.tfbackend" ]; then BACKEND=(-backend-config="$DEPLOY_ENVIRONMENT.tfbackend"); fi
          if [ -n "$DEPLOY_ENVIRONMENT" ] && [ -f "$DEPLOY_ENVIRONMENT.tfvars" ]; then VARS=(-var-file="$DEPLOY_ENVIRONMENT.tfvars"); fi
          terraform init -input=false "\${BACKEND[@]}"
          set +e
          terraform plan -input=false -lock-timeout=5m -detailed-exitcode -out=v19.tfplan "\${VARS[@]}"
          CODE=$?
          set -e
          [ "$CODE" -ne 1 ] || { echo "terraform plan failed."; exit 1; }
          {
            echo "### Terraform plan for $NAME at commit $DEPLOY_COMMIT\${DEPLOY_ENVIRONMENT:+ ($DEPLOY_ENVIRONMENT)}"
            echo '\`\`\`'
            terraform show -no-color v19.tfplan | tail -n 300
            echo '\`\`\`'
          } >> "$GITHUB_STEP_SUMMARY"
          if [ "$CODE" -eq 0 ]; then echo "No changes."; exit 0; fi
          if [ -n "$V19_PLAN_KEY" ]; then
            # Send the plan to V19, wait until a person approves this exact plan, and apply only that plan file.
            [ -n "$DEPLOY_ENVIRONMENT" ] || { echo "V19 approves a plan for one environment: set the V19 environment."; exit 1; }
            WORKSPACE=$(terraform workspace show 2>/dev/null || echo default)
            terraform show -json v19.tfplan > "$RUNNER_TEMP/v19-plan.json"
            SENT=$(sha256sum "$RUNNER_TEMP/v19-plan.json" | cut -d' ' -f1)
            jq -n --arg repository "$GITHUB_REPOSITORY" --arg commit "$DEPLOY_COMMIT" --arg root "$DIR" --arg workspace "$WORKSPACE" --arg environment "$DEPLOY_ENVIRONMENT" \\
              --slurpfile plan "$RUNNER_TEMP/v19-plan.json" '{repository: $repository, commit: $commit, root: $root, workspace: $workspace, environment: $environment, tool: "terraform", plan: $plan[0]}' > "$RUNNER_TEMP/v19-upload.json"
            DIGEST=$(curl -fsS --max-time 60 -X POST -H "Authorization: Bearer $V19_PLAN_KEY" -H 'Content-Type: application/json' --data @"$RUNNER_TEMP/v19-upload.json" "$V19_URL/api/v1/terraform/plans" | jq -r '.digest // empty')
            [[ "$DIGEST" =~ ^[0-9a-f]{64}$ ]] || { echo "V19 did not keep the plan, so it can't be approved. Nothing was applied."; exit 1; }
            jq -n --arg repository "$GITHUB_REPOSITORY" --arg commit "$DEPLOY_COMMIT" --arg root "$DIR" --arg workspace "$WORKSPACE" --arg environment "$DEPLOY_ENVIRONMENT" \\
              --arg planDigest "$DIGEST" --arg execution "$EXECUTION" '{repository: $repository, commit: $commit, root: $root, workspace: $workspace, environment: $environment, planDigest: $planDigest, execution: $execution}' > "$RUNNER_TEMP/v19-ask.json"
            DEADLINE=$(( $(date +%s) + 60 * V19_APPROVAL_WAIT_MINUTES ))
            while :; do
              ANSWER=$(curl -fsS --max-time 30 -X POST -H "Authorization: Bearer $V19_PLAN_KEY" -H 'Content-Type: application/json' --data @"$RUNNER_TEMP/v19-ask.json" "$V19_URL/api/v1/gates/terraform" || echo '{}')
              DECISION=$(echo "$ANSWER" | jq -r '.decision // "unknown"')
              echo "V19: $(echo "$ANSWER" | jq -r '.message // "no answer"')"
              [ "$DECISION" = "approved" ] && break
              [ "$DECISION" = "refused" ] && { echo "Nothing was applied."; exit 1; }
              [ "$(date +%s)" -lt "$DEADLINE" ] || { echo "No decision in $V19_APPROVAL_WAIT_MINUTES minutes. Nothing was applied."; exit 1; }
              sleep "$(echo "$ANSWER" | jq -r '.retryAfterSeconds // 15')"
            done
            terraform show -json v19.tfplan > "$RUNNER_TEMP/v19-plan-again.json"
            [ "$(sha256sum "$RUNNER_TEMP/v19-plan-again.json" | cut -d' ' -f1)" = "$SENT" ] || { echo "The plan file changed after it was sent. Nothing was applied."; exit 1; }
            echo "### V19 approved plan \${DIGEST:0:12}; applying exactly that plan" >> "$GITHUB_STEP_SUMMARY"
          else
            echo "No V19_PLAN_KEY secret, so the plan is applied without a plan approval in V19 (add a key with change:observe and governance:request to ask first)."
          fi
          terraform apply -input=false -lock-timeout=5m v19.tfplan
${reportOutputs("Terraform", `(cd "${path}" && terraform output -json) \\
            | jq -c '{outputs: (with_entries(select(.value.sensitive != true)) | map_values(.value | if type == "string" then . else tojson end))}'`)}`, `terraform-${name}`);
    }
    case "gitops_image": {
      const repo = input.gitopsRepo ?? "";
      const branch = input.gitopsBranch ?? "main";
      if (!GITHUB_REPO.test(repo)) return { ok: false, error: "Enter the GitOps repository as owner/repo." };
      if (!BRANCH.test(branch)) return { ok: false, error: "Enter the GitOps branch, such as main." };
      const valuesFile = VALUES_FILE.test(path);
      const key = input.valuesKey ?? "image";
      const imageName = input.imageName ?? "";
      if (valuesFile && !VALUES_KEY.test(key)) return { ok: false, error: "The values key is a dotted chart value such as image or api.image." };
      if (!valuesFile && !IMAGE_NAME.test(imageName)) return { ok: false, error: "For an overlay folder, enter the image name used in the manifests, such as ghcr.io/acme/api." };
      const update = valuesFile
        ? `          [[ "\${ARTIFACT##*/}" == *:* || "$ARTIFACT" == *@sha256:* ]] || { echo "Give the image a tag or a digest."; exit 1; }
          [ -f "$TARGET_PATH" ] || { echo "$TARGET_PATH is not a file in $GITOPS_REPO."; exit 1; }
          if [[ "$ARTIFACT" == *@sha256:* ]]; then export REPO="\${ARTIFACT%@*}" VALUE="\${ARTIFACT#*@}" FIELD=digest; else export REPO="\${ARTIFACT%:*}" VALUE="\${ARTIFACT##*:}" FIELD=tag; fi
          if [ "$FIELD" = digest ]; then yq -i '.${key}.repository = strenv(REPO) | .${key}.digest = strenv(VALUE)' "$TARGET_PATH"; else yq -i '.${key}.repository = strenv(REPO) | .${key}.tag = strenv(VALUE)' "$TARGET_PATH"; fi`
        : `          [ -d "$TARGET_PATH" ] || { echo "$TARGET_PATH is not a folder in $GITOPS_REPO."; exit 1; }
          (cd "$TARGET_PATH" && kustomize edit set image "$IMAGE_NAME=$ARTIFACT")`;
      const push = `for i in 1 2 3; do
            if git push origin "HEAD:$GITOPS_BRANCH"; then break; fi
            [ "$i" -lt 3 ] || { echo "Could not push to $GITOPS_BRANCH."; exit 1; }
            git pull --rebase origin "$GITOPS_BRANCH"
          done`;
      return ok(`      - name: Check GitOps access
        env:
          GITOPS_TOKEN: \${{ secrets.V19_GITOPS_TOKEN }}
        run: '[ -n "$GITOPS_TOKEN" ] || { echo "Add the V19_GITOPS_TOKEN repository secret (contents: write on ${repo})."; exit 1; }'
      - name: Check out the GitOps repository
        uses: ${CHECKOUT}
        with:
          repository: ${repo}
          ref: ${branch}
          token: \${{ secrets.V19_GITOPS_TOKEN }}
          path: gitops
          persist-credentials: true
      - name: Commit the checked image
        id: commit
        working-directory: gitops
        env:
          GITOPS_REPO: ${repo}
          GITOPS_BRANCH: ${branch}
          TARGET_PATH: ${path}${valuesFile ? "" : `\n          IMAGE_NAME: ${imageName}`}
          EXECUTION: \${{ inputs.v19_execution }}
        run: |
${update}
          git config user.name "V19"
          git config user.email "v19@users.noreply.github.com"
          git add -A -- "$TARGET_PATH"
          if git diff --cached --quiet; then
            echo "$TARGET_PATH already has $ARTIFACT."
            echo "changed=false" >> "$GITHUB_OUTPUT"
          else
            git commit -q -m "Deploy $ARTIFACT\${DEPLOY_ENVIRONMENT:+ to $DEPLOY_ENVIRONMENT}" -m "Source-Commit: $DEPLOY_COMMIT" \${EXECUTION:+-m "V19-Deployment: $EXECUTION"}
            ${push}
            echo "changed=true" >> "$GITHUB_OUTPUT"
          fi
          SHA=$(git rev-parse HEAD)
          echo "sha=$SHA" >> "$GITHUB_OUTPUT"
          echo "### $GITOPS_REPO@$GITOPS_BRANCH $SHA sets $ARTIFACT" >> "$GITHUB_STEP_SUMMARY"
      - name: Wait for Argo CD to sync that commit and report healthy
        env:
          ARGOCD_SERVER: \${{ vars.V19_ARGOCD_SERVER }}
          ARGOCD_TOKEN: \${{ secrets.V19_ARGOCD_TOKEN }}
          SHA: \${{ steps.commit.outputs.sha }}
        run: |
          if [ -z "$ARGOCD_SERVER" ] || [ -z "$ARGOCD_TOKEN" ]; then echo "Not waiting for Argo CD: set the V19_ARGOCD_SERVER variable and V19_ARGOCD_TOKEN secret to wait for sync and health."; exit 0; fi
          [[ "$ARGOCD_SERVER" =~ ^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?$ ]] || { echo "V19_ARGOCD_SERVER must look like https://argocd.example.com."; exit 1; }
          REFRESH="?refresh=normal"
          for i in $(seq 1 ${observe * 6 + 30}); do
            APP=$(curl -fsS --max-time 20 -H "Authorization: Bearer $ARGOCD_TOKEN" "$ARGOCD_SERVER/api/v1/applications/$NAME$REFRESH")
            REFRESH=""
            REV=$(jq -r '.status.sync.revision // ""' <<<"$APP"); SYNC=$(jq -r '.status.sync.status // ""' <<<"$APP"); HEALTH=$(jq -r '.status.health.status // ""' <<<"$APP")
            echo "Argo CD $NAME: \${REV:0:12} $SYNC $HEALTH"
            if [ "$REV" = "$SHA" ] && [ "$SYNC" = "Synced" ] && [ "$HEALTH" = "Healthy" ]; then echo "### Argo CD $NAME is synced to $SHA and healthy" >> "$GITHUB_STEP_SUMMARY"; exit 0; fi
            if [ "$REV" = "$SHA" ] && [ "$HEALTH" = "Degraded" ]; then echo "$NAME is degraded at $SHA."; exit 1; fi
            sleep 10
          done
          echo "Argo CD did not report $NAME synced and healthy at $SHA in time."
          exit 1
      - name: Revert the commit if the application did not become healthy
        if: failure() && steps.commit.outputs.changed == 'true'
        working-directory: gitops
        env:
          GITOPS_BRANCH: ${branch}
          SHA: \${{ steps.commit.outputs.sha }}
        run: |
          git pull --rebase origin "$GITOPS_BRANCH"
          git revert --no-edit "$SHA"
          ${push}
          echo "### Reverted $SHA on $GITOPS_BRANCH" >> "$GITHUB_STEP_SUMMARY"
`, `gitops-${name.toLowerCase()}`);
    }
    case "cloud_foundry": {
      const org = input.cfOrg ?? "";
      const space = input.cfSpace ?? "";
      if (!CF_NAME.test(org) || !CF_NAME.test(space)) return { ok: false, error: "Enter the Cloud Foundry org and space: letters, digits, dots, hyphens and underscores." };
      return ok(checkout + `      - name: Install the cf CLI (signed package)
        run: |
          curl -fsSL https://packages.cloudfoundry.org/debian/cli.cloudfoundry.org.key | sudo gpg --batch --yes --dearmor -o /usr/share/keyrings/cloudfoundry-cli.gpg
          echo "deb [signed-by=/usr/share/keyrings/cloudfoundry-cli.gpg] https://packages.cloudfoundry.org/debian stable main" | sudo tee /etc/apt/sources.list.d/cloudfoundry-cli.list > /dev/null
          sudo apt-get update -qq && sudo apt-get install -y -qq cf8-cli
      - name: Sign in to Cloud Foundry
        env:
          CF_API: \${{ vars.V19_CF_API }}
          CF_USERNAME: \${{ secrets.CF_USERNAME }}
          CF_PASSWORD: \${{ secrets.CF_PASSWORD }}
          ORG: ${org}
          SPACE: ${space}
        run: |
          [[ "$CF_API" =~ ^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?$ ]] || { echo "Set the V19_CF_API variable to your API endpoint, such as https://api.sys.example.com."; exit 1; }
          [ -n "$CF_USERNAME" ] && [ -n "$CF_PASSWORD" ] || { echo "Add the CF_USERNAME and CF_PASSWORD repository secrets."; exit 1; }
          cf api "$CF_API"
          cf auth
          cf target -o "$ORG" -s "$SPACE"
      - name: Push with a rolling deployment (the previous instances keep serving if it fails)
        env:
          APP_DIR: ${path}
        run: |
          cd "$APP_DIR"
          ARGS=()
          if [ -f manifest.yml ]; then ARGS+=(-f manifest.yml); fi
          if [ -n "$DEPLOY_ENVIRONMENT" ] && [ -f "vars-$DEPLOY_ENVIRONMENT.yml" ]; then ARGS+=(--vars-file "vars-$DEPLOY_ENVIRONMENT.yml"); fi
          if ! cf push "$NAME" "\${ARGS[@]}" --strategy rolling; then
            echo "The new instances did not become healthy; cancelling so the previous ones keep serving."
            cf cancel-deployment "$NAME" || true
            exit 1
          fi
          cf set-label app "$NAME" "v19-commit=$DEPLOY_COMMIT"
          cf app "$NAME"
          echo "### $NAME runs commit $DEPLOY_COMMIT" >> "$GITHUB_STEP_SUMMARY"
`, `cloud-foundry-${name.toLowerCase()}`);
    }
    case "gcp_functions": {
      const runtime = input.runtime ?? "";
      if (!RUNTIME.test(runtime)) return { ok: false, error: "Enter the function runtime, such as nodejs22 or python312." };
      return ok(checkout + gcp + `      - name: Deploy a new revision
        id: deploy
        env:
          REGION: ${input.region}
          SOURCE: ${path}
          RUNTIME: ${runtime}
        run: |
          PREVIOUS=$(gcloud run services describe "$NAME" --region "$REGION" --format 'value(status.latestReadyRevisionName)' 2>/dev/null || true)
          echo "previous=$PREVIOUS" >> "$GITHUB_OUTPUT"
          gcloud functions deploy "$NAME" --gen2 --region "$REGION" --runtime "$RUNTIME" --source "$SOURCE" --quiet
      - name: Check the function and send traffic back if it is not active
        env:
          REGION: ${input.region}
          PREVIOUS: \${{ steps.deploy.outputs.previous }}
        run: |
          STATE=$(gcloud functions describe "$NAME" --gen2 --region "$REGION" --format 'value(state)')
          if [ "$STATE" != "ACTIVE" ]; then
            echo "Function is $STATE."
            if [ -n "$PREVIOUS" ]; then gcloud run services update-traffic "$NAME" --region "$REGION" --to-revisions "$PREVIOUS=100" --quiet; fi
            exit 1
          fi
`, `gcp-functions-${name}`);
    }
    case "gcp_mig":
      return ok(`      - name: Roll the group to the new template
        id: roll
        env:
          REGION: ${input.region}
        run: |
          PREVIOUS=$(gcloud compute instance-groups managed describe "$NAME" --region "$REGION" --format 'value(versions[0].instanceTemplate.basename())')
          echo "previous=$PREVIOUS" >> "$GITHUB_OUTPUT"
          gcloud compute instance-groups managed rolling-action start-update "$NAME" --region "$REGION" --version "template=$ARTIFACT" --max-unavailable 0 --max-surge 3 --quiet
      - name: Wait until stable, or roll back
        env:
          REGION: ${input.region}
          PREVIOUS: \${{ steps.roll.outputs.previous }}
        run: |
          if ! timeout ${observe + 20}m gcloud compute instance-groups managed wait-until "$NAME" --region "$REGION" --stable; then
            echo "The group did not become stable; rolling back to $PREVIOUS."
            gcloud compute instance-groups managed rolling-action start-update "$NAME" --region "$REGION" --version "template=$PREVIOUS" --max-unavailable 0 --max-surge 3 --quiet
            exit 1
          fi
`, `gcp-mig-${name}`);
    case "ssh_vm": {
      const { host = "", user = "", appDir = "", service = "" } = input;
      if (!HOST.test(host)) return { ok: false, error: "Enter the server's host name." };
      if (!UNIX_USER.test(user)) return { ok: false, error: "Enter the deploy user's login name." };
      if (!ABS_DIR.test(appDir)) return { ok: false, error: "The app folder is an absolute path such as /srv/app." };
      if (!UNIT.test(service)) return { ok: false, error: "Enter the systemd service name." };
      const port = clamp(input.port, 8080, 1, 65535);
      return ok(checkout + `      - name: Configure SSH with verified host keys
        env:
          SSH_PRIVATE_KEY: \${{ secrets.SSH_PRIVATE_KEY }}
          SSH_KNOWN_HOSTS: \${{ secrets.SSH_KNOWN_HOSTS }}
        run: |
          [ -n "$SSH_PRIVATE_KEY" ] && [ -n "$SSH_KNOWN_HOSTS" ] || { echo "Add the SSH_PRIVATE_KEY and SSH_KNOWN_HOSTS repository secrets."; exit 1; }
          mkdir -p ~/.ssh && chmod 700 ~/.ssh
          printf '%s\\n' "$SSH_PRIVATE_KEY" > ~/.ssh/id_v19 && chmod 600 ~/.ssh/id_v19
          printf '%s\\n' "$SSH_KNOWN_HOSTS" > ~/.ssh/known_hosts
      - name: Copy the release, switch it in and check its health
        env:
          TARGET: ${user}@${host}
          APP: ${appDir}
          SERVICE: ${service}
          BUILD: ${path}
        run: |
          SSH="ssh -i $HOME/.ssh/id_v19 -o StrictHostKeyChecking=yes -o BatchMode=yes"
          RELEASE="$APP/releases/$DEPLOY_COMMIT"
          $SSH "$TARGET" "mkdir -p '$RELEASE'"
          rsync -az --delete -e "$SSH" "$BUILD/" "$TARGET:$RELEASE/"
          $SSH "$TARGET" "PREV=\\$(readlink -f '$APP/current' || true); echo \\"\\$PREV\\" > '$APP/.v19-previous'; ln -sfn '$RELEASE' '$APP/current.new' && mv -T '$APP/current.new' '$APP/current' && sudo systemctl restart '$SERVICE'"
          for i in $(seq 1 ${observe * 6}); do
            sleep 10
            if $SSH "$TARGET" "curl -fsS -o /dev/null http://127.0.0.1:${port}${health}"; then echo "Healthy."; exit 0; fi
          done
          echo "Health check failed; switching back to the previous release."
          $SSH "$TARGET" "PREV=\\$(cat '$APP/.v19-previous'); if [ -n \\"\\$PREV\\" ]; then ln -sfn \\"\\$PREV\\" '$APP/current.new' && mv -T '$APP/current.new' '$APP/current' && sudo systemctl restart '$SERVICE'; fi"
          exit 1
`, `ssh-${host.split(".")[0].toLowerCase()}`);
    }
  }
}
