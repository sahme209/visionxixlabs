# Octopus Deploy parity: verified against V19 code

Verified 2026-12-01 against the actual repository (lib/, app/, desktop/src, prisma/schema.prisma, sdk/), not documentation claims. Source list: `docs/product/parity/octopus-features.md` (O-001..O-454).

Status key: **HAS** V19 implements an equivalent itself; **USES** achieved through the customer's CI (GitHub Actions workflows V19 generates or dispatches); **PARTIAL** something exists but weaker; **MISSING** nothing equivalent and a deployment buyer would expect it; **N/A** not relevant to V19's agentless, CI-dispatching, hosted product.

Architecture context: V19 has no execution agent or worker. Deploys dispatch the customer's own GitHub Actions workflow (`app/api/desktop/environments/deploy/route.ts`, `lib/connectors/github/githubWriteClient.ts` dispatchWorkflow) after V19's gates (policy, branch rules, checks, rings, change windows/freezes, approvals, change tickets). Where a turnkey step exists in Octopus but V19 offers only generic workflow dispatch (`WorkflowDeploymentTarget`), the row is PARTIAL when buyers expect a template, USES when the platform is commonly scripted in CI, and N/A when it is agent/VM-specific.

| ID | Feature | V19 status | Evidence (path) or gap note |
|---|---|---|---|
| O-001 | Projects: Projects | PARTIAL | Application + Repository models (prisma/schema.prisma); unit of deploy is repo+environment, no project-owned process/variables |
| O-002 | Projects: Project groups | HAS | Services grouped by Backstage system from each repository's catalog-info.yaml, with per-group service count, failing environments and last deploy, and a filter per system (lib/releaseops/serviceCatalog.ts groupServiceCatalog, app/control/services) — Round 48 |
| O-003 | Projects: Pipeline explorer | PARTIAL | lib/releaseops/promotionLifecycle.ts, lib/releaseops/fanOutStatus.ts; no single visual pipeline explorer |
| O-004 | Projects: Project dashboard | HAS | desktop/src/components/EnvironmentBoard.tsx, lib/releaseops/serviceCatalog.ts |
| O-005 | Projects: Environment status | HAS | desktop/src/components/EnvironmentBoard.tsx; app/api/desktop/environments/deployments/route.ts |
| O-006 | Projects: Release badges | HAS | Public SVG badge per repository and environment showing the deployed version and result, opt-in, token-addressed and revocable: app/api/badges/[token]/route.ts, app/api/v1/badges/route.ts |
| O-007 | Projects: Project recommendations | PARTIAL | lib/releaseops/promotionLifecycle.ts gap flags, app/api/desktop/onboarding-checklist; no config recommendations engine |
| O-008 | Projects: Export/import projects | PARTIAL | app/api/control/workspace-export/route.ts (JSON export), lib/import/importPlan.ts; no space-to-space import |
| O-009 | Projects: Coordinating multiple projects | PARTIAL | Component dependency graph (prisma Component), release batch routes app/api/desktop/deployments/[id]/batch-*; no ordered multi-project deploy |
| O-010 | Projects: Deploy a Release step | MISSING | no step that deploys another project's release |
| O-011 | Projects: Project coordination code samples | N/A | documentation samples only |
| O-012 | Projects: Bulk tenant connection | PARTIAL | lib/releaseops/tenants.ts onboarding creates tenant envs from template; no bulk connect |
| O-013 | Deployment process: Deployment process | USES | process lives in customer GitHub Actions workflow dispatched by app/api/desktop/environments/deploy/route.ts; V19 gates around it |
| O-014 | Deployment process: Steps | USES | customer workflow jobs/steps; lib/releaseops/kubernetesRolloutTemplates.ts, lib/releaseops/serverlessDeployTemplates.ts |
| O-015 | Deployment process: Parallel steps / start trigger | USES | GitHub Actions job needs/parallel jobs in customer workflow |
| O-016 | Deployment process: Run on server or worker | USES | GitHub-hosted/self-hosted runners execute workflow |
| O-017 | Deployment process: Environment step conditions | USES | environment passed as workflow_dispatch input; customer workflow if: conditions |
| O-018 | Deployment process: Channel step conditions | USES | customer workflow conditions on ref/input |
| O-019 | Deployment process: Run conditions | USES | GitHub Actions if: success()/failure()/always() |
| O-020 | Deployment process: Machine-level run conditions | N/A | per-machine output vars; no machine model |
| O-021 | Deployment process: Package acquisition timing | N/A | no package acquisition model |
| O-022 | Deployment process: Required steps | HAS | lib/releaseops/deploymentCheckGate.ts blocking checks cannot be skipped |
| O-023 | Deployment process: Step retries | HAS | Environment tag auto-retry:1–3 re-runs the failed jobs of a failed or timed-out deployment before announcing the failure; same commit, gates re-checked, requester must still be able to deploy, audited (lib/releaseops/autoRetry.ts, autoRetryDeployment.ts) — added 1 Dec 2026 |
| O-024 | Deployment process: Execution timeouts | USES | timeout-minutes in lib/releaseops/kubernetesRolloutTemplates.ts |
| O-025 | Deployment process: Max parallelism (rolling window) | HAS | lib/releaseops/ringGate.ts batch:K tag limits concurrent environments |
| O-026 | Deployment process: Execution containers for workers | USES | GitHub Actions container jobs in customer workflow |
| O-027 | Deployment process: Artifacts | PARTIAL | terraform plan artifacts app/api/desktop/deployments/[id]/terraform-plans; no generic artifact attach |
| O-028 | Deployment process: Deployment performance tuning | N/A | execution performance belongs to CI runner |
| O-029 | Step templates: Built-in step templates | PARTIAL | lib/releaseops/checkLibrary.ts + K8s/serverless/ECS workflow templates; small library |
| O-030 | Step templates: Email notification step | PARTIAL | members subscribe to deploy succeeded/failed and approval-requested emails per environment (lib/releaseops/releaseEmailNotifications.ts, releaseEmailNotificationsServer.ts, added 3 Dec 2026); not an ad hoc step inside the process |
| O-031 | Step templates: Manual intervention and approval step | HAS | lib/releaseops/deployApprovals.ts, lib/releaseops/approverGroups.ts, manual checklists in lib/releaseops/deploymentCheckGate.ts |
| O-032 | Step templates: Send a Slack message step | HAS | lib/releaseops/slackNotificationEngine.ts, lib/desktop/slackNotificationsHttp.ts |
| O-033 | Step templates: Send a Microsoft Teams message step | HAS | lib/integrations/teams, lib/notifications/outboundNotificationLane.ts (Teams webhook) |
| O-034 | Step templates: Health check step | PARTIAL | health checks via results API (lib/releaseops/deploymentCheckGate.ts); no target health probe |
| O-035 | Step templates: Automatic step template updates | N/A | library entries pinned by commit SHA by design |
| O-036 | Step templates: Community step templates | PARTIAL | lib/releaseops/checkLibrary.ts pinned GitHub Actions; no community template import |
| O-037 | Step templates: Custom step templates | PARTIAL | custom deployment checks (lib/releaseops/deploymentChecks.ts); not parameterized reusable steps |
| O-038 | Step templates: Custom step templates stored in Git | HAS | lib/releaseops/checksAsCode.ts |
| O-039 | Step templates: Updating step templates | PARTIAL | check versions enforced in lib/releaseops/deploymentCheckGate.ts; no propagation to usages |
| O-040 | Configuration features: Configuration features | PARTIAL | app/api/v1/environments/[slug]/variables/route.ts feeds CI; no per-step config features |
| O-041 | Configuration features: Custom installation directory | N/A | agentless; customer CI executes |
| O-042 | Configuration features: IIS website and app pool feature | N/A | IIS on agents; agentless; customer CI executes |
| O-043 | Configuration features: Windows Service feature | N/A | Windows service on agents; agentless; customer CI executes |
| O-044 | Configuration features: Structured configuration variables | PARTIAL | resolved env variables via app/api/v1/environments/[slug]/variables; CI does file substitution |
| O-045 | Configuration features: .NET XML configuration variables | N/A | .NET config on agents; agentless; customer CI executes |
| O-046 | Configuration features: .NET configuration transforms | N/A | .NET transforms; agentless; customer CI executes |
| O-047 | Configuration features: Environment-specific transforms with sensitive values | N/A | agentless; customer CI executes |
| O-048 | Configuration features: Substitute variables in templates | PARTIAL | variables API only; no #{} file substitution engine |
| O-049 | Configuration features: NGINX web server feature | N/A | NGINX on agents; agentless; customer CI executes |
| O-050 | Scripts: Custom scripts | USES | scripts run in customer workflow; runbooks dispatch workflows lib/releaseops/runbookRuns.ts |
| O-051 | Scripts: Run a Script step | USES | customer workflow run: steps |
| O-052 | Scripts: Scripts in packages | USES | scripts in customer repo |
| O-053 | Scripts: Reference files within a package | USES | checked-out repo files in workflow |
| O-054 | Scripts: Using variables in scripts | HAS | an environment tagged `workflow-variables:on` hands its resolved variables to the deploy workflow as `v19_variables`; the generated templates load them as environment variables (lib/releaseops/v19DispatchInputs.ts LOAD_VARIABLES_STEP), and a rollback replays the recorded snapshot — added 3 Dec 2026 |
| O-055 | Scripts: Passing parameters to scripts | USES | workflow_dispatch inputs (lib/connectors/github/githubWriteClient.ts dispatchWorkflow) |
| O-056 | Scripts: Logging messages from scripts | PARTIAL | V19 records workflow run/conclusion, not script log levels |
| O-057 | Scripts: Script error handling | USES | GitHub Actions step failure semantics |
| O-058 | Scripts: Script output variables | HAS | deploy workflow reports outputs to its V19 deployment (app/api/v1/deployments/[id]/outputs/route.ts, lib/releaseops/deploymentOutputs.ts); the promoting stage reads them as `promotedFrom` — added 1 Dec 2026 |
| O-059 | Scripts: Raw scripting | N/A | raw SSH scripting; no targets |
| O-060 | Scripts: Azure CLI and PowerShell scripts | USES | azure/login OIDC in lib/releaseops/serverlessDeployTemplates.ts |
| O-061 | Scripts: AWS CLI and PowerShell scripts | USES | configure-aws-credentials OIDC in lib/releaseops/awsEcsDeployWorkflowTemplate.ts |
| O-062 | Scripts: Service Fabric PowerShell scripts | N/A | Service Fabric niche |
| O-063 | Scripts: PowerShell Core | USES | pwsh available on GitHub runners |
| O-064 | Scripts: Debugging PowerShell scripts | N/A | remote script debugging; no agents |
| O-065 | Scripts: Script modules | USES | reusable workflows/composite actions in customer CI |
| O-066 | Scripts: Google Cloud CLI scripts | USES | gcloud OIDC in lib/releaseops/serverlessDeployTemplates.ts (Cloud Run) |
| O-067 | Scripts: Script integrity | HAS | lib/releaseops/imageWorkflowVerification.ts byte-matches workflow; actions pinned by SHA |
| O-068 | Kubernetes: Kubernetes deployments | USES | lib/releaseops/kubernetesRolloutTemplates.ts (rolling/blue-green/canary) |
| O-069 | Kubernetes: Kubernetes agent target | N/A | in-cluster agent; V19 uses customer CI kubeconfig |
| O-070 | Kubernetes: Kubernetes agent permissions | N/A | in-cluster agent; V19 uses customer CI kubeconfig |
| O-071 | Kubernetes: Kubernetes agent granular permissions | N/A | in-cluster agent; V19 uses customer CI kubeconfig |
| O-072 | Kubernetes: Kubernetes agent on OpenShift | N/A | in-cluster agent; V19 uses customer CI kubeconfig |
| O-073 | Kubernetes: Kubernetes monitor | N/A | in-cluster agent; V19 uses customer CI kubeconfig |
| O-074 | Kubernetes: Kubernetes agent storage | N/A | in-cluster agent; V19 uses customer CI kubeconfig |
| O-075 | Kubernetes: Calamari image volume | N/A | in-cluster agent; V19 uses customer CI kubeconfig |
| O-076 | Kubernetes: Kubernetes agent automated installation | N/A | in-cluster agent; V19 uses customer CI kubeconfig |
| O-077 | Kubernetes: Kubernetes agent HA cluster support | N/A | in-cluster agent; V19 uses customer CI kubeconfig |
| O-078 | Kubernetes: Kubernetes agent upgrading | N/A | in-cluster agent; V19 uses customer CI kubeconfig |
| O-079 | Kubernetes: Kubernetes version support policy | N/A | in-cluster agent; V19 uses customer CI kubeconfig |
| O-080 | Kubernetes: Kubernetes API target | USES | KUBE_CONFIG secret in lib/releaseops/kubernetesRolloutTemplates.ts |
| O-081 | Kubernetes: OpenShift cluster target | USES | kubectl template works against any conformant cluster |
| O-082 | Kubernetes: Rancher cluster target | USES | kubectl template works against any conformant cluster |
| O-083 | Kubernetes: Deploy Kubernetes YAML step | USES | kubectl apply in lib/releaseops/kubernetesRolloutTemplates.ts |
| O-084 | Kubernetes: Deploy a Helm chart step | HAS | Helm template: upgrade --install --atomic --wait with history — platformDeployTemplates.ts on Control → Services, added 1 Dec 2026 |
| O-085 | Kubernetes: Deploy with Kustomize step | HAS | Kustomize template: set image, apply -k, undo on failure — platformDeployTemplates.ts on Control → Services, added 1 Dec 2026 |
| O-086 | Kubernetes: Configure and apply Kubernetes resources step | PARTIAL | template takes deployment/image names (lib/releaseops/kubernetesRolloutTemplates.ts); no form-based resource builder |
| O-087 | Kubernetes: Configure and apply Kubernetes Service step | HAS | Kubernetes Service and Ingress template (Round 47): Service from form fields (port, selector), applied with endpoint check and restore of the previous Service (lib/releaseops/platformDeployTemplates.ts, k8s_service_ingress) |
| O-088 | Kubernetes: Configure and apply Kubernetes Ingress step | HAS | Same template builds an Ingress from host, class and TLS secret, checks the host answers through the Ingress address and restores the previous Ingress on failure |
| O-089 | Kubernetes: Deployment verification | HAS | rollout status in template + lib/releaseops/releaseVerification.ts verdict |
| O-090 | Kubernetes: Applied manifests | PARTIAL | Service and Ingress template writes the applied manifest to the job summary; other templates do not capture their manifests |
| O-091 | Kubernetes: Applied manifest diffs | PARTIAL | Service and Ingress template writes the kubectl diff against what is running to the job summary; no diff view between two V19 deployments |
| O-092 | Kubernetes: Server-side apply | N/A | kubectl flag choice in customer workflow |
| O-093 | Kubernetes: kubectl support | N/A | runner tooling guidance |
| O-094 | Kubernetes: Kubernetes rollbacks | HAS | lib/releaseops/rollbackTarget.ts + app/api/desktop/environments/rollback/route.ts |
| O-095 | Kubernetes: Track third-party Helm charts | MISSING | no third-party Helm chart tracking |
| O-096 | Kubernetes: Kubernetes Live Object Status | PARTIAL | Argo health via lib/integrations/argocd/argoCdClient.ts; no native K8s object status |
| O-097 | Kubernetes: Orphaned objects management | MISSING | no orphaned object detection |
| O-098 | Argo CD: Argo CD integration | PARTIAL | read-only lib/integrations/argocd/argoCdClient.ts + lib/releaseops/gitopsObservation.ts; no promotion via Argo |
| O-099 | Argo CD: Argo CD instances | PARTIAL | argoCdClient.ts scoped to one Argo project; no app-to-project mapping UI |
| O-100 | Argo CD: Argo CD authentication | HAS | read-only token in lib/integrations/argocd/argoCdClient.ts |
| O-101 | Argo CD: Argo CD gateway automated install | N/A | no Argo gateway; V19 calls Argo API directly |
| O-102 | Argo CD: AWS managed Argo CD | N/A | no Argo gateway; V19 calls Argo API directly |
| O-103 | Argo CD: Argo CD gateway Helm values | N/A | no Argo gateway; V19 calls Argo API directly |
| O-104 | Argo CD: Terraform bootstrap | N/A | no Argo gateway; V19 calls Argo API directly |
| O-105 | Argo CD: Pulumi bootstrap | N/A | no Argo gateway; V19 calls Argo API directly |
| O-106 | Argo CD: Update Argo CD application image tags step | HAS | GitOps template (Round 45) commits the checked image (digest or tag) to the Application's Git source, Kustomize overlay or Helm values file, behind V19's gates; optional wait for Argo CD sync and health with automatic revert |
| O-107 | Argo CD: Update Argo CD application manifests step | PARTIAL | GitOps template commits image changes to overlays and values files; it does not render and commit arbitrary manifest templates |
| O-108 | Argo CD: Wait for Argo CD applications step | PARTIAL | lib/releaseops/gitopsObservation.ts observes sync/health; no blocking wait step |
| O-109 | Argo CD: Annotated application view | PARTIAL | observed app list via argoCdClient.ts |
| O-110 | Argo CD: Scoping annotations | N/A | annotation scheme specific to Octopus gateway |
| O-111 | Argo CD: Cluster annotations | N/A | annotation scheme specific to Octopus gateway |
| O-112 | Argo CD: Helm annotations | N/A | annotation scheme specific to Octopus gateway |
| O-113 | Argo CD: Argo CD live object status | PARTIAL | sync/health state only (argoCdClient.ts) |
| O-114 | Argo CD: Git drift detection | PARTIAL | lib/releaseops/gitopsObservation.ts compares recorded vs applied commit; lib/releaseops/driftDetector.ts |
| O-115 | Cloud: AWS: AWS deployments | USES | lib/releaseops/awsEcsDeployWorkflowTemplate.ts, lib/releaseops/serverlessDeployTemplates.ts (Lambda) |
| O-116 | Cloud: AWS: Create S3 bucket step | PARTIAL | A bucket can be created as a resource in the CloudFormation stack template (lib/releaseops/platformDeployTemplates.ts, aws_cloudformation); no dedicated create-bucket step — updated 3 Dec 2026 |
| O-117 | Cloud: AWS: Upload to S3 step | HAS | S3 static files template: syncs a build folder from the dispatched commit to a bucket with delete, records the live commit in .v19/release.json and verifies it (lib/releaseops/platformDeployTemplates.ts, aws_s3) — added 3 Dec 2026 |
| O-118 | Cloud: AWS: Deploy CloudFormation template step | HAS | CloudFormation template: change-set deploy of a template file from the dispatched commit with per-environment parameter files, v19-commit tag, automatic rollback on failure and stack outputs reported to the deployment (lib/releaseops/platformDeployTemplates.ts, aws_cloudformation) — added 3 Dec 2026 |
| O-119 | Cloud: AWS: Delete CloudFormation stack step | HAS | CloudFormation stack delete runbook: one named stack, approved runbook run only, termination protection respected, waits for delete-complete (lib/releaseops/cloudFormationDeleteRunbookTemplate.ts) — added 3 Dec 2026 |
| O-120 | Cloud: AWS: Deploy Amazon ECS service step | USES | lib/releaseops/awsEcsImageDeployWorkflowTemplate.ts |
| O-121 | Cloud: AWS: Update Amazon ECS service step | USES | lib/releaseops/awsEcsDeployWorkflowTemplate.ts (restart/update service) |
| O-122 | Cloud: AWS: Amazon ECS cluster target | HAS | DeploymentTarget (ecsCluster/ecsService) prisma/schema.prisma; lib/releaseops/serviceTargets.ts |
| O-123 | Cloud: Azure: Azure deployments | PARTIAL | Azure Functions only (lib/releaseops/serverlessDeployTemplates.ts) |
| O-124 | Cloud: Azure: Azure Web App deploy | HAS | Azure Web Apps template: staging slot, health check, swap — platformDeployTemplates.ts on Control → Services, added 1 Dec 2026 |
| O-125 | Cloud: Azure: Azure WebJobs | N/A | WebJobs niche |
| O-126 | Cloud: Azure: Azure deployment slots | PARTIAL | slot swap only for Azure Functions in lib/releaseops/serverlessDeployTemplates.ts |
| O-127 | Cloud: Azure: Azure Service Fabric deploy | N/A | Service Fabric niche |
| O-128 | Cloud: Azure: Service Fabric secure connection | N/A | Service Fabric niche |
| O-129 | Cloud: Azure: Running Azure PowerShell | USES | azure/login + az CLI in serverless template |
| O-130 | Cloud: Azure: Azure environments (sovereign clouds) | N/A | sovereign/ASE niche |
| O-131 | Cloud: Azure: Azure App Service Environments | N/A | sovereign/ASE niche |
| O-132 | Cloud: Azure: Azure Web App target | MISSING | no Azure Web App target type |
| O-133 | Cloud: Azure: Azure Service Fabric cluster target | N/A | Service Fabric niche |
| O-134 | Cloud: GCP: Google Cloud deployments | USES | Cloud Run template lib/releaseops/serverlessDeployTemplates.ts |
| O-135 | IaC: Terraform steps | PARTIAL | Terraform plan review desktop/src/components/TerraformPlanReview.tsx; plan/apply run in customer CI |
| O-136 | IaC: Terraform plan | HAS | app/api/desktop/deployments/[id]/terraform-plans/import/route.ts + plan review |
| O-137 | IaC: Terraform apply | HAS | Terraform template: signature-checked install, per-environment .tfbackend/.tfvars, plan to job summary, applies exactly the saved plan (lib/releaseops/platformDeployTemplates.ts, terraform) — added 3 Dec 2026 |
| O-138 | IaC: Terraform output variables | HAS | the Terraform template posts non-sensitive `terraform output -json` values to /api/v1/deployments/{id}/outputs; the next stage reads them under promotedFrom — added 3 Dec 2026 |
| O-139 | IaC: Terraform plugin cache | N/A | runner cache concern |
| O-140 | Platforms: Windows deployments | USES | generic customer workflow target app/api/desktop/environments/workflow-targets/route.ts |
| O-141 | Platforms: IIS websites and app pools | N/A | Windows/IIS agent-side; agentless; customer CI executes |
| O-142 | Platforms: Windows services | N/A | Windows/IIS agent-side; agentless; customer CI executes |
| O-143 | Platforms: Virtual hard drive deployments | N/A | Windows/IIS agent-side; agentless; customer CI executes |
| O-144 | Platforms: .NET / ASP.NET Core deployments | USES | generic workflow target app/api/desktop/environments/workflow-targets/route.ts |
| O-145 | Platforms: Docker container deployments | USES | ECS/K8s/serverless container templates in lib/releaseops/ |
| O-146 | Platforms: Java applications | USES | generic workflow target app/api/desktop/environments/workflow-targets/route.ts |
| O-147 | Platforms: NGINX deployments | N/A | NGINX on agents |
| O-148 | Platforms: Node.js deployments | USES | generic workflow target app/api/desktop/environments/workflow-targets/route.ts |
| O-149 | Platforms: HTML/JavaScript deployments | USES | generic workflow target app/api/desktop/environments/workflow-targets/route.ts |
| O-150 | Databases: Database deployments | PARTIAL | lib/releaseops/migrationRisk.ts, lib/releaseops/databaseChangeDetection.ts govern; execution in CI |
| O-151 | Databases: SQL Server DACPAC | PARTIAL | only generic workflow dispatch; no DACPAC/Redgate/Flyway template |
| O-152 | Databases: Redgate SQL Change Automation | PARTIAL | only generic workflow dispatch; no DACPAC/Redgate/Flyway template |
| O-153 | Databases: MySQL Flyway | PARTIAL | only generic workflow dispatch; no DACPAC/Redgate/Flyway template |
| O-154 | Databases: DB approval patterns | HAS | lib/releaseops/migrationRisk.ts blocking check + lib/releaseops/deployApprovals.ts |
| O-155 | Databases: Ad-hoc data change scripts | PARTIAL | approved runbook runs (lib/releaseops/runbookRuns.ts) can run data scripts; no ad-hoc SQL governance UI |
| O-156 | Databases: DB backups and rollbacks | PARTIAL | lib/releaseops/rollbackTarget.ts code rollback; no DB backup orchestration |
| O-157 | Git: Commit to Git step | HAS | commitFiles in lib/connectors/github/githubWriteClient.ts; app/api/desktop/github/commit |
| O-158 | Certificates: Certificate library | HAS | Certificate library (lib/certificates/certificateInventory.ts, app/api/v1/certificates/route.ts): uploaded chains or endpoints checked daily, expiry levels, `certificate.expiring`/`certificate.expired` webhooks, `cert-gate:on` deploy gate — added 1 Dec 2026 |
| O-159 | Certificates: Add a certificate | HAS | PUT /api/v1/certificates with a public PEM chain or a host; private keys refused by design — added 1 Dec 2026 |
| O-160 | Certificates: Certificate chains | HAS | chain parsed leaf first, each link checked for issuer and signature (`chainComplete`); endpoint chains also report public-CA trust — added 1 Dec 2026 |
| O-161 | Certificates: Import certificate to Windows store step | N/A | agent-side cert store import |
| O-162 | Certificates: Import certificates into Tomcat | N/A | agent-side cert store import |
| O-163 | Certificates: Import certificates into WildFly/JBoss | N/A | agent-side cert store import |
| O-164 | Certificates: Export certificate | PARTIAL | facts (subject, issuer, SANs, serial, fingerprint, validity) readable via GET /api/v1/certificates; V19 deliberately keeps no private keys or PEM to export |
| O-165 | Certificates: Export to Java KeyStore | N/A | Java keystore agent-side |
| O-166 | Certificates: Replace certificate | HAS | PUT on the same name replaces it, keeping environment and warning window; endpoint certificates are replaced automatically by the daily check; audited with old and new fingerprints — added 1 Dec 2026 |
| O-167 | Certificates: Archive/delete certificates | HAS | DELETE /api/v1/certificates?name= archives (kept for the record, untracked), audited — added 1 Dec 2026 |
| O-168 | Certificates: Certificate variables | MISSING | no certificate library/expiry tracking |
| O-169 | Packages: Packages | PARTIAL | deploys commits/image digests (lib/releaseops/buildOnceDigest.ts); no package model |
| O-170 | Packages: Dynamic package selection | HAS | choose commit/branch/tag at deploy time (app/api/desktop/environments/deploy/route.ts sourceRef/sourceKind) |
| O-171 | Packages: Delta compression | N/A | package transfer to agents; no agents |
| O-172 | Packages: Stage package uploads | N/A | package transfer to agents; no agents |
| O-173 | Packages: Package feature ordering | N/A | package transfer to agents; no agents |
| O-174 | Packages: Deploy packages to Octopus Server | N/A | package transfer to agents; no agents |
| O-175 | Packages: Transfer package step | N/A | package transfer to agents; no agents |
| O-176 | Packaging: Create packages | N/A | packaging done by customer CI |
| O-177 | Packaging: Versioning schemes | N/A | packaging done by customer CI |
| O-178 | Packaging: Package with Octopus CLI | N/A | packaging done by customer CI |
| O-179 | Packaging: OctoPack | N/A | packaging done by customer CI |
| O-180 | Packaging: Build information | HAS | build-once digest + Sigstore attestation (lib/releaseops/artifactDigest.ts, lib/releaseops/ecsReleaseV2/sigstoreBuildVerifier.ts), commit/PR evidence |
| O-181 | Build servers: Build server integration | PARTIAL | GitHub dispatch; GitLab/ADO/Jenkins read-only fetchers; any CI via app/api/v1/checks/results |
| O-182 | Build servers: GitHub Actions | HAS | lib/connectors/github/githubWriteClient.ts dispatchWorkflow; GitHub App install |
| O-183 | Build servers: Azure DevOps extension | PARTIAL | lib/releaseops/azureDevOpsFetcher.ts read-only |
| O-184 | Build servers: Jenkins plugin | PARTIAL | lib/integrations/jenkins/jenkinsReadClient.ts read-only |
| O-185 | Build servers: TeamCity plugin | PARTIAL | no plugin; generic results API app/api/v1/checks/results + vxl gate (sdk/python/vxl_cli.py) |
| O-186 | Build servers: Bamboo | PARTIAL | no plugin; generic results API app/api/v1/checks/results + vxl gate (sdk/python/vxl_cli.py) |
| O-187 | Build servers: BitBucket Pipelines | PARTIAL | no plugin; generic results API app/api/v1/checks/results + vxl gate (sdk/python/vxl_cli.py) |
| O-188 | Build servers: Buildkite | PARTIAL | no plugin; generic results API app/api/v1/checks/results + vxl gate (sdk/python/vxl_cli.py) |
| O-189 | Build servers: Codefresh | PARTIAL | no plugin; generic results API app/api/v1/checks/results + vxl gate (sdk/python/vxl_cli.py) |
| O-190 | Build servers: AppVeyor | PARTIAL | no plugin; generic results API app/api/v1/checks/results + vxl gate (sdk/python/vxl_cli.py) |
| O-191 | Build servers: Continua CI | PARTIAL | no plugin; generic results API app/api/v1/checks/results + vxl gate (sdk/python/vxl_cli.py) |
| O-192 | Feeds: Package repositories | HAS | Image feeds list a registry repository's newest versions with the commit CI built each digest from and where it is deployed; read-only, no stored registry secrets. Image feeds on Services (lib/releaseops/imageFeeds.ts, imageFeedsRead.ts) — added 3 Dec 2026 |
| O-193 | Feeds: Built-in package repository | N/A | no hosted repo by design; registries are customer's |
| O-194 | Feeds: Docker container registry feed | HAS | Public feeds for Docker Hub, GHCR, Quay, ECR Public, MCR and GitLab over the registry API with the anonymous pull token; private registries below. Image feeds on Services (lib/releaseops/imageFeeds.ts, imageFeedsRead.ts) — added 3 Dec 2026 |
| O-195 | Feeds: GitHub repository feeds | PARTIAL | deploy by GitHub tag/branch (resolveGitReference); no release-asset feed |
| O-196 | Feeds: Maven feeds | N/A | deploys commits/images, not language packages |
| O-197 | Feeds: NPM feeds | N/A | deploys commits/images, not language packages |
| O-198 | Feeds: NuGet feeds | N/A | deploys commits/images, not language packages |
| O-199 | Feeds: Python feeds | N/A | deploys commits/images, not language packages |
| O-200 | Feeds: Artifactory generic feeds | N/A | deploys commits/images, not language packages |
| O-201 | Feeds: AWS S3 bucket feeds | N/A | deploys commits/images, not language packages |
| O-202 | Feeds: Google Cloud Storage feeds | N/A | deploys commits/images, not language packages |
| O-203 | Feeds: AWS ECR | HAS | ECR feed read with a short-lived V19 identity (STS AssumeRoleWithWebIdentity, then DescribeImages); no stored keys. Image feeds on Services (lib/releaseops/imageFeeds.ts, imageFeedsRead.ts) — added 3 Dec 2026 |
| O-204 | Feeds: Azure Container Registry | HAS | ACR feed read with Entra workload identity federation and the registry token exchange; no stored passwords. Image feeds on Services (lib/releaseops/imageFeeds.ts, imageFeedsRead.ts) — added 3 Dec 2026 |
| O-205 | Feeds: Google Container Registry | HAS | Artifact Registry and gcr.io feed read through Google workload identity federation (optional service-account impersonation). Image feeds on Services (lib/releaseops/imageFeeds.ts, imageFeedsRead.ts) — added 3 Dec 2026 |
| O-206 | Feeds: Cloudsmith | N/A | Cloudsmith niche |
| O-207 | Releases: Releases | HAS | Release model + DeploymentExecution.configSnapshot (prisma); lib/releaseops/deploymentConfigSnapshot.ts |
| O-208 | Releases: Creating a release | HAS | lib/releaseops/releaseCreateResponder.ts |
| O-209 | Releases: Release versioning | PARTIAL | releaseTag from Git tag; no versioning rules |
| O-210 | Releases: Release notes | HAS | lib/releaseops/releaseNotesResponder.ts, lib/releaseops/aiReleaseNoteGenerator.ts |
| O-211 | Releases: Deployment changes | HAS | lib/releaseops/releaseTagDiffResponder.ts, lib/releaseops/prTicketLinker.ts, compareCommitFiles |
| O-212 | Releases: Environment timeline | HAS | app/api/desktop/environments/deployments/route.ts; desktop/src/components/ReleaseActivityTimeline.tsx |
| O-213 | Releases: Prevent release progression | HAS | Blocked releases: an owner or admin blocks a commit with a reason and every deploy path refuses it, including emergency bypass, rollback and automatic deploys (lib/releaseops/blockedReleases.ts) — added 3 Dec 2026 (round 54) |
| O-214 | Releases: Deleting releases | MISSING | no release deletion |
| O-215 | Releases: Guided failures | PARTIAL | Retry the failed jobs of a failed deployment within 24h (same commit, window re-checked); no skip/ignore of a single step — added 1 Dec 2026 |
| O-216 | Releases: Manually fail a task | HAS | Cancel a running deployment: desktop Deployments view and POST /api/v1/deployments/{id}/cancel (lib/releaseops/deploymentRunControl.ts) — added 1 Dec 2026 |
| O-217 | Releases: Bulk deployment creation | PARTIAL | fan-out plan app/api/desktop/environments/fan-out/route.ts; each env deployed separately |
| O-218 | Lifecycles: Lifecycles | PARTIAL | lib/releaseops/promotionLifecycle.ts derived from branch policies; enforced in lib/releaseops/deploymentPolicyGuard.ts |
| O-219 | Lifecycles: Phases | PARTIAL | ring:N tags as waves (lib/releaseops/ringGate.ts) |
| O-220 | Lifecycles: Optional phases | MISSING | no optional phases |
| O-221 | Lifecycles: Minimum environments to progress | HAS | lib/releaseops/ringGate.ts (one vs rollout:all of previous ring) |
| O-222 | Lifecycles: Automatic deployment on phase entry | HAS | Automatic promotion rules deploy the latest success in one environment to the next after an optional soak, pinned to the exact commit and digest, through an API key on the governed path (lib/releaseops/autoPromotion.ts) — added 3 Dec 2026 |
| O-223 | Lifecycles: Priority phases | N/A | no own task queue |
| O-224 | Lifecycles: Default lifecycle | PARTIAL | environment displayOrder/tier (prisma Environment) |
| O-225 | Lifecycles: Lifecycle/phase retention | MISSING | no release retention policy |
| O-226 | Channels: Channels | PARTIAL | BranchEnvironmentPolicy per branch pattern (prisma); no named channels |
| O-227 | Channels: Package version rules | HAS | version-rule:<range> environment tag accepts only Git tags whose version satisfies a semver-style range, with a stable option against pre-releases (lib/releaseops/versionRule.ts) — added 3 Dec 2026 (round 54) |
| O-228 | Channels: Pre-release tag filtering | PARTIAL | branchPattern + requireReleaseTag in BranchEnvironmentPolicy |
| O-229 | Channels: Most-recently-published ordering | N/A | package ordering |
| O-230 | Channels: Git protection rules | HAS | BranchEnvironmentPolicy branchPattern/signed commits/codeowners (prisma); lib/releaseops/deploymentPolicyGuard.ts |
| O-231 | Channels: Channel custom fields | MISSING | no custom release fields |
| O-232 | Channels: Channel tenant restriction | MISSING | no channel-to-tenant restriction |
| O-233 | Channels: Ignore channel rules setting | HAS | owner/admin emergency bypass with reason (app/api/desktop/environments/deploy/route.ts bypassReason) |
| O-234 | Channels: Discrete channel releases | N/A | no channel model |
| O-235 | Channels: Ephemeral environment channel | PARTIAL | lib/releaseops/previewEnvironments.ts deploys each pull request to its own preview environment per repository rule; no separate channel object |
| O-236 | Issue trackers: Issue tracker integration | HAS | lib/releaseops/prTicketLinker.ts, lib/releaseops/changeTickets.ts |
| O-237 | Issue trackers: Jira issue tracking | HAS | lib/releaseops/jiraFetcher.ts, jira-actions routes app/api/desktop/deployments/[id]/jira-actions |
| O-238 | Issue trackers: GitHub issue tracking | PARTIAL | GitHub PR evidence; GitHub Issues not linked |
| O-239 | Issue trackers: Azure DevOps work items | PARTIAL | lib/releaseops/azureDevOpsFetcher.ts read-only |
| O-240 | Variables: Project variables | HAS | ConfigVariable + lib/releaseops/scopedVariables.ts; app/api/control/variables |
| O-241 | Variables: Variable substitution syntax | MISSING | no variable substitution syntax |
| O-242 | Variables: Variable filters | MISSING | no variable filters |
| O-243 | Variables: System variables | PARTIAL | dispatch inputs (environment, commit, digest, v19_execution) plus resolved variables via `v19_variables`; no Octopus-style built-in system variable catalogue |
| O-244 | Variables: Output variables | HAS | deployment outputs passed to the next stage and carried on `deployment.succeeded`; credential-shaped values refused — added 1 Dec 2026 |
| O-245 | Variables: Prompted variables | PARTIAL | desktop/src/components/WorkflowInputsEditor.tsx for workflow inputs; not on direct deploy |
| O-246 | Variables: Sensitive variables | HAS | built-in encrypted secrets store: owners and admins save a value per workspace or environment, a variable points at it as `secret://v19/<name>`, values are never shown again, and only a running deployment reads them with a `secrets:read` key, masked in the log (lib/releaseops/releaseSecrets.ts, app/api/v1/deployments/[id]/secrets, added 3 Dec 2026); external managers still work as references (lib/releaseops/secretReferences.ts) |
| O-247 | Variables: Worker pool variables | N/A | no worker pools |
| O-248 | Variables: Cloud account variables | N/A | cloud creds stay in customer CI (OIDC) |
| O-249 | Variables: Tenant variables (variable type) | PARTIAL | variable sets by tenant:* tag (lib/releaseops/variableSets.ts) |
| O-250 | Variables: Variable sets (library) | HAS | lib/releaseops/variableSets.ts; app/api/control/variables/sets |
| O-251 | Variables: Security and unscoped variables | PARTIAL | variables:manage permission; no per-variable scoping permissions |
| O-252 | Triggers: Project triggers | HAS | Git triggers per repository, branch and environment (push or workflow success) on Services, plus agent releases (lib/agentGateway/releaseAutopilot.ts) — added 3 Dec 2026 |
| O-253 | Triggers: Deployment target triggers | N/A | no target registration |
| O-254 | Triggers: Scheduled deployment triggers | PARTIAL | lib/releaseops/scheduledDeploy.ts re-sends at window open only while desktop app is open |
| O-255 | Triggers: External feed triggers | HAS | Feed triggers check an image feed every 15 minutes and deploy a new CI-built version matching a tag pattern by its git tag, through an API key on the governed path (lib/releaseops/feedDeployTriggers.ts) — added 3 Dec 2026 |
| O-256 | Triggers: Built-in package repository triggers | N/A | no built-in feed |
| O-257 | Triggers: Git repository triggers | HAS | Git triggers on Services: deploy a branch to an environment on push, or when a named workflow succeeds, through a deploy-scoped API key as its owner with every gate; once per commit, own installation only (lib/releaseops/gitDeployTriggers.ts, app/api/webhooks/github) — added 3 Dec 2026 |
| O-258 | Config as Code: Configuration as Code | PARTIAL | lib/releaseops/environmentsAsCode.ts, lib/releaseops/checksAsCode.ts, lib/releaseops/policyAsCode.ts, app/api/v1/config; file export/apply, not Git-synced |
| O-259 | Config as Code: Converting projects to Git | PARTIAL | export to canonical files (same as-code modules) |
| O-260 | Config as Code: Migrating variables to Git | PARTIAL | variables not in as-code export set |
| O-261 | Config as Code: Editing with branches | MISSING | no branch editing from UI |
| O-262 | Config as Code: GitHub integration (App) | HAS | lib/releaseops/githubInstallationResponder.ts (GitHub App) |
| O-263 | Config as Code: Releases from branches | HAS | deploy from branch/tag/commit (app/api/desktop/environments/deploy/route.ts) |
| O-264 | Config as Code: Moving version control | N/A | no repo-bound config |
| O-265 | Config as Code: OCL format | PARTIAL | own canonical file format; no DSL |
| O-266 | Config as Code: Config-as-code runbooks | HAS | lib/releaseops/runbookLibrary.ts (runbooks kept in Git as one file) |
| O-267 | Config as Code: Git credentials | HAS | GitHub App installation tokens (lib/connectors/github/resolveTenantScopedToken.ts) |
| O-268 | Config as Code: SSH known hosts | N/A | HTTPS GitHub App only |
| O-269 | Runbooks: Runbooks | HAS | lib/releaseops/runbookLibrary.ts |
| O-270 | Runbooks: Running a runbook | HAS | lib/releaseops/runbookRuns.ts; app/api/control/runbooks/runs |
| O-271 | Runbooks: Runbook permissions | PARTIAL | per-step approvals + env approvers; no runbook-scoped role permissions |
| O-272 | Runbooks: Runbook variables | PARTIAL | fixed run inputs; env variables via variables API |
| O-273 | Runbooks: Runbook publishing / snapshots | PARTIAL | runbook version numbers (WorkspaceRunbook.version); no snapshots |
| O-274 | Runbooks: Scheduled runbook triggers | PARTIAL | 'scheduled' trigger label only; no scheduler cron |
| O-275 | Runbooks: Webhook runbook triggers | HAS | POST /api/v1/runbooks/runs with a `runbook:request` key: monitoring or ITSM asks to run a runbook as the key owner; every runbook gate applies and a person other than the owner always approves, source audited (app/api/v1/runbooks/runs/route.ts) — added 2 Dec 2026 |
| O-276 | Runbooks: Runbook examples library | HAS | default runbooks in lib/releaseops/runbookLibrary.ts |
| O-277 | Runbooks: Runbook retention | MISSING | no runbook run retention policy |
| O-278 | Approvals & ITSM: Approvals overview | HAS | lib/releaseops/deployApprovals.ts, lib/releaseops/environmentApprovalPolicy.ts |
| O-279 | Approvals & ITSM: Octopus Approvals (built-in) | HAS | min approvals + change windows: lib/releaseops/deployApprovals.ts, lib/releaseops/environmentChangeWindow.ts |
| O-280 | Approvals & ITSM: ServiceNow integration | HAS | lib/releaseops/serviceNowChangeVerifier.ts, lib/releaseops/changeTickets.ts, servicenow-actions routes |
| O-281 | Approvals & ITSM: Jira Service Management integration | HAS | lib/releaseops/jiraTicketLifecycleStore.ts, lib/releaseops/jiraCreatePreview.ts, change:record state push |
| O-282 | Patterns: Rolling deployments | HAS | lib/releaseops/ringGate.ts batch:K + rolling K8s template |
| O-283 | Patterns: Blue-green deployments | USES | lib/releaseops/kubernetesRolloutTemplates.ts blue_green |
| O-284 | Patterns: Canary deployments | HAS | Native canary driven by V19 with traffic weights, metric checks and manual pause/promote/abort (lib/releaseops/progressiveRollout.ts, kubernetesRolloutTemplates.ts v19_canary) — added 3 Dec 2026 |
| O-285 | Patterns: Rollbacks | HAS | lib/releaseops/rollbackTarget.ts; app/api/desktop/environments/rollback/route.ts |
| O-286 | Patterns: Multi-region deployments | HAS | region:/ring: tags lib/releaseops/environmentTags.ts, lib/releaseops/ringGate.ts |
| O-287 | Patterns: Elastic/transient environments | N/A | elastic agent targets |
| O-288 | Patterns: Transferring packages before deploy | N/A | no package staging |
| O-289 | Freezes: Deployment freezes | HAS | lib/releaseops/deploymentFreeze.ts, lib/releaseops/incidentAutoFreeze.ts; app/api/control/environments/freeze |
| O-290 | Freezes: Project deployment freezes | PARTIAL | freezes are per environment, not per project/repository |
| O-291 | Environments: Environments | HAS | Environment model; app/api/desktop/environments |
| O-292 | Environments: Environment recommendations | PARTIAL | lib/releaseops/promotionLifecycle.ts gaps |
| O-293 | Environments: Environment state | HAS | desktop/src/components/EnvironmentBoard.tsx |
| O-294 | Environments: Ephemeral environments | HAS | lib/releaseops/previewEnvironments.ts creates a dev environment per same-repository pull request, deploys it through the governed path and closes it on PR close or TTL (round 53) |
| O-295 | Environments: Ephemeral environments (projects) | HAS | per-repository preview rules on Services with workflow, label filter, TTL and open-preview limit (round 53) |
| O-296 | Infrastructure: Deployment targets | HAS | DeploymentTarget/ServiceDeploymentTarget/WorkflowDeploymentTarget (prisma) |
| O-297 | Infrastructure: Target tags (roles) | PARTIAL | lib/releaseops/environmentTags.ts tags environments, not targets |
| O-298 | Infrastructure: Target counting | N/A | licensing model |
| O-299 | Infrastructure: Tentacle agent | N/A | Tentacle agent; V19 is agentless by design |
| O-300 | Infrastructure: Listening vs polling Tentacle | N/A | Tentacle agent; V19 is agentless by design |
| O-301 | Infrastructure: Linux Tentacle | N/A | Tentacle agent; V19 is agentless by design |
| O-302 | Infrastructure: Windows Tentacle | N/A | Tentacle agent; V19 is agentless by design |
| O-303 | Infrastructure: Tentacle in a container | N/A | Tentacle agent; V19 is agentless by design |
| O-304 | Infrastructure: Polling over port 443 | N/A | Tentacle agent; V19 is agentless by design |
| O-305 | Infrastructure: Polling over WebSockets | N/A | Tentacle agent; V19 is agentless by design |
| O-306 | Infrastructure: Clustered listening Tentacles | N/A | Tentacle agent; V19 is agentless by design |
| O-307 | Infrastructure: Automated Tentacle install | N/A | Tentacle agent; V19 is agentless by design |
| O-308 | Infrastructure: Azure VM Tentacle extension | N/A | Tentacle agent; V19 is agentless by design |
| O-309 | Infrastructure: SSH target | N/A | no direct target access |
| O-310 | Infrastructure: Sudo commands | N/A | no direct target access |
| O-311 | Infrastructure: Offline package drop | N/A | no direct target access |
| O-312 | Infrastructure: Cloud regions | PARTIAL | region: tags on environments |
| O-313 | Infrastructure: Cloud target discovery | PARTIAL | read-only cloud account inventory app/api/desktop/cloud/accounts/[id]/inventory |
| O-314 | Infrastructure: Machine policies | N/A | agent/machine management |
| O-315 | Infrastructure: Proxy support | N/A | agent/machine management |
| O-316 | Infrastructure: Dynamic infrastructure | N/A | no target registry to mutate |
| O-317 | Infrastructure: Create Kubernetes target command | N/A | no target registry |
| O-318 | Infrastructure: New/Remove Octopus target commands | N/A | no target registry |
| O-319 | Infrastructure: Signing keys | N/A | OIDC issued by GitHub, not V19 |
| O-320 | Workers: Workers | USES | GitHub Actions runners execute work |
| O-321 | Workers: Built-in worker | N/A | no V19 workers |
| O-322 | Workers: Kubernetes worker | N/A | no V19 workers |
| O-323 | Workers: Kubernetes worker scaling | N/A | no V19 workers |
| O-324 | Workers: Worker pools | USES | runner groups/labels in customer GitHub |
| O-325 | Workers: Dynamic worker pools | N/A | no V19 workers |
| O-326 | Workers: Worker tools/versioning/caching | N/A | no V19 workers |
| O-327 | Accounts: Accounts | PARTIAL | read-only cloud enrollments app/api/desktop/cloud/*; deploy creds stay in CI |
| O-328 | Accounts: Azure accounts | USES | azure/login OIDC in serverless template; read-only Azure enrollment |
| O-329 | Accounts: AWS accounts | USES | AWS OIDC role in ECS template; read-only AWS enrollment |
| O-330 | Accounts: Google Cloud accounts | USES | GCP OIDC in Cloud Run template; GCP guided connection |
| O-331 | Accounts: SSH key pair account | N/A | no SSH targets |
| O-332 | Accounts: Token account | PARTIAL | lib/security/credentialVault.ts for connector credentials; not deploy accounts |
| O-333 | Accounts: Username/password account | PARTIAL | lib/security/credentialVault.ts for connector credentials; not deploy accounts |
| O-334 | Accounts: OpenID Connect accounts | USES | OIDC federation in lib/releaseops/serverlessDeployTemplates.ts, lib/releaseops/awsEcsDeployWorkflowTemplate.ts |
| O-335 | Tenants: Tenants | HAS | lib/releaseops/tenants.ts; app/api/control/tenants |
| O-336 | Tenants: Tenant types | PARTIAL | one tenant model (environments + tags) |
| O-337 | Tenants: Tenanted deployments | HAS | lib/releaseops/fanOutStatus.ts, lib/releaseops/ringGate.ts |
| O-338 | Tenants: Connecting projects | PARTIAL | tenant envs from template; no project-tenant links |
| O-339 | Tenants: Tenant variables | PARTIAL | lib/releaseops/variableSets.ts selected by tenant tag |
| O-340 | Tenants: Tag sets | PARTIAL | key:value env tags (lib/releaseops/environmentTags.ts); no tag set management |
| O-341 | Tenants: Tenant tags | HAS | lib/releaseops/environmentTags.ts |
| O-342 | Tenants: Tenant infrastructure | HAS | per-tenant environments with own targets (lib/releaseops/tenants.ts) |
| O-343 | Tenants: Tenant lifecycles | HAS | tenant rings lib/releaseops/ringGate.ts |
| O-344 | Tenants: Tenant roles and security | MISSING | no tenant-scoped access control |
| O-345 | Tenants: Tenants sharing targets | N/A | no shared machines |
| O-346 | Platform Hub: Platform Hub | PARTIAL | central policy engine lib/releaseops/policyEngine.ts; lib/enterprise/enterpriseService.ts multi-workspace |
| O-347 | Platform Hub: Templates | PARTIAL | workflow templates + lib/releaseops/checkLibrary.ts |
| O-348 | Platform Hub: Template parameters | PARTIAL | template inputs (names/images) only |
| O-349 | Platform Hub: Publishing and sharing templates | MISSING | no versioned template sharing across workspaces |
| O-350 | Platform Hub: Process templates | MISSING | no reusable process templates |
| O-351 | Platform Hub: Project templates | MISSING | no project templates/slots |
| O-352 | Platform Hub: Project template slots | MISSING | no project templates/slots |
| O-353 | Platform Hub: Policies | HAS | lib/releaseops/policyEngine.ts, lib/releaseops/deploymentPolicyGuard.ts, policy requests app/api/control/policy |
| O-354 | Platform Hub: Policy schema | HAS | lib/releaseops/policyAsCode.ts; sdk/terraform-provider-v19 v19_policy |
| O-355 | Platform Hub: Compliance reports | HAS | app/api/control/compliance/change-report, lib/releaseops/evidencePackGenerator.ts |
| O-356 | Feature flags: Feature flags | PARTIAL | read-only lib/integrations/launchdarkly, lib/integrations/unleash; no native flags |
| O-357 | Feature flags: Targeting rules | MISSING | no native feature flags |
| O-358 | Feature flags: Phased rollouts | MISSING | no native feature flags |
| O-359 | Feature flags: Rollout groups | MISSING | no native feature flags |
| O-360 | Feature flags: Evaluation preview | MISSING | no native feature flags |
| O-361 | Feature flags: OpenFeature providers | MISSING | no native feature flags |
| O-362 | AI: Octopus AI | HAS | lib/releaseops/releaseAdvisorEngine.ts, lib/releaseops/aiMemoryChatEngine.ts, lib/axiomChat |
| O-363 | AI: Octopus MCP | HAS | app/api/v1/mcp/route.ts |
| O-364 | AI: Remote MCP | HAS | hosted app/api/v1/mcp/route.ts (Bearer API key) |
| O-365 | AI: Remote MCP OAuth | MISSING | MCP uses API key; no OAuth flow |
| O-366 | AI: Local MCP server | MISSING | no local MCP server package |
| O-367 | AI: Recovery Agent | HAS | lib/releaseops/incidentTriageEngine.ts, lib/releaseops/aiRollbackNarrator.ts, lib/releaseops/remediationProposalEngine.ts |
| O-368 | AI: Claude Agent Step | PARTIAL | AI coding pipeline runs (app/api/v1/pipelines/runs); not a deploy step |
| O-369 | AI: Claude Agent Step tools | HAS | WorkspaceMcpServer; app/api/control/mcp/servers |
| O-370 | AI: Restricting AI agents | HAS | lib/agentGateway (approvals/policy for agents) |
| O-371 | Tasks: Tasks | PARTIAL | DeploymentExecution/RunbookRun records; queue belongs to GitHub |
| O-372 | Tasks: Prioritize tasks | N/A | no own task queue |
| O-373 | Tasks: Superseded tasks | N/A | no own task queue |
| O-374 | Tasks: Task log timestamps | N/A | no own task queue |
| O-375 | Insights: DevOps Insights | HAS | lib/cicd/doraMetricsBuilder.ts, lib/releaseops/changeFailureRate.ts |
| O-376 | Insights: Metrics | HAS | lib/releaseops/deliveryByRepository.ts (lead time, frequency, failure rate), lib/releaseops/commitLeadTime.ts |
| O-377 | Insights: Trend indicators | PARTIAL | lib/releaseops/stabilityWarning.ts (failure-rate trend only) |
| O-378 | Insights: Project insights | HAS | lib/releaseops/deliveryByRepository.ts per repository |
| O-379 | Insights: Space-level insights | HAS | app/control/insights |
| O-380 | Insights: Insights CSV download | HAS | app/api/control/insights/delivery.csv |
| O-381 | Insights: Insights API | HAS | app/api/v1/insights/delivery |
| O-382 | Administration: Spaces | HAS | multiple workspaces (OrgMembership) + EnterpriseWorkspace lib/enterprise |
| O-383 | Administration: High availability | N/A | hosted SaaS operates HA |
| O-384 | Administration: HA auto-scaling nodes | N/A | hosted SaaS operates HA |
| O-385 | Administration: Backup and restore | N/A | hosted SaaS backups |
| O-386 | Administration: Sync multiple instances | N/A | single hosted instance |
| O-387 | Administration: Maintenance mode | N/A | hosted SaaS |
| O-388 | Administration: Master key rotation | N/A | key management is operator-side |
| O-389 | Administration: Rate limiting | HAS | lib/security/durableRateLimit.ts, lib/rateLimitTiered.ts |
| O-390 | Administration: Script console | N/A | no target shell access by design |
| O-391 | Administration: Subscriptions | HAS | WebhookEndpoint + lib/webhooks/webhookEventCatalog.ts; SlackNotificationConfig |
| O-392 | Administration: Subscription webhooks | HAS | lib/webhooks/deliverWebhook.ts (signed, ES256 JWKS) |
| O-393 | Administration: Slack integration | HAS | lib/integrations/slack, lib/releaseops/slackNotificationEngine.ts |
| O-394 | Administration: Microsoft Teams integration | HAS | lib/integrations/teams; app/api/desktop/integrations/teams/validate |
| O-395 | Administration: Service watchdog | N/A | agent-side service watchdog |
| O-396 | Administration: Retention policies | PARTIAL | lib/audit/autoArchivePlanner.ts; no deployment/release retention |
| O-397 | Administration: Built-in feed retention | N/A | no built-in feed |
| O-398 | Administration: Reporting | HAS | insights CSV + app/api/v1/compliance/change-report |
| O-399 | Administration: Octopus.Server.exe CLI | N/A | server/agent binaries; hosted agentless |
| O-400 | Administration: Tentacle.exe CLI | N/A | server/agent binaries; hosted agentless |
| O-401 | Administration: Calamari | N/A | server/agent binaries; hosted agentless |
| O-402 | Administration: Migrator CLI | PARTIAL | workspace-export JSON + lib/import/applyImport.ts |
| O-403 | Administration: Upgrading Octopus | N/A | hosted SaaS |
| O-404 | Administration: Private cloud migration | N/A | hosted SaaS |
| O-405 | Security: Users and teams | PARTIAL | OrgMembership + ApproverGroup; teams not used for scoped permissions |
| O-406 | Security: User roles | HAS | lib/security/rbac.ts roles + WorkspaceCustomRole |
| O-407 | Security: System and space permissions | HAS | lib/security/permissionEngine.ts, lib/security/apiKeyScope.ts |
| O-408 | Security: Default role permissions | HAS | lib/security/rbac.ts defaults |
| O-409 | Security: Service accounts | HAS | scoped ApiKey + WorkspaceAgentIdentity; app/api/control/api-keys |
| O-410 | Security: External groups and roles | HAS | IdP role mapping lib/identity/enterpriseIdentityContract.ts |
| O-411 | Security: Auditing | HAS | lib/audit/secureAudit.ts, sealed AuditSeal, app/api/v1/audit/events |
| O-412 | Security: Audit stream | HAS | Audit streams to Splunk HEC, Datadog Logs or HTTPS (/api/v1/audit/streams), cursor-resumed with health state — added 1 Dec 2026 |
| O-413 | Security: Session timeouts/invalidation | HAS | WorkspaceSessionPolicy; app/api/control/settings/session-policy, audit-security/sessions |
| O-414 | Security: Data encryption | HAS | lib/security/fieldEncryption.ts, lib/security/credentialVaultCrypto.ts |
| O-415 | Security: Hardening Octopus | N/A | hosted SaaS hardening |
| O-416 | Security: HTTPS / Let's Encrypt | N/A | hosted HTTPS |
| O-417 | Security: HTTP security headers | HAS | next.config.ts security headers (CSP/HSTS) |
| O-418 | Security: Tentacle communication security | N/A | no agents |
| O-419 | Security: FIPS | MISSING | no FIPS mode |
| O-420 | Security: PCI compliance | HAS | regulator evidence pack maps change evidence to PCI DSS v4.0.1 6.5.1 and 6.5.4 (also DORA, SOX, SOC 2, ISO 27001, HIPAA, HITRUST): app/api/v1/compliance/regulator-pack — added 1 Dec 2026 |
| O-421 | SSO: Authentication providers | HAS | lib/auth.ts, lib/identity |
| O-422 | SSO: OpenID Connect auth | HAS | lib/identity/oidc/tenantOidc.ts |
| O-423 | SSO: Username/password | HAS | credentials provider lib/auth.ts |
| O-424 | SSO: Active Directory | PARTIAL | AD only via SAML/OIDC federation (lib/identity/saml/tenantSaml.ts) |
| O-425 | SSO: Microsoft Entra ID | HAS | lib/identity/oidc/tenantOidc.ts (Entra), SAML |
| O-426 | SSO: Google Workspace | HAS | Google provider lib/auth.ts |
| O-427 | SSO: LDAP | MISSING | no LDAP |
| O-428 | SSO: Okta | HAS | Okta via OIDC/SAML/SCIM lib/iam/scim/scimService.ts |
| O-429 | SSO: Octopus ID | N/A | vendor ID |
| O-430 | SSO: Guest login | PARTIAL | viewer role; no anonymous guest |
| O-431 | SSO: SCIM | HAS | app/api/scim/v2/Users, lib/iam/scim/scimService.ts |
| O-432 | SSO: Automatic user creation | HAS | SSO sign-in with role mapping lib/identity/ssoSignInGate.ts |
| O-433 | Cloud: Octopus Cloud | HAS | V19 is hosted SaaS |
| O-434 | Cloud: Migrating to Cloud | N/A | no server edition |
| O-435 | Cloud: Static IP | MISSING | no published static egress IPs for ITSM/Argo callers |
| O-436 | Cloud: Cloud dynamic workers | N/A | no V19 workers/task cap |
| O-437 | Cloud: Task cap | N/A | no V19 workers/task cap |
| O-438 | Cloud: Inbound Azure Private Link | MISSING | no private connectivity |
| O-439 | Cloud: Outbound Azure Private Link | MISSING | no private connectivity |
| O-440 | Cloud: Connection Agent | MISSING | no connection agent to reach private Jira/ServiceNow/Argo |
| O-441 | Cloud: IP allow list | PARTIAL | lib/security/ipAllowlist.ts for API keys only; not UI sign-in |
| O-442 | Cloud: Uptime SLO | PARTIAL | status page (StatusIncident, app/api/cron/status-sample); no published SLO |
| O-443 | Cloud: Maintenance windows | PARTIAL | status incidents; no maintenance schedule |
| O-444 | Cloud: Disaster recovery | PARTIAL | lib/dr/drPlanValidator.ts validates customer DR plans; V19 DR not documented |
| O-445 | Cloud: Self-hosted Octopus Server | MISSING | no self-hosted install |
| O-446 | API & tooling: Octopus CLI | HAS | sdk/python/vxl_cli.py |
| O-447 | API & tooling: CLI raw API | PARTIAL | whoami/config/get only; no raw API command |
| O-448 | API & tooling: CLI release commands | PARTIAL | vxl gate/trigger(ai_coding) only; no deploy/promote command |
| O-449 | API & tooling: CLI runbook commands | HAS | `vxl runbook run` / `vxl runbook list` over /api/v1/runbooks/runs; a person always approves (sdk/python/vxl_cli.py) — added 2 Dec 2026 |
| O-450 | API & tooling: CLI build-information | PARTIAL | results API app/api/v1/checks/results accepts digests; no CLI command |
| O-451 | API & tooling: CLI ephemeral environments | MISSING | no ephemeral environments |
| O-452 | API & tooling: REST API | HAS | app/api/v1/* + SDKs sdk/typescript, sdk/go, sdk/swift, sdk/python |
| O-453 | API & tooling: Terraform provider | PARTIAL | sdk/terraform-provider-v19 (v19_policy, v19_config only) |
| O-454 | API & tooling: GitHub organizations | N/A | vendor open-source org |

## MISSING items ranked by buyer importance (top 30)

| Rank | ID(s) | Gap | Build suggestion |
|---|---|---|---|
| 1 | O-257 | ~~No deploy/release on Git push~~ Done 3 Dec 2026 (round 49) | Turn the existing GitHub webhook receiver (`lib/releaseops/githubWebhookResponder.ts`) into opt-in push triggers that call the same gated deploy path for the first environment. |
| 2 | O-222 | ~~No automatic promotion when a phase/ring succeeds~~ Done 3 Dec 2026 (round 52) | Automatic promotion rules on Services (lib/releaseops/autoPromotion.ts). |
| 3 | O-216 | Cannot cancel or fail a running deployment | Add GitHub "cancel workflow run" to `githubWriteClient.ts`, an audited cancel route, and a `cancelled` execution status. |
| 4 | O-215 | No guided failure (retry/skip/abort) | On failed run, offer "re-run failed jobs" or abort from the deployment record, each audited and re-gated. |
| 5 | O-023 | ~~No automatic retries~~ Done 1 Dec 2026 (round 38) | Bounded automatic re-run of failed jobs (max 3) as an environment tag. |
| 6 | O-294, O-295 | ~~No ephemeral/preview environments~~ Done 3 Dec 2026 (round 53) | PR-scoped Environment rows with TTL, a provision/teardown workflow template, and auto-cleanup on PR close. |
| 7 | O-192, O-194, O-203..205 | ~~No container registry integration~~ Done 3 Dec 2026 (round 50) | Read-only ECR/GHCR/ACR/GCR clients that list tags and digests so users pick a version and digests are verified against build-once. |
| 8 | O-255 | ~~No trigger on new image/package~~ Done 3 Dec 2026 (round 51) | Registry polling or webhook that creates a release (not a deploy) when a matching tag appears. |
| 9 | O-445 | No self-hosted install | Helm chart/Docker Compose packaging of the app + Postgres for regulated and air-gapped buyers. |
| 10 | O-440 | Cannot reach private Jira/ServiceNow/Argo | Small outbound-only connector agent that relays V19's read-only calls from inside the customer network. |
| 11 | O-435 | No static egress IPs | Route outbound ITSM/Git/Argo calls through a fixed-IP egress proxy and publish the IP list. |
| 12 | O-344 | No tenant-scoped access control | Scope memberships/approvals to `tenant:` tag selectors and enforce them in deploy, runbook and variable routes. |
| 13 | O-106, O-107 | ~~No GitOps write step~~ Done 3 Dec 2026 (image commit; arbitrary manifest rendering still partial) | Reuse `commitFiles`/`createPullRequest` to bump image tags in the GitOps repo behind the same gates, then wait on Argo sync. |
| 14 | O-118, O-119 | ~~No CloudFormation deploy~~ Done 3 Dec 2026 | CloudFormation deploy template and stack delete runbook shipped. |
| 15 | O-124, O-132 | No Azure Web App deploy | Add an Azure Web App (with slot swap) workflow template and target type. |
| 16 | O-168 | No certificate variables | Certificate library shipped 1 Dec 2026; remaining: reference a certificate from a deployment variable. |
| 17 | O-138 | ~~Terraform outputs not captured automatically~~ Done 3 Dec 2026 | The Terraform template reports non-sensitive outputs. |
| 18 | O-090, O-091 | No applied-manifest record or diff | Have the K8s template upload rendered manifests as deployment evidence and diff them against the previous deploy. |
| 19 | O-357..361 | No native feature flags | Start with governed write actions (toggle/rollout %) on the existing LaunchDarkly/Unleash connections, gated by approvals. |
| 20 | O-349, O-350 | No reusable templates shared across workspaces | Enterprise-level template catalog (workflow templates, checks, policies) with versions pushed to linked workspaces. |
| 21 | O-351, O-352 | No project templates | Repository onboarding blueprint: environments, checks, policies and workflow file applied in one step. |
| 22 | O-225, O-277 | No release/run retention policies | Configurable retention for executions, runbook runs and evidence, keeping sealed audit records. |
| 23 | O-275 | ~~No webhook/API runbook trigger~~ Done 2 Dec 2026 (round 39) | API-key scope `runbook:request` that creates a run request (still approval-gated) from alerts. |
| 24 | O-449 | ~~No runbook CLI~~ Done 2 Dec 2026 (round 40; `vxl deploy --promoted-from` already promotes) | Add `vxl deploy`, `vxl promote`, `vxl runbook run` to `sdk/python/vxl_cli.py` over existing routes. |
| 25 | O-010 | No cross-project release orchestration | "Release train": ordered list of repo+commit deploys using the Component dependency graph, each individually gated. |
| 26 | O-427 | No LDAP sign-in | LDAP bind via a connector, or document SAML/OIDC federation through the customer's IdP. |
| 27 | O-438, O-439 | No private connectivity | Private Link/PrivateLink endpoints for enterprise tier (follows self-hosted/connector work). |
| 28 | O-002 | ~~No project groups~~ Done 3 Dec 2026 | Group applications/repositories with a simple label and filter. |
| 29 | O-006 | ~~No status badges~~ Done 1 Dec 2026 (round 34) | Public, unauthenticated SVG badge per repo+environment showing last deployed version and result. |
| 30 | O-419 | No FIPS mode | FIPS-validated crypto build of the runtime for government buyers (later). |

Lower-importance MISSING items not in the top 30: O-095 (Helm chart tracking), O-097 (orphaned objects), O-116 (dedicated create-bucket step), O-214 (delete releases), O-220 (optional phases), O-227 (package version rules), O-231 (custom release fields), O-232 (channel tenant restriction), O-235/O-451 (ephemeral channel/CLI), O-241/242 (substitution syntax/filters), O-261 (branch editing in UI), O-365 (MCP OAuth), O-366 (local MCP).

## Counts per status

| Status | Count |
|---|---|
| HAS | 138 |
| USES | 43 |
| PARTIAL | 107 |
| MISSING | 34 |
| N/A | 132 |
| Total | 454 |

Notes: N/A is dominated by agent/worker/server-administration features (Tentacle, Kubernetes agent, workers, server HA/backup/CLI, agent-side Windows/IIS/.NET configuration) that do not apply to V19's agentless, hosted, CI-dispatching design. The largest real gaps are automation of the deploy loop (push triggers, auto-promotion, cancel/retry/guided failure), ephemeral environments, registry integration, private-network/self-hosted deployment options, and turnkey templates beyond ECS/Kubernetes/serverless.
