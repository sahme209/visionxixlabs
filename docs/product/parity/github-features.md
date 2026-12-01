# GitHub feature inventory (deployment/governance + code-host replacement)

Compiled 2026-12-01 from public docs.github.com pages. Part A = deployment/governance; Part B = what is needed to replace GitHub as a code host.
Evidence note: pages marked in the Sources section as *fetched* had content read; all other URLs were observed as docs.github.com search results whose titles match the row (descriptions for those are kept generic). No row cites a URL not seen.

| ID | Part | Area | Feature | What it does | Doc URL |
|---|---|---|---|---|---|
| G-001 | A | Actions: triggers | Event `push` | Runs on commit/tag push (or repo created from template); branch/tag/path filters | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-002 | A | Actions: triggers | Event `pull_request` | Runs on pull request activity with activity types and branch/path filters | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-003 | A | Actions: triggers | Event `pull_request_target` | Runs on PR activity in the base repository's default-branch context | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-004 | A | Actions: triggers | Event `pull_request_review` | Runs when a PR review is submitted, edited or dismissed | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-005 | A | Actions: triggers | Event `pull_request_review_comment` | Runs when a PR diff review comment is modified | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-006 | A | Actions: triggers | Event `merge_group` | Runs when a PR is added to a merge queue (checks_requested) | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-007 | A | Actions: triggers | Event `workflow_dispatch` | Manual run via UI button, API or CLI with typed inputs | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-008 | A | Actions: triggers | Event `workflow_call` | Makes a workflow callable from another workflow (reusable) | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-009 | A | Actions: triggers | Event `workflow_run` | Runs when another named workflow's run occurs, filterable by branch | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-010 | A | Actions: triggers | Event `repository_dispatch` | Runs on a custom event sent by an external system through the API | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-011 | A | Actions: triggers | Event `schedule` | Runs on POSIX cron schedule against default-branch latest commit | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-012 | A | Actions: triggers | Event `deployment` | Runs when a deployment is created | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-013 | A | Actions: triggers | Event `deployment_status` | Runs when a deployment status is provided | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-014 | A | Actions: triggers | Event `check_run` | Runs on check run activity | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-015 | A | Actions: triggers | Event `check_suite` | Runs on check suite completion | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-016 | A | Actions: triggers | Event `status` | Runs when a commit status changes state | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-017 | A | Actions: triggers | Event `create / delete` | Runs when a branch or tag is created or deleted | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-018 | A | Actions: triggers | Event `release` | Runs on release activity (published, created, edited, deleted, etc.) | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-019 | A | Actions: triggers | Event `registry_package` | Runs on package published/updated activity | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-020 | A | Actions: triggers | Event `image_version` | Runs when a new version of a specified image becomes available | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-021 | A | Actions: triggers | Event `issues / issue_comment` | Runs on issue and issue/PR comment activity | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-022 | A | Actions: triggers | Event `label / milestone` | Runs on label or milestone create/modify | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-023 | A | Actions: triggers | Event `discussion / discussion_comment` | Runs on discussion or discussion comment activity | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-024 | A | Actions: triggers | Event `branch_protection_rule` | Runs when branch protection rules change | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-025 | A | Actions: triggers | Event `fork / watch / public` | Runs when repo is forked, starred, or made public | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-026 | A | Actions: triggers | Event `gollum / page_build` | Runs on wiki page edits or pushes to the Pages publishing branch | https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows |
| G-027 | A | Actions: workflow syntax | Workflow and run names (`name`, `run-name`) | Display names for workflow and per-run names with expressions | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-028 | A | Actions: workflow syntax | Event activity types and filters | `types`, `branches`, `tags`, `paths` (and -ignore) filters on triggers | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-029 | A | Actions: workflow syntax | Scheduled timezone | Cron schedules optionally with a timezone | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-030 | A | Actions: workflow syntax | GITHUB_TOKEN `permissions` | Workflow- and job-level least-privilege token scopes | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-031 | A | Actions: workflow syntax | Workflow/job/step `env` | Environment variables at workflow, job and step scope | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-032 | A | Actions: workflow syntax | `defaults.run` | Default shell and working directory for run steps | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-033 | A | Actions: workflow syntax | Concurrency groups | `concurrency` key limits concurrent runs/jobs by group key | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-034 | A | Actions: workflow syntax | Job dependencies (`needs`) | Jobs wait for listed jobs; builds DAG of jobs | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-035 | A | Actions: workflow syntax | Job/step conditionals (`if`) | Expression-based conditional execution of jobs and steps | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-036 | A | Actions: workflow syntax | Runner selection (`runs-on`) | Choose runner by label, group or larger-runner name | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-037 | A | Actions: workflow syntax | Job `environment` | Binds a job to a deployment environment name and URL | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-038 | A | Actions: workflow syntax | Job outputs | Pass values from a job to downstream jobs | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-039 | A | Actions: workflow syntax | Matrix strategy | `strategy.matrix` with include/exclude generates job variations | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-040 | A | Actions: workflow syntax | fail-fast / max-parallel | Cancel matrix on failure; cap parallel matrix jobs | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-041 | A | Actions: workflow syntax | continue-on-error | Allow workflow to continue when a job or step fails | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-042 | A | Actions: workflow syntax | timeout-minutes | Max job/step runtime before cancellation | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-043 | A | Actions: workflow syntax | Job containers | Run job inside a container with image, credentials, ports, volumes | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-044 | A | Actions: workflow syntax | Service containers | Sidecar services (e.g., databases) alongside a job | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-045 | A | Actions: workflow syntax | Reusable workflow call (`uses`/`with`/`secrets`) | Call reusable workflow passing inputs and secrets, incl. `secrets: inherit` | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-046 | A | Actions: workflow syntax | workflow_dispatch typed inputs | Required/type/description/default/options (choice) inputs for manual runs | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-047 | A | Actions: workflow syntax | `cache-mode` | Cache access level (read, write, write-only, none) per workflow/job | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-048 | A | Actions: workflow syntax | `snapshot` (custom runner image) | Job keyword that generates a custom runner image | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-049 | A | Actions: workflow syntax | Background/parallel steps | Step keys `background`, `wait`, `wait-all`, `cancel`, `parallel` | https://docs.github.com/actions/reference/workflow-syntax-for-github-actions |
| G-050 | A | Actions: reuse & config | Reusable workflows | Call whole workflows from other workflows; up to 10 nesting levels, 50 unique per run | https://docs.github.com/en/actions/reference/workflows-and-actions/reusing-workflow-configurations |
| G-051 | A | Actions: reuse & config | Workflow templates (org starter workflows) | Org-provided templates with `.properties.json` metadata | https://docs.github.com/en/actions/reference/workflows-and-actions/reusing-workflow-configurations |
| G-052 | A | Actions: reuse & config | Composite actions | Bundle multiple steps into a single reusable action | https://docs.github.com/en/actions/tutorials/create-actions/create-a-composite-action |
| G-053 | A | Actions: reuse & config | Action metadata syntax (action.yml) | Inputs, outputs and runs definition for JS, Docker and composite actions | https://docs.github.com/en/actions/reference/workflows-and-actions/metadata-syntax |
| G-054 | A | Actions: reuse & config | Contexts and expressions | `github`, `env`, `vars`, `secrets`, `matrix`, `needs` etc. contexts | https://docs.github.com/en/actions/reference/workflows-and-actions/contexts |
| G-055 | A | Actions: reuse & config | Actions secrets (repo/org/env) | Encrypted secrets at repository, organization and environment levels | https://docs.github.com/en/actions/reference/security/secrets |
| G-056 | A | Actions: reuse & config | Configuration variables | Non-secret `vars` at org/repo/environment level | https://docs.github.com/en/actions/learn-github-actions/variables |
| G-057 | A | Actions: reuse & config | Secrets REST API | Manage Actions secrets programmatically | https://docs.github.com/en/rest/actions/secrets |
| G-058 | A | Actions: reuse & config | Secure use reference | Security hardening guidance for Actions (pinning, untrusted input, tokens) | https://docs.github.com/en/actions/reference/security/secure-use |
| G-059 | A | Actions: reuse & config | Approve fork workflow runs | Maintainers approve workflow runs from fork contributors | https://docs.github.com/en/actions/how-tos/manage-workflow-runs/approve-runs-from-forks |
| G-060 | A | Actions: reuse & config | Manage caches (UI/API/CLI) | List and delete Actions caches | https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manage-caches |
| G-061 | A | Deployments: environments | Required reviewers | Up to 6 users/teams; one approval releases the job | https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments |
| G-062 | A | Deployments: environments | Prevent self-review | Deployment initiator cannot approve their own deployment | https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments |
| G-063 | A | Deployments: environments | Wait timer | Delay job 1-43,200 minutes before it proceeds | https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments |
| G-064 | A | Deployments: environments | Deployment branch/tag policy: none | Any branch or tag may deploy | https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments |
| G-065 | A | Deployments: environments | Deployment branch/tag policy: protected branches | Only protected branches may deploy | https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments |
| G-066 | A | Deployments: environments | Deployment branch/tag policy: selected patterns | Only matching branch/tag name patterns may deploy | https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments |
| G-067 | A | Deployments: environments | Allow administrators to bypass | Admin bypass of protection rules, disableable per environment | https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments |
| G-068 | A | Deployments: environments | Custom deployment protection rules | GitHub App-based third-party gates (public preview); max 6 rules per env | https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments |
| G-069 | A | Deployments: environments | Environment secrets | Secrets only released to jobs referencing the env, after approval | https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments |
| G-070 | A | Deployments: environments | Environment variables | Env-scoped `vars` available only to jobs referencing the environment | https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments |
| G-071 | A | Deployments: API | Environments REST API | Create/update environments and their settings via API | https://docs.github.com/en/rest/deployments/environments |
| G-072 | A | Deployments: API | Protection rules REST API | Manage custom deployment protection rules via API | https://docs.github.com/en/rest/deployments/protection-rules |
| G-073 | A | Deployments: API | Create custom protection rule app | Build a GitHub App that approves/rejects deployments | https://docs.github.com/actions/managing-workflow-runs-and-deployments/managing-deployments/creating-custom-deployment-protection-rules |
| G-074 | A | Deployments: API | Control deployments in workflows | Deploying with Actions using environments, concurrency and gating | https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments |
| G-075 | A | Deployments: API | Deployments API: create | POST deployment with ref, task, auto_merge, required_contexts, payload, environment | https://docs.github.com/en/rest/deployments/deployments |
| G-076 | A | Deployments: API | Deployments API: transient/production flags | `transient_environment` and `production_environment` markers | https://docs.github.com/en/rest/deployments/deployments |
| G-077 | A | Deployments: API | Deployments API: list/get/delete | Filter deployments by sha/ref/task/environment; delete | https://docs.github.com/en/rest/deployments/deployments |
| G-078 | A | Deployments: API | Deployment statuses: states | error, failure, inactive, in_progress, queued, pending, success | https://docs.github.com/en/rest/deployments/statuses |
| G-079 | A | Deployments: API | Deployment statuses: log_url/environment_url | Link deploy output and live environment URL | https://docs.github.com/en/rest/deployments/statuses |
| G-080 | A | Deployments: API | Deployment statuses: auto_inactive | Auto-mark prior successful deployments in same env inactive | https://docs.github.com/en/rest/deployments/statuses |
| G-081 | A | Deployments: API | Delivering deployments guide | Reference flow for integrating external deployers with the API | https://docs.github.com/en/rest/guides/delivering-deployments |
| G-082 | A | Actions: OIDC | Token claims | aud/iss/sub plus actor, repository, environment, run_id claims | https://docs.github.com/en/enterprise-cloud@latest/actions/reference/security/oidc |
| G-083 | A | Actions: OIDC | Custom subject claim templates | Org/repo templates choose claims composing `sub` | https://docs.github.com/en/enterprise-cloud@latest/actions/reference/security/oidc |
| G-084 | A | Actions: OIDC | Custom audience | Workflows set custom `aud` | https://docs.github.com/en/enterprise-cloud@latest/actions/reference/security/oidc |
| G-085 | A | Actions: OIDC | Enterprise unique issuer | Issuer URL including enterprise slug | https://docs.github.com/en/enterprise-cloud@latest/actions/reference/security/oidc |
| G-086 | A | Actions: OIDC | Repository custom property claims | `repo_property_*` claims for attribute-based access | https://docs.github.com/en/enterprise-cloud@latest/actions/reference/security/oidc |
| G-087 | A | Actions: OIDC | Immutable subject claims | `sub` format with owner/repo IDs | https://docs.github.com/en/enterprise-cloud@latest/actions/reference/security/oidc |
| G-088 | A | Actions: OIDC | Reusable workflow claims | `job_workflow_ref`/`job_workflow_sha` to restrict callers | https://docs.github.com/en/enterprise-cloud@latest/actions/reference/security/oidc |
| G-089 | A | Actions: OIDC | OIDC with AWS | Keyless role assumption into AWS | https://docs.github.com/actions/deployment/security-hardening-your-deployments/configuring-openid-connect-in-amazon-web-services |
| G-090 | A | Actions: OIDC | OIDC with Azure | Federated credentials into Azure | https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-azure |
| G-091 | A | Actions: OIDC | OIDC with Google Cloud | Workload identity federation into GCP | https://docs.github.com/actions/deployment/security-hardening-your-deployments/configuring-openid-connect-in-google-cloud-platform |
| G-092 | A | Actions: OIDC | OIDC with reusable workflows | Use OIDC trust based on centrally managed reusable workflows | https://docs.github.com/actions/deployment/security-hardening-your-deployments/using-openid-connect-with-reusable-workflows |
| G-093 | A | Actions: runners | Larger runners | GitHub-hosted runners with more CPU/RAM, autoscaling | https://docs.github.com/en/actions/concepts/runners/larger-runners |
| G-094 | A | Actions: runners | Static IP for larger runners | Assigned static IP ranges for allowlisting | https://docs.github.com/en/actions/concepts/runners/larger-runners |
| G-095 | A | Actions: runners | GPU runners | GPU-powered hosted runners | https://docs.github.com/en/actions/concepts/runners/larger-runners |
| G-096 | A | Actions: runners | Azure private networking | Connect hosted runners to Azure private networks | https://docs.github.com/en/actions/concepts/runners/larger-runners |
| G-097 | A | Actions: runners | Custom runner images | Preinstalled dependencies to cut setup time | https://docs.github.com/en/actions/concepts/runners/larger-runners |
| G-098 | A | Actions: runners | Runner groups | Restrict which orgs/repos can use specific runners | https://docs.github.com/en/actions/concepts/runners/runner-groups |
| G-099 | A | Actions: runners | Self-hosted runners | Run jobs on your own machines | https://docs.github.com/en/actions/how-tos/manage-runners/self-hosted-runners/use-in-a-workflow |
| G-100 | A | Actions: runners | Actions Runner Controller (ARC) | Kubernetes operator with autoscaling runner scale sets | https://docs.github.com/en/actions/concepts/runners/actions-runner-controller |
| G-101 | A | Actions: runners | ARC ephemeral JIT runners | Short-lived container runners registered with JIT tokens | https://docs.github.com/en/actions/concepts/runners/actions-runner-controller |
| G-102 | A | Actions: runners | ARC container modes | Kubernetes mode and Docker-in-Docker mode | https://docs.github.com/en/actions/concepts/runners/actions-runner-controller |
| G-103 | A | Actions: runners | ARC runner scale set deployment | Helm-based deployment of runner scale sets | https://docs.github.com/en/actions/how-tos/manage-runners/use-actions-runner-controller/deploy-runner-scale-sets |
| G-104 | A | Actions: supply chain | Dependency cache action | Save/restore caches by key and restore-keys | https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching |
| G-105 | A | Actions: supply chain | Cache branch scoping | Caches isolated per branch; default-branch fallback | https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching |
| G-106 | A | Actions: supply chain | Cache size/eviction | 10 GB default per repo, 7-day unused eviction, adjustable | https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching |
| G-107 | A | Actions: supply chain | setup-* built-in caching | Language setup actions cache package dependencies | https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching |
| G-108 | A | Actions: supply chain | Workflow artifacts | Upload/download files to share between jobs | https://docs.github.com/en/actions/concepts/workflows-and-actions/workflow-artifacts |
| G-109 | A | Actions: supply chain | Artifact attestations: build provenance | Signed claims tying artifact to workflow, repo, SHA, event | https://docs.github.com/en/actions/concepts/security/artifact-attestations |
| G-110 | A | Actions: supply chain | Artifact attestations: SBOM | Attach SBOM attestation to builds | https://docs.github.com/en/actions/concepts/security/artifact-attestations |
| G-111 | A | Actions: supply chain | Sigstore signing | Public-good or GitHub private Sigstore instance for signing | https://docs.github.com/en/actions/concepts/security/artifact-attestations |
| G-112 | A | Actions: supply chain | gh attestation verify | Verify attestations with the GitHub CLI | https://docs.github.com/en/actions/concepts/security/artifact-attestations |
| G-113 | A | Actions: supply chain | SLSA Build Level 3 | Reusable workflows + attestations achieve SLSA v1 L3 | https://docs.github.com/actions/security-guides/using-artifact-attestations-and-reusable-workflows-to-achieve-slsa-v1-build-level-3 |
| G-114 | A | Actions: supply chain | Linked artifacts page | Upload storage and deployment records for artifacts | https://docs.github.com/en/code-security/how-tos/secure-your-supply-chain/establish-provenance-and-integrity/upload-linked-artifacts |
| G-115 | A | Actions: supply chain | Immutable releases | Prevent changes to published release tags and assets | https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases |
| G-116 | A | Actions: supply chain | Immutable releases/tags for actions | Publish actions with immutable releases | https://docs.github.com/en/actions/how-tos/create-and-publish-actions/using-immutable-releases-and-tags-to-manage-your-actions-releases |
| G-117 | A | Actions: policy | Allowed actions policy | Disable, allow all, or allow owner + selected actions/reusable workflows | https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository |
| G-118 | A | Actions: policy | Allow GitHub-created actions | Toggle actions from `actions` and `github` orgs | https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository |
| G-119 | A | Actions: policy | Allow verified Marketplace creators | Toggle verified-creator actions | https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository |
| G-120 | A | Actions: policy | Allow/block patterns | Owner/repo@ref patterns with wildcards and `!` blocks (≤1,000) | https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository |
| G-121 | A | Actions: policy | Require full-length SHA pinning | Force actions to be pinned to commit SHAs | https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository |
| G-122 | A | Actions: policy | Fork PR approval levels | Require approval for new/first-time/all external contributors | https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository |
| G-123 | A | Actions: policy | Private repo fork controls | Run fork PRs, send write tokens/secrets, require approval | https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository |
| G-124 | A | Actions: policy | Default GITHUB_TOKEN permissions | Permissive vs restricted default token scopes | https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository |
| G-125 | A | Actions: policy | Allow Actions to create/approve PRs | Toggle workflow PR creation/approval | https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository |
| G-126 | A | Actions: policy | Artifact & log retention | 1-90 days public, 1-400 days private | https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository |
| G-127 | A | Actions: policy | Cache retention/size settings | Repo-level cache retention and size limit | https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository |
| G-128 | A | Actions: policy | Access from other repositories | Share private repo actions/workflows within owner | https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository |
| G-129 | A | Actions: enterprise policy | Enterprise: enable Actions per org | Enable for all, selected, or no orgs | https://docs.github.com/en/enterprise-cloud@latest/admin/enforcing-policies/enforcing-policies-for-your-enterprise/enforcing-policies-for-github-actions-in-your-enterprise |
| G-130 | A | Actions: enterprise policy | Enterprise: disable repo-level self-hosted runners | Block for all orgs or EMU repos | https://docs.github.com/en/enterprise-cloud@latest/admin/enforcing-policies/enforcing-policies-for-your-enterprise/enforcing-policies-for-github-actions-in-your-enterprise |
| G-131 | A | Actions: enterprise policy | Enterprise: disable standard hosted runners | Force use of runner groups | https://docs.github.com/en/enterprise-cloud@latest/admin/enforcing-policies/enforcing-policies-for-your-enterprise/enforcing-policies-for-github-actions-in-your-enterprise |
| G-132 | A | Actions: enterprise policy | Enterprise: custom image policy/retention | Enable custom images and set version retention | https://docs.github.com/en/enterprise-cloud@latest/admin/enforcing-policies/enforcing-policies-for-your-enterprise/enforcing-policies-for-github-actions-in-your-enterprise |
| G-133 | A | Actions: enterprise policy | Enterprise: fork PR workflow policies | Enterprise-wide fork approval and token/secret controls | https://docs.github.com/en/enterprise-cloud@latest/admin/enforcing-policies/enforcing-policies-for-your-enterprise/enforcing-policies-for-github-actions-in-your-enterprise |
| G-134 | A | Actions: policy | Actions permissions REST API | Manage allowed actions and permissions via API | https://docs.github.com/en/rest/actions/permissions |
| G-135 | A | Rulesets: rules | Restrict creations | Only bypass actors may create matching refs | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-136 | A | Rulesets: rules | Restrict updates | Only bypass actors may push to matching refs | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-137 | A | Rulesets: rules | Restrict deletions | Only bypass actors may delete matching refs | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-138 | A | Rulesets: rules | Require linear history | Block merge commits | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-139 | A | Rulesets: rules | Require deployments to succeed before merging | Require successful deploys to chosen environments | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-140 | A | Rulesets: rules | Require signed commits | Only signed, verified commits accepted | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-141 | A | Rulesets: rules | Require a pull request before merging | Force PR flow with approval/review options | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-142 | A | Rulesets: rules | Require status checks to pass | Specified checks must pass before merge/push | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-143 | A | Rulesets: rules | Block force pushes | Prevent force pushes | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-144 | A | Rulesets: rules | Require secret scanning alerts resolved | Block merges with open secret alerts (preview) | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-145 | A | Rulesets: rules | Require code scanning results | Block merges on alerts at severity or missing analysis | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-146 | A | Rulesets: rules | Require code quality results | Block on GitHub Code Quality findings | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-147 | A | Rulesets: rules | Require license compliance results | Block PRs adding dependencies with disallowed licenses | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-148 | A | Rulesets: rules | Restrict code coverage | Block merges below coverage threshold (preview) | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-149 | A | Rulesets: rules | Push rule: restrict file paths | Block pushes changing specified paths | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-150 | A | Rulesets: rules | Push rule: restrict file path length | Block overly long file paths | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-151 | A | Rulesets: rules | Push rule: restrict file extensions | Block files with given extensions | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-152 | A | Rulesets: rules | Push rule: restrict file size | Block files over size limit | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-153 | A | Rulesets: rules | Require workflows to pass before merging | Org/enterprise-required workflows from a source repo gate merges | https://docs.github.com/en/enterprise-cloud@latest/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-154 | A | Rulesets: rules | Require merge queue (ruleset) | Ruleset rule forcing merges through a merge queue | https://docs.github.com/en/enterprise-cloud@latest/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-155 | A | Rulesets: rules | Metadata: commit message pattern | Commit messages must match literal/regex pattern | https://docs.github.com/en/enterprise-cloud@latest/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-156 | A | Rulesets: rules | Metadata: author/committer email pattern | Emails must match pattern (e.g., domain) | https://docs.github.com/en/enterprise-cloud@latest/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-157 | A | Rulesets: rules | Metadata: branch/tag name pattern | Enforce naming format of new refs | https://docs.github.com/en/enterprise-cloud@latest/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets |
| G-158 | A | Rulesets: model | Ruleset enforcement status | Active or Disabled enforcement | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets |
| G-159 | A | Rulesets: model | Bypass permissions | Roles, teams or GitHub Apps allowed to bypass | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets |
| G-160 | A | Rulesets: model | Rule layering | Overlapping rules aggregate; most restrictive wins | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets |
| G-161 | A | Rulesets: model | Organization-wide rulesets | Apply across many repos on Team/Enterprise | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets |
| G-162 | A | Rulesets: model | Push rulesets | Path/extension/size push restrictions across fork network | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets |
| G-163 | A | Rulesets: model | Enterprise code governance rulesets | Enterprise-level rulesets | https://docs.github.com/en/enterprise-cloud@latest/admin/enforcing-policies/enforcing-policies-for-your-enterprise/enforcing-policies-for-code-governance |
| G-164 | A | Rulesets: model | Rules REST API | Manage and query rulesets via API | https://docs.github.com/en/rest/repos/rules |
| G-165 | A | Rulesets: model | Troubleshooting rules / Evaluate mode | Diagnose rules; evaluate mode before activation | https://docs.github.com/en/enterprise-cloud@latest/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/troubleshooting-rules |
| G-166 | A | Rulesets: model | Custom properties | Typed repo metadata (string/select/bool) used to target rulesets | https://docs.github.com/en/organizations/managing-organization-settings/managing-custom-properties-for-repositories-in-your-organization |
| G-167 | A | Rulesets: model | Custom properties: required/default values | Require values and inherit defaults | https://docs.github.com/en/organizations/managing-organization-settings/managing-custom-properties-for-repositories-in-your-organization |
| G-168 | A | Rulesets: model | Custom properties: external sync | External catalog as source of truth (preview) | https://docs.github.com/en/enterprise-cloud@latest/organizations/managing-organization-settings/sync-external-custom-properties |
| G-169 | A | Rulesets: model | Enterprise custom properties | Enterprise-level repository properties | https://docs.github.com/en/enterprise-cloud@latest/admin/managing-accounts-and-repositories/managing-repositories-in-your-enterprise/managing-custom-properties-for-repositories-in-your-enterprise |
| G-170 | A | Branch protection | Require PR reviews (count) | Set number of approvals required | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches |
| G-171 | A | Branch protection | Dismiss stale approvals | New commits dismiss approvals | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches |
| G-172 | A | Branch protection | Require code owner review | Code owners must approve owned files | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches |
| G-173 | A | Branch protection | Require approval of most recent push | Someone other than last pusher must approve | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches |
| G-174 | A | Branch protection | Require branches up to date (strict) | Branch must be current with base | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches |
| G-175 | A | Branch protection | Require conversation resolution | All comments resolved before merge | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches |
| G-176 | A | Branch protection | Lock branch | Read-only branch | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches |
| G-177 | A | Branch protection | Do not allow bypassing | Apply rules to admins too | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches |
| G-178 | A | Branch protection | Restrict who can push | Limit pushes to users/teams/apps | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches |
| G-179 | A | Branch protection | Allow force pushes (scoped) | Permit force pushes for everyone or specific actors | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches |
| G-180 | A | Branch protection | Allow deletions | Permit branch deletion | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches |
| G-181 | A | Branch protection | Branch protection REST API | Manage protection via API | https://docs.github.com/en/rest/branches/branch-protection |
| G-182 | A | CODEOWNERS | CODEOWNERS file locations | `.github/`, root or `docs/` | https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners |
| G-183 | A | CODEOWNERS | CODEOWNERS syntax | gitignore-style patterns mapping to users/teams/emails | https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners |
| G-184 | A | CODEOWNERS | Automatic review requests | Owners auto-requested on PRs touching their files | https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners |
| G-185 | A | CODEOWNERS | CODEOWNERS error display | Invalid lines highlighted and exposed via API | https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners |
| G-186 | A | Merge queue | Merge queue: merge method | merge/rebase/squash for queued PRs | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue |
| G-187 | A | Merge queue | Merge queue: build concurrency | 1-100 concurrent merge_group dispatches | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue |
| G-188 | A | Merge queue | Merge queue: group size min/max | Batch sizes 1-100 | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue |
| G-189 | A | Merge queue | Merge queue: wait time | Wait to fill minimum group | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue |
| G-190 | A | Merge queue | Merge queue: status check timeout | Assume failure after timeout | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue |
| G-191 | A | Merge queue | Merge queue: only merge non-failing | Require every PR pass vs. last-in-group | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue |
| G-192 | A | Packages | Container registry (ghcr.io) | OCI/Docker image hosting with granular permissions | https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry |
| G-193 | A | Packages | npm registry | Host npm packages | https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-npm-registry |
| G-194 | A | Packages | RubyGems registry | Host Ruby gems | https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-rubygems-registry |
| G-195 | A | Packages | NuGet registry | Host .NET packages | https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-nuget-registry |
| G-196 | A | Packages | Docker registry (legacy) | Legacy docker.pkg.github.com registry | https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-docker-registry |
| G-197 | A | Packages | Package permissions | Granular/repo-scoped package access | https://docs.github.com/en/packages/learn-github-packages/about-permissions-for-github-packages |
| G-198 | A | Packages | Packages REST API | List/delete/restore package versions | https://docs.github.com/en/rest/packages/packages |
| G-199 | A | Packages | Supported registries overview | Index of supported Packages registries | https://docs.github.com/en/packages/working-with-a-github-packages-registry |
| G-200 | A | Advanced Security | Dependency graph | Packages a repo depends on and dependents | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-201 | A | Advanced Security | SBOM export | Export dependency graph as SPDX SBOM | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-202 | A | Advanced Security | GitHub Advisory Database | Curated searchable vulnerability database | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-203 | A | Advanced Security | Dependabot alerts | Flag vulnerable dependencies | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-204 | A | Advanced Security | Dependabot security updates | Auto PRs fixing vulnerable dependencies | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-205 | A | Advanced Security | Dependabot malware alerts | Flag malicious dependencies | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-206 | A | Advanced Security | Dependabot version updates | PRs keeping dependencies current | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-207 | A | Advanced Security | Repository security advisories | Privately fix and publish vulnerabilities | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-208 | A | Advanced Security | Security policy / private reporting | Confidential vulnerability reporting channel | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-209 | A | Advanced Security | Secret scanning partner alerts | Notify providers of leaked secrets in public repos | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-210 | A | Advanced Security | Push protection for users | Personal default block of secrets to public repos | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-211 | A | Advanced Security | Secret scanning alerts (Secret Protection) | Detect hardcoded credentials in repos | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-212 | A | Advanced Security | AI-detected secrets | AI detection of unstructured secrets like passwords | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-213 | A | Advanced Security | Push protection (repo/org) | Block pushes containing secrets | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-214 | A | Advanced Security | Delegated bypass for push protection | Control/review who may bypass | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-215 | A | Advanced Security | Custom secret patterns | Define org-specific secret regexes | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-216 | A | Advanced Security | Security overview | Org-wide risk, coverage and trend dashboards | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-217 | A | Advanced Security | Code scanning | Find vulnerabilities in new/changed code before merge | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-218 | A | Advanced Security | CodeQL CLI | Run CodeQL locally or in other CI | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-219 | A | Advanced Security | Copilot Autofix | AI-generated fixes for code scanning alerts | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-220 | A | Advanced Security | AI Scan | AI engine in PR review for non-CodeQL languages | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-221 | A | Advanced Security | Dependabot auto-triage rules | Ignore/snooze/trigger updates by rule | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-222 | A | Advanced Security | Dependency review | Flag vulnerable dependency changes before merge | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-223 | A | Advanced Security | Security campaigns | Coordinated remediation of alerts at scale | https://docs.github.com/en/code-security/getting-started/github-security-features |
| G-224 | A | Advanced Security | Code scanning default setup | Zero-workflow CodeQL configuration | https://docs.github.com/en/code-security/concepts/code-scanning/setup-types |
| G-225 | A | Advanced Security | Code scanning advanced setup | Custom Actions workflow for CodeQL | https://docs.github.com/en/code-security/concepts/code-scanning/setup-types |
| G-226 | A | Advanced Security | Third-party SARIF upload | Upload SARIF 2.1.0 results from any tool/CI | https://docs.github.com/en/code-security/concepts/code-scanning/setup-types |
| G-227 | A | Advanced Security | CodeQL compiled-language builds | Build modes for compiled languages | https://docs.github.com/en/code-security/code-scanning/creating-an-advanced-setup-for-code-scanning/codeql-code-scanning-for-compiled-languages |
| G-228 | A | Advanced Security | Secret scanning REST API | List/update alerts, locations, validity, scan history | https://docs.github.com/en/rest/secret-scanning/secret-scanning |
| G-229 | A | Advanced Security | Secret validity checks | Active/inactive/unknown validity filter and override | https://docs.github.com/en/rest/secret-scanning/secret-scanning |
| G-230 | A | Advanced Security | Push protection bypass via API | Create bypass for a push-protected secret | https://docs.github.com/en/rest/secret-scanning/secret-scanning |
| G-231 | A | Advanced Security | Delegated alert dismissal | Require review to dismiss alerts | https://docs.github.com/en/code-security/concepts/security-at-scale/delegated-alert-dismissal |
| G-232 | A | Advanced Security | Security configurations | Reusable enablement bundles for org/enterprise repos | https://docs.github.com/enterprise-cloud@latest/admin/managing-code-security/securing-your-enterprise/about-security-configurations |
| G-233 | A | Advanced Security | Security configuration enforcement | Enforce configs so repos cannot change them | https://docs.github.com/en/enterprise-cloud@latest/code-security/reference/security-at-scale/configuration-enforcement |
| G-234 | A | Advanced Security | Dependabot config: ecosystems/directories/schedule | Core dependabot.yml update definitions | https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference |
| G-235 | A | Advanced Security | Dependabot config: groups | Group updates into fewer PRs | https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference |
| G-236 | A | Advanced Security | Dependabot config: cooldown | Delay new version updates (default 3 days) | https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference |
| G-237 | A | Advanced Security | Dependabot config: allow/ignore | Include/exclude dependencies/versions | https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference |
| G-238 | A | Advanced Security | Dependabot config: private registries | Top-level registries for private feeds | https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference |
| G-239 | A | Advanced Security | Dependency submission API | Submit build-time dependencies to the graph | https://docs.github.com/en/code-security/supply-chain-security/understanding-your-software-supply-chain/using-the-dependency-submission-api |
| G-240 | A | Advanced Security | SBOM REST API | Fetch SBOM via API | https://docs.github.com/en/rest/dependency-graph/sboms |
| G-241 | A | Advanced Security | Enforcing dependency review org-wide | Use rulesets to require dependency review | https://docs.github.com/en/code-security/supply-chain-security/understanding-your-software-supply-chain/enforcing-dependency-review-across-an-organization |
| G-242 | A | Audit log | Enterprise audit log | Search enterprise-wide audit events | https://docs.github.com/en/enterprise-cloud@latest/admin/monitoring-activity-in-your-enterprise/reviewing-audit-logs-for-your-enterprise/accessing-the-audit-log-for-your-enterprise |
| G-243 | A | Audit log | Organization audit log | Review org audit events | https://docs.github.com/en/enterprise-cloud@latest/organizations/keeping-your-organization-secure/managing-security-settings-for-your-organization/reviewing-the-audit-log-for-your-organization |
| G-244 | A | Audit log | Audit log REST API | Query enterprise audit log via API | https://docs.github.com/en/enterprise-cloud@latest/rest/enterprise-admin/audit-log |
| G-245 | A | Audit log | Stream to Amazon S3 | Keys or OIDC auth | https://docs.github.com/en/enterprise-cloud@latest/admin/monitoring-activity-in-your-enterprise/reviewing-audit-logs-for-your-enterprise/streaming-the-audit-log-for-your-enterprise |
| G-246 | A | Audit log | Stream to Azure Blob / Event Hubs | SAS URL / connection string | https://docs.github.com/en/enterprise-cloud@latest/admin/monitoring-activity-in-your-enterprise/reviewing-audit-logs-for-your-enterprise/streaming-the-audit-log-for-your-enterprise |
| G-247 | A | Audit log | Stream to Datadog / Splunk | Client token / HEC | https://docs.github.com/en/enterprise-cloud@latest/admin/monitoring-activity-in-your-enterprise/reviewing-audit-logs-for-your-enterprise/streaming-the-audit-log-for-your-enterprise |
| G-248 | A | Audit log | Stream to Google Cloud Storage | Service account key | https://docs.github.com/en/enterprise-cloud@latest/admin/monitoring-activity-in-your-enterprise/reviewing-audit-logs-for-your-enterprise/streaming-the-audit-log-for-your-enterprise |
| G-249 | A | Audit log | Stream to Microsoft Purview | Copilot agent session events (preview) | https://docs.github.com/en/enterprise-cloud@latest/admin/monitoring-activity-in-your-enterprise/reviewing-audit-logs-for-your-enterprise/streaming-the-audit-log-for-your-enterprise |
| G-250 | A | Audit log | Stream Git events | Git events included in stream | https://docs.github.com/en/enterprise-cloud@latest/admin/monitoring-activity-in-your-enterprise/reviewing-audit-logs-for-your-enterprise/streaming-the-audit-log-for-your-enterprise |
| G-251 | A | Audit log | Stream API request events | Optional security-relevant API events | https://docs.github.com/en/enterprise-cloud@latest/admin/monitoring-activity-in-your-enterprise/reviewing-audit-logs-for-your-enterprise/streaming-the-audit-log-for-your-enterprise |
| G-252 | A | Audit log | Stream health checks / pause | 24h health checks; pause retains 7 days | https://docs.github.com/en/enterprise-cloud@latest/admin/monitoring-activity-in-your-enterprise/reviewing-audit-logs-for-your-enterprise/streaming-the-audit-log-for-your-enterprise |
| G-253 | A | Audit log | Copilot audit logs | Review Copilot activity in audit log | https://docs.github.com/en/copilot/how-tos/administer-copilot/manage-for-enterprise/review-audit-logs |
| G-254 | A | Identity & access | Enterprise Managed Users | IdP-provisioned, enterprise-owned accounts | https://docs.github.com/en/enterprise-cloud@latest/admin/concepts/identity-and-access-management/enterprise-managed-users |
| G-255 | A | Identity & access | EMU SAML or OIDC auth | Partner IdPs via SAML or OIDC | https://docs.github.com/en/enterprise-cloud@latest/admin/concepts/identity-and-access-management/enterprise-managed-users |
| G-256 | A | Identity & access | SCIM provisioning | SCIM 2.0 user lifecycle | https://docs.github.com/en/enterprise-cloud@latest/admin/concepts/identity-and-access-management/enterprise-managed-users |
| G-257 | A | Identity & access | EMU collaboration restrictions | No public content or outside collaboration | https://docs.github.com/en/enterprise-cloud@latest/admin/concepts/identity-and-access-management/enterprise-managed-users |
| G-258 | A | Identity & access | IdP Conditional Access Policy | CAP enforcement with OIDC (Entra ID) | https://docs.github.com/en/enterprise-cloud@latest/admin/managing-iam/configuring-authentication-for-enterprise-managed-users/about-support-for-your-idps-conditional-access-policy |
| G-259 | A | Identity & access | Enterprise SAML SSO | SAML SSO for enterprise accounts | https://docs.github.com/en/enterprise-cloud@latest/admin/managing-iam/using-saml-for-enterprise-iam/configuring-saml-single-sign-on-for-your-enterprise |
| G-260 | A | Identity & access | Organization SAML SSO enforcement | Enforce SAML SSO per org | https://docs.github.com/en/enterprise-cloud@latest/organizations/managing-saml-single-sign-on-for-your-organization/enforcing-saml-single-sign-on-for-your-organization |
| G-261 | A | Identity & access | Team synchronization | Sync teams with IdP groups | https://docs.github.com/en/enterprise-cloud@latest/organizations/managing-saml-single-sign-on-for-your-organization/managing-team-synchronization-for-your-organization |
| G-262 | A | Identity & access | SCIM deprovisioning/reinstatement | Suspend and reinstate users via SCIM | https://docs.github.com/en/enterprise-cloud@latest/admin/managing-iam/provisioning-user-accounts-with-scim/deprovisioning-and-reinstating-users |
| G-263 | A | Identity & access | IP allow list (enterprise/org) | Inherited allow lists restricting access | https://docs.github.com/en/enterprise-cloud@latest/admin/configuring-settings/hardening-security-for-your-enterprise/restricting-network-traffic-to-your-enterprise-with-an-ip-allow-list |
| G-264 | A | Identity & access | IdP IP allow list | Use IdP CAP list instead of GitHub list | https://docs.github.com/en/enterprise-cloud@latest/admin/configuring-settings/hardening-security-for-your-enterprise/restricting-network-traffic-to-your-enterprise-with-an-ip-allow-list |
| G-265 | A | Identity & access | Allow list for installed GitHub Apps | Auto-add app IPs | https://docs.github.com/en/enterprise-cloud@latest/admin/configuring-settings/hardening-security-for-your-enterprise/restricting-network-traffic-to-your-enterprise-with-an-ip-allow-list |
| G-266 | A | Identity & access | Allow list user-namespace enforcement | Extend to user-owned repos | https://docs.github.com/en/enterprise-cloud@latest/admin/configuring-settings/hardening-security-for-your-enterprise/restricting-network-traffic-to-your-enterprise-with-an-ip-allow-list |
| G-267 | A | Identity & access | Enterprise security setting policies | Enforce 2FA and other security settings | https://docs.github.com/en/free-pro-team@latest/github/setting-up-and-managing-your-enterprise/enforcing-security-settings-in-your-enterprise-account |
| G-268 | A | Identity & access | Data residency (GHE.com) | Enterprise Cloud with regional data residency | https://docs.github.com/en/enterprise-cloud@latest/admin/data-residency/getting-started-with-data-residency-for-github-enterprise-cloud |
| G-269 | A | Roles & tokens | Base repository roles | Read/Triage/Write/Maintain/Admin | https://docs.github.com/en/organizations/managing-user-access-to-your-organizations-repositories/managing-repository-roles/repository-roles-for-an-organization |
| G-270 | A | Roles & tokens | Custom repository roles | Base role plus fine-grained permissions | https://docs.github.com/en/enterprise-cloud@latest/organizations/managing-user-access-to-your-organizations-repositories/managing-repository-roles/about-custom-repository-roles |
| G-271 | A | Roles & tokens | Custom organization roles | Fine-grained org-level permission bundles | https://docs.github.com/en/enterprise-cloud@latest/organizations/managing-peoples-access-to-your-organization-with-roles/managing-custom-organization-roles |
| G-272 | A | Roles & tokens | Custom roles REST API | Manage custom repository roles via API | https://docs.github.com/en/rest/orgs/custom-roles |
| G-273 | A | Roles & tokens | Organization roles REST API | Assign org roles via API | https://docs.github.com/en/enterprise-cloud@latest/rest/orgs/organization-roles |
| G-274 | A | Roles & tokens | Enterprise roles | Owner, member, billing manager etc. | https://docs.github.com/en/enterprise-cloud@latest/admin/concepts/enterprise-fundamentals/roles-in-an-enterprise |
| G-275 | A | Roles & tokens | Fine-grained personal access tokens | Repo/permission-scoped tokens with org approval | https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens |
| G-276 | A | Copilot governance | Copilot cloud agent repo opt-out | Admins opt repos out of the agent | https://docs.github.com/en/copilot/concepts/agents/coding-agent/access-management |
| G-277 | A | Copilot governance | Copilot org/enterprise agent policies | Policy settings controlling agent access | https://docs.github.com/en/copilot/concepts/agents/coding-agent/access-management |
| G-278 | A | Copilot governance | Copilot agent automations control | Org controls whether automations run | https://docs.github.com/en/copilot/concepts/agents/coding-agent/access-management |
| G-279 | A | Copilot governance | Agent firewall default allowlist | Recommended allowlist on by default | https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/customize-the-agent-firewall |
| G-280 | A | Copilot governance | Agent firewall custom allowlist | Org/repo domain or URL allow rules | https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/customize-the-agent-firewall |
| G-281 | A | Copilot governance | Agent firewall org lock | Enabled/Disabled/Let repositories decide | https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/customize-the-agent-firewall |
| G-282 | A | Copilot governance | Copilot seat assignment | Grant access and determine billing | https://docs.github.com/en/copilot/concepts/enterprise/governance-controls |
| G-283 | A | Copilot governance | Copilot network settings | Block personal plans; endpoint control | https://docs.github.com/en/copilot/concepts/enterprise/governance-controls |
| G-284 | A | Copilot governance | Copilot model settings | Control allowed LLM models | https://docs.github.com/en/copilot/concepts/enterprise/governance-controls |
| G-285 | A | Copilot governance | Enterprise managed settings for agents | Control plugins, MCP servers, tool approvals | https://docs.github.com/en/copilot/concepts/enterprise/governance-controls |
| G-286 | A | Copilot governance | Copilot budgets/cost centers | Usage budget and overage policies | https://docs.github.com/en/copilot/concepts/enterprise/governance-controls |
| G-287 | A | Copilot governance | Rulesets for agents | Same code/review rules apply to agents | https://docs.github.com/en/copilot/concepts/enterprise/governance-controls |
| G-288 | A | Copilot governance | Copilot cloud agent management REST API | Manage agent enablement via API | https://docs.github.com/en/rest/copilot/copilot-coding-agent-management?apiVersion=2026-03-10 |
| G-289 | A | Copilot governance | Agent management for enterprises | Enterprise agent oversight | https://docs.github.com/en/copilot/concepts/enterprise/agent-management |
| G-290 | A | Copilot governance | Copilot code review | AI PR review, configurable automatic review | https://docs.github.com/en/copilot/concepts/agents/code-review |
| G-291 | A | Copilot governance | Automatic Copilot code review | Auto-request Copilot review via rulesets/settings | https://docs.github.com/en/copilot/how-tos/use-copilot-agents/request-a-code-review/configure-automatic-review |
| G-292 | B | Git hosting | Remote URLs (HTTPS/SSH) | Clone/push over HTTPS or SSH | https://docs.github.com/en/get-started/git-basics/about-remote-repositories |
| G-293 | B | Git hosting | Managing remotes | Add/change/remove remotes | https://docs.github.com/en/get-started/getting-started-with-git/managing-remote-repositories |
| G-294 | B | Git hosting | Cloning | Clone repositories | https://docs.github.com/en/repositories/creating-and-managing-repositories/cloning-a-repository |
| G-295 | B | Git hosting | SSH keys API | Manage user SSH auth keys | https://docs.github.com/en/rest/users/keys |
| G-296 | B | Git hosting | Deploy keys | Per-repo SSH keys for machines | https://docs.github.com/en/rest/deploy-keys/deploy-keys |
| G-297 | B | Git hosting | Commit signature verification | GPG/SSH/S/MIME signed commit verification | https://docs.github.com/en/authentication/managing-commit-signature-verification/about-commit-signature-verification |
| G-298 | B | Git hosting | SSH signing keys API | Manage SSH signing keys | https://docs.github.com/en/rest/users/ssh-signing-keys |
| G-299 | B | Git hosting | Authentication methods | Passwords, 2FA, tokens, SSH | https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/about-authentication-to-github |
| G-300 | B | Git hosting | Git LFS | Large file pointers stored outside Git | https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-git-large-file-storage |
| G-301 | B | Git hosting | Configure Git LFS | Track file types with LFS | https://docs.github.com/en/repositories/working-with-files/managing-large-files/configuring-git-large-file-storage |
| G-302 | B | Git hosting | Move files to LFS | Migrate existing files | https://docs.github.com/en/repositories/working-with-files/managing-large-files/moving-a-file-in-your-repository-to-git-large-file-storage |
| G-303 | B | Git hosting | Large file limits | File size limits and guidance | https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github |
| G-304 | B | Git hosting | Repository visibility | Public/private/internal | https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility |
| G-305 | B | Git hosting | Repository connections/network | Fork network and dependents graph | https://docs.github.com/en/repositories/viewing-activity-and-data-for-your-repository/understanding-connections-between-repositories |
| G-306 | B | Forks, mirroring & migration | Forks | Personal/org copies within fork network | https://docs.github.com/en/pull-requests/reference/forks |
| G-307 | B | Forks, mirroring & migration | About forks | Fork model and contribution flow | https://docs.github.com/en/pull-requests/get-started/about-forks |
| G-308 | B | Forks, mirroring & migration | Fork a repository | Create and sync forks | https://docs.github.com/articles/fork-a-repo |
| G-309 | B | Forks, mirroring & migration | Duplicating/mirroring a repository | Bare clone + mirror push | https://docs.github.com/en/repositories/creating-and-managing-repositories/duplicating-a-repository |
| G-310 | B | Forks, mirroring & migration | GitHub Importer | Import repos from other VCS hosts | https://docs.github.com/en/migrations/importing-source-code/using-github-importer/about-github-importer |
| G-311 | B | Forks, mirroring & migration | GitHub Enterprise Importer | High-fidelity migrations incl. PRs/issues | https://docs.github.com/en/migrations/using-github-enterprise-importer/understanding-github-enterprise-importer/about-github-enterprise-importer |
| G-312 | B | Forks, mirroring & migration | GitLab migration | Migrate from GitLab | https://docs.github.com/en/migrations/using-github-enterprise-importer/migrate-from-gitlab/understand-migrations |
| G-313 | B | Forks, mirroring & migration | Migration paths | Supported sources to GitHub | https://docs.github.com/en/migrations/overview/migration-paths-to-github |
| G-314 | B | Pull requests | Pull requests | Propose and discuss changes | https://docs.github.com/en/pull-requests/reference/pull-requests |
| G-315 | B | Pull requests | PR quickstart / draft PRs | Create PRs including drafts | https://docs.github.com/en/pull-requests/get-started/pull-request-quickstart |
| G-316 | B | Pull requests | PR reviews | Comment/approve/request changes | https://docs.github.com/en/pull-requests/reference/pull-request-reviews |
| G-317 | B | Pull requests | Reviewing proposed changes | File-by-file review UI | https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/reviewing-changes-in-pull-requests/reviewing-proposed-changes-in-a-pull-request |
| G-318 | B | Pull requests | Commenting / suggested changes | Line comments and suggestions | https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/commenting-on-a-pull-request |
| G-319 | B | Pull requests | Approving with required reviews | Approval workflow | https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/approving-a-pull-request-with-required-reviews |
| G-320 | B | Pull requests | Merge methods | Merge commit, squash, rebase | https://docs.github.com/articles/about-pull-request-merges |
| G-321 | B | Pull requests | Merging a pull request | Merge UI and options | https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/merging-a-pull-request |
| G-322 | B | Pull requests | Auto-merge | Merge automatically when requirements met | https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/automatically-merging-a-pull-request |
| G-323 | B | Pull requests | Merging with a merge queue | User flow for queueing PRs | https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/merging-a-pull-request-with-a-merge-queue |
| G-324 | B | Pull requests | Managing/standardizing PRs | Repo-level PR settings | https://docs.github.com/en/pull-requests/reference/managing-and-standardizing-pull-requests |
| G-325 | B | Pull requests | PR templates | Issue/PR templates | https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/about-issue-and-pull-request-templates |
| G-326 | B | Pull requests | PR GraphQL | Pull request GraphQL objects | https://docs.github.com/en/graphql/reference/pulls |
| G-327 | B | Planning & community | Issues | Track bugs and tasks | https://docs.github.com/en/issues/tracking-your-work-with-issues/learning-about-issues/about-issues |
| G-328 | B | Planning & community | Creating issues | Create issues from many surfaces | https://docs.github.com/en/issues/tracking-your-work-with-issues/creating-an-issue |
| G-329 | B | Planning & community | Sub-issues | Hierarchical issues | https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/adding-sub-issues |
| G-330 | B | Planning & community | Issue types | Org-defined issue types | https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/managing-issue-types |
| G-331 | B | Planning & community | Issue templates | Template configuration | https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/configuring-issue-templates-for-your-repository |
| G-332 | B | Planning & community | Issue forms | YAML structured issue forms | https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/syntax-for-issue-forms |
| G-333 | B | Planning & community | Projects | Tables/boards/roadmaps over issues & PRs | https://docs.github.com/en/issues/planning-and-tracking-with-projects/learning-about-projects/about-projects |
| G-334 | B | Planning & community | Project items | Add issues/PRs/drafts to projects | https://docs.github.com/en/issues/planning-and-tracking-with-projects/managing-items-in-your-project/adding-items-to-your-project |
| G-335 | B | Planning & community | Planning & tracking | Labels, milestones, planning guidance | https://docs.github.com/en/issues/tracking-your-work-with-issues/learning-about-issues/planning-and-tracking-work-for-your-team-or-project |
| G-336 | B | Planning & community | Discussions | Community forum per repo/org | https://docs.github.com/en/discussions/collaborating-with-your-community-using-discussions/about-discussions |
| G-337 | B | Planning & community | Wikis | Repo documentation wiki | https://docs.github.com/en/github/building-a-strong-community/about-wikis |
| G-338 | B | Planning & community | Editing wiki pages | Add/edit wiki pages | https://docs.github.com/en/communities/documenting-your-project-with-wikis/adding-or-editing-wiki-pages |
| G-339 | B | Publishing & search | GitHub Pages | Static site hosting from repos | https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages |
| G-340 | B | Publishing & search | Pages publishing source | Branch or Actions-based publishing | https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site |
| G-341 | B | Publishing & search | Pages custom domains | Custom domain + HTTPS | https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site |
| G-342 | B | Publishing & search | Pages domain verification | Prevent domain takeover | https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/verifying-your-custom-domain-for-github-pages |
| G-343 | B | Publishing & search | Releases | Tagged releases with notes and assets | https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository |
| G-344 | B | Publishing & search | Code search | Indexed regex/symbol code search | https://docs.github.com/en/search-github/github-code-search/about-github-code-search |
| G-345 | B | Publishing & search | Code navigation | Jump-to-definition and references | https://docs.github.com/en/repositories/working-with-files/using-files/navigating-code-on-github |
| G-346 | B | Integrations & API | Webhooks | HTTP callbacks on events | https://docs.github.com/en/webhooks/about-webhooks |
| G-347 | B | Integrations & API | Webhook types | Repo, org, app, enterprise, Marketplace webhooks | https://docs.github.com/en/webhooks/types-of-webhooks |
| G-348 | B | Integrations & API | Webhook events & payloads | Event catalog | https://docs.github.com/en/webhooks/webhook-events-and-payloads |
| G-349 | B | Integrations & API | Webhook redelivery | Redeliver failed deliveries | https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/redelivering-webhooks |
| G-350 | B | Integrations & API | Repo webhooks API | Manage repo hooks | https://docs.github.com/en/rest/repos/webhooks |
| G-351 | B | Integrations & API | Org webhooks API | Manage org hooks | https://docs.github.com/en/rest/orgs/webhooks |
| G-352 | B | Integrations & API | GitHub Apps | Installable integrations with fine-grained permissions | https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/about-creating-github-apps |
| G-353 | B | Integrations & API | App installation auth | Installation access tokens | https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation |
| G-354 | B | Integrations & API | App webhooks | Apps receive webhooks | https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/using-webhooks-with-github-apps |
| G-355 | B | Integrations & API | App permissions reference | Per-endpoint app permissions | https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps |
| G-356 | B | Integrations & API | OAuth apps | User-delegated OAuth integrations | https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/differences-between-github-apps-and-oauth-apps |
| G-357 | B | Integrations & API | REST API | Versioned REST API | https://docs.github.com/en/rest/about-the-rest-api/about-the-rest-api |
| G-358 | B | Integrations & API | REST rate limits | Per-user/app limits | https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api |
| G-359 | B | Integrations & API | App rate limits | Rate limits for apps | https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/rate-limits-for-github-apps |
| G-360 | B | Integrations & API | GraphQL API | GraphQL queries/mutations | https://docs.github.com/en/graphql/guides/forming-calls-with-graphql |
| G-361 | B | Integrations & API | GitHub CLI | `gh` command line | https://docs.github.com/en/github-cli/github-cli/about-github-cli |
| G-362 | B | Integrations & API | Marketplace | Distribute/purchase apps and actions | https://docs.github.com/en/developers/github-marketplace/about-github-marketplace |
| G-363 | B | Integrations & API | Integrations overview | Third-party integrations | https://docs.github.com/en/integrations/concepts/about-integrations |
| G-364 | B | Collaboration & dev env | Notifications | Watching, inbox and email notifications | https://docs.github.com/en/github/managing-subscriptions-and-notifications-on-github/about-notifications |
| G-365 | B | Collaboration & dev env | Configuring notifications | Per-channel notification settings | https://docs.github.com/en/subscriptions-and-notifications/get-started/configuring-notifications |
| G-366 | B | Collaboration & dev env | Notifications API | Read/mark notifications | https://docs.github.com/en/rest/activity/notifications |
| G-367 | B | Collaboration & dev env | Watching API | Repo subscriptions | https://docs.github.com/en/rest/activity/watching |
| G-368 | B | Collaboration & dev env | Codespaces | Cloud dev environments | https://docs.github.com/en/codespaces/about-codespaces/deep-dive |
| G-369 | B | Collaboration & dev env | Dev containers | devcontainer.json configuration | https://docs.github.com/en/codespaces/setting-up-your-project-for-codespaces/adding-a-dev-container-configuration/introduction-to-dev-containers |
| G-370 | B | Collaboration & dev env | Codespaces prebuilds | Prebuilt environments | https://docs.github.com/en/codespaces/prebuilding-your-codespaces/about-github-codespaces-prebuilds |
| G-371 | B | Collaboration & dev env | Codespace repo access | Cross-repo permissions | https://docs.github.com/en/codespaces/managing-your-codespaces/managing-repository-access-for-your-codespaces |

