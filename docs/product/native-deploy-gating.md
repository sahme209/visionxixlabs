# Native deploy gating outside GitHub

V19 already decides GitHub environment deployments natively (the V19 GitHub App is a
custom deployment protection rule). This page covers deployments that run in other
CI/CD systems. Status on 2026-12-06:

| System | How V19 holds the deployment | State |
|---|---|---|
| GitHub Actions | Custom deployment protection rule (V19 GitHub App) | Shipped |
| Azure DevOps | Environment check "Invoke REST API", callback mode | Shipped |
| GitLab | Protected environment approval by the V19 approver user | Shipped |
| Harness | Harness Approval step approved by the V19 service account | Shipped |
| Octopus Deploy | Manual intervention submitted by the V19 service account | Shipped |
| Kubernetes (Argo CD, Argo Rollouts, Flagger) | The cluster asks `/api/v1/gates/kubernetes` or `/api/v1/gates/flagger`; see `kubernetes-gates.md` | Shipped (tests only) |

## Azure DevOps

**What happens.** Azure DevOps runs the check before any deployment job targeting the
environment starts. It calls `POST /api/v1/gates/azure-devops` with the plan headers
(PlanUrl, ProjectId, HubName, PlanId, JobId, TimelineId, TaskInstanceId, AuthToken).
V19 turns the deployment into an ordinary Agent gateway request (`actionKind: deploy`,
agent `azure-devops`) for the named V19 environment, answers within Azure's 3 seconds,
and keeps the job token encrypted (credential vault, bound to the workspace and check).
When the request settles V19 posts `TaskCompleted` with `succeeded` or `failed` to
`{PlanUrl}{ProjectId}/_apis/distributedtask/hubs/{HubName}/plans/{PlanId}/events`.

