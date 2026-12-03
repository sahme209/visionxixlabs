# Harness parity: verified against V19 code (December 1, 2026)

Every row of `docs/product/parity/harness-features.md` (H-001 to H-311) was checked against code in `lib/`, `app/`, `desktop/src/`, `prisma/schema.prisma` and `sdk/`. Documentation and marketing copy were not counted as evidence. This audit changes no product code.

**Statuses**
- **HAS**: V19 does this itself. The evidence column gives the file.
- **USES**: V19 does this through the customer's CI or an integration. Usually that is a GitHub Actions workflow V19 generates or dispatches, or a check result that CI reports to V19.
- **PARTIAL**: The capability exists but is weaker. The note says what is missing.
- **MISSING**: Nothing equivalent exists, and a deployment-governance buyer would expect it.
- **N/A**: Outside V19's product. The note says why.

**Facts the statuses depend on**
- V19 has no execution agent of its own. Deploys run in the customer's GitHub Actions. `app/api/desktop/environments/deploy/route.ts` dispatches one of three workflows: the ECS template, the ECS image template, or a customer workflow named in a `WorkflowDeploymentTarget`.
- That route refuses API keys (`allowApiKey: false`). A governed deploy or rollback can only be started from a signed-in desktop session. CI can ask the gate (`/api/v1/release-gate`), but it cannot trigger a deploy.
- V19 generates Kubernetes (rolling, blue/green, canary), Lambda, Cloud Run, Azure Functions and ECS templates. There are no Helm, Kustomize, VM/SSH, WinRM, ASG, App Service or Container Apps templates.
- The SLO error budget (`lib/slo/errorBudgetPolicy.ts`, `sloSampleStore.ts`) gates production deploys and feeds Insights, `/api/v1/slo` and resets. `autoRollbackDecider.ts` decides when an applied change halts (`lib/changes/changeIntake.ts`).
- The Argo CD and Flux clients are read-only by design. They never sync, roll back or refresh.
- `lib/flags` holds V19's own internal feature flags. Customer flags are shown read-only from LaunchDarkly or Unleash.