## Counts by area

- A / Actions: triggers: 26
- A / Actions: workflow syntax: 23
- A / Actions: reuse & config: 11
- A / Deployments: environments: 10
- A / Deployments: API: 11
- A / Actions: OIDC: 11
- A / Actions: runners: 11
- A / Actions: supply chain: 13
- A / Actions: policy: 13
- A / Actions: enterprise policy: 5
- A / Rulesets: rules: 23
- A / Rulesets: model: 12
- A / Branch protection: 12
- A / CODEOWNERS: 4
- A / Merge queue: 6
- A / Packages: 8
- A / Advanced Security: 42
- A / Audit log: 12
- A / Identity & access: 15
- A / Roles & tokens: 7
- A / Copilot governance: 16
- B / Git hosting: 14
- B / Forks, mirroring & migration: 8
- B / Pull requests: 13
- B / Planning & community: 12
- B / Publishing & search: 7
- B / Integrations & API: 18
- B / Collaboration & dev env: 8
- Total: 371

## Sources: pages fetched and read

- https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows
- https://docs.github.com/actions/reference/workflow-syntax-for-github-actions
- https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets
- https://docs.github.com/en/enterprise-cloud@latest/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets
- https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments
- https://docs.github.com/en/code-security/getting-started/github-security-features
- https://docs.github.com/en/actions/reference/workflows-and-actions/reusing-workflow-configurations
- https://docs.github.com/en/actions/concepts/runners/larger-runners
- https://docs.github.com/en/actions/concepts/runners/actions-runner-controller
- https://docs.github.com/en/enterprise-cloud@latest/actions/reference/security/oidc
- https://docs.github.com/en/actions/concepts/runners/runner-groups
- https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching
- https://docs.github.com/en/actions/concepts/workflows-and-actions/workflow-artifacts
- https://docs.github.com/en/actions/concepts/security/artifact-attestations
- https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository
- https://docs.github.com/en/enterprise-cloud@latest/admin/enforcing-policies/enforcing-policies-for-your-enterprise/enforcing-policies-for-github-actions-in-your-enterprise
- https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches
- https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets
- https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue
- https://docs.github.com/en/rest/deployments/deployments
- https://docs.github.com/en/rest/deployments/statuses
- https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners
- https://docs.github.com/en/code-security/concepts/code-scanning/setup-types
- https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference
- https://docs.github.com/en/rest/secret-scanning/secret-scanning
- https://docs.github.com/enterprise-cloud@latest/admin/managing-code-security/securing-your-enterprise/about-security-configurations
- https://docs.github.com/en/organizations/managing-organization-settings/managing-custom-properties-for-repositories-in-your-organization
- https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/customize-the-agent-firewall
- https://docs.github.com/en/copilot/concepts/agents/coding-agent/access-management
- https://docs.github.com/en/copilot/concepts/enterprise/governance-controls
- https://docs.github.com/en/enterprise-cloud@latest/admin/monitoring-activity-in-your-enterprise/reviewing-audit-logs-for-your-enterprise/streaming-the-audit-log-for-your-enterprise
- https://docs.github.com/en/enterprise-cloud@latest/admin/concepts/identity-and-access-management/enterprise-managed-users
- https://docs.github.com/en/enterprise-cloud@latest/admin/configuring-settings/hardening-security-for-your-enterprise/restricting-network-traffic-to-your-enterprise-with-an-ip-allow-list

## Pages that could not be fetched

- docs.github.com via direct curl: refused by the egress proxy (403); WebFetch used instead.
- https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases (WebFetch session budget exhausted)
- https://docs.github.com/articles/about-pull-request-merges (WebFetch budget exhausted)
- https://docs.github.com/en/packages/learn-github-packages/introduction-to-github-packages (WebFetch budget exhausted)
- All Part B pages and the remaining Part A pages not in the list above were not fetched (budget); they are cited from search results only.
- Partially read: events-that-trigger-workflows (`workflow_run` detail truncated), workflow-syntax (final ~30k chars unread), dependabot-options-reference (final ~11k chars unread; several option descriptions not captured, so those options are not listed as rows).

## Gaps worth a follow-up fetch

Gists, GitHub Enterprise Server admin features, Packages Maven/Gradle registries, Pages via Actions details, repository templates, tag protection, Projects automation/insights, Discussions categories/polls, CodeQL multi-repo variant analysis, org-level secret/variable access policies, Copilot coding agent setup steps (copilot-setup-steps.yml) and MCP config were not verified in this pass.
