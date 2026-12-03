# GitHub parity — verified against V19 code

Verified 2026-12-01 against the source tree (lib/, app/, desktop/src, prisma/schema.prisma, sdk/), not documentation claims. Input list: docs/product/parity/github-features.md (G-001..G-371).

Status meanings: **HAS** = V19 implements an equivalent control itself. **USES** = V19 reads or enforces the GitHub feature through the GitHub App/API, or emits workflows that use it. **PARTIAL** = something exists but is weaker. **MISSING** = nothing equivalent and a governance buyer would expect it. **N/A** = code-hosting/CI-engine/editor feature V19 does not try to provide (GitHub stays the main integration, owner decision 2026-12-01).

Notes: evidence paths are the file where the behavior lives. 'Flag-gated' means the code only runs when an environment flag is set (lib/connectors/github/githubDeepPostureExtractor.ts requires GITHUB_DEEP_POSTURE_ENABLED). The GitHub App manifest (lib/connectors/github/githubAppManifest.ts) requests contents/pull_requests/actions/deployments write and administration read, and subscribes to push, pull_request, release, workflow_run and deployment_protection_rule only; it does not request checks, statuses, secret-scanning, security-events or Dependabot-alert permissions.

## Counts

| Status | All | Part A | Part B |
|---|---|---|---|
| HAS | 87 | 76 | 11 |
| USES | 58 | 46 | 12 |
| PARTIAL | 52 | 48 | 4 |
| MISSING | 5 | 5 | 0 |
| N/A | 169 | 116 | 53 |
| Total | 371 | 291 | 80 |

## Row-by-row