| ID | Feature | V19 status | Evidence (path) or gap note |
|---|---|---|---|
| H-001 | Rolling deployment strategy (CD) | USES | lib/releaseops/kubernetesRolloutTemplates.ts (rolling, auto rollout undo) |
| H-002 | Canary deployment strategy (CD) | HAS | Native canary driven by V19: traffic weights and metric checks decided each step (lib/releaseops/progressiveRollout.ts, app/api/v1/deployments/[id]/rollout/route.ts, kubernetesRolloutTemplates.ts v19_canary), with pause/promote/abort in cockpit and desktop — added 3 Dec 2026 |
| H-003 | Blue-green deployment strategy (CD) | USES | lib/releaseops/kubernetesRolloutTemplates.ts blue_green; lib/releaseops/serverlessDeployTemplates.ts (Azure Functions slot swap) |
| H-004 | Basic deployment strategy (CD) | USES | lib/releaseops/awsEcsDeployWorkflowTemplate.ts (force new deployment, all tasks) |
| H-005 | Blank canvas / custom execution (CD) | USES | Any customer workflow via WorkflowDeploymentTarget (prisma/schema.prisma) dispatched by app/api/desktop/environments/deploy/route.ts |
| H-006 | Blue-green across platforms (CD) | PARTIAL | K8s Service-selector and Azure slot only; no ECS/ASG blue-green (lib/releaseops/awsEcsDeployWorkflowTemplate.ts) |
| H-007 | Multi-service / multi-environment deployments (CD) | PARTIAL | lib/releaseops/fanOutStatus.ts + ringGate.ts: one repo across many envs; each env deployed separately |
| H-008 | Kubernetes deployments (CD) | USES | lib/releaseops/kubernetesRolloutTemplates.ts (kubectl, KUBE_CONFIG secret in customer repo) |
| H-009 | Kubernetes Apply step (CD) | PARTIAL | No apply template; only via custom workflow target (WorkflowDeploymentTarget (prisma/schema.prisma) dispatched by app/api/desktop/environments/deploy/route.ts) |
| H-010 | Kubernetes Scale step (CD) | PARTIAL | Template scales canary/idle colour only; no standalone scale step |
| H-011 | Kubernetes Delete step (CD) | PARTIAL | Kubernetes delete runbook template: deletes one named resource of an allowed kind in one namespace as an approved runbook run, with a server-side dry run first and the deletion recorded (lib/releaseops/kubernetesDeleteRunbookTemplate.ts); no delete by manifest path or release name, and namespaces, Secrets and volume claims are refused by design — added 2 Dec 2026 |
| H-012 | Kubernetes traffic shifting / traffic routing step (CD) | HAS | NGINX canary Ingress weights set to the percentage V19 returns each step (kubernetesRolloutTemplates.ts v19_canary); no service-mesh (Istio/SMI) weights yet — added 3 Dec 2026 |
| H-013 | Kubernetes blue-green stage scale down (CD) | PARTIAL | Blue/green keeps idle colour running; no automatic stage scale-down (lib/releaseops/kubernetesRolloutTemplates.ts) |
| H-014 | Kubernetes rollback (CD) | USES | lib/releaseops/kubernetesRolloutTemplates.ts runs kubectl rollout undo on failed readiness |
| H-015 | Helm chart deployments (Kubernetes) (CD) | HAS | Helm template: upgrade --install --atomic --wait (automatic rollback), history recorded — platformDeployTemplates.ts on Control → Services, added 1 Dec 2026 |
| H-016 | Native Helm deployments (CD) | HAS | Native helm upgrade/rollback via --atomic; release history printed into the run evidence — platformDeployTemplates.ts on Control → Services, added 1 Dec 2026 |
| H-017 | Kustomize deployments (CD) | HAS | Kustomize template: edit set image, apply -k, rollout status, undo on failure — platformDeployTemplates.ts on Control → Services, added 1 Dec 2026 |
| H-018 | AWS ECS deployments (CD) | PARTIAL | Rolling + digest deploy with stability rollback (lib/releaseops/awsEcsDeployWorkflowTemplate.ts, awsEcsImageDeployWorkflowTemplate.ts); no ECS canary/BG |
| H-019 | AWS Lambda deployments (CD) | USES | lib/releaseops/serverlessDeployTemplates.ts aws_lambda (alias traffic shift, rollback) |
| H-020 | AWS Auto Scaling Group deployments (CD) | HAS | ASG template: new launch template version + instance refresh with AutoRollback — platformDeployTemplates.ts on Control → Services, added 1 Dec 2026 |
| H-021 | AWS SAM deployments (CD) | HAS | SAM template: sam build/deploy via change set; CloudFormation rolls back failed updates — platformDeployTemplates.ts on Control → Services, added 1 Dec 2026 |
| H-022 | Spot Elastigroup deployments (CD) | N/A | Niche Spot.io platform |
| H-023 | Serverless.com framework deployments (CD) | HAS | Serverless Framework template (Round 46): OIDC sign-in, `serverless deploy` with the V19 environment as stage, rollback-state check and stack outputs reported (lib/releaseops/platformDeployTemplates.ts, serverless_framework) |
| H-024 | Azure Web Apps deployments (CD) | HAS | Azure Web Apps template: staging slot, health check, swap — platformDeployTemplates.ts on Control → Services, added 1 Dec 2026 |
| H-025 | Azure Functions deployments (CD) | USES | lib/releaseops/serverlessDeployTemplates.ts azure_functions (staging slot swap) |
| H-026 | Azure Container Apps deployments (CD) | HAS | Azure Container Apps template: new revision, traffic split, health, revert traffic — platformDeployTemplates.ts on Control → Services, added 1 Dec 2026 |
| H-027 | Azure ACR to AKS deployments (CD) | USES | lib/releaseops/kubernetesRolloutTemplates.ts works against AKS; image from any registry |
| H-028 | Google Cloud Run deployments (CD) | USES | lib/releaseops/serverlessDeployTemplates.ts gcp_cloud_run (revision traffic split) |
| H-029 | Google Cloud Functions deployments (CD) | HAS | Cloud Functions (2nd gen) template: deploy, check ACTIVE, send traffic to previous revision on failure — platformDeployTemplates.ts on Control → Services, added 1 Dec 2026 |
| H-030 | Google Managed Instance Group deployments (CD) | HAS | MIG template: rolling update max-unavailable 0, wait-until stable, roll back to previous template — platformDeployTemplates.ts on Control → Services, added 1 Dec 2026 |
| H-031 | Tanzu Application Service deployments (CD) | HAS | Cloud Foundry template (Round 46): signed cf CLI install, space-scoped sign-in, rolling `cf push` with per-environment vars, cancel on failure, commit label (lib/releaseops/platformDeployTemplates.ts, cloud_foundry) |
| H-032 | SSH (VM) deployments (CD) | HAS | SSH template: release folder, atomic symlink switch, systemd restart, health check, switch back; host keys verified — platformDeployTemplates.ts on Control → Services, added 1 Dec 2026 |
| H-033 | WinRM deployments (CD) | MISSING | No WinRM/IIS deploy template |
| H-034 | Custom deployments (Deployment Templates) (CD) | USES | Any platform via customer workflow: WorkflowDeploymentTarget (prisma/schema.prisma) dispatched by app/api/desktop/environments/deploy/route.ts |
| H-035 | Community Edition CD (CD) | N/A | No self-hosted edition; SaaS + desktop app |
| H-036 | Services (CD) | HAS | Application/Component/ServiceDeploymentTarget models; lib/releaseops/serviceCatalog.ts |
| H-037 | Service propagation and override (CD) | PARTIAL | Promotion-from-environment in lib/releaseops/deploymentPolicyGuard.ts; no stage service reuse |
| H-038 | Environments (CD) | HAS | Environment model (tier/tags/change window); app/api/desktop/environments/route.ts |
| H-039 | Infrastructure definitions (CD) | HAS | DeploymentTarget/ServiceDeploymentTarget/WorkflowDeploymentTarget (prisma/schema.prisma), lib/releaseops/serviceTargets.ts |
| H-040 | Overrides V2 (CD) | PARTIAL | Variables only: workspace < sets < env (lib/releaseops/variableSets.ts, scopedVariables.ts); no manifest/file overrides |
| H-041 | Service overrides at environment level (CD) | PARTIAL | Env-scoped variable overrides only (lib/releaseops/scopedVariables.ts) |
| H-042 | Artifact sources (CD) | HAS | Image feeds for ECR, ACR, Artifact Registry/GCR and public registries list versions with the CI commit and deployments (lib/releaseops/imageFeeds.ts); deploys still use the build-once digest CI reported (lib/releaseops/buildOnceDigest.ts) — added 3 Dec 2026 |
| H-043 | Custom artifact source (CD) | N/A | Artifacts resolved by customer CI |
| H-044 | Artifact source templates (CD) | MISSING | No reusable artifact source definitions |
| H-045 | Manifests (K8s/Helm/Kustomize/values) (CD) | USES | Manifests live in customer repo, applied by customer workflow |
| H-046 | Continuous Verification (Verify step) (CD) | HAS | lib/releaseops/releaseVerification.ts + lib/integrations/signals/releaseSignals.ts (Sentry/Datadog/NR/Prometheus...) |
| H-047 | CV machine-learning analysis (CD) | MISSING | Rule thresholds only (lib/releaseops/autoRollbackDecider.ts); no ML baselines |
| H-048 | Rollback deployments (CD) | HAS | app/api/desktop/environments/rollback/route.ts; templates auto-undo |
| H-049 | Post-production rollback (CD) | HAS | lib/releaseops/rollbackTarget.ts used in desktop/src/views/SettingsView.tsx + rollback route |
| H-050 | Deployment freeze windows (CD) | HAS | lib/releaseops/deploymentFreeze.ts, app/api/control/environments/freeze, app/api/v1/environments/freeze, incidentAutoFreeze.ts |
| H-051 | Barriers (CD) | PARTIAL | Ring gate orders env waves (lib/releaseops/ringGate.ts); no generic barrier |
| H-052 | Resource constraints (CD) | HAS | reserveDeploymentDispatch in app/api/desktop/environments/deploy/route.ts; concurrency group in templates |
| H-053 | Queue step (CD) | USES | GitHub concurrency groups in generated templates; desktop holds refused deploys (lib/releaseops/scheduledDeploy.ts) |
| H-054 | Jira create issue step (CD) | HAS | app/api/desktop/deployments/[id]/jira-actions/*, lib/releaseops/jiraCreatePreview.ts |
| H-055 | Jira update issue step (CD) | HAS | lib/releaseops/jiraTicketLifecycleStore.ts, jira-actions close/recover routes |
| H-056 | Jira/ServiceNow approval steps in CD (CD) | HAS | lib/releaseops/changeTickets.ts + changeTicketStore.ts gate in deploy route |
| H-057 | Shell Script step (CD) | USES | custom_script check kind (lib/releaseops/deploymentChecks.ts); runbook workflows run in customer CI |
| H-058 | HTTP step (CD) | USES | smoke_test check kind reported by CI (lib/releaseops/deploymentChecks.ts, checkLibrary.ts health-smoke) |
| H-059 | Jenkins build step in CD (CD) | PARTIAL | Jenkins read-only signals (lib/integrations/jenkins/jenkinsReadClient.ts); cannot run jobs |
| H-060 | Terraform provisioning (plan/apply/destroy) (CD) | USES | Terraform runs in customer CI; V19 verifies saved plans (lib/terraform/customerPlanService.ts, deployments/[id]/terraform-plans) |
| H-061 | Terraform rollback step (CD) | PARTIAL | A V19 rollback dispatches the Terraform template with the earlier commit, which plans and applies that commit's configuration (lib/releaseops/platformDeployTemplates.ts, terraform); no state snapshot restore — updated 3 Dec 2026 |
| H-062 | Dynamic infrastructure provisioning (CD) | MISSING | No provision-then-deploy infrastructure flow |
| H-063 | Terraform Cloud provisioning (CD) | PARTIAL | Plan evidence only; no TFC workspace runs (lib/terraform/customerPlanContract.ts) |
| H-064 | CloudFormation provisioning (CD) | PARTIAL | CFN used only for V19 onboarding role (lib/cloud/aws/quickDeploy.ts) |
| H-065 | Azure ARM provisioning (CD) | PARTIAL | ARM used only for V19 onboarding (lib/cloud/azure/quickDeploy.ts) |
| H-066 | Shell script provisioning (CD) | USES | Any provisioning script via customer workflow target |
| H-067 | Service instance tracking / licensing (CD) | MISSING | No deployed-instance tracking/inventory per service |
| H-068 | DORA metrics / CD dashboards (CD) | HAS | lib/cicd/doraMetricsBuilder.ts, lib/releaseops/changeFailureRate.ts, app/control/insights/page.tsx |
| H-069 | Harness GitOps (managed Argo CD) (GitOps) | PARTIAL | Read-only Argo CD/Flux observation (lib/releaseops/gitopsObservation.ts, lib/integrations/argocd/argoCdClient.ts) |
| H-070 | GitOps applications (GitOps) | MISSING | No GitOps app create/sync (argoCdClient is GET-only by design) |
| H-071 | Rollback GitOps applications (GitOps) | PARTIAL | GitOps template (Round 45) reverts its own commit when Argo CD reports the app degraded or never synced healthy, and a V19 rollback commits the earlier image; no one-click rollback of an Argo app to an arbitrary prior revision |
| H-072 | ApplicationSets (GitOps) | MISSING | No ApplicationSet support |
| H-073 | GitOps PR pipelines (GitOps) | PARTIAL | Can commit files and open PRs (lib/connectors/github/githubWriteClient.ts); no promotion-PR pipeline |
| H-074 | GitOps service (vs CD service) (GitOps) | N/A | Harness-internal model distinction |
| H-075 | GitOps CLI commands (GitOps) | MISSING | No GitOps CLI commands |
| H-076 | DAG pipelines (Pipelines) | USES | customer GitHub Actions; V19 reads runs via lib/pipelineRuns/runGraph.ts (job needs graph) |
| H-077 | Input sets and overlays (Pipelines) | MISSING | No saved/layered input sets |
| H-078 | Runtime inputs (Pipelines) | HAS | app/api/desktop/github/workflow-inputs/route.ts + lib/connectors/github/workflowDispatchInputs.ts |
| H-079 | Custom pipeline run form (Pipelines) | PARTIAL | Run form derived from workflow_dispatch inputs; not customizable |
| H-080 | Expressions and variables (Pipelines) | USES | GitHub Actions expressions in customer workflows |
| H-081 | Branch-scoped build numbers (Pipelines) | USES | GitHub run_number |
| H-082 | Failure strategies (Pipelines) | HAS | Retry (environment tag auto-retry:1–3, plus manual /retry), auto-rollback templates, cancel; continue-on-error stays in GitHub Actions — retry added 1 Dec 2026 |
| H-083 | Pipeline rollback (Pipelines) | HAS | Governed rollback as ordinary deployment (lib/releaseops/rollbackTarget.ts, rollback route) |
| H-084 | Retry from any stage (Pipelines) | USES | GitHub re-run failed jobs, driven by V19 (POST /api/v1/deployments/{id}/retry and auto-retry:N); no restart from an arbitrary earlier stage |
| H-085 | Mark pipeline/stage/step as failed (Pipelines) | N/A | Executions owned by GitHub |
| H-086 | Abort pipeline/stage/step (Pipelines) | USES | GitHub cancel; V19 has no abort call (githubWriteClient.ts) |
| H-087 | Timeouts (Pipelines) | USES | timeout-minutes in generated templates |
| H-088 | Fail fast (Pipelines) | USES | GitHub matrix fail-fast |
| H-089 | Conditional execution (Pipelines) | USES | GitHub if: conditions |
| H-090 | Looping strategies (matrix/repeat/parallelism) (Pipelines) | USES | GitHub matrix strategy |
| H-091 | Parallel stages (Pipelines) | USES | GitHub parallel jobs |
| H-092 | Run specific stages (Pipelines) | USES | GitHub workflow_dispatch inputs |
| H-093 | Manually run stages (Pipelines) | HAS | Gated stages approved from V19 (lib/pipelineRuns/gateDecision.ts, app/api/control/pipeline-runs/[runId]/decision) |
| H-094 | Pipeline chaining (Pipelines) | USES | GitHub reusable workflows / workflow_call |
| H-095 | Barriers (pipeline) (Pipelines) | PARTIAL | Ring gate between env waves only (lib/releaseops/ringGate.ts) |
| H-096 | Step groups (Pipelines) | USES | GitHub composite actions/jobs |
| H-097 | Dynamic execution pipelines (Pipelines) | N/A | Low buyer demand |
| H-098 | Per-project concurrency limits (Pipelines) | HAS | Per-target dispatch reservation (deploy route) + template concurrency groups |
| H-099 | High/low priority partitions (Pipelines) | N/A | Execution capacity is GitHub's |
| H-100 | Execution history and compare (Pipelines) | PARTIAL | Deployment history + config digest/snapshot (lib/releaseops/deploymentConfigSnapshot.ts, scopedVariableCompare.ts); no side-by-side run diff |
| H-101 | Console log search (Pipelines) | USES | Logs stay in GitHub Actions |
| H-102 | Download execution logs (Pipelines) | USES | Logs stay in GitHub Actions |
| H-103 | Public execution links (Pipelines) | N/A | Low buyer demand |
| H-104 | Rerun with original definition/inputs (Pipelines) | PARTIAL | Redeploy a recorded commit (rollbackTarget.ts); inputs not replayed |
| H-105 | Execution notes (Pipelines) | PARTIAL | Deploy reason/emergency bypass reason and incident updates; no free-form run notes |
| H-106 | Execution tags (Pipelines) | HAS | Tags on each deployment, added by people or pipelines and searchable: app/api/v1/deployments/[id]/annotations/route.ts, GET /api/v1/deployments?tag= (lib/releaseops/deploymentAnnotations.ts) |
| H-107 | Harness annotations (Pipelines) | HAS | Append-only notes per deployment (note, incident, verification, rollback reason, link): app/api/v1/deployments/[id]/annotations/route.ts |
| H-108 | Workload identity (OIDC) (Pipelines) | USES | Templates use GitHub OIDC to AWS/GCP/Azure (lib/releaseops/awsEcsDeployWorkflowTemplate.ts, lib/releaseops/serverlessDeployTemplates.ts) |
| H-109 | Cron/schedule trigger (Triggers) | PARTIAL | Desktop deploys at next window (lib/releaseops/scheduledDeploy.ts); no server-side schedule |
| H-110 | Git event (webhook) trigger (Triggers) | HAS | Git triggers on Services: push or workflow-success events from the workspace's own GitHub App deploy through every gate as a deploy-scoped API key's owner (lib/releaseops/gitDeployTriggers.ts) — added 3 Dec 2026 |
| H-111 | Tag push trigger (Triggers) | USES | Tag refs deployable (sourceKind tag); trigger is GitHub on:push tags |
| H-112 | New artifact trigger (Triggers) | HAS | Feed triggers deploy a new CI-built image version from an image feed (ECR, ACR, Artifact Registry, public registries) matching a tag pattern, through an API key on the governed path (lib/releaseops/feedDeployTriggers.ts) — added 3 Dec 2026 |
| H-113 | New Helm chart trigger (Triggers) | MISSING | No Helm chart trigger |
| H-114 | Custom webhook trigger (Triggers) | HAS | app/api/v1/deployments (deploy:request, same gates as desktop, acts as key owner) — added 1 Dec 2026 |
| H-115 | Third-party CI trigger (Triggers) | HAS | `vxl deploy` + SDK createDeployment from any CI — added 1 Dec 2026 |
| H-116 | Terraform Cloud notification trigger (Triggers) | N/A | Terraform Cloud niche |
| H-117 | EventRelay generic webhook trigger (Triggers) | MISSING | No generic event relay trigger |
| H-118 | EventRelay Slack trigger (Triggers) | PARTIAL | Slack/Teams approvals (ChatApprovalChannel); no Slack-triggered runs |
| H-119 | Selective stage execution via triggers (Triggers) | N/A | No stage model |
| H-120 | Trigger input set overrides (Triggers) | N/A | No input sets |
| H-121 | RBAC on custom triggers (Triggers) | HAS | Scoped API keys (lib/security/apiKeyScope.ts) on v1 endpoints |
| H-122 | Manual Harness approval (Approvals) | HAS | lib/releaseops/deployApprovals.ts, approverGroups.ts, environmentApprovalPolicy.ts |
| H-123 | Jira approval (Approvals) | HAS | lib/releaseops/changeTickets.ts (jira provider) |
| H-124 | ServiceNow approval (Approvals) | HAS | lib/releaseops/changeTickets.ts, serviceNowChangeVerifier.ts |
| H-125 | Custom approval (Approvals) | USES | Checks at approve stage (CHECK_STAGES in lib/releaseops/deploymentChecks.ts) reported by CI scripts |
| H-126 | Templates library (Templates) | PARTIAL | Fixed generated templates + check/runbook libraries; not versioned user templates |
| H-127 | Pipeline templates (Templates) | PARTIAL | V19-generated workflow templates (K8s/serverless/ECS); no user pipeline templates |
| H-128 | Stage templates (Templates) | MISSING | No stage templates |
| H-129 | Step templates (Templates) | PARTIAL | Check library (lib/releaseops/checkLibrary.ts) of pinned steps |
| H-130 | Step group templates (Templates) | MISSING | No step-group templates |
| H-131 | Secret manager templates (Templates) | N/A | No secret manager runtime |
| H-132 | Template reconciliation (Templates) | MISSING | No template change propagation to repos |
| H-133 | Template usage dashboard (Templates) | MISSING | No template usage view |
| H-134 | Harness Cloud build infrastructure (CI) | USES | GitHub-hosted runners (templates use ubuntu-latest) |
| H-135 | Build infrastructure options (CI) | USES | Customer self-hosted runners (custom_script runner customer_runner) |
| H-136 | Test Intelligence (CI) | N/A | CI optimization, not governance |
| H-137 | Test splitting / parallelism (CI) | N/A | CI optimization, not governance |
| H-138 | Cache Intelligence (CI) | N/A | CI optimization, not governance |
| H-139 | Docker Layer Caching (CI) | N/A | CI optimization, not governance |
| H-140 | Build Intelligence (CI) | N/A | CI optimization, not governance |
| H-141 | Queue Intelligence (CI) | N/A | CI optimization, not governance |
| H-142 | Build and push images (CI) | USES | Customer CI builds; V19 pins digest (lib/releaseops/buildOnceDigest.ts) |
| H-143 | Build and push to GHCR (CI) | USES | Customer CI; artifact_digest accepts ghcr.io (deploymentChecks.ts) |
| H-144 | GitHub Action step (CI) | USES | Everything runs as GitHub Actions; marketplace_action checks (deploymentChecks.ts) |
| H-145 | Bitrise step (CI) | N/A | Mobile CI niche |
| H-146 | Drone/Harness plugins (CI) | USES | Pinned marketplace actions in lib/releaseops/checkLibrary.ts |
| H-147 | CI intelligence savings (CI) | N/A | CI optimization metric |
| H-148 | Supported platforms (CI) | PARTIAL | Deploy dispatch GitHub only; GitLab/Azure DevOps read-only (lib/releaseops/gitlabFetcher.ts, azureDevOpsFetcher.ts) |
| H-149 | Feature flags (feature management) (FME) | PARTIAL | LaunchDarkly/Unleash read-only state beside releases (lib/integrations/launchdarkly, unleash); lib/flags is internal only |
| H-150 | Manage flags (FME) | PARTIAL | Stale temporary flag detection (staleTemporaryFlags in launchDarklyReadClient); no lifecycle actions |
| H-151 | Release monitoring (FME) | PARTIAL | Release signals show flag state next to health (lib/integrations/signals/releaseSignals.ts); no per-flag impact |
| H-152 | Metrics (FME) | N/A | Experimentation metrics outside scope |
| H-153 | Automated alerts and notifications (FME) | MISSING | No flag-scoped metric degradation alerts |
| H-154 | Experimentation (FME) | N/A | Experimentation outside governance scope |
| H-155 | Server-side SDKs (FME) | N/A | No flag SDKs; uses LaunchDarkly/Unleash |
| H-156 | SDKs & infrastructure (FME) | N/A | No flag SDKs |
| H-157 | Management and administration (FME) | N/A | Flag admin lives in flag vendor |
| H-158 | Policy as Code for FME flags (FME) | MISSING | No policy over flag changes (flag kind in GovernedChange only) |
| H-159 | Security Testing Orchestration (STO) | PARTIAL | security_scan finding limits enforced by V19 (lib/releaseops/securityScanResult.ts); no cross-scanner normalization/dedupe |
| H-160 | Supported scanners (STO) | USES | Any scanner reporting via app/api/v1/checks/results; Trivy/Grype/Checkov/KICS/ZAP in checkLibrary.ts |
| H-161 | Built-in scanners (STO) | USES | Pinned scanner actions in lib/releaseops/checkLibrary.ts |
| H-162 | Harness SAST (STO) | USES | Customer SAST (e.g. CodeQL/Semgrep) reported as security_scan |
| H-163 | Secret detection (STO) | PARTIAL | No secret-scanner library entry; possible via marketplace_action |
| H-164 | AI-based remediations (STO) | PARTIAL | AI playbooks for cloud findings only (lib/securityScanner/aiPlaybookGenerator.ts) |
| H-165 | STO feature list (STO) | PARTIAL | Policy exceptions (lib/releaseops/policyExceptionResponder.ts); no scan-finding exemptions |
| H-166 | Policy as Code for security tests (STO) | HAS | lib/releaseops/securityScanResult.ts enforces critical/high limits |
| H-167 | AI SAST / AI SCA (STO) | N/A | Scanner product, not governance |
| H-168 | Software Supply Chain Assurance (SCS) | HAS | SBOM diff + Sigstore/SLSA verification (lib/supplyChain/sbom.ts, artifactSignature.ts) |
| H-169 | SBOM generation (SCS) | USES | SBOM produced in customer CI, sent with build-once result |
| H-170 | SBOM ingestion (SCS) | HAS | lib/supplyChain/sbom.ts, sbomDiffStore.ts via app/api/v1/checks/results |
| H-171 | SBOM policy enforcement (SCS) | PARTIAL | SBOM diff shown at preflight; no component allow/deny policy |
| H-172 | SLSA provenance and verification (SCS) | HAS | lib/supplyChain/artifactSignature.ts verifies Sigstore attestation offline; buildOnceDigest.ts requires signer |
| H-173 | Open source management (SCS) | PARTIAL | Component list per release only (lib/supplyChain/sbom.ts); no OSS risk inventory |
| H-174 | Repository Security Posture Management (RSPM) (SCS) | PARTIAL | Branch protection/CODEOWNERS posture (desktop/src/views/BranchProtectionView.tsx, connectors/github/githubDeepPostureExtractor.ts) |
| H-175 | CI/CD security posture management (SCS) | PARTIAL | lib/security/supplyChain.ts honest posture checklist; no pipeline posture scanning |
| H-176 | Supported integrations (SCS) | N/A | Doc meta-row |
| H-177 | Cloud & AI cost management (CCM) | PARTIAL | lib/finops/finOpsModel.ts foundation + lib/plugins/aws/cost-explorer-summary.ts; infracost cost_estimate gate |
| H-178 | AutoStopping rules (CCM) | N/A | Cost tooling outside deployment governance |
| H-179 | Kubernetes AutoStopping (CCM) | N/A | Cost tooling outside deployment governance |
| H-180 | CCM supported clouds/features (CCM) | PARTIAL | AWS cost summary plugin only; no budgets/anomalies across clouds |
| H-181 | Engineering efficiency / AI-DLC Insights (CCM) | PARTIAL | Delivery insights + AI usage (app/control/insights/page.tsx); no engineering productivity analytics |
| H-182 | Chaos Engineering (Chaos) | USES | resilience_experiment check kind gates on customer chaos results (deploymentChecks.ts) |
| H-183 | Chaos experiments (Chaos) | N/A | Chaos tooling, not governance |
| H-184 | ChaosHub (Chaos) | N/A | Chaos tooling, not governance |
| H-185 | Resilience probes (Chaos) | N/A | Chaos tooling, not governance |
| H-186 | Application maps (Chaos) | N/A | Chaos tooling, not governance |
| H-187 | Chaos change source in SRM (Chaos) | N/A | Chaos tooling, not governance |
| H-188 | Service Reliability Management (SRM) | PARTIAL | Pure SLO kernels (lib/slo/sloErrorBudget.ts, burnForecaster.ts) not wired to any route/UI |
| H-189 | Monitored services & health sources (SRM) | HAS | Signal providers Datadog/NewRelic/Prometheus/Dynatrace/Honeycomb/Sentry (lib/integrations/signals/signalProviders.ts) |
| H-190 | SLO dashboard (SRM) | HAS | slo:<percent> tags, POST /api/v1/slo/samples; Insights shows every SLO environment worst first with availability, budget left and burn per service (lib/slo/sloHealth.ts), GET /api/v1/slo for any dashboard — added 1 Dec 2026 |
| H-191 | Reset error budget (SRM) | HAS | POST /api/v1/environments/{slug}/slo/reset (slo:manage, owner/admin key): fresh budget per service or all, with a required reason, once a day per service, audited and sent as slo.budget_reset (lib/slo/budgetReset.ts) — added 1 Dec 2026 |
| H-192 | Automated deployment rollback on SLO (SRM) | PARTIAL | exhausted budget blocks prod deploys (error_budget_exhausted); 14.4x burn within 2h of a deploy returns rollbackRecommended + deployment.error_budget_burn; the rollback itself is still a person or pipeline action — added 1 Dec 2026 |
| H-193 | Change Impact Analysis (SRM) | PARTIAL | Observed vs governed changes (lib/changes/observedChange.ts) + release signals; no change-to-health correlation timeline |
| H-194 | SLO health dashboards (SRM) | HAS | Insights error budget section and GET /api/v1/slo: verdict, whether prod deploys are held, per-service availability, budget left %, window and last-hour burn, last reset; unreadable samples show as unavailable, never healthy — added 1 Dec 2026 |
| H-195 | AI SRE / Incidents (SRM) | HAS | DeploymentIncident/IncidentRecord models, lib/incidents/*, lib/releaseops/incidentTriageEngine.ts, PagerDuty/Opsgenie/incident.io/Rootly |
| H-196 | Internal Developer Portal (IDP) | PARTIAL | Service catalog + scorecards + Backstage catalog-info read (lib/releaseops/serviceCatalog.ts, serviceScorecard.ts, lib/integrations/backstage) |
| H-197 | Self-service workflows (IDP) | PARTIAL | Approved runbook runs dispatch customer workflows (lib/releaseops/runbookRuns.ts); no golden-path scaffolding |
| H-198 | Harness SRM plugin (IDP) | N/A | Harness-specific plugin |
| H-199 | IDP 2.0 (IDP) | N/A | Harness product versioning |
| H-200 | Environment management (IDP) | HAS | lib/releaseops/previewEnvironments.ts: a preview environment per same-repository pull request with label filter, TTL cleanup and open-preview limit (round 53) |
| H-201 | Key concepts (catalog, scorecards, plugins) (IDP) | PARTIAL | Catalog + scorecards in app/control/services/page.tsx; no plugin system for portal |
| H-202 | Infrastructure as Code Management (IaCM) | PARTIAL | Terraform plan provenance/review (lib/terraform/*); no managed workspaces/state |
| H-203 | Drift detection (IaCM) | HAS | lib/releaseops/driftDetector.ts (app/api/dashboard/drift-*), lib/changes/observedChange.ts (CloudTrail/Activity Log) |
| H-204 | PR automation (IaCM) | PARTIAL | Plan summarizer (lib/iac/terraformPlanSummarizer.ts); no PR plan comments |
| H-205 | IaCM platform features (IaCM) | PARTIAL | Saved plan artifacts (lib/terraform/savedPlanStore.ts); no registry/workspaces |
| H-206 | Policy as Code for Terraform (IaCM) | USES | policy_conftest check runs OPA in customer CI (deploymentChecks.ts, checkLibrary opa-conftest) |
| H-207 | Apply DB Schema step (DBDevOps) | PARTIAL | Detects + risk-checks migrations (lib/releaseops/migrationRisk.ts, databaseChangeDetection.ts); CI applies |
| H-208 | Rollback DB Schema step (DBDevOps) | MISSING | No schema rollback to tag |
| H-209 | Automatic/custom DB rollback (DBDevOps) | MISSING | No DB rollback strategy |
| H-210 | Flyway command step (DBDevOps) | USES | Flyway runs in customer CI; layout detected (databaseChangeDetection.ts) |
| H-211 | AI-authored DB changes (LLM) (DBDevOps) | N/A | AI schema authoring not governance |
| H-212 | Create repositories (Code) | N/A | Relies on GitHub; own hosting is roadmap |
| H-213 | Import repositories (Code) | N/A | Relies on GitHub; own hosting is roadmap |
| H-214 | Mirror repositories (Code) | N/A | Relies on GitHub; own hosting is roadmap |
| H-215 | Clone/commit/branch/tag (Code) | N/A | Relies on GitHub; own hosting is roadmap |
| H-216 | Signed commits (Code) | USES | Commit signature checked via GitHub (getCommitSignature in deploymentPolicyGuard.ts) |
| H-217 | Pull requests (Code) | USES | GitHub PRs; merged-PR evidence (getPullRequestGovernanceEvidence) |
| H-218 | PR code review (Code) | USES | GitHub reviews read as evidence |
| H-219 | Merge PRs and merge strategies (Code) | USES | GitHub merge |
| H-220 | Auto-merge PRs (Code) | N/A | Code host feature |
| H-221 | Status checks (Code) | USES | Required checks read (requiredChecksState in githubWriteClient.ts) |
| H-222 | Branch rules (Code) | USES | GitHub branch protection observed (lib/releaseops/branchProtectionResponder.ts); branch→env policies |
| H-223 | Code owners (Code) | USES | CODEOWNERS presence in catalog/scorecard (serviceScorecard.ts) |
| H-224 | Repository security (secret scanning) (Code) | N/A | Code host feature |
| H-225 | Webhooks (Code) | HAS | V19 outbound webhooks (lib/webhooks/*, WebhookEndpoint/WebhookDelivery) |
| H-226 | Code triggers (Code) | USES | GitHub on:push triggers customer CI |
| H-227 | Use repos in pipelines (Code) | USES | GitHub repos are the codebase |
| H-228 | Keyword code search (Code) | N/A | Code host feature |
| H-229 | PR email notifications (Code) | N/A | Code host feature |
| H-230 | AI PR summaries and code review (Code) | PARTIAL | lib/cicd/aiPrDescriptionWriter.ts, bot PR evidence (app/api/desktop/bot/pr-evidence); not posted to PRs |
| H-231 | AI Code Review (product) (Code) | PARTIAL | lib/cicd/aiCodeReviewPrioritizer.ts, prRiskScorer.ts; no inline review product |
| H-232 | Harness Open Source (Gitness) secret scanning guide (Code) | N/A | Code host product |
| H-233 | Artifact Registry (AR) | N/A | Uses customer registries |
| H-234 | Supported package types (AR) | N/A | Uses customer registries |
| H-235 | Upstream proxy (AR) | N/A | Uses customer registries |
| H-236 | Artifact management (AR) | N/A | Uses customer registries |
| H-237 | Artifact Registry CLI (AR) | N/A | Uses customer registries |
| H-238 | Organizations and projects (Platform) | HAS | EnterpriseAccount/EnterpriseWorkspace/Application models; app/api/desktop/enterprise/* |
| H-239 | Move projects between orgs (Platform) | PARTIAL | Link/unlink workspaces to enterprise (enterprise/[id]/link-codes, workspaces routes) |
| H-240 | RBAC roles (Platform) | PARTIAL | lib/security/rbac.ts fixed roles; WorkspaceCustomRole only removes capabilities |
| H-241 | Resource groups (Platform) | MISSING | No role binding scoped to resource sets |
| H-242 | Attribute-based access control (Platform) | PARTIAL | lib/security/permissionEngine.ts composes env/provider scope and risk; no attribute rules |
| H-243 | Tag-based pipeline RBAC (Platform) | MISSING | No tag-based access control |
| H-244 | Access Policy Analyzer (Platform) | HAS | lib/iam/accessReviewBuilder.ts, app/api/control/access-review |
| H-245 | Service accounts (Platform) | HAS | Workspace-owned scoped API keys (lib/security/mintApiKeyRecord.ts, ApiKey model) |
| H-246 | User impersonation (Platform) | MISSING | No admin impersonation (deliberate) |
| H-247 | SAML SSO (Platform) | HAS | lib/identity/saml/tenantSaml.ts |
| H-248 | LDAP SSO (Platform) | MISSING | No LDAP |
| H-249 | OAuth SSO (Platform) | HAS | Google/GitHub/GitLab/Cognito providers in lib/auth.ts |
| H-250 | OIDC SSO (Platform) | HAS | lib/identity/oidc/tenantSsoService.ts, ssoEnforcement.ts |
| H-251 | Two-factor authentication (Platform) | PARTIAL | Requires IdP MFA claim (TenantIdentityProvider.requireMfaClaim); no native TOTP |
| H-252 | SCIM provisioning (Okta) (Platform) | PARTIAL | app/api/scim/v2/Users only; no Groups |
| H-253 | SCIM provisioning (Entra ID) (Platform) | PARTIAL | app/api/scim/v2/Users only; no Groups |
| H-254 | JIT user provisioning (Platform) | HAS | Company sign-in creates account with mapped role (lib/identity/oidc/tenantSsoService.ts) |
| H-255 | IP allowlists (Platform) | PARTIAL | API-key CIDR allowlists only (lib/security/ipAllowlist.ts); no UI/session IP rules |
| H-256 | Custom certificates (Platform) | N/A | SaaS; no self-hosted runtime |
| H-257 | Delegates (Platform) | USES | No agent by design; customer GitHub runners execute |
| H-258 | Delegate selectors (Platform) | USES | runs-on labels / customer_runner in customer workflows |
| H-259 | Delegate auto-upgrade (Platform) | N/A | No delegate |
| H-260 | Delegate metrics and autoscale (Platform) | N/A | No delegate |
| H-261 | Delegate mTLS (Platform) | N/A | No delegate |
| H-262 | Log regex masking (Platform) | PARTIAL | Pattern redaction (lib/security/redaction.ts); no customer-defined regex |
| H-263 | Stream pipeline logs (Platform) | USES | Pipeline logs remain in GitHub Actions |
| H-264 | Capacity-based stage queuing (Delegate 3.x) (Platform) | N/A | No delegate |
| H-265 | Built-in secret manager (Platform) | HAS | Encrypted deploy secrets store bound to workspace, name and environment; read only by a running deployment with an explicit `secrets:read` key and audited by name (lib/releaseops/releaseSecrets.ts, app/api/control/services/secrets, added 3 Dec 2026); connector credentials stay in lib/security/credentialVault.ts |
| H-266 | HashiCorp Vault secret manager (Platform) | USES | secret://vault references resolved in CI (lib/releaseops/secretReferences.ts) |
| H-267 | AWS Secrets Manager (Platform) | USES | secret://aws-sm references (lib/releaseops/secretReferences.ts) |
| H-268 | Azure Key Vault (Platform) | USES | secret://azure-kv references (lib/releaseops/secretReferences.ts) |
| H-269 | GCP Secret Manager (Platform) | USES | secret://gcp-sm references (lib/releaseops/secretReferences.ts) |
| H-270 | Custom secret manager (Platform) | MISSING | Fixed provider list; no custom secret manager |
| H-271 | CyberArk Conjur (Platform) | MISSING | No CyberArk Conjur reference provider |
| H-272 | Secret log sanitization (Platform) | HAS | lib/security/redaction.ts; scopedVariables.ts refuses credential-like values |
| H-273 | SSH / WinRM credentials (Platform) | N/A | No SSH/WinRM execution |
| H-274 | Audit trail (Platform) | HAS | AuditEvent/AuditLog/AuditSeal models, lib/audit/sealService.ts, app/api/v1/audit/events |
| H-275 | Audit streaming (Platform) | HAS | Audit streams to Splunk HEC, Datadog Logs or HTTPS (/api/v1/audit/streams), plus CSV/NDJSON export and SSE — added 1 Dec 2026 |
| H-276 | Policy as Code (OPA) (Platform) | HAS | Own policy engine (lib/releaseops/policyEngine.ts, policyAsCode.ts); OPA via policy_conftest check |
| H-277 | Policy step (Platform) | HAS | app/api/v1/release-gate, app/api/v1/governance/check |
| H-278 | Policies on connectors/secrets/templates/services/envs/overrides (Platform) | PARTIAL | Policies on releases/deploys; environments-as-code refuses tier lowering; not on all entities |
| H-279 | Policy as Code for GitOps apps (Platform) | MISSING | No policies over GitOps apps |
| H-280 | AI policy authoring (Platform) | PARTIAL | Rule proposals from evidence (lib/releaseops/policyProposalEngine.ts); AI check drafting (checkDraftKernel.ts) |
| H-281 | Policy blast radius analysis (Platform) | HAS | lib/releaseops/policyBacktest.ts replays violations under proposed policy |
| H-282 | Run policies in your environment (Platform) | USES | policy_conftest runs Rego in customer CI |
| H-283 | Rego policies in Git (Platform) | HAS | Policy file export/diff/apply (lib/releaseops/policyAsCode.ts, app/api/control/policy/*) |
| H-284 | Git Experience (pipelines as code) (Platform) | PARTIAL | Policy/checks/environments/runbooks as files (policyAsCode.ts, checksAsCode.ts, environmentsAsCode.ts); manual apply |
| H-285 | Bidirectional Git sync (Platform) | MISSING | No automatic sync from Git |
| H-286 | Pipeline dry-run validation (Platform) | HAS | Diff/plan before apply (app/api/control/policy/diff, checks/file preview) |
| H-287 | Import pipelines from Git (Platform) | PARTIAL | Apply uploaded files + Harness/Octopus importer (lib/import/applyImport.ts); not read from Git |
| H-288 | Signed commits via Git Experience (Platform) | N/A | V19 commits rarely |
| H-289 | Entity autocreation from Git (Platform) | MISSING | No auto-create on Git push |
| H-290 | Git Experience monitoring (Platform) | PARTIAL | GitHub installation coverage + webhook delivery views (lib/releaseops/githubInstallationCoverage.ts) |
| H-291 | Notifications (email/Slack/Teams/PagerDuty/webhook) (Platform) | HAS | Slack/Teams/webhooks (lib/releaseops/slackNotificationEngine.ts, lib/notifications/*, lib/webhooks/*); deploy outcome and approval emails per member and environment (lib/releaseops/releaseEmailNotificationsServer.ts, 3 Dec 2026) |
| H-292 | Centralised notifications (Platform) | PARTIAL | Per-workspace Slack config + webhook subscriptions; no rule engine |
| H-293 | Platform alerts (Platform) | HAS | Integration health + alert digests (lib/integrations/integrationHealthMonitor.ts, app/api/v1/alerts/digest) |
| H-294 | Banners (Platform) | N/A | Low buyer value |
| H-295 | Status Portal (Platform) | HAS | lib/status/publicStatusBuilder.ts, StatusIncident models |
| H-296 | Custom dashboards (Platform) | MISSING | Fixed insights pages only; no custom dashboards |
| H-297 | AI-assisted dashboards (Platform) | MISSING | No AI-built dashboards |
| H-298 | Harness Query Language (HQL) (Platform) | N/A | Query language niche |
| H-299 | Dashboard conditional alerts (Platform) | MISSING | No alerts on dashboard data |
| H-300 | Scheduled dashboard sharing (Platform) | PARTIAL | Weekly digest email (lib/notifications/weeklyDigestBuilder.ts); no scheduled dashboards |
| H-301 | REST API (Platform) | HAS | app/api/v1/* + SDKs (sdk/typescript, python, go, swift) |
| H-302 | API keys (Platform) | PARTIAL | Workspace keys only; no personal access tokens |
| H-303 | Scoped tokens (Platform) | HAS | lib/security/apiKeyScope.ts scopes + expiry + CIDRs |
| H-304 | Terraform provider (Platform) | PARTIAL | sdk/terraform-provider-v19 has policy resource + config data source only |
| H-305 | Harness CLI (Platform) | HAS | sdk/python/vxl_cli.py (gate, freeze, runs, ask, events) |
| H-306 | Harness AI (AIDA successor) (Platform) | HAS | Agent conversations/actions (app/api/desktop/agent/*, lib/axiom) |
| H-307 | DevOps Agent (Platform) | PARTIAL | Drafts checks/policies and bot PRs; does not author deploy workflows end-to-end |
| H-308 | Harness MCP server + SSO (Platform) | PARTIAL | MCP server at app/api/v1/mcp with API keys (lib/agentGateway/mcpServer.ts); no SSO/OAuth |
| H-309 | Runtime protection (API posture, WAAP) (Platform) | N/A | Runtime app security product |
| H-310 | AI security (AI posture/AI firewall) (Platform) | PARTIAL | Agent gateway governs AI agent actions (lib/agentGateway/policyKernel.ts, agentFirewallPosture.ts); not app firewall |
| H-311 | AI Evals (Platform) | N/A | AI app eval product |

## Counts

| Status | Count |
|---|---|
| HAS | 77 |
| USES | 65 |
| PARTIAL | 76 |
| MISSING | 31 |
| N/A | 62 |
| **Total** | **311** |

HAS + USES = 141 of 311 (45%). Leaving out N/A, 141 of 249 applicable rows (57%) are fully covered, 77 are partial and 31 are missing.

## MISSING items ranked by buyer importance (top 30)

1. **H-114 Custom webhook trigger.** Add an API-key-authenticated governed deploy endpoint with a `deploy:request` scope. It should reuse every gate in the desktop deploy route and require an idempotency key.
2. **H-115 Third-party CI trigger.** Expose that endpoint in the CLI and SDKs (`vxl deploy --env prod --ref v1.2.3`), so Jenkins or GitLab CI can request a governed deploy.
3. **H-192 Automated rollback on SLO burn.** Feed `releaseSignals` into `autoRollbackDecider`. When an environment opts in, open a pre-approved rollback through `rollbackTarget.ts`, with an audit record and a webhook.
4. **H-190 SLO dashboard.** Persist SLO definitions per service and environment. Compute error budgets from connected Datadog, Prometheus or New Relic data with `sloErrorBudget.ts` and show them in Insights.
5. **H-047 Machine-learning verification.** Compare post-deploy metrics with a pre-deploy baseline window, using a statistical test such as Mann-Whitney on latency and errors, in `releaseVerification.ts`.
6. **H-015 Helm chart deployments.** Add a Helm template to `kubernetesRolloutTemplates.ts`: `helm upgrade --install --atomic --wait`, with an automatic `helm rollback` on failure.
7. **H-016 Native Helm deployments.** Use the same template with release history read back into V19's deployment evidence.
8. **H-070 GitOps app sync.** Add an opt-in governed Argo CD sync action. Run it after every V19 gate, with a separately scoped Argo token.
9. **H-071 GitOps rollback.** Partly done 3 Dec 2026: the GitOps template reverts its own commit on a degraded or unsynced app. Remaining: a one-click Argo rollback to the last revision V19 recorded as successful.
10. ~~**H-200 Ephemeral environments.**~~ Done 3 Dec 2026 (round 53). Create per-PR environments from tags (`ephemeral:pr-N`) with TTL cleanup, dispatched through workflow targets.
11. **H-241 Resource groups.** Let a custom role bind to a set of environments or repositories, not only to the whole workspace.
12. **H-243 Tag-based RBAC.** Let a role bind to an environment tag selector such as `tier:prod` or `tenant:*`, reusing `environmentTags.ts`.
13. **H-285 Bidirectional Git sync.** Use a GitHub App push webhook to open a policy change request from `v19/*.yaml`. Keep the existing two-person apply step.
14. **H-289 Entity autocreation from Git.** Create environments and checks automatically from committed files through the same reviewed-apply path.
15. **H-032 SSH (VM) deployments.** Add a VM template that uses SSH keys held in the customer's repository secrets, with rolling batches and health checks.
16. **H-024 Azure Web Apps.** Add an App Service template with staging-slot deploy, health check and swap.
17. **H-020 AWS Auto Scaling Groups.** Add an ASG template using `start-instance-refresh` with checkpoints and automatic rollback.
18. **H-017 Kustomize.** Add a Kustomize template that runs `kubectl apply -k` with rollout status and undo.
19. **H-208 Database schema rollback.** Add a rollback-to-tag runbook template for Liquibase or Flyway, gated through runbook runs.
20. **H-209 Database rollback strategies.** Record the database version deployed in each environment, and require a down-migration or a marked forward-fix for destructive changes.
21. **H-067 Service instance tracking.** Record the running instances per service and environment from deploy outcomes, ECS describe calls or Argo, for inventory and licensing.
22. **H-296 Custom dashboards.** Let users save widgets built from existing Insights queries (DORA, failures, approvals) per workspace.
23. **H-248 LDAP.** Low priority behind SCIM. If needed, sync groups through an LDAP bridge into SCIM.
24. **H-062 Dynamic infrastructure provisioning.** Chain a Terraform-apply workflow target before the deploy workflow, with the saved plan verified first.
25. **H-061 Terraform rollback.** Re-apply the last verified saved plan through a governed runbook.
26. **H-026 Azure Container Apps.** Add a template that deploys a revision with traffic split and rollback.
27. **H-029 Google Cloud Functions.** Add a `gcloud functions deploy` template with gen-2 traffic tags.
28. **H-158 Flag policy as code.** Apply V19 policy rules to `GovernedChange` requests of the flag kind, such as no production flag flips during a freeze.
29. **H-132 Template reconciliation.** Track the template version V19 generated in each repository and open PRs that upgrade outdated copies.
30. ~~**H-011 Kubernetes Delete step.**~~ Partly done 2 Dec 2026 (round 41). Add a governed delete runbook template scoped to one namespace and resource kind.

Other MISSING rows, lower priority: H-021, H-030, H-033, H-044, H-072, H-075, H-077, H-113, H-117, H-128, H-130, H-133, H-153, H-246, H-270, H-271, H-279, H-297, H-299.
