# Native deploy gating outside GitHub

V19 already decides GitHub environment deployments natively (the V19 GitHub App is a
custom deployment protection rule). This page covers deployments that run in other
CI/CD systems. Status on 2026-12-05:

| System | How V19 holds the deployment | State |
|---|---|---|
| GitHub Actions | Custom deployment protection rule (V19 GitHub App) | Shipped |
| Azure DevOps | Environment check "Invoke REST API", callback mode | Shipped (this page) |
| GitLab | Protected environment approval by the V19 bot user | Next |
| Harness, Octopus Deploy | Their approval webhooks | Later |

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

Code: `lib/externalGates/azureDevOpsCheck.ts` (pure), `lib/externalGates/externalGateService.ts`
(IO), table `ExternalDeployGate` (migration `20261206000000_external_deploy_gates`).