**Same rules as everything else.** The environment's approver group and approval level,
the two-person lane, separation of duties (the key's creator cannot approve), release
autopilot, environment and production freezes, approver-steering detection and the
24-hour expiry all apply unchanged. An approved deployment inside a freeze stays held and
passes once the freeze ends (within the check's timeout).

**When it reports.** At once after the request is created (allowed or refused by policy),
right after a person's decision (both the cockpit and desktop decision routes), and from
the every-minute sweep (`/api/cron/external-gates`) for freezes ending, expiry and retries.
Failed reports retry with backoff (1, 2, 4 … 30 minutes, 12 attempts). After about 47
hours the job token is no longer valid, so V19 gives up and Azure fails the check on its
own timeout. Every step is in the audit log (`external_gate.opened`, `.reported`,
`.gave_up`).

**Safety.** Only `https://dev.azure.com/{org}/` and `https://{org}.visualstudio.com/` plan
URLs are accepted, so V19 never sends a token anywhere else; redirects are not followed.
The same check evaluation (plan + task instance) maps to one gate; a check that belongs to
another workspace is refused. The API key is read from Basic auth (Generic service
connection password) or a Bearer header and needs `governance:request`.

**Setup.** Control → Agent gateway → Deployments in Azure DevOps → Set it up.

1. Create a V19 API key with `governance:request`.
2. Azure DevOps → Project settings → Service connections → Generic: server URL
   `https://<your V19 address>/api/v1/gates/azure-devops`, any username, the key as password.
3. Environment → Approvals and checks → Invoke REST API: that connection, POST,
   completion event Callback, time between evaluations 0, default headers.
4. Body `{"environment": "<V19 environment>", "pipeline": "$(Build.DefinitionName)"}`
   (or `?environment=` on the URL). Optional `target`, `summary`, `changedFiles`.
5. Check timeout: how long a deployment may wait for people.

**Limits.** V19 decides whether the stage may start; it does not see inside the Azure
job. Azure's own approvals on the environment still apply in addition. A check that is
removed in Azure is no longer enforced; that is an Azure project permission matter.

## GitLab

**What happens.** The protected environment requires one approval from a GitLab user that
V19 acts as (for example `v19-approver`). When a deployment job reaches the environment,
GitLab blocks it and sends a Deployment webhook with status `blocked` to
`POST /api/v1/gates/gitlab` (V19 API key with `governance:request` as the webhook's Secret
token, sent as `X-Gitlab-Token`). V19 reads the deployment back from GitLab's API (status
must be `blocked` and the environment must match) so people approve what GitLab will run,
not what a webhook body claims, then opens an ordinary deploy request (agent `gitlab`) for
the V19 environment with the same name (or `?environment=` on the webhook URL). When the
request settles, V19 calls `POST /api/v4/projects/:id/deployments/:deployment_id/approval`
with `approved` or `rejected` and a comment naming the V19 request.

**Same rules and reporting** as Azure DevOps above (decision hook, every-minute sweep,
retries, audit). A deployment that GitLab finishes, fails or cancels first closes its gate
(`external_gate.closed`). V19 stops trying after 72 hours.

**Requirements.** GitLab Premium or Ultimate (deployment approvals). GitLab's own rule that
the person who started the pipeline can't approve it still applies to people; V19's user
never starts pipelines. Jobs blocked only for a manual action (`when: manual`) are not
approvals; V19's approval call fails for those and the gate stops after its retries.

**Safety.** The approver token is checked with `GET /api/v4/user` when connected and stored
encrypted (bound to the workspace and GitLab address). Only https addresses that resolve to
public IPs are accepted, checked again before every call; redirects are not followed. One
GitLab deployment maps to one gate; another workspace's is refused. Owners and admins
connect and disconnect (Control → Agent gateway); every change is audited.

**Setup.** Control → Agent gateway → Set up GitLab.

1. Create a GitLab user for V19, add it to the project (Developer or higher), create a
   personal access token with the `api` scope, and connect it in V19.
2. Settings → CI/CD → Protected environments: require 1 approval from that user.
3. Settings → Webhooks: `https://<your V19 address>/api/v1/gates/gitlab`, Secret token = a
   V19 key with `governance:request`, trigger Deployment events.

## Harness and Octopus Deploy

Neither tool calls an outside service while a run waits, so the pipeline tells V19:

- **Harness:** an HTTP step posts `{executionId, orgIdentifier, projectIdentifier, environment,
  service?, commit?, callbackId?}` (Harness expressions such as `<+pipeline.executionId>`) to
  `POST /api/v1/gates/harness` with `Authorization: Bearer <V19 key, governance:request>`. The
  next step is a Harness Approval step whose only approver is the V19 service account. V19
  approves or rejects with `POST /gateway/pipeline/api/v1/orgs/{org}/projects/{project}/approvals/execution/{executionId}`
  (`action` APPROVE/REJECT, `comments`, `Harness-Account` and `x-api-key` headers;
  `callback_id` when the stage has several approval steps).
- **Octopus Deploy:** a Run a Script step posts `{taskId: #{Octopus.Task.Id}, spaceId:
  #{Octopus.Space.Id}, project, release, environment}` to `POST /api/v1/gates/octopus`. The next
  step is a Manual Intervention Required step whose responsible team holds only the V19
  service account. V19 lists the task's pending interruptions, takes responsibility, and
  submits `Proceed` or `Abort` with a note naming the V19 request (`X-Octopus-ApiKey`).

Same request rules, reporting, retries and audit as above. If V19 decides before the run
reaches the approval step, V19 retries until the step is waiting. Unexpanded expressions
(`<+…>`, `#{…}`) are refused. The service account's key is checked with the tool when
connected (Harness `currentUser`, Octopus `users/me`) and stored encrypted; one connection
per tool per workspace; https public addresses only, checked again before each call.

**One deploy at a time:** when the V19 environment a gate names has its deploy lane on, an approved
run also waits for its turn before V19 reports the gate as passed. See [deploy lanes](deploy-lanes.md),
including the `/api/v1/gates/finished` step that ends a run's hold for Azure DevOps, Harness and Octopus.

**Honest limit:** the Harness and Octopus calls follow the vendors' published APIs and are
covered by unit tests; they have not yet been run against a live Harness or Octopus account.

Code: `lib/externalGates/harnessOctopus.ts` (pure). No new table (reuses `ExternalGateConnection`).

Code: `lib/externalGates/gitlabDeployment.ts` (pure), table `ExternalGateConnection`
(migration `20261206010000_external_gate_connections`).

Code: `lib/externalGates/azureDevOpsCheck.ts` (pure), `lib/externalGates/externalGateService.ts`
(IO), table `ExternalDeployGate` (migration `20261206000000_external_deploy_gates`).

## Live test status (December 5, 2026)

Manual workflow `.github/workflows/external-gates-live.yml` runs V19's own request builders against
real tools (`scripts/live-gates/`). Results so far:

- **Octopus Deploy:** a real Octopus Server (Linux container on a GitHub runner) accepted V19's
  `X-Octopus-ApiKey` and the `/api/users/me` identity read. An unlicensed server refuses to create
  a project, so the deployment, manual intervention, take-responsibility and Proceed/Abort part
  waits for a free or trial license (`LIVE_SECRET_OCTOPUS_LICENSE`).
- **Azure DevOps:** the existing test token only reads (starting a run returns 401). The run that
  sends V19's TaskCompleted request waits for a token with Build read & execute
  (`LIVE_SECRET_AZURE_GATES`).
- **GitLab, Harness:** need test accounts (GitLab's approval step needs a Premium/Ultimate trial).

Until a tool's live test passes, it is described as built and unit-tested, never as proven, and
it does not appear in marketing.