| ID | Feature | V19 status | Evidence (path) or gap note |
|---|---|---|---|
| G-001 | Actions: triggers: Event `push` | USES | Consumes `push` webhook: lib/releaseops/githubWebhookResponder.ts (SUPPORTED_EVENTS) |
| G-002 | Actions: triggers: Event `pull_request` | USES | Consumes `pull_request` webhook: lib/releaseops/githubWebhookResponder.ts |
| G-003 | Actions: triggers: Event `pull_request_target` | N/A | CI trigger semantics; delegated to GitHub Actions |
| G-004 | Actions: triggers: Event `pull_request_review` | PARTIAL | Reads PR reviews on demand (lib/connectors/github/githubWriteClient.ts getPullRequestGovernanceEvidence); no review webhook |
| G-005 | Actions: triggers: Event `pull_request_review_comment` | N/A | CI trigger semantics; delegated to GitHub Actions |
| G-006 | Actions: triggers: Event `merge_group` | PARTIAL | Detects merge_queue rule and refuses governed merge (lib/tauri/releaseDirectMergeSupport.ts); cannot enqueue |
| G-007 | Actions: triggers: Event `workflow_dispatch` | USES | Dispatches deploy/check/runbook workflows: lib/connectors/github/githubWriteClient.ts dispatchWorkflow |
| G-008 | Actions: triggers: Event `workflow_call` | N/A | CI trigger semantics; delegated to GitHub Actions |
| G-009 | Actions: triggers: Event `workflow_run` | USES | Consumes `workflow_run` webhook: lib/releaseops/githubWebhookResponder.ts |
| G-010 | Actions: triggers: Event `repository_dispatch` | N/A | V19 dispatches via workflow_dispatch instead |
| G-011 | Actions: triggers: Event `schedule` | HAS | Own scheduled deploys: lib/releaseops/scheduledDeploy.ts (+ app/api/cron) |
| G-012 | Actions: triggers: Event `deployment` | HAS | Opt-in `github-deployments:mirror` records each finished V19 deployment in GitHub Deployments for the exact commit, so `deployment` workflows fire — added 1 Dec 2026 |
| G-013 | Actions: triggers: Event `deployment_status` | HAS | Mirror posts the final status (success/failure/error, log URL, auto_inactive); plus V19 webhooks deployment.succeeded / deployment.failed — added 1 Dec 2026 |
| G-014 | Actions: triggers: Event `check_run` | USES | Reads check runs for CI gating: lib/connectors/github/githubWriteClient.ts getCommitCiStatus (never posts its own) |
| G-015 | Actions: triggers: Event `check_suite` | N/A | CI trigger semantics; delegated to GitHub Actions |
| G-016 | Actions: triggers: Event `status` | USES | Reads combined commit status: lib/connectors/github/githubWriteClient.ts getCommitCiStatus |
| G-017 | Actions: triggers: Event `create / delete` | N/A | Code-host event |
| G-018 | Actions: triggers: Event `release` | USES | Consumes `release` webhook: lib/releaseops/githubWebhookResponder.ts |
| G-019 | Actions: triggers: Event `registry_package` | N/A | Package registry event |
| G-020 | Actions: triggers: Event `image_version` | N/A | Runner image event |
| G-021 | Actions: triggers: Event `issues / issue_comment` | N/A | Issue tracking delegated to Jira/Linear/ServiceNow (lib/releaseops/changeTickets.ts) |
| G-022 | Actions: triggers: Event `label / milestone` | N/A | Code-host event |
| G-023 | Actions: triggers: Event `discussion / discussion_comment` | N/A | Code-host event |
| G-024 | Actions: triggers: Event `branch_protection_rule` | PARTIAL | Branch protection snapshotted on sync (BranchProtectionSnapshot); no live change event/alert |
| G-025 | Actions: triggers: Event `fork / watch / public` | N/A | Code-host event |
| G-026 | Actions: triggers: Event `gollum / page_build` | N/A | Code-host event |
| G-027 | Actions: workflow syntax: Workflow and run names (`name`, `run-name`) | N/A | Workflow authoring syntax |
| G-028 | Actions: workflow syntax: Event activity types and filters | N/A | Workflow authoring syntax |
| G-029 | Actions: workflow syntax: Scheduled timezone | N/A | Workflow authoring syntax (V19 freezes/windows are UTC: lib/releaseops/deploymentFreeze.ts) |
| G-030 | Actions: workflow syntax: GITHUB_TOKEN `permissions` | USES | Generated workflows declare least-privilege `permissions`: lib/releaseops/serverlessDeployTemplates.ts, awsEcsDeployWorkflowTemplate.ts |
| G-031 | Actions: workflow syntax: Workflow/job/step `env` | N/A | Workflow authoring syntax |
| G-032 | Actions: workflow syntax: `defaults.run` | N/A | Workflow authoring syntax |
| G-033 | Actions: workflow syntax: Concurrency groups | USES | Generated workflows set `concurrency`: lib/releaseops/kubernetesRolloutTemplates.ts |
| G-034 | Actions: workflow syntax: Job dependencies (`needs`) | USES | Reads job `needs` DAG for run map: lib/pipelineRuns/runGraph.ts |
| G-035 | Actions: workflow syntax: Job/step conditionals (`if`) | N/A | Workflow authoring syntax |
| G-036 | Actions: workflow syntax: Runner selection (`runs-on`) | USES | Generated workflows: lib/releaseops/deploymentCheckWorkflow.ts |
| G-037 | Actions: workflow syntax: Job `environment` | USES | Reads job environment + waiting reviews: lib/pipelineRuns/runGraph.ts |
| G-038 | Actions: workflow syntax: Job outputs | N/A | Workflow authoring syntax |
| G-039 | Actions: workflow syntax: Matrix strategy | USES | Recognizes matrix jobs in run map: lib/pipelineRuns/runGraph.ts |
| G-040 | Actions: workflow syntax: fail-fast / max-parallel | N/A | Workflow authoring syntax |
| G-041 | Actions: workflow syntax: continue-on-error | N/A | Workflow authoring syntax |
| G-042 | Actions: workflow syntax: timeout-minutes | USES | Generated workflows set timeout-minutes: lib/releaseops/serverlessDeployTemplates.ts |
| G-043 | Actions: workflow syntax: Job containers | N/A | CI engine feature |
| G-044 | Actions: workflow syntax: Service containers | N/A | CI engine feature |
| G-045 | Actions: workflow syntax: Reusable workflow call (`uses`/`with`/`secrets`) | N/A | CI engine feature |
| G-046 | Actions: workflow syntax: workflow_dispatch typed inputs | USES | Typed dispatch inputs: lib/connectors/github/workflowDispatchInputs.ts |
| G-047 | Actions: workflow syntax: `cache-mode` | N/A | CI engine feature |
| G-048 | Actions: workflow syntax: `snapshot` (custom runner image) | N/A | CI engine feature |
| G-049 | Actions: workflow syntax: Background/parallel steps | N/A | CI engine feature |
| G-050 | Actions: reuse & config: Reusable workflows | USES | Run map resolves reusable-workflow jobs: lib/pipelineRuns/runGraph.ts |
| G-051 | Actions: reuse & config: Workflow templates (org starter workflows) | HAS | Own deploy/check workflow templates: lib/releaseops/awsEcsDeployWorkflowTemplate.ts, kubernetesRolloutTemplates.ts, serverlessDeployTemplates.ts |
| G-052 | Actions: reuse & config: Composite actions | N/A | Action authoring |
| G-053 | Actions: reuse & config: Action metadata syntax (action.yml) | N/A | Action authoring |
| G-054 | Actions: reuse & config: Contexts and expressions | N/A | Workflow expression language |
| G-055 | Actions: reuse & config: Actions secrets (repo/org/env) | HAS | Secret references to external managers (no plaintext): lib/releaseops/secretReferences.ts |
| G-056 | Actions: reuse & config: Configuration variables | HAS | Workspace/env/variable-set scoped variables: lib/releaseops/scopedVariables.ts, variableSets.ts |
| G-057 | Actions: reuse & config: Secrets REST API | PARTIAL | Variables API app/api/v1/environments/[slug]/variables; secrets only as references, no secret-store API |
| G-058 | Actions: reuse & config: Secure use reference | N/A | Guidance doc |
| G-059 | Actions: reuse & config: Approve fork workflow runs | N/A | CI fork policy |
| G-060 | Actions: reuse & config: Manage caches (UI/API/CLI) | N/A | CI cache |
| G-061 | Deployments: environments: Required reviewers | HAS | Required approvals + approver groups: lib/releaseops/deployApprovals.ts, approverGroups.ts, environmentApprovalPolicy.ts |
| G-062 | Deployments: environments: Prevent self-review | HAS | self_approval_forbidden: lib/releaseops/deployApprovals.ts, decideDeployApproval.ts |
| G-063 | Deployments: environments: Wait timer | PARTIAL | Reads GitHub wait_timer (lib/pipelineRuns/runGraph.ts); no V19-native wait/soak timer |
| G-064 | Deployments: environments: Deployment branch/tag policy: none | HAS | No matching BranchEnvironmentPolicy = unrestricted: lib/releaseops/deploymentPolicyGuard.ts |
| G-065 | Deployments: environments: Deployment branch/tag policy: protected branches | PARTIAL | Branch patterns only; no "protected branches only" mode |
| G-066 | Deployments: environments: Deployment branch/tag policy: selected patterns | HAS | branchPattern policies: lib/releaseops/branchEnvironmentPolicyResponder.ts, deploymentPolicyGuard.ts |
| G-067 | Deployments: environments: Allow administrators to bypass | HAS | Two-person emergency bypass, audited: lib/releaseops/deployApprovals.ts bypassAgreement |
| G-068 | Deployments: environments: Custom deployment protection rules | HAS | V19 App answers deployment_protection_rule: lib/pipelineRuns/gateDecision.ts |
| G-069 | Deployments: environments: Environment secrets | HAS | Env-scoped secret references: lib/releaseops/secretReferences.ts + scopedVariables.ts |
| G-070 | Deployments: environments: Environment variables | HAS | Env-scoped variables: lib/releaseops/scopedVariables.ts |
| G-071 | Deployments: API: Environments REST API | HAS | Own environments API + as-code: app/api/control/environments, lib/releaseops/environmentsAsCode.ts; reads GH envs (githubLiveScanner.ts) |
| G-072 | Deployments: API: Protection rules REST API | HAS | Approval policy API: lib/releaseops/setEnvironmentApprovals.ts, app/api/control/deploy-approvals |
| G-073 | Deployments: API: Create custom protection rule app | USES | V19 is a custom protection-rule App: lib/connectors/github/githubAppManifest.ts |
| G-074 | Deployments: API: Control deployments in workflows | USES | Gates runs via protection rule: lib/pipelineRuns/gateDecision.ts |
| G-075 | Deployments: API: Deployments API: create | HAS | Own deployment records: prisma DeploymentExecution, lib/releaseops/deploymentExecutionResponder.ts |
| G-076 | Deployments: API: Deployments API: transient/production flags | HAS | Environment tier (production/non-production): prisma Environment.tier |
| G-077 | Deployments: API: Deployments API: list/get/delete | HAS | Deployment list/detail: lib/releaseops/deploymentExecutionResponder.ts, app/api/desktop/deployments |
| G-078 | Deployments: API: Deployment statuses: states | HAS | status/conclusion/rollbackStatus on DeploymentExecution: lib/releaseops/observeDeploymentExecution.ts |
| G-079 | Deployments: API: Deployment statuses: log_url/environment_url | PARTIAL | workflowUrl stored; no environment_url per deployment |
| G-080 | Deployments: API: Deployment statuses: auto_inactive | HAS | Current/previous deployment per env for rollback: lib/releaseops/rollbackTarget.ts |
| G-081 | Deployments: API: Delivering deployments guide | N/A | Guide |
| G-082 | Actions: OIDC: Token claims | HAS | V19 is itself an OIDC issuer for deploy credentials: iss/sub/aud plus environment, tier, repository, deployment_id, actor claims (app/api/v1/deploy-credentials/token) — added 1 Dec 2026 |
| G-083 | Actions: OIDC: Custom subject claim templates | N/A | Customer configures trust policy in cloud |
| G-084 | Actions: OIDC: Custom audience | HAS | `audience` on /api/v1/deploy-credentials/token (default sts.amazonaws.com) — added 1 Dec 2026 |
| G-085 | Actions: OIDC: Enterprise unique issuer | N/A | Enterprise OIDC issuer |
| G-086 | Actions: OIDC: Repository custom property claims | N/A | Repo property claims |
| G-087 | Actions: OIDC: Immutable subject claims | N/A | Claim format |
| G-088 | Actions: OIDC: Reusable workflow claims | N/A | Claim format |
| G-089 | Actions: OIDC: OIDC with AWS | HAS | V19 tokens assume AWS roles directly; issued only while no freeze/window/error-budget gate blocks (vxl deploy-token) — added 1 Dec 2026 |
| G-090 | Actions: OIDC: OIDC with Azure | USES | azure/login OIDC: lib/releaseops/serverlessDeployTemplates.ts |
| G-091 | Actions: OIDC: OIDC with Google Cloud | USES | google-github-actions/auth workload identity: lib/releaseops/serverlessDeployTemplates.ts |
| G-092 | Actions: OIDC: OIDC with reusable workflows | N/A | Claim format |
| G-093 | Actions: runners: Larger runners | N/A | Runner infrastructure delegated to GitHub |
| G-094 | Actions: runners: Static IP for larger runners | N/A | Runner infrastructure |
| G-095 | Actions: runners: GPU runners | N/A | Runner infrastructure |
| G-096 | Actions: runners: Azure private networking | N/A | Runner infrastructure |
| G-097 | Actions: runners: Custom runner images | N/A | Runner infrastructure |
| G-098 | Actions: runners: Runner groups | N/A | Runner infrastructure |
| G-099 | Actions: runners: Self-hosted runners | N/A | Runner infrastructure (check kind customer_runner exists: lib/releaseops/deploymentChecks.ts) |
| G-100 | Actions: runners: Actions Runner Controller (ARC) | N/A | Runner infrastructure |
| G-101 | Actions: runners: ARC ephemeral JIT runners | N/A | Runner infrastructure |
| G-102 | Actions: runners: ARC container modes | N/A | Runner infrastructure |
| G-103 | Actions: runners: ARC runner scale set deployment | N/A | Runner infrastructure |
| G-104 | Actions: supply chain: Dependency cache action | N/A | CI cache |
| G-105 | Actions: supply chain: Cache branch scoping | N/A | CI cache |
| G-106 | Actions: supply chain: Cache size/eviction | N/A | CI cache |
| G-107 | Actions: supply chain: setup-* built-in caching | N/A | CI cache |
| G-108 | Actions: supply chain: Workflow artifacts | USES | Reads run artifacts: lib/pipelineRuns/githubRunReader.ts, prisma WorkflowRunRecord.artifactsJson |
| G-109 | Actions: supply chain: Artifact attestations: build provenance | HAS | Verifies actions/attest-build-provenance attestations: lib/supplyChain/artifactSignature.ts |
| G-110 | Actions: supply chain: Artifact attestations: SBOM | PARTIAL | SBOM ingested from CI (lib/supplyChain/sbom.ts); SBOM attestation not verified |
| G-111 | Actions: supply chain: Sigstore signing | HAS | Sigstore verification with trusted root: lib/releaseops/ecsReleaseV2/sigstoreBuildVerifier.ts |
| G-112 | Actions: supply chain: gh attestation verify | HAS | Own attestation verification: lib/supplyChain/artifactSignature.ts, lib/terraform/customerPlanTrust.ts |
| G-113 | Actions: supply chain: SLSA Build Level 3 | HAS | slsa_provenance check kind: lib/releaseops/deploymentChecks.ts |
| G-114 | Actions: supply chain: Linked artifacts page | HAS | Build-once digest registry: lib/releaseops/buildOnceDigest.ts, artifactDigest.ts |
| G-115 | Actions: supply chain: Immutable releases | USES | Reads tag rulesets before release: lib/tauri/releaseProtectedTagPolicy.ts |
| G-116 | Actions: supply chain: Immutable releases/tags for actions | N/A | Action publishing |
| G-117 | Actions: policy: Allowed actions policy | HAS | `repo-hardening:on` reads actions/permissions and refuses deploys while every action is allowed; warns when SHA pinning is off (lib/releaseops/repoHardeningGate.ts) — added 1 Dec 2026 |
| G-118 | Actions: policy: Allow GitHub-created actions | N/A | Sub-setting of G-117 |
| G-119 | Actions: policy: Allow verified Marketplace creators | N/A | Sub-setting of G-117 |
| G-120 | Actions: policy: Allow/block patterns | N/A | Sub-setting of G-117 |
| G-121 | Actions: policy: Require full-length SHA pinning | PARTIAL | V19 checks require 40-char SHA pins (lib/releaseops/deploymentChecks.ts); customer workflows not audited |
| G-122 | Actions: policy: Fork PR approval levels | N/A | CI fork policy |
| G-123 | Actions: policy: Private repo fork controls | N/A | CI fork policy |
| G-124 | Actions: policy: Default GITHUB_TOKEN permissions | USES | Reads default workflow permissions: lib/governance/intelligence/githubDiscoveryCore.ts |
| G-125 | Actions: policy: Allow Actions to create/approve PRs | USES | Reads can-approve-PR setting: lib/governance/intelligence/githubDiscoveryCore.ts |
| G-126 | Actions: policy: Artifact & log retention | N/A | CI retention |
| G-127 | Actions: policy: Cache retention/size settings | N/A | CI cache |
| G-128 | Actions: policy: Access from other repositories | N/A | CI access |
| G-129 | Actions: enterprise policy: Enterprise: enable Actions per org | N/A | GitHub enterprise admin |
| G-130 | Actions: enterprise policy: Enterprise: disable repo-level self-hosted runners | N/A | GitHub enterprise admin |
| G-131 | Actions: enterprise policy: Enterprise: disable standard hosted runners | N/A | GitHub enterprise admin |
| G-132 | Actions: enterprise policy: Enterprise: custom image policy/retention | N/A | GitHub enterprise admin |
| G-133 | Actions: enterprise policy: Enterprise: fork PR workflow policies | N/A | GitHub enterprise admin |
| G-134 | Actions: policy: Actions permissions REST API | USES | actions/permissions read: lib/governance/intelligence/githubDiscoveryCore.ts |
| G-135 | Rulesets: rules: Restrict creations | USES | Effective rules read before governed merge: lib/tauri/releaseDirectMergeSupport.ts |
| G-136 | Rulesets: rules: Restrict updates | USES | Effective rules read: lib/tauri/releaseDirectMergeSupport.ts |
| G-137 | Rulesets: rules: Restrict deletions | USES | Effective rules read: lib/tauri/releaseDirectMergeSupport.ts |
| G-138 | Rulesets: rules: Require linear history | USES | Read via rules + BranchProtectionSnapshot.requiresLinearHistory: lib/releaseops/branchProtectionResponder.ts |
| G-139 | Rulesets: rules: Require deployments to succeed before merging | HAS | Promotion-from-env requirement + ring gate: lib/releaseops/deploymentPolicyGuard.ts, ringGate.ts |
| G-140 | Rulesets: rules: Require signed commits | HAS | requireSignedCommits enforced at deploy: lib/releaseops/deploymentPolicyGuard.ts |
| G-141 | Rulesets: rules: Require a pull request before merging | HAS | requirePrLink policy: lib/releaseops/deploymentPolicyGuard.ts |
| G-142 | Rulesets: rules: Require status checks to pass | HAS | requiredCheckNames + tests passing: lib/releaseops/deploymentPolicyGuard.ts |
| G-143 | Rulesets: rules: Block force pushes | USES | non_fast_forward rule + allowsForcePushes read: lib/releaseops/branchProtectionResponder.ts |
| G-144 | Rulesets: rules: Require secret scanning alerts resolved | HAS | `secret-scan-gate:on` refuses deploys while open secret alerts exist, fails closed when scanning is off or permission missing (applied at deploy, not merge) — added 1 Dec 2026 |
| G-145 | Rulesets: rules: Require code scanning results | HAS | security_scan checks with severity limits: lib/releaseops/securityScanResult.ts, checkLibrary.ts |
| G-146 | Rulesets: rules: Require code quality results | PARTIAL | Lint checks (shellcheck/hadolint) in check library; no quality score gate |
| G-147 | Rulesets: rules: Require license compliance results | PARTIAL | lib/compliance/licenseAuditor.ts exists but not wired into any gate |
| G-148 | Rulesets: rules: Restrict code coverage | HAS | `code_coverage` check kind: CI reports line coverage to /api/v1/checks/results and V19 applies the minimum and the allowed drop against the last passing release itself (lib/releaseops/coverageResult.ts); a blocking check holds the deploy — added 1 Dec 2026 |
| G-149 | Rulesets: rules: Push rule: restrict file paths | USES | file_path_restriction recognized: lib/tauri/releaseDirectMergeSupport.ts |
| G-150 | Rulesets: rules: Push rule: restrict file path length | USES | max_file_path_length recognized: lib/tauri/releaseDirectMergeSupport.ts |
| G-151 | Rulesets: rules: Push rule: restrict file extensions | USES | file_extension_restriction recognized: lib/tauri/releaseDirectMergeSupport.ts |
| G-152 | Rulesets: rules: Push rule: restrict file size | USES | max_file_size recognized: lib/tauri/releaseDirectMergeSupport.ts |
| G-153 | Rulesets: rules: Require workflows to pass before merging | HAS | Required check workflows generated from checks-as-code: lib/releaseops/deploymentCheckWorkflow.ts, checksAsCode.ts |
| G-154 | Rulesets: rules: Require merge queue (ruleset) | PARTIAL | Merge-queue rule detected, governed merge refuses it: lib/tauri/releaseDirectMergeSupport.ts |
| G-155 | Rulesets: rules: Metadata: commit message pattern | USES | commit_message_pattern recognized: lib/tauri/releaseDirectMergeSupport.ts |
| G-156 | Rulesets: rules: Metadata: author/committer email pattern | USES | author/committer email pattern recognized: lib/tauri/releaseDirectMergeSupport.ts |
| G-157 | Rulesets: rules: Metadata: branch/tag name pattern | HAS | branchPattern / release-tag policy: lib/releaseops/deploymentPolicyGuard.ts |
| G-158 | Rulesets: model: Ruleset enforcement status | HAS | Blocking/advisory modes, enabled flags: lib/releaseops/deploymentChecks.ts, prisma PolicyRule |
| G-159 | Rulesets: model: Bypass permissions | HAS | Audited two-person bypass + policy exceptions: lib/releaseops/deployApprovals.ts, policyExceptionResponder.ts |
| G-160 | Rulesets: model: Rule layering | PARTIAL | Highest-priority matching branch policy wins; no layered aggregation |
| G-161 | Rulesets: model: Organization-wide rulesets | HAS | Workspace-wide policy-as-code: lib/releaseops/policyAsCode.ts, app/api/v1/policy |
| G-162 | Rulesets: model: Push rulesets | N/A | V19 does not receive pushes |
| G-163 | Rulesets: model: Enterprise code governance rulesets | PARTIAL | Enterprise accounts give overview only (lib/enterprise/enterpriseService.ts); no cross-workspace policy push |
| G-164 | Rulesets: model: Rules REST API | HAS | Policy REST API + Terraform provider: app/api/v1/policy, sdk/terraform-provider-v19 |
| G-165 | Rulesets: model: Troubleshooting rules / Evaluate mode | HAS | Policy replay/backtest + diff: lib/releaseops/policyBacktest.ts, app/api/policy/replay |
| G-166 | Rulesets: model: Custom properties | PARTIAL | Fixed catalog fields (catalogOwner/System/Lifecycle, env tags); no user-defined properties |
| G-167 | Rulesets: model: Custom properties: required/default values | PARTIAL | No required/default custom property values |
| G-168 | Rulesets: model: Custom properties: external sync | PARTIAL | Catalog ownership sync (Repository.ownershipSyncedAt, lib/releaseops/serviceCatalog.ts) only |
| G-169 | Rulesets: model: Enterprise custom properties | MISSING | No enterprise-level custom properties |
| G-170 | Branch protection: Require PR reviews (count) | USES | requiredReviewCount read: lib/releaseops/branchProtectionResponder.ts; deploy approvals counted separately |
| G-171 | Branch protection: Dismiss stale approvals | USES | dismissStaleReviews read; V19 deploy approvals bound to exact commit SHA |
| G-172 | Branch protection: Require code owner review | HAS | requireCodeowners enforced via PR evidence: lib/releaseops/deploymentPolicyGuard.ts |
| G-173 | Branch protection: Require approval of most recent push | HAS | Deploy approvals bound to commitSha, expire 24h: lib/releaseops/deployApprovals.ts |
| G-174 | Branch protection: Require branches up to date (strict) | HAS | strict status checks (classic or ruleset) read at deploy by `repo-hardening:on`, reported as a warning when off — added 1 Dec 2026 |
| G-175 | Branch protection: Require conversation resolution | PARTIAL | Read only in flag-gated deep posture extractor: lib/connectors/github/githubDeepPostureExtractor.ts |
| G-176 | Branch protection: Lock branch | HAS | Environment deployment freezes (equivalent lock): lib/releaseops/deploymentFreeze.ts, releaseFreeze.ts |
| G-177 | Branch protection: Do not allow bypassing | USES | enforceAdmins read: lib/releaseops/branchProtectionResponder.ts |
| G-178 | Branch protection: Restrict who can push | HAS | push restrictions (classic `restrictions` or ruleset `update` rule) read at deploy by `repo-hardening:on`; unrestricted pushers reported as a warning — added 1 Dec 2026 |
| G-179 | Branch protection: Allow force pushes (scoped) | USES | allowsForcePushes read: lib/releaseops/branchProtectionResponder.ts |
| G-180 | Branch protection: Allow deletions | USES | allowsDeletions read: lib/releaseops/branchProtectionResponder.ts |
| G-181 | Branch protection: Branch protection REST API | USES | branches/{b}/protection read: lib/connectors/github/githubLiveScanner.ts |
| G-182 | CODEOWNERS: CODEOWNERS file locations | USES | codeownersPresent detected: prisma Repository.codeownersPresent |
| G-183 | CODEOWNERS: CODEOWNERS syntax | N/A | Code-host syntax |
| G-184 | CODEOWNERS: Automatic review requests | N/A | Code-host review routing |
| G-185 | CODEOWNERS: CODEOWNERS error display | N/A | Code-host UI |
| G-186 | Merge queue: Merge queue: merge method | PARTIAL | Merge methods via governed merge; merge queue refused |
| G-187 | Merge queue: Merge queue: build concurrency | N/A | Merge queue tuning |
| G-188 | Merge queue: Merge queue: group size min/max | N/A | Merge queue tuning |
| G-189 | Merge queue: Merge queue: wait time | N/A | Merge queue tuning |
| G-190 | Merge queue: Merge queue: status check timeout | N/A | Merge queue tuning |
| G-191 | Merge queue: Merge queue: only merge non-failing | N/A | Merge queue tuning |
| G-192 | Packages: Container registry (ghcr.io) | USES | Reads GHCR packages: lib/containers/githubGhcrExtractor.ts |
| G-193 | Packages: npm registry | N/A | Package registry |
| G-194 | Packages: RubyGems registry | N/A | Package registry |
| G-195 | Packages: NuGet registry | N/A | Package registry |
| G-196 | Packages: Docker registry (legacy) | N/A | Package registry |
| G-197 | Packages: Package permissions | N/A | Package registry |
| G-198 | Packages: Packages REST API | USES | orgs/{org}/packages read: lib/containers/githubGhcrExtractor.ts |
| G-199 | Packages: Supported registries overview | N/A | Package registry |
| G-200 | Advanced Security: Dependency graph | PARTIAL | SBOM from CI (lib/supplyChain/sbom.ts); GitHub dependency graph not read |
| G-201 | Advanced Security: SBOM export | PARTIAL | SBOM stored/diffed (lib/supplyChain/sbomDiffStore.ts); no SPDX/CycloneDX export |
| G-202 | Advanced Security: GitHub Advisory Database | PARTIAL | Advisory data only via Trivy/Grype check templates (lib/releaseops/checkLibrary.ts) |
| G-203 | Advanced Security: Dependabot alerts | PARTIAL | Reads open alerts, flag-gated: githubDeepPostureExtractor.ts; App manifest lacks alert permission |
| G-204 | Advanced Security: Dependabot security updates | N/A | Dependency update bot (stays on GitHub) |
| G-205 | Advanced Security: Dependabot malware alerts | N/A | Dependency alerting stays on GitHub |
| G-206 | Advanced Security: Dependabot version updates | N/A | Dependency update bot |
| G-207 | Advanced Security: Repository security advisories | N/A | Code-host advisory publishing |
| G-208 | Advanced Security: Security policy / private reporting | N/A | Code-host community |
| G-209 | Advanced Security: Secret scanning partner alerts | N/A | Secret partner program |
| G-210 | Advanced Security: Push protection for users | N/A | Push-time control |
| G-211 | Advanced Security: Secret scanning alerts (Secret Protection) | PARTIAL | V19 reads open alerts and gates deploys on them; detection itself stays GitHub's — added 1 Dec 2026 |
| G-212 | Advanced Security: AI-detected secrets | N/A | Detection engine |
| G-213 | Advanced Security: Push protection (repo/org) | HAS | `repo-hardening:on` reads security_and_analysis push protection and refuses deploys while it is off — added 1 Dec 2026 |
| G-214 | Advanced Security: Delegated bypass for push protection | N/A | Push-time workflow |
| G-215 | Advanced Security: Custom secret patterns | N/A | Detection engine (lib/agents/secretsHygieneScanner.ts is diff-only) |
| G-216 | Advanced Security: Security overview | PARTIAL | Security Center posture over V19 modules: lib/security/securityPosture.ts; no GH alert rollup |
| G-217 | Advanced Security: Code scanning | USES | Reads code-scanning alerts (flag-gated): lib/connectors/github/githubDeepPostureExtractor.ts |
| G-218 | Advanced Security: CodeQL CLI | N/A | Analysis engine |
| G-219 | Advanced Security: Copilot Autofix | N/A | Autofix engine |
| G-220 | Advanced Security: AI Scan | N/A | Analysis engine |
| G-221 | Advanced Security: Dependabot auto-triage rules | N/A | Alert triage on GitHub |
| G-222 | Advanced Security: Dependency review | PARTIAL | Vuln scans at deploy (checkLibrary.ts); no PR-diff dependency review gate |
| G-223 | Advanced Security: Security campaigns | MISSING | No security remediation campaigns |
| G-224 | Advanced Security: Code scanning default setup | N/A | Analysis engine setup |
| G-225 | Advanced Security: Code scanning advanced setup | N/A | Analysis engine setup |
| G-226 | Advanced Security: Third-party SARIF upload | PARTIAL | Check results API takes finding counts (app/api/v1/checks/results); no SARIF ingest |
| G-227 | Advanced Security: CodeQL compiled-language builds | N/A | Analysis engine |
| G-228 | Advanced Security: Secret scanning REST API | PARTIAL | Open-alert list consumed by the secret-scan gate; alert updates not written — added 1 Dec 2026 |
| G-229 | Advanced Security: Secret validity checks | N/A | Detection engine |
| G-230 | Advanced Security: Push protection bypass via API | N/A | Push-time workflow |
| G-231 | Advanced Security: Delegated alert dismissal | HAS | Approved policy exceptions: lib/releaseops/policyExceptionResponder.ts |
| G-232 | Advanced Security: Security configurations | PARTIAL | Check library + policy packs (lib/releaseops/checkLibrary.ts, lib/axiom/policyPacks.ts); not GH security configs |
| G-233 | Advanced Security: Security configuration enforcement | PARTIAL | Enforced per workspace only |
| G-234 | Advanced Security: Dependabot config: ecosystems/directories/schedule | N/A | Dependabot config |
| G-235 | Advanced Security: Dependabot config: groups | N/A | Dependabot config |
| G-236 | Advanced Security: Dependabot config: cooldown | N/A | Dependabot config |
| G-237 | Advanced Security: Dependabot config: allow/ignore | N/A | Dependabot config |
| G-238 | Advanced Security: Dependabot config: private registries | N/A | Dependabot config |
| G-239 | Advanced Security: Dependency submission API | HAS | CI submits SBOM components via check results: app/api/v1/checks/results, lib/supplyChain/sbom.ts |
| G-240 | Advanced Security: SBOM REST API | PARTIAL | SBOM diff readable in app; no standalone SBOM REST export |
| G-241 | Advanced Security: Enforcing dependency review org-wide | PARTIAL | No org-wide dependency review enforcement |
| G-242 | Audit log: Enterprise audit log | PARTIAL | EnterpriseAccount exists; no enterprise-wide audit view |
| G-243 | Audit log: Organization audit log | HAS | AuditEvent + hash-chained seals: lib/audit/sealKernel.ts, auditStore.prisma.ts |
| G-244 | Audit log: Audit log REST API | HAS | app/api/v1/audit/events, app/api/control/audit-security/export |
| G-245 | Audit log: Stream to Amazon S3 | HAS | /api/v1/audit/streams kind s3: keyless OIDC role (AssumeRoleWithWebIdentity), one NDJSON object per batch, retry-safe object names (lib/audit/auditObjectSink.ts) — added 1 Dec 2026 |
| G-246 | Audit log: Stream to Azure Blob / Event Hubs | HAS | kind azure_blob: Entra federated credential (no stored key), block blob per batch; Event Hubs not offered — added 1 Dec 2026 |
| G-247 | Audit log: Stream to Datadog / Splunk | HAS | /api/v1/audit/streams: Splunk HEC and Datadog Logs sinks, in order, cursor-resumed, 5-minute cron (lib/audit/auditStreamDeliver.ts) — added 1 Dec 2026 |
| G-248 | Audit log: Stream to Google Cloud Storage | HAS | kind gcs: workload identity federation (optional service-account impersonation), object per batch — added 1 Dec 2026 |
| G-249 | Audit log: Stream to Microsoft Purview | N/A | Microsoft Purview niche |
| G-250 | Audit log: Stream Git events | N/A | V19 hosts no Git |
| G-251 | Audit log: Stream API request events | PARTIAL | API key lastUsedAt/IP + agent gateway requests; no per-request API audit stream |
| G-252 | Audit log: Stream health checks / pause | HAS | Per-stream deliveredThrough, lastError, consecutive failures with backoff, enabled on/off, audited failing/recovered — added 1 Dec 2026 |
| G-253 | Audit log: Copilot audit logs | HAS | AI call log + agent gateway request records: prisma AiCallLog, AgentGatewayRequest |
| G-254 | Identity & access: Enterprise Managed Users | PARTIAL | SSO-enforced workspaces (TenantIdentityProvider.enforceSso); no fully IdP-owned accounts |
| G-255 | Identity & access: EMU SAML or OIDC auth | HAS | SAML + OIDC SSO: lib/identity/saml/tenantSaml.ts, lib/identity/oidc |
| G-256 | Identity & access: SCIM provisioning | HAS | SCIM v2: app/api/scim/v2, lib/iam/scim |
| G-257 | Identity & access: EMU collaboration restrictions | N/A | Code-host collaboration |
| G-258 | Identity & access: IdP Conditional Access Policy | PARTIAL | Session policy + MFA claim (WorkspaceSessionPolicy, requireMfaClaim); no IdP CAP evaluation |
| G-259 | Identity & access: Enterprise SAML SSO | PARTIAL | Per-workspace IdP; no enterprise-level SSO |
| G-260 | Identity & access: Organization SAML SSO enforcement | HAS | enforceSso + ssoSignInGate: lib/identity/ssoEnforcement.ts, ssoSignInGate.ts |
| G-261 | Identity & access: Team synchronization | PARTIAL | IdP role mapping (roleMappingJson); no group-to-approver-group sync |
| G-262 | Identity & access: SCIM deprovisioning/reinstatement | HAS | SCIM deprovision/reactivate: prisma ScimProvisionedIdentity.deprovisionedAt, lib/iam/scimLifecycleHelper.ts |
| G-263 | Identity & access: IP allow list (enterprise/org) | PARTIAL | CIDR allow lists for API keys only: lib/security/ipAllowlist.ts; no UI/session allow list |
| G-264 | Identity & access: IdP IP allow list | MISSING | No IdP IP allow list |
| G-265 | Identity & access: Allow list for installed GitHub Apps | N/A | GitHub App ecosystem |
| G-266 | Identity & access: Allow list user-namespace enforcement | N/A | GitHub namespace |
| G-267 | Identity & access: Enterprise security setting policies | PARTIAL | Workspace settings only; no enterprise-enforced security policies |
| G-268 | Identity & access: Data residency (GHE.com) | MISSING | No data residency/region pinning |
| G-269 | Roles & tokens: Base repository roles | HAS | owner/admin/member RBAC: lib/org/rbacModel.ts, lib/security/rbac.ts |
| G-270 | Roles & tokens: Custom repository roles | HAS | Custom roles (removedCapabilities): prisma WorkspaceCustomRole, app/api/control/roles |
| G-271 | Roles & tokens: Custom organization roles | HAS | Same custom roles: app/api/control/roles |
| G-272 | Roles & tokens: Custom roles REST API | HAS | app/api/control/roles (+assign) |
| G-273 | Roles & tokens: Organization roles REST API | HAS | app/api/control/roles/assign |
| G-274 | Roles & tokens: Enterprise roles | PARTIAL | EnterpriseAdmin only (lib/enterprise/enterpriseService.ts) |
| G-275 | Roles & tokens: Fine-grained personal access tokens | HAS | Scoped, expiring, CIDR-bound API keys: lib/security/apiKeyScope.ts, mintApiKeyRecord.ts |
| G-276 | Copilot governance: Copilot cloud agent repo opt-out | PARTIAL | Agent identity on/off per workspace (WorkspaceAgentIdentity.enabled); not per repo |
| G-277 | Copilot governance: Copilot org/enterprise agent policies | HAS | Agent action policy kernel: lib/agentGateway/policyKernel.ts, prisma TenantAutonomyCharter |
| G-278 | Copilot governance: Copilot agent automations control | HAS | Release autopilot + autonomy charter: lib/agentGateway/releaseAutopilot.ts |
| G-279 | Copilot governance: Agent firewall default allowlist | PARTIAL | Action firewall posture (lib/agentGateway/agentFirewallPosture.ts); no network egress allowlist |
| G-280 | Copilot governance: Agent firewall custom allowlist | PARTIAL | AI provider host allowlist only: lib/ai/customerHostedConfig.ts |
| G-281 | Copilot governance: Agent firewall org lock | PARTIAL | No enterprise lock of agent rules |
| G-282 | Copilot governance: Copilot seat assignment | N/A | Copilot licensing |
| G-283 | Copilot governance: Copilot network settings | N/A | Copilot networking |
| G-284 | Copilot governance: Copilot model settings | HAS | Org AI provider/model policy: prisma OrganizationAIProviderPolicy, lib/ai/textAdmissionPolicy.ts |
| G-285 | Copilot governance: Enterprise managed settings for agents | PARTIAL | Enterprise AI usage view only: lib/enterprise/enterpriseAiUsage.ts |
| G-286 | Copilot governance: Copilot budgets/cost centers | HAS | AI budgets + cost centers: lib/billing/workspaceAIUsageBudget.ts, lib/enterprise/enterpriseAiUsage.ts |
| G-287 | Copilot governance: Rulesets for agents | HAS | Per-environment agent rules + review lanes: lib/agentGateway/policyKernel.ts, reviewTriage.ts |
| G-288 | Copilot governance: Copilot cloud agent management REST API | HAS | Agent gateway API + MCP server: app/api/agent-gateway, lib/agentGateway/mcpServer.ts |
| G-289 | Copilot governance: Agent management for enterprises | PARTIAL | Enterprise sees usage, not agent controls |
| G-290 | Copilot governance: Copilot code review | PARTIAL | PR risk scoring/review triage (lib/cicd/prRiskScorer.ts, lib/agentGateway/reviewTriage.ts); no line-level review |
| G-291 | Copilot governance: Automatic Copilot code review | MISSING | No automatic AI review posted on PRs |
| G-292 | Git hosting: Remote URLs (HTTPS/SSH) | N/A | Git hosting (GitHub stays main integration) |
| G-293 | Git hosting: Managing remotes | N/A | Git hosting |
| G-294 | Git hosting: Cloning | N/A | Git hosting |
| G-295 | Git hosting: SSH keys API | N/A | Git hosting |
| G-296 | Git hosting: Deploy keys | N/A | Git hosting |
| G-297 | Git hosting: Commit signature verification | USES | Reads GitHub commit signature verification: githubWriteClient.ts getCommitSignature |
| G-298 | Git hosting: SSH signing keys API | N/A | Git hosting |
| G-299 | Git hosting: Authentication methods | N/A | Git hosting |
| G-300 | Git hosting: Git LFS | N/A | Git hosting |
| G-301 | Git hosting: Configure Git LFS | N/A | Git hosting |
| G-302 | Git hosting: Move files to LFS | N/A | Git hosting |
| G-303 | Git hosting: Large file limits | N/A | Git hosting |
| G-304 | Git hosting: Repository visibility | N/A | Git hosting |
| G-305 | Git hosting: Repository connections/network | N/A | Git hosting |
| G-306 | Forks, mirroring & migration: Forks | N/A | Forking |
| G-307 | Forks, mirroring & migration: About forks | N/A | Forking |
| G-308 | Forks, mirroring & migration: Fork a repository | N/A | Forking |
| G-309 | Forks, mirroring & migration: Duplicating/mirroring a repository | N/A | Mirroring |
| G-310 | Forks, mirroring & migration: GitHub Importer | N/A | Repo migration |
| G-311 | Forks, mirroring & migration: GitHub Enterprise Importer | N/A | Repo migration |
| G-312 | Forks, mirroring & migration: GitLab migration | N/A | Repo migration |
| G-313 | Forks, mirroring & migration: Migration paths | PARTIAL | Pipeline importers (Harness/Octopus/GHA/GitLab CI/Jenkins): lib/import/importPlan.ts; no repo migration |
| G-314 | Pull requests: Pull requests | USES | Reads PR evidence, opens PRs: githubWriteClient.ts createPullRequest; prisma PullRequestRecord |
| G-315 | Pull requests: PR quickstart / draft PRs | N/A | PR authoring |
| G-316 | Pull requests: PR reviews | USES | Reads reviews: githubWriteClient.ts getPullRequestGovernanceEvidence |
| G-317 | Pull requests: Reviewing proposed changes | N/A | PR UI |
| G-318 | Pull requests: Commenting / suggested changes | N/A | PR UI |
| G-319 | Pull requests: Approving with required reviews | USES | approvalsObservedCount/codeownersApproved: prisma PullRequestRecord |
| G-320 | Pull requests: Merge methods | USES | Governed merge: lib/tauri/releaseDirectMergeSupport.ts |
| G-321 | Pull requests: Merging a pull request | USES | Governed merge: lib/desktop/releaseProviderMergeCoordinatorCore.ts |
| G-322 | Pull requests: Auto-merge | N/A | PR automation |
| G-323 | Pull requests: Merging with a merge queue | PARTIAL | Merge-queue branches refused, not enqueued |
| G-324 | Pull requests: Managing/standardizing PRs | USES | prTemplatePresent/codeowners detected: prisma Repository |
| G-325 | Pull requests: PR templates | USES | prTemplatePresent: prisma Repository |
| G-326 | Pull requests: PR GraphQL | N/A | GraphQL |
| G-327 | Planning & community: Issues | N/A | Issue tracking delegated to Jira/Linear/ServiceNow |
| G-328 | Planning & community: Creating issues | N/A | Issue tracking |
| G-329 | Planning & community: Sub-issues | N/A | Issue tracking |
| G-330 | Planning & community: Issue types | N/A | Issue tracking |
| G-331 | Planning & community: Issue templates | N/A | Issue tracking |
| G-332 | Planning & community: Issue forms | N/A | Issue tracking |
| G-333 | Planning & community: Projects | N/A | Project planning |
| G-334 | Planning & community: Project items | N/A | Project planning |
| G-335 | Planning & community: Planning & tracking | N/A | Project planning |
| G-336 | Planning & community: Discussions | N/A | Community |
| G-337 | Planning & community: Wikis | N/A | Wiki (V19 has own docs/SOPs: lib/releaseops/sopGenerator.ts) |
| G-338 | Planning & community: Editing wiki pages | N/A | Wiki |
| G-339 | Publishing & search: GitHub Pages | N/A | Static hosting |
| G-340 | Publishing & search: Pages publishing source | N/A | Static hosting |
| G-341 | Publishing & search: Pages custom domains | N/A | Static hosting |
| G-342 | Publishing & search: Pages domain verification | N/A | Static hosting |
| G-343 | Publishing & search: Releases | HAS | Own Release model + reads GitHub releases: prisma Release, lib/releaseops/releaseModel.ts |
| G-344 | Publishing & search: Code search | N/A | Code search |
| G-345 | Publishing & search: Code navigation | N/A | Code navigation |
| G-346 | Integrations & API: Webhooks | HAS | Outbound signed webhooks: lib/webhooks/deliverWebhook.ts, prisma WebhookEndpoint |
| G-347 | Integrations & API: Webhook types | HAS | Workspace webhook endpoints: app/api/control/webhooks |
| G-348 | Integrations & API: Webhook events & payloads | HAS | Event catalog: lib/webhooks/webhookEventKinds.ts |
| G-349 | Integrations & API: Webhook redelivery | PARTIAL | Automatic retries (lib/webhooks/processWebhookRetryQueue.ts); no manual redeliver |
| G-350 | Integrations & API: Repo webhooks API | HAS | app/api/control/webhooks (+deliveries, test) |
| G-351 | Integrations & API: Org webhooks API | HAS | Workspace-level webhooks: app/api/control/webhooks |
| G-352 | Integrations & API: GitHub Apps | USES | V19 GitHub App: lib/connectors/github/githubAppManifest.ts |
| G-353 | Integrations & API: App installation auth | USES | Installation tokens: lib/connectors/github/githubAppAuth.ts |
| G-354 | Integrations & API: App webhooks | USES | App webhooks: app/api/webhooks/github/route.ts |
| G-355 | Integrations & API: App permissions reference | USES | Declared permissions: lib/connectors/github/githubAppManifest.ts |
| G-356 | Integrations & API: OAuth apps | N/A | Third-party OAuth app platform |
| G-357 | Integrations & API: REST API | HAS | app/api/v1/* REST API |
| G-358 | Integrations & API: REST rate limits | HAS | Per-key quotas/rate limits: lib/security/computeApiQuota.ts, lib/rateLimitTiered.ts |
| G-359 | Integrations & API: App rate limits | N/A | App platform |
| G-360 | Integrations & API: GraphQL API | N/A | GraphQL |
| G-361 | Integrations & API: GitHub CLI | HAS | CLI + Terraform provider: sdk/python/vxl_cli.py, sdk/terraform-provider-v19 |
| G-362 | Integrations & API: Marketplace | N/A | Marketplace |
| G-363 | Integrations & API: Integrations overview | N/A | Overview |
| G-364 | Collaboration & dev env: Notifications | HAS | Slack/Teams/desktop notifications: lib/releaseops/slackNotificationEngine.ts, lib/chat/teams |
| G-365 | Collaboration & dev env: Configuring notifications | HAS | Slack notification config: prisma SlackNotificationConfig |
| G-366 | Collaboration & dev env: Notifications API | PARTIAL | No public notifications API (webhooks only) |
| G-367 | Collaboration & dev env: Watching API | N/A | Code-host watching |
| G-368 | Collaboration & dev env: Codespaces | N/A | Dev environment |
| G-369 | Collaboration & dev env: Dev containers | N/A | Dev environment |
| G-370 | Collaboration & dev env: Codespaces prebuilds | N/A | Dev environment |
| G-371 | Collaboration & dev env: Codespace repo access | N/A | Dev environment |

## MISSING items ranked by buyer importance

Top 30 gaps (MISSING plus the weakest PARTIAL rows a governance buyer would raise), most important first.

| Rank | Row(s) | Gap | Build suggestion |
|---|---|---|---|
| 1 | G-211 / G-228 / G-144 | Secret scanning alerts | Read open secret-scanning alerts via the GitHub App and add a blocking `no_open_secret_alerts` check to release gates. |
| 2 | G-013 / G-012 | GitHub Deployments mirroring | Create GitHub deployments + deployment_status for every DeploymentExecution so GitHub's Deployments tab and env history show V19 releases. |
| 3 | G-014 (publish side) | V19 verdict as a GitHub check run | Add `checks: write` and post a `V19 policy` check run on PR head SHAs so branch protection can require V19's verdict. |
| 4 | G-245 / G-247 | Audit log streaming (S3, Splunk/Datadog) | Add audit sinks with batched push, retries and hash-chain seal ids; reuse the webhook retry queue. |
| 5 | G-246 / G-248 | Audit streaming (Azure, GCS) | Same sink framework with Azure Event Hubs/Blob and GCS adapters. |
| 6 | G-252 | Audit stream health/pause | Per-sink health state, last-success time, pause/resume and alert on failure. |
| 7 | G-163 / G-242 | Enterprise-wide policy and audit | Let enterprise admins publish a policy pack enforced on all linked workspaces, plus a merged enterprise audit view. |
| 8 | G-178 | Push restrictions posture | Project `restrictions` (users/teams/apps allowed to push) into BranchProtectionSnapshot and flag unrestricted prod branches. |
| 9 | G-148 | Code coverage gate | Add a `coverage` check kind with min %/no-decrease rules fed through /api/v1/checks/results. |
| 10 | G-147 | License compliance gate | Wire lib/compliance/licenseAuditor.ts into the SBOM path as a blocking/advisory check. |
| 11 | G-117 | Allowed-actions policy posture | Read actions/permissions (allowed_actions, sha_pinning_required) per repo and flag 'all actions allowed'. |
| 12 | G-121 | Action SHA-pinning audit of customer workflows | Scan workflow files at deploy commit for non-SHA `uses:` refs; make it a check. |
| 13 | G-213 | Push protection posture | Read security_and_analysis.secret_scanning_push_protection and surface it in posture/gates. |
| 14 | G-263 | Workspace IP allow list | Extend CIDR allow lists from API keys to browser/desktop sessions per workspace. |
| 15 | G-268 | Data residency | Offer region-pinned deployments (EU/US) for database, storage and AI calls; record region in evidence. |
| 16 | G-174 | Strict up-to-date branch requirement | Project required_status_checks.strict into BranchProtectionSnapshot and posture strength. |
| 17 | G-024 | Live branch-protection change alerts | Subscribe to branch_protection_rule/repository_ruleset events; alert + audit when prod protection weakens. |
| 18 | G-063 | Native wait/soak timer | Add environment wait minutes after approval/prior ring before dispatch (ringGate soak). |
| 19 | G-079 | Deployment environment URL | Store environment_url per DeploymentExecution and show it in evidence. |
| 20 | G-349 | Manual webhook redelivery | POST /api/control/webhooks/[id]/deliveries/[deliveryId]/redeliver. |
| 21 | G-226 | SARIF ingest | Accept SARIF uploads on /api/v1/checks/results and derive severity counts. |
| 22 | G-222 | PR dependency review gate | Compare SBOM of PR head vs base and block new high/critical vulns before merge. |
| 23 | G-203 / G-217 | Dependabot + code-scanning alerts as default posture | Remove the env flag, add `vulnerability_alerts`/`security_events: read` to the App manifest, gate on open criticals. |
| 24 | G-261 | IdP group sync to approver groups | Map SCIM/IdP groups to ApproverGroup membership automatically. |
| 25 | G-166 | User-defined repo/environment properties | Typed custom properties that policies and rings can target. |
| 26 | G-154 / G-323 | Merge queue support in governed merge | Enqueue via merge-queue API instead of refusing; record queue outcome as evidence. |
| 27 | G-291 / G-290 | Automatic AI review on PRs | Post V19 risk/triage summary as a PR review comment for agent-authored PRs. |
| 28 | G-251 | API request audit events | Record each /api/v1 call (key, route, outcome) as an audit event. |
| 29 | G-160 | Layered branch policies | Evaluate all matching BranchEnvironmentPolicy rows and apply the strictest union. |
| 30 | G-264 / G-258 | IdP conditional access / IP signals | Honor IdP IP/device claims at sign-in and session refresh. |

## All rows marked MISSING

G-169, G-223, G-264, G-268, G-291

