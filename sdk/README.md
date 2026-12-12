# VisionXIXLabs SDK Snippets

Drop-in single-file clients for the VisionXIXLabs v1 API.

Each language directory contains one file that gives you:
- A typed client wrapping every public `/api/v1/*` endpoint.
- An HMAC-SHA256 verifier for inbound webhook deliveries.
- Closed-union typed responses that match the platform's
  `WebhookEventKind`, `ApiKeyScope`, and `GateBlockerKind` unions.
- Zero external dependencies — copy the file into your project and ship.

## Languages

| Language   | File                                  | Min runtime         |
|------------|---------------------------------------|---------------------|
| Swift      | `swift/VisionXIXLabs.swift`           | iOS 13 / macOS 10.15 |
| TypeScript | `typescript/visionxixlabs.ts`         | Node 18+, Bun, Deno, Workers, Edge |
| Python     | `python/visionxixlabs.py`             | Python 3.9+         |
| Go         | `go/visionxixlabs.go`                 | Go 1.21+            |

## 3-line integration test

The fastest way to confirm your API key + network path is healthy is to
hit `GET /api/v1/whoami`. Every SDK exposes a one-liner:

`GET /api/v1/schema-version` (scope `checks:report`) returns `{ latestMigration }`, the newest database migration the installation has applied. Release pipelines use it to refuse shipping code before its migrations: `client.schemaVersion()` (TypeScript), `schema_version()` (Python), `SchemaVersion(ctx)` (Go), `schemaVersion()` (Swift).

### Swift
```swift
let client = VisionXIXLabs(apiKey: "vxlk_live_…")
let me = try await client.whoami()
print(me.organization.planTier)            // "growth"
```

### TypeScript
```ts
const client = new VisionXIXLabs({ apiKey: process.env.VXL_API_KEY! });
const me = await client.whoami();
console.log(me.organization.planTier);     // "growth"
```

### Python
```python
client = VisionXIXLabs(api_key=os.environ["VXL_API_KEY"])
me = client.whoami()
print(me["organization"]["planTier"])      # "growth"
```

### Go
```go
client := visionxixlabs.New(os.Getenv("VXL_API_KEY"))
me, err := client.Whoami(ctx)
log.Println(me.Organization.PlanTier)      // "growth"
```

## CI deploy gate

Use the release-gate endpoint to refuse deploys when last night's eval
regressed. Every SDK exposes `releaseGate()` / `ReleaseGate(ctx)`.

```bash
# Plain curl works too — the SDKs are just typed sugar over this:
curl -fsS -H "Authorization: Bearer $VXL_API_KEY" \
  https://visionxixlabs.com/api/v1/release-gate \
  | jq -e '.gate.passed' >/dev/null || exit 1
```

## Guard Claude Code, Cursor and GitHub Copilot: `vxl guard`

`vxl guard` is a hook for coding agents. Harmless shell commands go to the
agent's own permission rules. Commands that apply infrastructure, deploy,
publish, push to a main branch or force-push, migrate a database, read a secret
or delete a resource become an agent gateway request first (`/api/v1/governance/requests`,
scopes `governance:read` + `governance:request`), with passwords and tokens hidden.
The command runs only when V19 allows it or a person approved that exact command
(once, within 24 hours). By default the guard blocks risky commands when V19 can't
be reached or doesn't answer within 20 seconds; `--on-error open` lets them through.
A key V19 refuses (revoked or mistyped) always blocks, even with `--on-error open`.
A force-push to `main`, `master` or another release branch is treated like a delete.
For GitHub Copilot the hook covers Copilot CLI and Copilot agent sessions in VS Code
(macOS and Linux), not Copilot cloud agent on github.com.

```bash
export VXL_API_KEY="vxlk_live_…"
vxl guard config --for claude-code   # add to .claude/settings.json
vxl guard config --for cursor        # save as .cursor/hooks.json
vxl guard config --for copilot       # save as .github/hooks/v19-guard.json or ~/.copilot/hooks/v19-guard.json
```

## Hold Azure DevOps deployments for a V19 decision: `/api/v1/gates/azure-devops`

Azure DevOps calls this endpoint itself from an environment check ("Invoke REST API",
completion event Callback), so there is no SDK method. Point a Generic service connection
at it with a `governance:request` key as the password and send
`{"environment": "<V19 environment>"}` as the body. The deployment becomes an agent gateway
request decided by that environment's rules; V19 then passes or fails the check in Azure
DevOps. Setup and limits: `docs/product/native-deploy-gating.md`.

## Hold GitLab deployments for a V19 decision: `/api/v1/gates/gitlab`

GitLab calls this endpoint as a project webhook (Deployment events, a `governance:request`
key as the Secret token), so there is no SDK method. The protected environment requires an
approval from the GitLab user connected on Control → Agent gateway; V19 approves or rejects
the blocked deployment as that user once its own rules decide. Setup and limits:
`docs/product/native-deploy-gating.md`.

## Hold Harness and Octopus Deploy runs for a V19 decision: `/api/v1/gates/harness`, `/api/v1/gates/octopus`

An HTTP step (Harness) or script step (Octopus) posts the waiting run's ids with a
`governance:request` key as a Bearer token; the run then waits on a Harness Approval step or
Octopus manual intervention that only the V19 service account (connected on Control → Agent
gateway) can complete. No SDK method is needed. Body fields and setup:
`docs/product/native-deploy-gating.md`.

## Hold Kubernetes rollouts for a V19 decision: `/api/v1/gates/kubernetes`, `/api/v1/gates/flagger`

A Job inside the cluster (an Argo CD PreSync hook, an Argo Rollouts `job` metric, or any Job) posts
`{source, cluster, namespace, name, commit?, repository?, revision?, environment?, step?}` with a
`governance:request` key as a Bearer token and gets `{decision: "waiting" | "approved" | "refused", reason,
message, retryAfterSeconds}`; it asks again while waiting. Flagger's confirm webhooks call
`/api/v1/gates/flagger` and get 200 (approved), 423 (waiting) or 403 (refused). Ready-made manifests are in
`deploy/kubernetes/v19-gate/`; setup and limits: `docs/product/kubernetes-gates.md`. No SDK method is needed.

## Live status and drift from inside a cluster: `/api/v1/kubernetes/agent/report`

The V19 Kubernetes agent (Helm chart in `deploy/kubernetes/v19-agent/`) posts `{cluster, environment?,
agentVersion, namespaces, objects[{apiVersion, kind, namespace, name, generation, labels, spec, status, revision?,
warnings}], truncated?, unreadable?}` every 30 seconds with a `change:observe` key and gets
`{ok, clusterId, objects, intervalSeconds}`. Secrets are refused (`secrets_not_accepted`); plain env values and
ConfigMap values are sealed to SHA-256 fingerprints. Limits: 1,500 objects and 8 MB per report. Health and drift
are shown in cockpit Watch; setup and limits: `docs/product/kubernetes-live-status.md`. No SDK method is needed.

## Rendered Helm charts and Kustomize builds: `/api/v1/kubernetes/rendered`

CI posts `{repository, commit, source, renderer: "helm"|"kustomize", manifests}` with a `change:observe` key and gets
`{ok, id, objects, digest, sealedSecretValues, replaced}`. Use `deploy/kubernetes/v19-render/render.sh`. Secret
values are sealed before storing; limits 2 MB and 2,000 objects. Setup: `docs/product/kubernetes-change-review.md`.
No SDK method is needed.

## Terraform and OpenTofu plans: `/api/v1/terraform/plans`

CI posts `{repository, commit, root, workspace?, environment?, tool?: "terraform"|"opentofu", plan}` (`plan` is
`terraform show -json` of a saved plan) with a `change:observe` key and gets `{ok, id, digest, counts, findings,
replaced}`. Use `deploy/terraform/v19-plan/plan.sh`. V19 keeps addresses, actions and changed attribute names, never
a value; limits 8 MB and 10,000 resources. Setup: `docs/product/terraform-plan-review.md`. No SDK method is needed.

## Tell V19 an outside deploy finished: `/api/v1/gates/finished`

Only needed when the gated V19 environment has one deploy at a time on. The pipeline's last step
(run whether the deploy passed or failed) posts `{"provider": "azure_devops", "planId": ...}`,
`{"provider": "harness", "executionId", "orgIdentifier", "projectIdentifier"}` or
`{"provider": "octopus", "taskId", "spaceId"}`, plus an optional `"result": "succeeded" | "failed"`,
with the gate's `governance:request` key as a Bearer token. V19 ends that run's hold so the next deploy
can go. GitLab needs no call. Answers `{"ok": true, "runs": n, "freed": n}`. No SDK method is needed.
Details: `docs/product/deploy-lanes.md`.

## Governed deploys from CI: `/api/v1/deployments`

Start a deployment from any CI system or script and get exactly the gates a person
gets in the desktop app: archived tenant, change window and freeze, stability warning,
branch policy, signed commits, build-once digest, ring order, deployment checks,
change ticket, approvals for exactly this commit, idempotency and plan quota.

The key acts as **its owner** (the person who created it), who must still be a
workspace member whose role can deploy. The owner can never approve their own key's
deployment, and there is no emergency bypass by API. The key needs an explicit
`deploy:request` scope; the catch-all `*` is not enough.

```bash
curl -fsS -X POST https://visionxixlabs.com/api/v1/deployments \
  -H "Authorization: Bearer $VXL_API_KEY" -H "Idempotency-Key: ci-$GITHUB_RUN_ID" \
  -H "Content-Type: application/json" \
  -d '{"repository":"acme/api","environment":"production","ref":"main"}'
```

A refusal is `409` with the gate's code. When the commit needs approval the response
is `deploy_approval_required` with an `approvalRequestId`: people approve it in the
cockpit, and the pipeline retries with the **same** `Idempotency-Key`. Wait for the
result with `GET /api/v1/deployments/{id}` (terminal when `status` is `completed`).

Stop a running deployment with `POST /api/v1/deployments/{id}/cancel`, or re-run a
failed one's failed jobs (same commit, within 24 hours, after re-checking the change
window and freeze) with `POST /api/v1/deployments/{id}/retry`. Send an `Idempotency-Key`
header (such as `ci-$GITHUB_RUN_ID:retry`) and a retry call that timed out and is sent again gets
the first answer back instead of a refusal. A refusal (closed window, freeze) gives the key back, so
the same call can run once the window opens.

To have V19 do that on its own, tag the environment `auto-retry:1`, `auto-retry:2` or `auto-retry:3`.
When a deployment there fails or times out, V19 re-runs the failed jobs of the same run, up to that many
times, before it sends `deployment.failed`. Each automatic retry is the same commit and inputs inside the
24-hour window, re-checks the change window, freeze and archived tenant, and runs only while the person
who asked for the deployment can still deploy; it is audited (`release.deploy_auto_retried`) and sent as
`deployment.retried` with `automatic: true`. A run that built the wrong commit, or that someone cancelled,
is never retried, and the deployment's `autoRetries` shows how many re-runs V19 started.

SDKs: `createDeployment()` / `create_deployment()` / `CreateDeployment(ctx)` and
`getDeployment()` / `get_deployment()` / `GetDeployment(ctx)`.

Every deployment is risk-scored from facts (environment tier, a good deployment to
roll back to, failing recent releases, open incidents, a burning error budget, local
time). The success response and the audit record carry `risk: { level, score,
reasons }`. Tag an environment `risk-gate:on` to require one approval for `high`
risk and two for `critical`, on top of the environment's own rule; the refusal is
`deploy_approval_required` with `risk`.

### GitHub Actions: the V19 governed deploy action

`integrations/github-action` is a composite action (bash, curl and jq) over this endpoint. It sends
the request with a run-stable Idempotency-Key, waits on `deploy_approval_required` by asking again
with the same key, follows `GET /api/v1/deployments/{id}` until `status` is `completed`, and fails
the job unless `conclusion` is `success`. See its README for inputs and outputs, and PUBLISHING.md
for the Marketplace listing steps.

### Passing values between stages: `/api/v1/deployments/{id}/outputs`

A deploy workflow reports values it produced (a database endpoint, a build number, a Terraform
output, a canary URL), and the next stage reads them, so nothing is copied by hand between dev,
staging and production. Workflows V19 dispatches receive the deployment id as the `v19_execution`
input. Use a key with `deploy:outputs`, stored as a repository secret:

```yaml
- name: Report outputs to V19
  run: |
    curl -fsS -X POST "https://visionxixlabs.com/api/v1/deployments/${{ inputs.v19_execution }}/outputs" \
      -H "Authorization: Bearer ${{ secrets.V19_OUTPUTS_KEY }}" -H "Content-Type: application/json" \
      -d "{\"outputs\": {\"db_host\": \"$DB_HOST\", \"build\": \"$GITHUB_RUN_NUMBER\"}}"
```

`GET /api/v1/deployments/{id}/outputs` returns the deployment's own outputs and, when it promotes from
an earlier deployment (`promotedFromExecutionId`), that deployment's outputs as `promotedFrom`. Outputs
are taken while the deployment runs and up to 15 minutes after it completes; reporting a name again
overwrites it. At most 50 names (letters, digits, `_ . -`), 4,096 characters each. Outputs are plain
configuration readable by any `deploy:outputs` key: values that look like credentials (private keys,
cloud and GitHub tokens, JWTs, URLs with a password) are refused. Each report is audited with the names
only (`deployment.outputs_recorded`), and `deployment.succeeded` carries the final `outputs`. SDKs:
`recordDeploymentOutputs()` / `getDeploymentOutputs()` (Python `record_deployment_outputs`, Go
`RecordDeploymentOutputs`, Swift `recordDeploymentOutputs`).

### Tags and notes on deployments: `/api/v1/deployments/{id}/annotations`

Label deployments so you can find them later, and write down what happened after them. A key with
`deploy:annotate` posts `{ addTags?, removeTags?, note? }`:

```bash
curl -fsS -X POST "https://visionxixlabs.com/api/v1/deployments/$DEPLOYMENT/annotations" \
  -H "Authorization: Bearer $V19_KEY" -H "Content-Type: application/json" \
  -d '{"addTags": ["release:2.4"], "note": {"kind": "incident", "text": "Error rate rose at 14:02", "url": "https://status.acme.com/inc/42"}}'
```

Tags are lower-cased, 1–64 characters of `a-z 0-9 _ . : / -`, at most 20 per deployment. A note is
`note`, `incident`, `verification` or `rollback_reason`, up to 2,000 characters with an optional https
link; at most 100 per deployment. Notes are append-only: nobody can edit or delete one, so the record
of a deployment can't be rewritten after the fact. Text or links that look like a credential are
refused. Works on any deployment, running or finished. Send an `Idempotency-Key` header and a
timed-out call sent again doesn't append the note twice; a lost race with another change (409) gives
the key back. `GET .../annotations` reads them, and
`GET /api/v1/deployments?tag=release:2.4&environment=production&limit=20` finds the newest deployments
carrying a tag (at most 100). `deployment.succeeded` and `deployment.failed` carry the `tags`. Each
change is audited (`deployment.annotated`) with the tags and the note's kind, not its text. SDKs:
`annotateDeployment()` / `getDeploymentAnnotations()` / `findDeploymentsByTag()` (Python
`annotate_deployment`, Go `AnnotateDeployment`, Swift `annotateDeployment`).

### Book a deploy slot from the pipeline: `/api/v1/deploy-slots`

When an environment needs a booked slot (the deploy calendar rule, `slot-gate:on`), a deploy goes out
only inside its deployer's own open slot, and an API-key deploy's deployer is the key's owner. So the
pipeline books the slot itself with a key holding `deploy:slots`, as that same owner, with every check a
person's booking gets: change window, freeze, the workspace's overlap rule, 5 minutes to 12 hours, up to
90 days ahead.

```ts
// Hold the next clear 30 minutes, wait for it to open, deploy, and give it back if the job gives up.
const booked = await client.bookDeploySlot({ environment: "production", title: `api@${sha}`, startsAt: "next", minutes: 30 });
let standing = (await client.getDeploySlots("production")).data.standing;
while (!standing.mayDeployNow) { await sleep(60_000); standing = (await client.getDeploySlots("production")).data.standing; }
await client.createDeployment({ repository: "acme/api", environment: "production", ref: sha }, `run-${runId}`);
// on failure: await client.cancelDeploySlot(booked.data.slot.id);
```

- `POST /api/v1/deploy-slots` `{ environment, title, startsAt?: "now" | "next" | ISO time, endsAt? | minutes? (default 30), repository?, ref?, note? }`
  books it. `"next"` is the first time in the next 14 days with the window open, no freeze and no other slot
  (`slot_no_opening` if none). The answer has the slot (`opensAt` is 15 minutes before it starts, when a deploy
  in it may begin), `verdict` (`clear` or `warn`) and `warnings` in words. Booking again with the same title on
  that environment while the slot is still ahead or open returns it with `reused: true` (200, not 201), so a
  retried step never books twice. Refusals carry the calendar's code and a sentence: `slot_gate_closed`,
  `slot_frozen`, `slot_overlaps`, `slot_in_past`, `slot_too_short`, `slot_too_long`, `slot_too_far_ahead`.
- `GET /api/v1/deploy-slots?environment=production&minutes=30` says where the key's owner stands now
  (`standing.mayDeployNow` and one sentence, the same decision the deploy makes; the other gates still
  decide), the booked slots that haven't ended in the next 7 days, and up to three clear times.
- `PATCH /api/v1/deploy-slots/{id}` changes a slot the key's owner booked, in place (same id):
  `{ title?, repository?, ref?, note?, startsAt?, endsAt? | minutes? }`. A new time is checked like a booking
  and answers `changed`, `verdict` and `warnings`; once the slot has started only its end can move
  (`slot_already_started`). `{ "end": "now" }` alone ends an open slot when the deploy is done and answers
  `freedMinutes` (`slot_not_open` otherwise). A slot a V19 change ticket booked is `slot_in_ticket`.
- `DELETE /api/v1/deploy-slots/{id}` cancels a slot the key's owner booked, before it ends. A key never
  changes or cancels anyone else's slot.

The slot shows in the team's calendar as booked by the owner "(API key name)", and every booking and
cancellation is audited with the key. A `POST /api/v1/deployments` refused with `deploy_slot_required` also
carries `bookSlot`, the request that books one. SDKs: `getDeploySlots()` / `bookDeploySlot()` /
`changeDeploySlot()` / `endDeploySlot()` / `cancelDeploySlot()` (Python `get_deploy_slots`,
`book_deploy_slot`, `change_deploy_slot`, `end_deploy_slot`, `cancel_deploy_slot`; Go `GetDeploySlots`,
`BookDeploySlot`, `ChangeDeploySlot`, `EndDeploySlot`, `CancelDeploySlot`; Swift `getDeploySlots`,
`bookDeploySlot`, `changeDeploySlot`, `endDeploySlot`, `cancelDeploySlot`).

From a shell step, the `vxl` CLI does the same: `vxl slot book --env production --title api@$SHA --at next
--id-only` prints the slot id, `vxl slot wait --env production --timeout 30` exits 0 once the slot is open
(1 on timeout), `vxl slot status --env production` exits by the same rule, `vxl slot change <id> --minutes 45` makes it longer in place, `vxl slot done <id>` ends it when the deploy is
through, and `vxl slot cancel <id>` gives the slot back.

### Wait your turn from any pipeline: `/api/v1/lanes`

When an environment runs one deploy at a time (deploy lanes), V19 deploys, GitHub runs behind the V19
App and gated Azure DevOps, GitLab, Harness and Octopus runs already wait in one line. Any other pipeline
(Jenkins, CircleCI, Buildkite, a script) joins the same line with a key holding `deploy:lanes`, as the
key's owner, naming its run with a `runKey` it can say again on a retry.

```sh
vxl lane wait --env production --run "$BUILD_TAG" --repository acme/api --ref "$GIT_COMMIT" --timeout 60
./deploy.sh; status=$?
vxl lane done --env production --run "$BUILD_TAG" --result "$([ $status -eq 0 ] && echo succeeded || echo failed)"
```

- `POST /api/v1/lanes` `{ environment, runKey, repository, ref?, commit?, rollback? }` answers `status: "go"`
  (the lane is this run's, or the lane is off) or `status: "wait"` with `position`, `ahead`, `holder` and a
  sentence. Ask again with the same `runKey` every 10 to 30 seconds to keep the place; when the run's turn
  comes it has 15 minutes to ask again and take it. Asking while holding returns go with
  `alreadyHolding: true`. Rollbacks wait only behind other rollbacks; a run in its owner's open booked slot
  goes ahead of runs without one. `503 deploy_lanes_unavailable` means V19 could not tell who else is
  deploying: do not deploy until it answers.
- `POST /api/v1/lanes/finished` `{ environment, runKey, result?: "succeeded" | "failed" | "cancelled" }`
  ends the run's hold (or takes it out of the line) and the next deploy gets its turn. Only runs the key's
  owner put in line; saying it twice answers `ended: 0`. Without it the hold lasts until the environment's
  hold limit, which raises a `deploy_lane.conflict`.
- `GET /api/v1/lanes?environment=production` shows who holds the environment and who waits, in order.

SDKs: `claimDeployLane()` / `finishDeployLane()` / `getDeployLane()` (Python `claim_deploy_lane`,
`finish_deploy_lane`, `get_deploy_lane`; Go `ClaimDeployLane`, `FinishDeployLane`; Swift `claimDeployLane`,
`finishDeployLane`). CLI: `vxl lane wait` (exit 0 on the turn, 1 on timeout), `vxl lane done`, `vxl lane status`.
### Raise a V19 change ticket from the pipeline: `/api/v1/v19-change-tickets`

Harness and Octopus pipelines open a change request before they deploy; V19 pipelines do the same with
V19's own change tickets. A key holding `change:tickets` acts as its owner (the same person its deploys run
as), so the ticket is theirs: they can't approve it, and an approver can't deploy under one they approved.
The risk, approvers, freezes, change windows and emergency and standard changes work exactly as in the apps.

```ts
const raised = await client.raiseChangeTicket({ environment: "production", title: `api@${sha}`, startsAt: "next", minutes: 60, repository: "acme/api", commit: sha, rollbackPlan: "Redeploy the previous release" });
let ticket = raised.data.ticket;
while (!ticket.standing.mayDeployNow && !ticket.standing.final) { await sleep(60_000); ticket = (await client.getChangeTicket(ticket.key)).data.ticket; }
if (ticket.standing.mayDeployNow) await client.createDeployment({ repository: "acme/api", environment: "production", ref: "main", changeTicket: ticket.key }, `api-${sha}`);
```

- `POST /api/v1/v19-change-tickets` `{ environment, title, startsAt?: "now" | "next" | ISO time, minutes? (default 60) | endsAt?,
  summary?, repository?, commit?, rollbackPlan?, testPlan?, changeType?: "normal" | "standard" | "emergency", standardChange?, emergencyReason? }`
  raises it (201). `"next"` is the first free slot in the next 14 days (`no_free_slot` if none). Raising again with the same
  title on that environment while the owner's ticket is still open returns it with `reused: true` (200), so a retried
  step never raises two. Unknown fields are refused.
- `GET /api/v1/v19-change-tickets?key=V19-12` returns the ticket with `standing`: `mayDeployNow`, `waitingFor`
  (`approval` or `window`), `final` (it will never allow a deploy: rejected, withdrawn or closed) and a `reason` sentence.
  `?environment=production` lists the owner's open tickets there.
- `DELETE /api/v1/v19-change-tickets?key=V19-12&note=…` withdraws the owner's own ticket before it closes; a key never
  withdraws anyone else's.

Approvers are told by email if they switched approval emails on, and the ticket shows in Needs you in the apps.
Every step is audited, naming the key. A ticket is used once: after a deploy under it, it closes itself from that
deploy's outcome. SDKs: `raiseChangeTicket()` / `getChangeTicket()` / `listChangeTickets()` / `withdrawChangeTicket()`
(Python `raise_change_ticket`, `get_change_ticket`, `list_change_tickets`, `withdraw_change_ticket`; Go
`RaiseChangeTicket`, `GetChangeTicket`, `ListChangeTickets`, `WithdrawChangeTicket`; Swift `raiseChangeTicket`,
`getChangeTicket`, `listChangeTickets`, `withdrawChangeTicket`).


With **One at a time per repository** on the environment, each repository has its own line there: `GET /api/v1/lanes` answers `scope: "repository"` and lists every holder in `holders`, and `--repository` decides which line the pipeline waits in.

## AI usage export (FinOps)

Pull AI usage into your cost tools with a key holding `usage:read`. `view=records` returns 50 calls per
page (provider, model, input and output tokens, settled cost in cents), newest first; page with `offset`
in steps of 50 and add `format=csv` for a spreadsheet-safe file. `view=analytics` returns the month's
totals by day and by model (or `group=provider`). Months go back 12. Responses never include prompts,
who made a call, provider costs or metadata.

```ts
const { data } = await client.getUsage({ view: "analytics", month: "2026-12" });
```

## Deployment status badges: `/api/v1/badges`

Show what is deployed where in a README, wiki or status page. An owner or admin key with `badge:manage`
publishes a badge for one repository and environment:

```bash
curl -fsS -X PUT https://visionxixlabs.com/api/v1/badges \
  -H "Authorization: Bearer $V19_ADMIN_KEY" -H "Content-Type: application/json" \
  -d '{"repository": "acme/api", "environment": "production"}'
# → { "data": { "url": "https://visionxixlabs.com/api/badges/<token>.svg", "markdown": "![Production](...)" } }
```

The badge at `/api/badges/{token}.svg` needs no sign-in and shows only the label (the environment name
unless you set `label`), the version of the latest deployment (its tag, else the short commit) and the
result: green when it succeeded, red when it failed, blue while deploying, amber when cancelled, grey
when nothing has deployed. It never shows the workspace, who deployed or anything else. It is cached for
60 seconds. The token is the only way to read it: `rotate: true` issues a new URL and stops the old one,
and `DELETE /api/v1/badges?repository=…&environment=…` revokes it. Unknown and revoked tokens get the
same grey "badge not found" image. Publishing, relabelling, rotating and revoking are audited
(`deployment_badge.*`). At most 200 badges per workspace. SDKs: `listBadges()` / `setBadge()` /
`revokeBadge()` (Python `set_badge`, Go `SetBadge`, Swift `setBadge`).

## Config contracts: `/api/v1/config-contracts`

The largest recent outages shipped a generated config or content file that deployed
fine and broke its reader: a feature file that doubled past its 200-entry limit, a
channel file with 21 fields where the reader expected 20. A config contract states
what a change target's content must look like:

```json
PUT /api/v1/config-contracts
{ "target": "bot-management/*", "format": "json", "maxEntries": 200,
  "requiredKeys": ["name", "weight"], "maxGrowthPercent": 50 }
```

`format` is `json` (entries are array items or object keys; `requiredKeys` apply to
each object), `lines` (non-empty, non-`#` lines; `fieldCount` with
`fieldDelimiter`, default `,`) or `text`. `maxBytes`, `maxEntries` and
`maxGrowthPercent` (against the target's last applied content) apply to every
format. `target` is exact or a prefix ending in `*`; the most specific match wins.
Writes need `change:contracts` on a key owned by an owner or admin and are audited
(`config_contract.created`, `.updated`, `.removed`); `GET` lists contracts with
`change:submit`.

A change to a contracted target must send `content` (up to 1 MiB) with
`POST /api/v1/changes`, and its sha256 must equal `contentHash`, so approvals and
later stages are bound to the bytes that were checked. Content that breaks the
contract is blocked with reason `contract_violation` and the exact problems in
`detail` (for example `entry 2 has 21 fields, expected 20`), even in an emergency;
`change.blocked` carries the same detail. SDKs: `setConfigContract()` /
`set_config_contract()` / `SetConfigContract(ctx)`, plus list and remove, and a
`content` option on change submission.

## Freeze-enforced cloud credentials: `/api/v1/deploy-credentials/token`

V19 is an OpenID Connect issuer (`https://visionxixlabs.com/oidc`, keys at
`/oidc/jwks`). Make your cloud's deploy role trust it, and the role can only be
assumed with a 10-minute token V19 issued. `POST /api/v1/deploy-credentials/token`
(explicit `deploy:request` scope) with `{ "environment": "production" }` returns
`{ token, expiresAt, subject, audience, issuer }`, and is refused while the
environment is frozen (`deployment_freeze_active`), outside its change window, for
an archived tenant or while production's error budget is spent. A freeze then
stops every script, person and AI agent that deploys through that role, not only
V19's deploy button. Every issue and refusal is audited.

Tag an environment `credentials:governed` to go further: tokens are issued only to
a V19 deployment of that environment that is running now (pass `deploymentId` or
`workflowRunId`), and the subject ends in `:governed`. Requiring that subject means
nothing reaches production except through V19.

```json
{ "Effect": "Allow",
  "Principal": { "Federated": "arn:aws:iam::<account>:oidc-provider/visionxixlabs.com/oidc" },
  "Action": "sts:AssumeRoleWithWebIdentity",
  "Condition": { "StringEquals": {
    "visionxixlabs.com/oidc:aud": "sts.amazonaws.com",
    "visionxixlabs.com/oidc:sub": "org:<workspace-id>:env:production:governed" } } }
```

```bash
aws sts assume-role-with-web-identity --role-arn "$ROLE_ARN" --role-session-name v19 \
  --web-identity-token "$(vxl deploy-token --env production)"
```

Use `audience` `api://AzureADTokenExchange` for an Azure federated credential, or
your workload identity pool's audience on Google Cloud. SDKs:
`getDeployCredentials()` / `get_deploy_credentials()` / `GetDeployCredentials(ctx)` /
`getDeployCredentials(environment:)`. The issuer needs field encryption configured
on the server (its signing key is stored encrypted); without it the route answers
`credential_issuer_not_configured`.

## GitHub-native deployment controls (environment tags)

Two opt-in environment tags connect V19 deployments to the repository's own GitHub
features. Both use the V19 GitHub App installation that already dispatches the run.

- `github-deployments:mirror`: when a V19 deployment of that environment finishes,
  V19 records it in the repository's GitHub Deployments tab against the exact commit
  that was built, with the final state (`success`, `failure`, or `error` when the run
  built a different commit) and a link to the workflow run. GitHub then sends its
  `deployment` and `deployment_status` events, so workflows that listen for them run.
  The mirror is best-effort and audited as `release.github_deployment_mirrored`; the
  V19 record stays the source of truth.
- `secret-scan-gate:on`: V19 refuses to deploy while the repository has open GitHub
  secret-scanning alerts (`open_secret_alerts`, with the alert numbers). Revoke the
  leaked credential and close the alert first. The gate fails closed: secret scanning
  turned off answers `secret_scanning_disabled`, and a missing app permission answers
  `secret_scanning_permission_missing`. Refusals are audited as `release.gate_refused`
  and send the `deployment.blocked` webhook.

- `repo-hardening:on`: V19 refuses to deploy from a repository whose GitHub settings
  let code reach this environment without review (`repository_not_hardened`, with every
  finding). It checks the deployed branch (the default branch for tag deploys) through
  classic branch protection and rulesets. Blocking findings: `reviews_not_required` (no
  approving review required, or zero approvals), `force_pushes_allowed`,
  `all_actions_allowed` (Actions runs any third-party action) and `push_protection_off`
  (secret-scanning push protection). Warnings, returned but not blocking:
  `admins_can_bypass`, `branch_deletion_allowed`, `status_checks_not_required`,
  `status_checks_not_strict`, `push_not_restricted`, `actions_not_sha_pinned`, and
  `actions_policy_unknown` / `push_protection_unknown` when GitHub doesn't show them.
  A missing app permission answers `repository_hardening_permission_missing`.

The secret-scan gate needs the V19 GitHub App to have read access to secret scanning
alerts. Apps installed before 1 December 2026 must approve that permission update once
on GitHub (Settings → Integrations → GitHub Apps → V19 → Review request).

## Audit log streaming: `/api/v1/audit/streams`

Push the workspace audit log to your SIEM instead of polling `/api/v1/audit/events`. A stream sends
every new security record and workflow event (deployments, gate refusals, approvals, freezes, changes)
in order, within about five minutes, with the same fields as the audit export and no detail payloads.

```bash
curl -X PUT https://visionxixlabs.com/api/v1/audit/streams \
  -H "Authorization: Bearer $V19_KEY" -H "Content-Type: application/json" \
  -d '{ "name": "splunk", "kind": "splunk_hec", "url": "https://splunk.acme.com:8088", "token": "<HEC token>", "backfillDays": 7 }'
```

- `splunk_hec`: `url` is the collector's address (V19 sends to `/services/collector/event`, sourcetype
  `v19:audit`); `token` is the HEC token.
- `datadog`: `site` is your Datadog site (`datadoghq.com`, `datadoghq.eu`, `us3.datadoghq.com`, …);
  `token` is an API key. Logs arrive with `ddsource:v19`, `service:v19-audit`.
- `elastic`: `url` is your Elasticsearch address, optionally with one data stream or index
  (`https://es.acme.com:9243/logs-v19.audit-default`, the default); `token` is an API key (the encoded
  value). V19 sends `_bulk` `create` actions with ECS fields and the event id as `_id`, so a retried batch
  never duplicates an event.
- `syslog`: `url` is `tls://host:port` (port 6514 by default). Each event is an RFC 5424 message over TLS
  with octet-counting framing, carrying a CEF record (`CEF:0|Vision XIX Labs|V19|1.0|<action>|…`) for
  QRadar, ArcSight, Sentinel, Splunk or any syslog collector. Plain UDP/TCP syslog is refused; the
  collector's certificate must be valid. No token.
- `http`: any HTTPS endpoint receives NDJSON, with `Authorization: Bearer <token>` when a token is set.
- `s3`, `azure_blob`, `gcs`: an archive in your own object storage. These take a `config` and no url,
  site or token. V19 stores no cloud key: for each batch it signs a ten-minute token from its OIDC issuer,
  and your cloud trusts that issuer for the stream's subject `org:<workspace>:audit-stream:<name>`
  (returned as `issuer` and `subject` when you list streams).
  - `s3`: `{ "bucket", "region", "roleArn", "prefix"? }`. The role trusts the issuer with audience
    `sts.amazonaws.com` and the subject above, and allows `s3:PutObject` on the prefix.
  - `azure_blob`: `{ "account", "container", "tenantId", "clientId", "prefix"? }`. Add a federated
    credential on the app registration (audience `api://AzureADTokenExchange`) and give it Storage Blob
    Data Contributor on the container.
  - `gcs`: `{ "bucket", "workloadIdentityProvider", "serviceAccount"?, "prefix"? }`. The provider is the
    full `projects/…/locations/global/workloadIdentityPools/…/providers/…` name; grant the subject (or the
    service account it impersonates) `roles/storage.objectCreator`.

  Each batch is one NDJSON object at `{prefix}v19-audit/{workspace}/YYYY/MM/DD/{first event time}_{id}.ndjson`,
  named after its first event, so a retried batch rewrites the same object instead of adding a duplicate.
  Turn on object lock or a retention policy in the bucket for write-once storage.

```bash
curl -X PUT https://visionxixlabs.com/api/v1/audit/streams \
  -H "Authorization: Bearer $V19_KEY" -H "Content-Type: application/json" \
  -d '{ "name": "archive", "kind": "s3", "config": { "bucket": "acme-audit", "region": "us-east-1", "roleArn": "arn:aws:iam::123456789012:role/v19-audit" } }'
```

Each stream keeps a cursor at the last event the destination accepted. A failed send (non-2xx, timeout,
redirect) is retried from the same event with backoff up to an hour, so nothing is skipped; the first
failure and the recovery are audited (`audit_stream.failing`, `audit_stream.recovered`). Events are sent
once they are a minute old, so one committed slightly late is not passed over. Destinations must be
public HTTPS addresses and are re-checked before every send; redirects are never followed. Tokens are
stored encrypted, never returned (`hasToken`), and never carried to a changed destination. Set
`"enabled": false` to pause. `backfillDays` (0–30, on creation) starts the stream that many days back.
At most five streams per workspace. `POST /api/v1/audit/streams?action=test&name=<stream>` sends one event
labelled `audit_stream.test` right away (the cursor does not move) and answers `502 test_not_accepted` with
the destination's reason if it refuses; the attempt is audited (`audit_stream.tested`).

Each listed stream carries `label` and `verification`. `standard` means V19 has checked that destination
type end to end; `preview` means it is built to the vendor's published API but has not yet been checked
against a live account of that product, so send a test event and confirm it arrives before you rely on it.
Today only `http` is `standard`; Splunk HEC, Datadog, Elastic, syslog/CEF and the object stores are
`preview`. The same streams can be managed in the cockpit (Audit & Security) and in the desktop app
(Settings → Audit) by an owner or admin. Writes need `audit:streams` on a key owned by an owner or admin and
are audited; `GET` needs `audit:read`. SDKs: `listAuditStreams()` / `setAuditStream()` /
`testAuditStream()` / `removeAuditStream()` (Python `set_audit_stream` / `test_audit_stream`, Go
`SetAuditStream` / `TestAuditStream`, Swift `setAuditStream` / `testAuditStream`).

## Privileged access and access reviews: `/api/v1/privileged-access`, `/api/v1/access-reviews`

**Just-in-time privileged access.** A member asks for a higher built-in role (operator, security reviewer,
finance viewer, or admin if the workspace allows it) for a limited time, with a reason and optionally a
ticket. Another owner or admin approves it (never the requester; only an owner can approve admin), and the
role applies to that person's cockpit and desktop sessions until it ends. Nothing about the membership
changes, so expiry needs no job and a failed lookup simply means no elevation. If the workspace allows it,
break-glass access starts at once for at most 60 minutes and stays flagged until another owner or admin
reviews it. API keys never inherit an elevation and can't ask for one. Off by default; owners and admins
turn it on in the cockpit (Settings → Privileged access) or the desktop app (Settings → Privileged access).

**Access review campaigns.** An owner or admin starts a review: V19 snapshots every member's role, custom
role, when they got it and when they last did something, with a keep / revoke / investigate
recommendation. Reviewers keep, revoke or change each person's access (nobody reviews themselves; only an
owner decides about an owner). Completing applies the removals and role changes in one step, refuses to
leave the workspace without an owner, revokes API keys made by removed members, and produces a
certification report signed with V19's published key. Reviews can also recur: an owner or admin sets a
schedule (every month, quarter, half-year or year, due 3–60 days after opening) in the cockpit, and V19
opens each review itself at the start of the period (14:00 UTC on the first day), never stacking one on
top of a review that is still open, and sends one reminder when a review runs past its due date. The list
response carries it as `data.schedule` (`null` when never set); Go has `GetAccessReviewSchedule()`.

```bash
curl -H "Authorization: Bearer $V19_API_KEY" https://visionxixlabs.com/api/v1/privileged-access
curl -H "Authorization: Bearer $V19_API_KEY" https://visionxixlabs.com/api/v1/access-reviews
curl -H "Authorization: Bearer $V19_API_KEY" "https://visionxixlabs.com/api/v1/access-reviews?id=<campaign id>"
```

The certification report (`format: v19.access-review-certification.v1`) lists every member with the
recommendation, the decision, who decided and what was applied. `digest.value` is the SHA-256 of the
report with keys sorted and without `digest`, `signature` and `verification`; `signature.jws` is an RS256
token over that digest (audience `v19:access-review`) that verifies against `<issuer>/jwks`. Both
endpoints need `audit:read` and are read-only. SDKs: `listPrivilegedAccess()` / `listAccessReviews()` /
`getAccessReviewCertification()` (Python `list_privileged_access` / `list_access_reviews` /
`get_access_review_certification`, Go `ListPrivilegedAccess` / `ListAccessReviews` /
`GetAccessReviewCertification`, Swift `listPrivilegedAccess` / `listAccessReviews`).

## Audit retention and legal holds: `/api/v1/audit/retention`

V19 keeps all audit history (audit events and workforce records) unless a workspace owner sets a
retention period (1 to 10 years) in the cockpit (Audit & security) or desktop app (Settings → Audit).
Shortening it, or turning it on, waits a 7-day cooling-off first. The hourly seal job then removes
history older than the period in whole sealed windows, oldest first, and only when: no active legal
hold covers the window, an audit stream has already delivered it (unless the owner turns that off),
the window still matches its seal, and the audit signing key is set. The seal itself stays, marked
with a purge signature, so `GET /api/audit/verify` still passes and a window deleted by anyone else
shows as `purge_unverified` or `events_changed`.

Owners and admins place legal holds (name, reason, optional matter and date range; open ends cover
everything, including new history). Only an owner can release one, with a note. Every change, and
every removal, is in the audit log and fires a webhook.

```bash
curl -H "Authorization: Bearer $V19_API_KEY" https://visionxixlabs.com/api/v1/audit/retention
```

Read-only, scope `audit:read`. SDKs: `getAuditRetention()` (Python `get_audit_retention`, Go
`GetAuditRetention`, Swift `getAuditRetention`).

## Scheduled evidence delivery: `/api/v1/compliance/evidence-schedules`

An owner or admin sets up a schedule in the cockpit (Insights → Scheduled evidence delivery) or the desktop
app (Settings → Audit): a framework (DORA, SOX ITGC, SOC 2 CC8.1, PCI DSS 6.5, ISO 27001 A.8.32, HIPAA
Security Rule or HITRUST CSF) and a cadence (monthly, quarterly or annual, in UTC). One hour into each new
period V19 builds the regulator evidence pack for the period that just finished, signs its digest with
V19's published key, keeps a copy for download and, if the schedule names an S3, Azure Blob or Google Cloud
Storage audit stream, writes it to
`<prefix>v19-evidence/<workspace>/<framework>/<from>_<to>_<schedule>.json` in your bucket with the same
short-lived federated identity as that stream. A bucket that refuses the upload never loses the pack: it is
kept in V19 and `evidence.delivery_failed` fires. Pausing and resuming never back-fills missed periods;
"Deliver last period now" builds one on demand. Up to 20 schedules per workspace.

```bash
curl -H "Authorization: Bearer $V19_API_KEY" https://visionxixlabs.com/api/v1/compliance/evidence-schedules
curl -H "Authorization: Bearer $V19_API_KEY" "https://visionxixlabs.com/api/v1/compliance/evidence-schedules?deliveryId=<id>"
```

A delivered pack (`format: v19.evidence-delivery.v1`) carries the full regulator pack, its SHA-256
`digest`, and `signature.jws`, an RS256 token whose claims include the framework, the period and the
digest (audience `v19:evidence-delivery`), verifiable against `<issuer>/jwks`. Coverage is measured, not
certified; your auditor decides. Read-only, scope `audit:read`. SDKs: `listEvidenceSchedules()` /
`getEvidenceDelivery()` (Python `list_evidence_schedules` / `get_evidence_delivery`, Go
`ListEvidenceSchedules` / `GetEvidenceDelivery`, Swift `listEvidenceSchedules`).

## Certificate library: `/api/v1/certificates`

Track the TLS certificates your services depend on, so none expires unnoticed. Add a certificate by
uploading its public chain, or by naming an endpoint that V19 then checks every day (a renewed
certificate is picked up on its own).

```bash
curl -X PUT https://visionxixlabs.com/api/v1/certificates \
  -H "Authorization: Bearer $V19_KEY" -H "Content-Type: application/json" \
  -d '{ "name": "api", "host": "api.acme.com", "environment": "prod", "warnDays": 30 }'
```

- `pem`: the public certificate chain, leaf first. Input that contains a private key is refused and never
  stored. V19 records the subject, issuer, names (SANs), serial, SHA-256 fingerprint, validity and whether
  each certificate in the chain is issued and signed by the next.
- `host` (and `port`, default 443): V19 resolves the name, refuses private addresses, and reads the chain
  the endpoint presents. `trusted` reports whether the public CA store trusts it; an untrusted chain is
  still tracked.
- `environment`: the environment slug the certificate serves. `warnDays` (default 30) sets the warning
  window.

`GET` lists certificates soonest expiry first, each with `level` (`ok`, `expiring`, `expired`) and
`daysLeft`; `?environment=prod` narrows the list. The daily check sends `certificate.expiring` when a
certificate enters its window and `certificate.expired` when it expires, once each, and audits both.
`DELETE ?name=` archives a certificate. At most 200 per workspace. Writes need `cert:manage` on a key
owned by an owner or admin and are audited (`certificate.added`, `certificate.updated`,
`certificate.archived`); `GET` needs `cert:read`. SDKs: `listCertificates()` / `setCertificate()` /
`archiveCertificate()` (Python `set_certificate`, Go `SetCertificate`, Swift `setCertificate`).

Tag an environment `cert-gate:on` and V19 refuses a deployment there while one of its certificates is
expired or expires within seven days (`certificate_expiring`, with the certificates). Refusals are audited
as `release.gate_refused` and send `deployment.blocked`.

## Downtime avoided: `/api/v1/insights/downtime-avoided`

`GET /api/v1/insights/downtime-avoided?from=2026-09-01&to=2026-11-30&costPerHour=300000`
(scope `audit:read`) values what the gates saved in a period with your own numbers.
Governed changes a gate stopped and whose exact content never shipped later are
valued at your change failure rate; a regression halted at a stage that reached
p% of the fleet is valued at (100 − p)% of one outage. Both are multiplied by your
recovery time and `costPerHour`. Recovery time is the median of your last 180 days
of incidents and the failure rate comes from your last 90 days of deployments
(at least 10); pass `outageHours` or `changeFailureRate` (0–1) to use your own
figures, and the response says which were measured (`422` asks for a figure it
can't measure). Refused deployments are counted, not valued, because they usually
ship once the gate clears. The response carries the formula for each part. Members
can download it from Insights. SDKs: `getDowntimeAvoided()` /
`get_downtime_avoided()` / `GetDowntimeAvoided(ctx)` / `getDowntimeAvoided(from:to:costPerHour:)`.

## Regulator evidence packs: `/api/v1/compliance/regulator-pack`

`GET /api/v1/compliance/regulator-pack?framework=dora&from=2026-10-01&to=2026-12-31`
(scope `audit:read`) maps a period's changes to one framework's change-management
controls: DORA (Delegated Regulation 2024/1774, Art. 17), SOX ITGC program change,
SOC 2 CC8.1, PCI DSS v4.0.1 6.5.1 and 6.5.4, ISO 27001 A.8.32, HIPAA Security Rule
(`hipaa`), HITRUST CSF (`hitrust`) or NIST SP 800-53 Rev. 5 CM-3 (`nist80053`). Each control
(recorded, authorized, tested, independently reviewed, emergency changes agreed, a
way back, changes made outside V19) has `covered`, `population`, `percent` and the
exact `exceptions` (`deployment:<id>`, `change:<id>`, `observed:<id>`). The pack
covers code deployments, governed config/flag/database/access changes and
unexplained audit-log changes, with a SHA-256 `digest`. Coverage is measured, not
certified. Members can also download it from Insights in the cockpit.

## Error budgets: `/api/v1/slo/samples`

Tag an environment `slo:<percent>` (for example `slo:99.9`), optionally
`slo-window:<days>` (1–90, default 30) and `slo-gate:off` to report without
blocking. Your monitoring posts hourly request counts with an `slo:report` key:

```json
POST /api/v1/slo/samples
{ "environment": "production",
  "samples": [{ "service": "checkout", "hourStart": "2026-12-01T09:00:00Z", "good": 99812, "total": 100000 }] }
```

Up to 720 samples per call; re-sending an hour replaces it. While any service has
spent its whole budget for the window, production deployments are refused with
`error_budget_exhausted` (an audited two-person emergency bypass still works).
When a service burns budget at least 14.4 times faster than allowed within two
hours of a successful deployment, the response carries `rollbackRecommended` and
V19 sends `deployment.error_budget_burn` once for that deployment.
`GET /api/v1/environments/{slug}/slo` returns each service's availability,
remaining budget, burn rates and whether deploys are blocked. `GET /api/v1/slo`
returns the same for every SLO environment, worst first (an environment whose
samples can't be read shows as `unavailable`, never as healthy), with each
service's share of the budget left (`remainingBudgetPercent`) and its last reset.
The Insights page in the cockpit shows the same view.

After the cause of a burn is fixed, an owner or admin can give a service a fresh
budget with an `slo:manage` key:

```
POST /api/v1/environments/production/slo/reset
{ "service": "checkout-api", "reason": "Bad cache config rolled back in PR 812" }
```

From then on, hours that started before the reset no longer count for that
service (`"service": "*"` resets every service), so an exhausted budget stops
holding production deploys. The reason (10 to 500 characters, no credentials) is
kept and audited, and V19 sends `slo.budget_reset`. One reset a day per service:
a second one returns 429 `reset_too_soon` with `retryAfter`.

SDKs: `reportSloSamples()` / `report_slo_samples()` / `ReportSloSamples(ctx)`,
`getErrorBudget()` / `get_error_budget()` / `GetErrorBudget(ctx)`,
`listErrorBudgets()` / `list_error_budgets()` / `ListErrorBudgets(ctx)` and
`resetErrorBudget()` / `reset_error_budget()` / `ResetErrorBudget(ctx)`.

## Release health from V19 Watch: `/api/v1/watch/signal`

V19 Watch is V19's own release-health signal, an extra option beside the monitoring tools you connect
(Datadog, Grafana, Checkly and others keep working). Set it up in the cockpit under **Watch**: a service is a
repository deployed to an environment, with HTTPS checks every 5, 15 or 60 minutes. Each check result is tied
to the release that was live when it ran; for a V19 Hosting app, real requests, server errors and latency count too.

```
GET /api/v1/watch/signal?environment=production&repository=acme/checkout
→ { "ok": true, "data": { "overall": "failing", "services": [
    { "serviceId": "...", "service": "Checkout API", "verdict": "failing",
      "reasons": ["1 check has failed the last two runs."],
      "release": { "executionId": "...", "commitSha": "9f2c...", "liveSince": "2026-12-06T13:02:11Z" },
      "probes": { "runs": 6, "failed": 3, "p95Ms": 412 }, "traffic": null, "checkedAt": "..." } ] } }
```

Verdicts: `healthy`, `degraded`, `failing` and `unknown` (too little data, never treated as healthy). `overall`
is the worst one returned. Filters `service`, `environment` (slug) and `repository` are optional. Scope:
`release_gate:read`. When a new release fails inside its watch window, Watch sends
`deployment.watch_failing` once and, if the service is set to roll back, starts the governed rollback to the
last good release as the person who turned it on (approvals, change tickets and freezes still apply).

SDKs: `getWatchSignal()` / `get_watch_signal()` / `GetWatchSignal(ctx)` / `getWatchSignal()` (Swift).

## Manage V19 Watch from code: `/api/v1/watch`

`GET /api/v1/watch` (scope `watch:read`) returns the whole Watch board: services with their verdict, checks,
per-release history, status pages, page incidents and heartbeats. Heartbeat addresses and alert destinations are
never returned.

`POST /api/v1/watch` (scope `watch:manage`) takes `{ "action": "...", ...fields }` and acts as the person who made
the key, who must still be a member allowed to apply changes. Fields and limits are the cockpit's:

| action | fields |
|---|---|
| `save_service` | `id?`, `name`, `environmentId`, `repositoryFullName`, `hostingAppId?`, `rollbackMode` (`off` or `notify`), `windowMinutes` |
| `delete_service` | `id` |
| `save_check` / `delete_check` | `serviceId`, `id?`, `name`, `url`, `method`, `expectStatusMin`, `expectStatusMax`, `mustContain?`, `timeoutMs`, `intervalMinutes`, `enabled?` |
| `save_heartbeat` | `serviceId`, `id?`, `name`, `everyMinutes`, `graceMinutes`, `enabled?` (returns the ping address once) |
| `rotate_heartbeat` / `delete_heartbeat` | `id` |
| `save_status_page` / `delete_status_page` | `id?`, `slug`, `title`, `serviceIds`, `published` |
| `post_incident` | `pageId`, `title`, `impact` (`minor`/`major`), `serviceIds`, `state?`, `message` (subscribers are emailed) |
| `update_incident` | `id`, `state`, `message` |
| `mute_service` | `serviceId`, `minutes` (0, 60, 240, 1440) |
| `run_check` | `id` (at most every 30 s; returns the result) |

Not offered through the API: alert destinations, a rollback by hand and `rollbackMode: "rollback"`
(`rollback_mode_in_cockpit`), because those act with deploy rights. Errors: `forbidden_role`,
`api_key_owner_not_member`, `invalid_action`, `not_found` (404), `too_many*`/`slug_taken`/`changed_meanwhile`
(409), `ran_recently` (429).

SDKs: `getWatch()` / `manageWatch(action, fields)` (TS), `get_watch()` / `manage_watch(action, **fields)` (Python),
`GetWatch(ctx)` / `ManageWatch(ctx, action, fields)` (Go), `getWatch()` / `manageWatch(action:fields:)` (Swift).
CLI: `vxl watch status` (exits 1 when a service is failing), `vxl watch run <check>`, `vxl watch mute <service>
--minutes 240`, `vxl watch incident --page <id> --title "…" --message "…"` (or `--update <incident>`).

## Configuration as code (read)

`GET /api/v1/config` returns the workspace's configuration in one document:
environments (tier, tags and change window), variable sets, variables with
their scope, and deployment checks in the `v19.checks/v1` file shape. Use an
API key with the `config:read` scope. It is read-only; change configuration in
the cockpit, where edits are governed and compare-and-set. Every SDK exposes
`workspaceConfig()` / `workspace_config()` / `WorkspaceConfig(ctx)`. From a terminal, `vxl config` prints a summary and
`vxl config -o v19-config.json` writes it as sorted JSON, ready to commit and
diff in a pull request.

The Terraform provider in `terraform-provider-v19` reads the same document (`data "v19_config"`) and
proposes the policy file (`resource "v19_policy"`), which a different owner or admin approves. It is
ready for the Terraform Registry; see its PUBLISHING.md.

## Stop deployments from an incident (deployment freeze)

`POST /api/v1/environments/freeze` freezes production (environments with the
prod tier) or every environment from now, for 1 to 24 hours, with a reason that
everyone who tries to deploy will see. Use an API key with the `freeze:start`
scope, for example from a PagerDuty or Opsgenie workflow when a critical
incident opens. A key can only start a freeze: ending one early stays with
workspace owners and admins on the cockpit Overview. Pass an `idempotencyKey`
(such as the incident ID plus "trigger") so a retried call within 24 hours does
not freeze again. SDKs: `freezeDeployments()` / `freeze_deployments()` /
`FreezeDeployments(ctx)`; CLI: `vxl freeze --reason "Incident 42" --hours 4`.
Freezes apply to AI agents as well as people, and send the
`deployment.freeze_started` webhook.

`POST /api/v1/change-tickets` records a Jira or ServiceNow change ticket's state
from your change system's automation (a Jira Automation rule or a ServiceNow
business rule calling V19 when the ticket changes). Use an API key with the
`change:record` scope and give it only to that automation. Body:
`{ provider: "jira" | "servicenow", ticketKey, state: "approved" | "rejected" |
"cancelled" | "closed", environment?, commit?, windowStart?, windowEnd?,
approvedBy?, url?, updatedAt? }`. Send `updatedAt` (ServiceNow `sys_updated_on`,
Jira `updated`) so deliveries that arrive out of order are ordered correctly; a
closed or cancelled ticket stays closed. An environment that requires a change
ticket (set under Governance) only deploys when the ticket's state is approved,
it covers that environment and commit when it names them, now is inside its
window, the person deploying didn't create the key that recorded the approval,
and (unless the rule is reusable) the ticket hasn't already covered a deployment
there. SDKs: `recordChangeTicket()` / `record_change_ticket()` /
`RecordChangeTicket(ctx)` / `recordChangeTicket(provider:ticketKey:state:)`.

### Start a runbook from an alert: `/api/v1/runbooks/runs`

`POST /api/v1/runbooks/runs` asks to run an executable runbook (for example a
failover or a cache flush) in one environment, from a PagerDuty, Opsgenie,
Datadog or ServiceNow workflow or a script. Use an API key with the
`runbook:request` scope; it acts as its owner, who must still be an owner,
admin or operator. Body: `{ key, environment, reason, changeTicket?, source? }`.
`source` names what asked (letters, digits, space and `_ . : # / @ -`, for
example `pagerduty:INC-42`) and is written to the audit log. Every runbook gate
applies: the runbook must allow that environment, and an archived tenant, a
freeze or closed change window, or a missing change ticket refuses the request.
A request made with a key **always waits for at least one approval** from one of
the environment's approvers other than the key's owner, even when the runbook's
steps need none, and expires after 24 hours: an alert can ask, a person decides.
The answer is `{ id, status: "awaiting_approval", requiredApprovals }`; approve
it under Runbooks in the cockpit. `GET /api/v1/runbooks/runs` lists the latest
50 runs and their state. Alerting tools retry webhooks: send the alert's id as an
`Idempotency-Key` header (8–255 characters) and a retry returns the first answer
(`X-VXL-Idempotent-Replay: true`) instead of asking approvers for a second run.
SDKs: `requestRunbookRun()` / `request_runbook_run()` /
`RequestRunbookRun(ctx)` / `requestRunbookRun(key:environment:reason:)`. CLI: `vxl runbook run --key db-failover
--env production --reason "..." --source pagerduty:INC-42` and `vxl runbook list`.

### Any change, not only code: `/api/v1/changes`

Most large outages start with a change that never went through the code
pipeline: a config file, a content update, a firewall rule, an IAM policy, a
feature flag. `POST /api/v1/changes` (scope `change:submit`) holds those changes
to the same gates as a deployment. Body: `{ environment, kind: "config" |
"feature_flag" | "policy" | "database" | "iam" | "network" | "infrastructure" |
"other", target, summary, contentHash (sha256 hex), blastRadiusPercent (1..100),
destructive?, rollbackPlan?, executorIdentity?, changeTicket?, declaredRisk?,
agentId?, emergency?, emergencyReason? }`. The response says `decision:
"allowed" | "awaiting_approval" | "blocked"` with the reason. Apply the change
only when it is allowed.

- **Risk** is computed from the facts (production, kind, destructive, reach,
  rollback plan, AI agent, failing changes, open incident, Friday afternoon).
  `declaredRisk` can raise it, never lower it. High risk needs one approval,
  critical needs two, on top of the environment's own rule.
- **Staged blast radius**: in production a first stage may reach at most 10% of
  the fleet (`blast-first:N` tag), and a wider stage of the same `contentHash`
  waits until the previous stage has run healthily for 15 minutes (`bake:M`).
  A fleet-wide first push is refused unless a second owner or admin agrees to an
  emergency within the hour.
- Freezes, change windows, change tickets and archived tenants apply as for
  deployments. Approvals are asked of the environment's approvers in the cockpit;
  the key's owner can't approve their own key's change.

- **Retries**: send a run-stable `Idempotency-Key` header (8–255 characters, for
  example `ci-$GITHUB_RUN_ID:flag-checkout`). A retry with the same key and body
  returns the first answer (`X-VXL-Idempotent-Replay: true`) instead of filing a
  second change and asking approvers twice; the same key with another body is
  refused (422). Server errors (5xx) are not kept, so a retry after one runs again.

Then report it: `POST /api/v1/changes/{id}/outcome` with `{ outcome: "applied" |
"failed" | "rolled_back", signals? }`. "applied" re-checks every gate (a freeze
that started after approval still wins). With health `signals` (p95 latency,
error rate and saturation before and after), a regression **halts** the change:
later stages are refused and `change.halted` tells your automation to roll back.
Reporting an outcome that is already recorded is answered again with
`repeated: true` and changes nothing (no gate re-check, no second approval), so a
CI step whose response was lost can simply report again.
SDKs: `submitChange()` / `submit_change()` / `SubmitChange(ctx)` /
`submitChange(environment:kind:...)`, and `recordChangeOutcome()` /
`record_change_outcome()` / `RecordChangeOutcome(ctx)`.

### Bypass detection: `/api/v1/changes/observed`

Forward your cloud audit logs and V19 flags production changes that no V19
deployment or governed change explains. `POST /api/v1/changes/observed` (scope
`change:observe`) takes `{ provider: "aws_cloudtrail" | "azure_activity" |
"gcp_audit" | "kubernetes_audit" | "launchdarkly_audit" | "cloudflare_audit" | "github_audit",
records: [up to 500 native records], cluster? }`. Tag the environment with the
account it owns (`cloud:aws-<account>`, `cloud:azure-<subscription>`,
`cloud:gcp-<project>`, `cloud:k8s-<cluster>`, `cloud:ld-<project>-<environment>`,
`cloud:cf-<account id>`, `cloud:gh-<GitHub org>`) and its deployment identities
(`deployer:<role name>`). `github_audit` keeps only actions that remove or override
a protection V19 relies on (a deployment protection rule, branch protection, a
ruleset, an admin override); those are never explained by a deployment.
A change by a deployment identity while a V19 deployment ran, or by a governed
change's `executorIdentity` while it was applied, is explained. Anything else,
including the deployment role used outside a V19 deployment, is recorded as
unexplained and sends `change.bypass_detected`. `GET
/api/v1/changes/observed?unexplained=true` lists them with a 30-day count.
SDKs: `reportObservedChanges()` / `report_observed_changes()` /
`ReportObservedChanges(ctx)`.
No forwarder is needed for AWS or Kubernetes: the CloudFormation template at
`https://visionxixlabs.com/aws/v19-change-watch.yaml` sends CloudTrail write
calls through an EventBridge API destination, the ARM template at
`https://visionxixlabs.com/azure/v19-change-watch.json` sends an Azure
subscription's successful resource changes through Event Grid (the endpoint
answers its validation handshake and reads `aeg-event-type: Notification`
batches), the Cloud Shell script at
`https://visionxixlabs.com/gcp/v19-change-watch.sh` sends a project's Admin
Activity audit log through a Logging sink and Pub/Sub push subscription to
`/api/v1/changes/observed/gcp` (no API key: the push carries a Google OIDC token
with audience `v19-change-watch:<workspace id>` for a service account in that
project, and only that project's changes are accepted), and a Kubernetes audit
webhook can post its native `EventList` batch to
`/api/v1/changes/observed?provider=kubernetes_audit&cluster=<name>`. A
Cloudflare Logpush job for the `audit_logs_v2` (or older `audit_logs`) dataset
with an HTTP destination of
`https://visionxixlabs.com/api/v1/changes/observed?provider=cloudflare_audit&account=<account id>&header_Authorization=Bearer%20<key>`
posts its gzipped NDJSON batches straight here; the job's validation upload is
accepted, batches are split into 500-record chunks, and records for another
account are refused (counted as `otherAccount`).

## Environment configuration at deploy time

Load an environment's resolved variables (workspace defaults, then variable
sets whose tag selector matches the environment, then that environment's own
overrides) in CI, and keep the fingerprint with your deployment. `sources`
says where each value came from (`workspace`, `set` or `environment`), and
`conflicts` appears when two matching sets define a key differently.
A variable can hold a secret reference instead of a value, for example
`secret://aws-sm/prod/db#password` (providers: `aws-sm`, `aws-ssm`, `gcp-sm`,
`azure-kv`, `vault`). V19 returns references unresolved and lists them under
`secretRefs`; your CI reads each one from your secret manager with its own
identity, so secrets never pass through V19. A stored value that looks like a
credential (for example a connection string with `Password=`) is never served:
its key is listed under `withheld` instead. Replace it with a secret reference.
Every SDK exposes `environmentVariables(slug)` / `environment_variables(slug)`
/ `EnvironmentVariables(ctx, slug)`. Required scope: `pipeline:read`.
Values are plain configuration; secrets stay in scoped credentials.

```bash
# GitHub Actions step: export each variable for later steps, safely.
curl -fsS -H "Authorization: Bearer $VXL_API_KEY" \
  https://visionxixlabs.com/api/v1/environments/production/variables > v19-config.json
jq -r '.variables | to_entries[] | "\(.key)<<V19EOF\n\(.value)\nV19EOF"' v19-config.json >> "$GITHUB_ENV"
echo "V19_CONFIG_DIGEST=$(jq -r .digest v19-config.json)" >> "$GITHUB_ENV"
```

## V19 Flags: OpenFeature flags with governed changes

V19 serves feature flags your app reads through [OpenFeature](https://openfeature.dev). Changing what a
flag serves is a governed `feature_flag` change: each rollout step passes the environment's freezes,
change window, change-ticket rule, approvals and staged rollout, and one approval covers every step of the
plan it was given for. LaunchDarkly and Unleash connections keep working beside it.

Read flags with a key holding `flags:read`. TypeScript has a dependency-free provider:

```ts
import { OpenFeature } from "@openfeature/server-sdk";
import { V19FlagsProvider } from "./visionxixlabs";

await OpenFeature.setProviderAndWait(new V19FlagsProvider({ apiKey: process.env.V19_FLAGS_KEY!, environment: "production" }));
const on = await OpenFeature.getClient().getBooleanValue("new-checkout", false, { targetingKey: user.id });
```

Any other language uses its OpenFeature OFREP provider with base URL `https://visionxixlabs.com` and the
headers `Authorization: Bearer <key>` and `X-V19-Environment: <environment slug>`:
`POST /ofrep/v1/evaluate/flags/{key}` (one flag) and `POST /ofrep/v1/evaluate/flags` (all flags, with
`ETag` / `If-None-Match`). A flag rolled out to part of an environment needs a `targetingKey`; the same key
always gets the same answer, and widening from 10% to 50% keeps the first 10%. On any error the SDK uses
your code default.

Change a flag with a key holding `flags:flip` (its owner needs the owner, admin or operator role):
`requestFlagChange({ flagKey, environment, enabled: true, steps: [10, 50, 100], stepMinutes: 15, reason })`
(Python `request_flag_change`, Go `RequestFlagChange`, Swift `requestFlagChange`). Report release health
with `reportFlagHealth({ environment, verdict: "unhealthy", reasons })`: every flag change there that is
rolling out, or finished within the hour, with automatic revert on, goes back to what it served before,
recorded as a governed change made by V19. `listFlags()` shows every flag and what each environment serves.

## Deployment check results

The cockpit's Checks page generates a GitHub Actions workflow that reports
each check's outcome here; you can also report from any CI. Every SDK
exposes `reportCheckResult()` / `report_check_result()` / `ReportCheckResult(ctx, …)`.
Required scope: `checks:report`. Results are evidence only: V19 did not
run the check. A retried step with the same `idempotencyKey` records once.

```bash
curl -fsS -X POST -H "Authorization: Bearer $VXL_API_KEY" -H 'Content-Type: application/json' \
  -d '{"checkKey":"health-probe","checkVersion":2,"stage":"verify","status":"passed","idempotencyKey":"run-123-1-health-probe"}' \
  https://visionxixlabs.com/api/v1/checks/results
```

For a **cost estimate** check, add `monthlyCostUsd` (Infracost's
`totalMonthlyCost`). V19 compares it with the previous estimate for a
different commit and records `failed` with `statusReason: "over_cost_limit"`
when the increase is above the check's limit, whatever status CI sent. The
response includes `recordedStatus`, `statusReason` and `monthlyCostDeltaCents`.
`monthlyCostUsd` is refused for other check kinds.

For a **security scan** check (Snyk, SonarQube, Semgrep, CodeQL or any
scanner), add `findings` with the counts by severity:
`{ "critical": 0, "high": 2, "medium": 9, "low": 30 }` (critical and high are
required). V19 applies the check's own limits and records `failed` with
`statusReason: "over_findings_limit"` when either is exceeded, whatever status CI
sent. Without `findings`, the reported status stands. `findings` is refused for
other check kinds.

Instead of counts, a security scan can send the scanner's own report as `sarif`
(a SARIF 2.1.0 log, up to 4 MB: Trivy, Semgrep, CodeQL, Snyk, Checkov, gosec and
most others write one). V19 reads every finding itself: severity from the rule's
`security-severity` (CVSS: 9.0+ critical, 7.0+ high) or else the result's level
(`error` high, `warning` medium, `note` low), skips results that aren't failures
and suppressions the tool accepted, and gives each finding a 16-character
fingerprint that stays the same when lines move. It keeps rule, file, line and
fingerprint, never code snippets. Two check settings work only with SARIF:
`newOnly: true` counts only findings the latest passing result of this check for
a different release didn't have (with nothing to compare, every finding counts
and the response says `noBaseline: true`), and `allowed` lists findings let
through until a date, one per line as `<fingerprint> <YYYY-MM-DD> <reason>`; from
the next day (UTC) the finding counts again, and an allowed finding never becomes
part of the `newOnly` baseline. A report with more than 5,000 findings is read up
to 5,000 and recorded as `error` (`sarif_truncated`) unless it is already over
the limits. The response adds `sarif` with a one-line `summary`, the counted
findings by severity and the first 50 findings. Sending `sarif` and `findings`
together is refused.

```bash
jq -n --slurpfile s trivy.sarif '{checkKey:"trivy",checkVersion:1,stage:"validate",status:"passed",releaseRef:env.GITHUB_SHA,idempotencyKey:("trivy-"+env.GITHUB_RUN_ID),sarif:$s[0]}' \
  | curl -fsS -X POST -H "Authorization: Bearer $VXL_API_KEY" -H 'Content-Type: application/json' --data-binary @- \
  https://visionxixlabs.com/api/v1/checks/results
```

For a **code coverage** check, add `coverage` with the percentages your test
runner measured: `{ "linePercent": 84.2, "branchPercent": 71 }` (line coverage
is required). V19 applies the check's own rules and records `failed` with
`statusReason: "below_minimum"` when line coverage is under `minLinePercent`, or
`"coverage_dropped"` when it fell by more than `maxDropPercent` points against the
latest passing result for a different release. A `passed` report without
`coverage` is recorded as `failed` (`coverage_missing`); CI's own `failed` or
`error` always stands. The response includes `recordedStatus`, `statusReason` and
`coverageDropPercent` (negative when coverage rose; null on the first release).
`coverage` is refused for other check kinds.

For a **build-once artifact** check, each environment's deploy job reports the
image digest it actually deployed: add `artifactDigest` (`sha256:` and 64 hex
characters), `releaseRef` (the commit) and `environmentSlug`. The first digest
reported for a release is the reference; a later report with a different digest
is recorded as `failed` with `statusReason: "digest_changed"`, whatever status CI
sent, so production always gets the exact image that staging tested. A `passed`
report without a digest is recorded as `error` (`digest_missing`).

For a **migration safety** check, add `migrationFiles`: the SQL files the change
adds, as `[{ "path": "...", "sql": "..." }]` (up to 50 files), or `null` when CI
could not collect them. V19 reads them and records `failed` with
`statusReason: "destructive_migration"` for data-losing statements without a
`-- v19:allow-destructive <reason>` marker on the line before, and
`"locking_migration"` for table-locking statements when the check blocks them.
The response includes `migrations` (counts) and `findings` (file, line, rule,
advice). The SQL itself is not stored.

## V19 Hosting folder deploys: `/api/v1/hosting/apps/{app}/deployments`

Deploy a local folder (no Git push) to its own HTTPS address on the app's preview server, like a preview: the
app's earliest environment variables, `V19_PREVIEW=1`, `V19_DEPLOY_SOURCE=cli`, never secrets or database URLs.
The newest 5 per app keep running. The key needs the explicit `deploy:request` scope; production still goes
through Git and its gates. The app must build on the server (Dockerfile or Automatic) and have a preview server.

```bash
vxl host deploy . --app web -m "try new header"   # packs the folder, uploads, follows the build, prints the URL
vxl host deploy site --app web --no-wait --json   # returns at once with the deployment id
```

The CLI leaves out `.git`, `node_modules`, build caches, `.env*` (except `.env.example`), `*.pem` and `*.key`,
plus anything in `.v19ignore` (or `.gitignore` when there is none). Limits: 50 MB compressed, 200 MB unpacked.
Exit 0 when live, 1 when the build or health check failed (or `--timeout` passed), 3 on an API error.

| Call | Body | Returns |
|------|------|---------|
| `POST /api/v1/hosting/apps/{app slug or id}/deployments` | gzip'd tar (`Content-Type: application/gzip`), optional `X-V19-Message` and `Idempotency-Key` headers | `202 { ok, data: { id, slot, status, url, sha256, label, … } }` |
| `GET /api/v1/hosting/deployments/{id}?after=<seq>` | — | `{ ok, data: { deployment, logs: [{ seq, stream, message, at }] } }` |

SDKs: `deployHostingFolder(app, archive, message?, idempotencyKey?)` / `getHostingDeployment(id, after?)` (TypeScript, Swift),
`deploy_hosting_folder(..., idempotency_key=None)` / `get_hosting_deployment` (Python), `DeployHostingFolder` /
`DeployHostingFolderIdempotent` / `GetHostingDeployment` (Go).

Retries: send `Idempotency-Key` (8–200 characters, such as the CI run id) and a retried upload of the same folder
returns the first deployment (header `X-VXL-Idempotent-Replay: true`) instead of building it again; the same key
with another folder is refused 422. A 5xx gives the key back so the retry builds.

## V19 Hosting gradual rollouts: `/api/v1/hosting/apps/{app}/canary`

When an environment has gradual rollout on (cockpit → Hosting → app → Scaling), a new release starts on a share
of the traffic and moves through its steps on a timer or by hand. Read where each environment stands, or act on
the release rolling out. The key needs `deploy:request` (explicitly, to act) and its owner must be able to deploy;
every action is audited with the key's owner.

```bash
vxl host canary --app web                               # each environment: setting, share, errors and p95 per version
vxl host canary advance --app web --env staging         # next step
vxl host canary promote --app web --env production      # all traffic to the new version
vxl host canary rollback --app web --env production     # all traffic back to the live version
```

| Call | Body | Returns |
|------|------|---------|
| `GET /api/v1/hosting/apps/{app slug or id}/canary` | — | `{ ok, data: { app, environments: [{ environment, gradualRollout: { steps, stepMinutes, autoRollback }, canary: null \| { rolloutId, commitSha, percent, step, steps, stepEndsAt, summary: { canary, stable, minutes, servedShare } } }] } }` |
| `POST /api/v1/hosting/apps/{app slug or id}/canary` | `{ environment, action: "advance" \| "promote" \| "rollback" }` | `{ ok, data: { rolloutId, state, percent } }`; `409 canary_not_running`, `409 canary_last_step`, `409 canary_changed` |

SDKs: `getHostingCanary(app)` / `actOnHostingCanary(app, environment, action)` (TypeScript, Swift),
`get_hosting_canary` / `act_on_hosting_canary` (Python), `GetHostingCanary` / `ActOnHostingCanary` (Go).

## V19 Hosting from the terminal: apps, releases and logs

Read-only, with a key that has the `hosting:read` scope. Rollbacks stay in the desktop app and cockpit, where
approvals and change tickets apply. Nothing here returns a variable value, a secret or an email address.

```bash
vxl host apps                                   # every app: environments, address, what is live and since when
vxl host ls web --env production                # releases newest first: state, commit, who, health ("2 new errors")
vxl host inspect web <release id>               # one release: address, health, what changed (GitHub), why it failed
vxl host logs web --env production --follow     # what the app prints, new lines as they arrive (Ctrl+C stops)
vxl host logs web --requests --errors           # only requests answered 5xx
```

| Method / path | Query | Response |
|---|---|---|
| `GET /api/v1/hosting/apps` | — | `{ ok, data: { apps: [{ id, slug, name, repository, environments: [{ id, slug, name, url, domains, live: null \| { releaseId, commitSha, since } }] }] } }` |
| `GET /api/v1/hosting/apps/{app}/releases` | `environment` (slug or id), `limit` 1–50 (20) | `{ ok, data: { app, releases: [{ id, environment, state, status, commitSha, commitTitle, branch, startedBy, rollback, canaryPercent, createdAt, finishedAt, reason, health }] } }` |
| `GET /api/v1/hosting/apps/{app}/releases/{id}` | — | `{ ok, data: { app, release: { …, url, health, changes: { verdict, sentence, added, removed, files, compareUrl }, failure: { title, detail, evidence } } } }` |
| `GET /api/v1/hosting/apps/{app}/logs` | `kind` runtime \| requests, `environment` (or `previews`), `level` error \| warn, `status` 5xx \| 4xx \| slow, `find`, `lines` 1–200 (100), `after` | `{ ok, data: { app, kind, lines: [...], cursor, more } }` |

`state` is `live`, `rolling_out`, `building`, `failed`, `replaced`, `removed` or `cancelled`. Logs come oldest first; pass the
answer's `cursor` as `after` to get only the lines V19 stored since. That follows the line's own number, not its
time, so a minute that reaches V19 late still shows. Without `after` you get the newest lines of the last 24 hours
(lines are kept 3 days). `changes.verdict` `not_known` means GitHub couldn't be asked, never "nothing changed".
Errors: `404 app_not_found`, `404 environment_not_found`, `404 release_not_found`, `400 invalid_kind`, `400 invalid_after`.

SDKs: `listHostingApps()` / `listHostingReleases(app, { environment, limit })` / `getHostingRelease(app, id)` /
`readHostingLogs(app, { kind, environment, level, status, find, after, lines })` (TypeScript; Swift takes the same as
named arguments), `list_hosting_apps` / `list_hosting_releases` / `get_hosting_release` / `read_hosting_logs`
(Python), `ListHostingApps` / `ListHostingReleases` / `GetHostingRelease` / `ReadHostingLogs` (Go).

### Variables from the terminal: `vxl host env`

```bash
vxl host env ls web                         # every environment's variables: value and where it comes from
vxl host env ls web --env production        # one environment; gaps say "missing here"
vxl host env pull web                       # .env.local from the first environment (development before production)
vxl host env pull web --env staging --yes   # replace an existing file; --file - prints instead
```

| Method / path | Response |
|---|---|
| `GET /api/v1/hosting/apps/{app}/env` | `{ ok, data: { app, environments: [{ id, name, slug, tier }], variables: [{ key, missingIn, values: { <environmentId>: null \| { source, secret, value } } }] } }` |

`source` is `environment`, `app_all` (the app, all environments), `app_env` (the app, that environment) or `secret`.
A V19 secret comes back with `secret: true` and `value: null`: its value never leaves V19 this way, and `env pull`
writes it as a comment (`# KEY=`) for you to fill in locally. Scope `hosting:read`; read-only.

SDKs: `listHostingEnv(app)` (TypeScript, Swift), `list_hosting_env` (Python), `ListHostingEnv` (Go).

#### Add, change or remove one variable: `vxl host env add` / `rm`

```bash
vxl host env add web FEATURE_X on --env production   # one environment (slug, name or id)
vxl host env add web LOG_LEVEL --all < level.txt     # every environment; the value comes from stdin, out of shell history
vxl host env rm web FEATURE_X --env production
```

| Method / path | Body / query | Response |
|---|---|---|
| `POST /api/v1/hosting/apps/{app}/env` | `{ key, value, environment: "<slug\|id\|name>" \| "*", plain? }` | `{ ok, data: { app, key, environment: null \| { id, name, slug }, change, message } }` |
| `DELETE /api/v1/hosting/apps/{app}/env` | `?key=KEY&environment=<slug\|id\|name>\|*` | same |

`change` is `added`, `updated`, `unchanged` or `removed`; `message` says it in one sentence. Scope `hosting:variables`,
and only a key owned by a current workspace owner or admin can use it (`hosting_admin_only` otherwise), the same people
who can change App variables in the cockpit. App variables are plain text, so a credential-looking name or value is
refused with `looks_like_secret` unless `plain: true` (`--plain`); put credentials in V19 Secrets. A change applies from
the next deploy; nothing running restarts. The value is never echoed back or written to the audit log, only the name and
where it was set. If someone saves the app's variables at the same moment the answer is `changed_meanwhile` (409); run
it again. SDKs: `setHostingVariable` / `removeHostingVariable` (TypeScript, Swift), `set_hosting_variable` /
`remove_hosting_variable` (Python), `SetHostingVariable` / `RemoveHostingVariable` (Go).


#### Variables only previews get, per branch too

Like Vercel's Preview environment variables. Every preview (pull request, `vxl host deploy` folder upload, release
address) starts from the first environment's plain values plus the app's own variables; on top of that come the
app's variables for **all previews**, then, for pull-request previews only, the ones for **that branch**. Previews
never get V19 secrets, and preview variables never reach an environment deploy.

```bash
vxl host env add web API_URL https://staging-api.example.com --preview   # every preview
vxl host env add web FEATURE_CHECKOUT_V2 on --branch feature/checkout    # only previews of that branch
vxl host env rm web FEATURE_CHECKOUT_V2 --branch feature/checkout
vxl host env ls web                                                      # ends with a Previews block
vxl host env pull web --branch feature/checkout --file -                 # what that branch's preview starts with
```

| Method / path | Body / query | Response |
|---|---|---|
| `POST /api/v1/hosting/apps/{app}/env` | `{ key, value, preview: true, branch?, plain? }` | `{ ok, data: { app, key, environment: null, preview: { branch }, change, message } }` |
| `DELETE /api/v1/hosting/apps/{app}/env` | `?key=KEY&preview=1[&branch=B]` | same |
| `GET /api/v1/hosting/apps/{app}/env` | | adds `previews: { all: {KEY: value}, branches: [{ branch, variables }] }` |

Same scope (`hosting:variables`, key of an owner or admin), the same credential check and the same audit (names only).
A branch Git would not accept is refused with `branch_invalid`; `branch` without `preview` with `preview_required`; at
most 20 branches can have their own preview variables (`too_many_branches`). In the cockpit, App variables → "Applies
to" offers **All previews** and **Previews of a branch…**.

SDKs: `setHostingPreviewVariable` / `removeHostingPreviewVariable` (TypeScript, Swift), `set_hosting_preview_variable` /
`remove_hosting_preview_variable` (Python), `SetHostingPreviewVariable` / `RemoveHostingPreviewVariable` (Go).

#### Shared variables: one value, many apps

Like Vercel's shared environment variables. A shared variable is one plain value kept once for the workspace and linked
to many apps (an analytics id, a database host). Layering, later winning: the environment's own variables, the shared
ones linked to the app (all environments, then that environment), then the app's own variables. An app's own variable
of the same name always wins, also over a shared value scoped to one environment. Scope `preview` reaches every
preview. Changes reach each linked app on its next deploy. Never secrets: those stay per app in V19 Secrets.

```bash
vxl host shared ls
vxl host shared add ANALYTICS_ID UA-12345 --apps web,api            # every environment
vxl host shared add DB_HOST db.internal --apps web,api --env production
vxl host shared add API_URL https://staging-api.example.com --apps web --preview
vxl host shared rm DB_HOST --env production
```

| Method / path | Body / query | Response |
|---|---|---|
| `GET /api/v1/hosting/shared-variables` | | `{ ok, data: { variables: [{ key, value, environment, environmentName, apps, overriddenIn, updatedAt }] } }` |
| `POST /api/v1/hosting/shared-variables` | `{ key, value, apps: ["<slug>"], environment?: "<slug>" \| "*" \| "preview", plain? }` | `{ ok, data: { key, environment, environmentName, apps, overriddenIn, created, message } }` |
| `DELETE /api/v1/hosting/shared-variables` | `?key=KEY&environment=<slug>\|*\|preview` | `{ ok, data: { key, message } }` |

GET needs `hosting:read`; POST and DELETE need `hosting:variables` and a key owned by an owner or admin. Adding the same
name and environment again replaces its value and apps. A credential-looking one is refused (`looks_like_secret`) unless
`plain: true`; at most 200 per workspace and 100 apps each. Audited by name and apps, never the value. `vxl host env ls`
and the cockpit's "What each environment gets" show these values with the source `shared`.

SDKs: `listHostingSharedVariables` / `setHostingSharedVariable` / `removeHostingSharedVariable` (TypeScript, Swift),
`list_hosting_shared_variables` / `set_hosting_shared_variable` / `remove_hosting_shared_variable` (Python),
`ListHostingSharedVariables` / `SetHostingSharedVariable` / `RemoveHostingSharedVariable` (Go).
### Custom domains from the terminal: `vxl host domains`

```bash
vxl host domains web                     # each environment's custom domains, where they stand and the exact DNS records
vxl host domains web --env production    # one environment
vxl host domains web --wait 10           # check again every 15 s until every domain is ready (exit 2 if time runs out)
```

| Method / path | Response |
|---|---|
| `GET /api/v1/hosting/apps/{app}/domains` | `{ ok, data: { app, environments: [{ id, name, slug, serverAddress, defaultAddress, domains: [{ domain, kind, step, headline, detail, zone, records: [{ type, name, value, action, now }], partner, redirectsTo, https: null \| { ok, validTo, error } }] }], count: { total, ready, needsYou }, sentence } }` |

`step` is `waiting_server`, `dns_unknown` (the lookup didn't answer in time; never reported as "no record"),
`add_record`, `fix_record`, `remove_ipv6`, `waiting_https`, `https_failed` or `ready`. `records` are exactly what to type
at the DNS provider (`name` is `@` for the bare domain; `action` add, change or remove, with what the domain answers
`now`). DNS is looked up when you ask; HTTPS is what the server last reported. Scope `hosting:read`; read-only. Adding or
removing a domain stays in the cockpit, because it changes production routing. `redirectsTo` names the app's other domain
when this one sends every visit there (a domain redirect, set in the cockpit), else `null`. SDKs: `listHostingDomains(app)`
(TypeScript, Swift), `list_hosting_domains` (Python), `ListHostingDomains` (Go).

### Promote and redeploy from the terminal: `vxl host promote` / `vxl host redeploy`

With a key that has the `deploy:request` scope. Both start an ordinary governed deploy as the key's owner, so every gate
a person meets in the cockpit applies: approvals for exactly this commit, change windows and freezes, change tickets,
branch policies and the production guard. A key never gets the emergency bypass, and its owner can't approve their own
key's deploy. Rollbacks stay in the desktop app and cockpit.

```bash
vxl host promote web --to production                  # what is live in the nearest environment below, same commit
vxl host promote web --to production --from staging   # name the source
vxl host redeploy web --env staging                   # the live branch again, so changed variables apply
vxl host redeploy web --env preview --ref feature/x   # another branch
vxl host promote web --to production --no-wait --json # return at once
```

By default the command waits: when approvals are needed it says so once and waits for them with the same
Idempotency-Key, then follows the release until it is live (exit 0) or fails (exit 1). A refusal exits 3 with the
reason in plain words. `--change-ticket V19-12` passes a change ticket; `--timeout` (1800 s) bounds the wait.

| Method & path | Body | Response |
|---|---|---|
| `POST /api/v1/hosting/apps/{app}/releases` | `{ to, from? }` (promote) or `{ environment, ref? }` (redeploy), optional `changeTicket`; header `Idempotency-Key` (8–200 characters) | `{ ok, data: { kind, environment, ref, commitSha, executionId, releaseId, fromEnvironment, message } }` |

Refusals: `404 environment_not_found` / `source_environment_not_found`, `409 nothing_to_promote`, `nothing_live`,
`no_branch`, `already_live`, `same_environment`; and from the governed deploy `409 deploy_approval_required` (with
`approvalRequestId`; approvers are asked in V19 → Deployments → Approvals), `branch_policy_promotion_commit_mismatch`
(the branch moved on since the source went live), `outside_change_window`, `deployment_freeze_active`,
`change_ticket_required`. Each carries `message`, one sentence that says what to do next. Send the same Idempotency-Key
again to pick up the deploy once approved. SDKs: `promoteHostingRelease` / `redeployHostingApp` (TypeScript, Swift),
`promote_hosting_release` / `redeploy_hosting_app` (Python), `PromoteHostingRelease` / `RedeployHostingApp` (Go).

### Cancel a release in progress

`vxl host cancel <app> <release> [--note "wrong branch"]` cancels a release that is still queued, building,
downloading its image or starting. The version serving now keeps serving. The server stops the release at its next
step: a build already running finishes first, and nothing it built starts. Servers need agent 0.21.0; an older agent
finishes the release and then puts the serving version back. Cancelling never starts, approves or rolls back anything.

| Method & path | Body | Response |
|---|---|---|
| `POST /api/v1/hosting/apps/{app}/releases/{id}/cancel` | `{ note? }` (up to 200 characters) | `{ ok, data: { releaseId, state: "cancelled", effect } }` |

Scope `deploy:request` (explicit), owned by a member who can deploy; audited as `hosting.deploy_cancelled` with the key's
owner. Refusals: `404 app_not_found` / `release_not_found`, `409 not_in_progress` (it already finished) and
`rollout_changed` (it moved on while you asked). SDKs: `cancelHostingRelease` (TypeScript, Swift),
`cancel_hosting_release` (Python), `CancelHostingRelease` (Go).

## Webhook signature verification

When you register a webhook endpoint, the platform returns a `secret`
ONCE. The integrator stores that secret and uses it to verify every
delivery's `X-VXL-Signature` header.

The canonical signed payload is `"<X-VXL-Timestamp>.<rawBody>"`. Every
SDK ships a `verifyWebhookSignature` helper that:

1. Recomputes HMAC-SHA256(secret, payload).
2. Compares constant-time against the header.
3. Rejects timestamps outside a ±5 minute window (replay protection).

### Swift
```swift
let ok = VisionXIXLabs.verifyWebhookSignature(
    rawBody: rawBody,
    signatureHex: req.headers["X-VXL-Signature"]!,
    timestampSec: Int(req.headers["X-VXL-Timestamp"]!)!,
    secret: endpointSecret
)
```

### TypeScript
```ts
const ok = await verifyWebhookSignature({
  rawBody,
  signatureHex: req.headers["x-vxl-signature"] as string,
  timestampSec: parseInt(req.headers["x-vxl-timestamp"] as string, 10),
  secret: endpointSecret,
});
```

### Python
```python
ok = verify_webhook_signature(
    raw_body=request.body.decode(),
    signature_hex=request.headers["X-VXL-Signature"],
    timestamp_sec=int(request.headers["X-VXL-Timestamp"]),
    secret=endpoint_secret,
)
```

### Go
```go
ok := visionxixlabs.VerifyWebhookSignature(
    rawBody,
    req.Header.Get("X-VXL-Signature"),
    timestampSec,
    endpointSecret,
    0, // 0 → default tolerance of 300s
)
```

## Idempotency

`POST /api/v1/pipelines/runs` accepts an optional **`Idempotency-Key`**
header. When supplied, the platform deduplicates retries:

| Scenario | Response |
|----------|----------|
| First call with key `K` | 202 + new run; result cached for 24h |
| Same key `K` + same body | 200 with `X-VXL-Idempotent-Replay: true` |
| Same key `K` + different body | 422 `body_mismatch` |
| Same key `K` while first call still processing | 409 `in_flight` |
| After 24h, same key `K` | 202 + new run (cache expired) |

Key format: 8–255 characters from `[A-Za-z0-9_\-./:]` (UUIDs, ULIDs,
nanoid, namespaced like `ci_job:12345`).

```bash
curl -X POST https://visionxixlabs.com/api/v1/pipelines/runs \
  -H "Authorization: Bearer vxlk_live_..." \
  -H "Idempotency-Key: 9c5b94b1-35ad-49bb-b118-8e8fc24abf80" \
  -d '{ "pipelineId": "ai_coding", ... }'
```

This is critical for CI runners where a transient network failure
could otherwise fire two pipeline runs.

## Python CLI (`vxl`)

The Python SDK ships with a full command-line tool — single-file, stdlib-only,
designed to drop into CI:

```bash
# One-time install
chmod +x sdk/python/vxl_cli.py
ln -s "$(pwd)/sdk/python/vxl_cli.py" /usr/local/bin/vxl

# Auth
export VXL_API_KEY="vxlk_live_…"
```

### Subcommands

```bash
vxl whoami                                # confirm key + workspace + quota
vxl gate                                  # release-gate; exit 1 on BLOCKED
vxl trigger --repo acme/example "Add /healthz route"
vxl runs list --status running --limit 5
vxl runs get <runId>
vxl listen --port 8080 --secret <endpoint-secret>
vxl ask deploy --target acme/web --env production --summary "Ship v2" --wait 900   # exit 0 only when approved
vxl outcome <requestId> succeeded --detail "deployed v2"
vxl deploy --repo acme/api --env production --ref main --idempotency-key "ci-$RUN_ID" --wait   # governed deploy; exit 3 on a gate refusal
vxl runbook run --key db-failover --env production --reason "Primary DB unreachable" --source pagerduty:INC-42   # waits for a person's approval
vxl runbook list                           # latest runbook runs and their approvals
vxl host deploy ./site --app web -m "try new header"   # V19 Hosting: deploy a folder to its own HTTPS address
```

`vxl deploy` runs the deployment through V19 itself (every gate, acting as the key's owner), instead of asking first and deploying from your script. A refusal exits 3 with the gate's code, for example `deploy_approval_required`; rerun with the same `--idempotency-key` after people approve.

CI recipe: `vxl ask deploy --target acme/web --env production --summary "Ship $GIT_SHA" --file $(git diff --name-only origin/main) --wait 1800 && ./deploy.sh` waits for a workspace admin (not the key's creator) to approve. It exits 1 if the request is denied, rejected or still pending at the timeout.

### Stable exit codes (for CI scripts)

| Code | Meaning |
|------|---------|
| 0 | success |
| 1 | command-level failure (gate blocked, run failed) |
| 2 | bad CLI invocation (missing args) |
| 3 | API error (4xx/5xx — message printed to stderr) |
| 4 | network / transport error |
| 5 | webhook signature verification failed |

### CI deploy-gate recipe

```bash
# Refuse to deploy when the eval-gate is blocked.
if ! vxl gate; then
    echo "::error::Quality gate blocked deployment."
    exit 1
fi
```

### Local webhook receiver

`vxl listen` runs a local HTTPS-capable listener that verifies every inbound
delivery's HMAC-SHA256 signature. Useful when developing your webhook handler:

```bash
vxl listen --port 8080 --secret <endpoint-secret> --verbose
# → [14:32:18]  VALID   pipeline.run_completed   attempt=1   event_id=evt_abc
#     runId: run_xyz123
#     pipelineId: ai_coding
#     status: succeeded
```

The listener emits VALID/INVALID badges per delivery; invalid signatures get a 401 response (so misconfigured secrets get caught immediately).

Every subcommand supports `--json` for piping into `jq`.

## Endpoints covered

| Endpoint                          | Required scope        | SDK method            |
|-----------------------------------|-----------------------|-----------------------|
| `GET  /api/v1/whoami`             | any read-class        | `whoami()`            |
| `GET  /api/v1/release-gate`       | `release_gate:read`   | `releaseGate()`       |
| `GET  /api/v1/environments/{slug}/variables` | `pipeline:read` | `environmentVariables()` |
| `GET  /api/v1/config` | `config:read` | `workspaceConfig()` / `workspace_config()` / `WorkspaceConfig(ctx)` |
| `POST /api/v1/checks/results`     | `checks:report`       | `reportCheckResult()` |
| `POST /api/v1/environments/freeze` | `freeze:start`       | `freezeDeployments()` / `freeze_deployments()` / `FreezeDeployments(ctx)` |
| `POST /api/v1/change-tickets`     | `change:record`       | `recordChangeTicket()` / `record_change_ticket()` / `RecordChangeTicket(ctx)` |
| `POST /api/v1/deployments`        | `deploy:request`      | `createDeployment()` / `create_deployment()` / `CreateDeployment(ctx)`; needs `Idempotency-Key` |
| `GET /api/v1/deployments/{id}`    | `deploy:request`      | `getDeployment()` / `get_deployment()` / `GetDeployment(ctx)` |
| `POST /api/v1/deployments/{id}/cancel` | `deploy:request` | `cancelDeployment()` / `cancel_deployment()` / `CancelDeployment(ctx)` |
| `POST /api/v1/deployments/{id}/retry`  | `deploy:request` | `retryDeployment()` / `retry_deployment()` / `RetryDeployment(ctx)`; failed jobs only, same commit, within 24h, re-checks the change window |
| `GET/POST /api/v1/deployments/{id}/outputs` | `deploy:outputs` | `getDeploymentOutputs()` / `recordDeploymentOutputs()` (and Python/Go/Swift equivalents) |
| `GET/POST /api/v1/deployments/{id}/annotations` | `deploy:annotate` | `getDeploymentAnnotations()` / `annotateDeployment()` (and Python/Go/Swift equivalents) |
| `GET /api/v1/deployments?tag=` | `deploy:annotate` | `findDeploymentsByTag()` (and Python/Go/Swift equivalents) |
| `GET/POST /api/v1/deploy-slots`, `PATCH/DELETE /api/v1/deploy-slots/{id}` | `deploy:slots` | `getDeploySlots()` / `bookDeploySlot()` / `changeDeploySlot()` / `endDeploySlot()` / `cancelDeploySlot()` (and Python/Go/Swift equivalents) |
| `POST /api/v1/slo/samples`       | `slo:report`          | `reportSloSamples()` / `report_slo_samples()` / `ReportSloSamples(ctx)`; ≤ 720 hourly samples |
| `GET /api/v1/environments/{slug}/slo` | `slo:report`      | `getErrorBudget()` / `get_error_budget()` / `GetErrorBudget(ctx)` |
| `GET /api/v1/slo`                | `slo:report`          | `listErrorBudgets()` / `list_error_budgets()` / `ListErrorBudgets(ctx)`; every SLO environment, worst first |
| `POST /api/v1/environments/{slug}/slo/reset` | `slo:manage` | `resetErrorBudget()` / `reset_error_budget()` / `ResetErrorBudget(ctx)`; owner or admin key, reason, once a day per service |
| `POST /api/v1/changes`            | `change:submit`       | `submitChange()` / `submit_change()` / `SubmitChange(ctx)`; `GET` lists recent changes |
| `POST /api/v1/changes/{id}/outcome` | `change:submit`     | `recordChangeOutcome()` / `record_change_outcome()` / `RecordChangeOutcome(ctx)` |
| `POST /api/v1/changes/observed`   | `change:observe`      | `reportObservedChanges()` / `report_observed_changes()` / `ReportObservedChanges(ctx)`; `GET ?unexplained=true` lists them |
| `GET  /api/v1/compliance/regulator-pack` | `audit:read` | `getRegulatorPack()` / `get_regulator_pack()` / `GetRegulatorPack(ctx)`; `framework=dora\|sox\|soc2\|pci\|iso27001`, `from`, `to` |
| `GET  /api/v1/audit/events`       | `audit:read`          | SIEM polling: oldest first, `cursor`/`nextCursor`, `since`, `limit` ≤ 1000; `Accept: application/x-ndjson` for NDJSON |
| `GET  /api/v1/insights/delivery`  | `pipeline:read`       | Delivery metrics per repository for BI tools: `windowDays` 7–90 (default 30); `format=csv` or `Accept: text/csv` for CSV. Each repository has `medianLeadTimeSeconds` (commit to successful deployment) and `leadTimeSamples`; lead time counts only runs where V19 recorded the timestamp of the exact deployed commit, so older runs and unbound runs are left out (`leadTime: "exact_commit_only"`) |
| `GET  /api/v1/compliance/change-report` | `audit:read` | Change-management report for GRC tools: every recorded deployment in `from`–`to` (YYYY-MM-DD, ≤ 366 days) with branch policy, review evidence, blocking checks, emergency bypass, outcome and exceptions; SHA-256 `digest`. `format=csv` for CSV |
| `GET  /api/v1/policy`             | `policy:propose`      | `getPolicy()` / `get_policy()` / `GetPolicy(ctx)` |
| `POST /api/v1/policy/requests`    | `policy:propose`      | `proposePolicy()` / `propose_policy()` / `ProposePolicy(ctx)` / `proposePolicy(document:)`; a different admin approves before it applies |
| `GET  /api/v1/policy/requests/{id}` | `policy:propose`    | `getPolicyRequest()` / `get_policy_request()` / `GetPolicyRequest(ctx)` / `policyRequest(id:)` |
| `POST /api/v1/pipelines/runs`     | `pipeline:trigger`    | `startCodingRun()`    |
| `GET  /api/v1/pipelines/runs/{id}`| `pipeline:read`       | `pipelineRun(id)`     |
| `POST /api/v1/pipelines/runs/{id}/decide` | `pipeline:trigger` | `decideApproval(id, ...)` |
| `GET  /api/v1/connectors/health`  | `pipeline:read`       | `connectorsHealth()`  |
| `GET  /api/v1/events/stream`      | `pipeline:read`       | SSE — use `fetch + ReadableStream` (EventSource doesn't support Bearer auth) |
| `POST /api/v1/governance/check`   | `governance:read`     | `checkAgentAction()` / `check_agent_action()` / `CheckAgentAction()` |
| `POST /api/v1/governance/requests`| `governance:request`  | `requestAgentApproval()` / `request_agent_approval()` / `RequestAgentApproval()` |
| `GET  /api/v1/governance/requests/{id}` | `governance:read` | `getAgentApproval(id)` / `get_agent_approval()` / `GetAgentApproval()` |
| `POST /api/v1/governance/requests/{id}/outcome` | `governance:request` | `recordAgentOutcome()` / `record_agent_outcome()` / `RecordAgentOutcome()` |
| `POST /api/v1/governance/emergency-changes` | `governance:request` | `reportEmergencyChange()` / `report_emergency_change()` / `ReportEmergencyChange()`: a release the V19 gate let through under the workspace's outage fallback rule while V19 was unreachable; V19 checks the signed rule and records an emergency change for an owner or admin to review (see /docs/break-glass) |
| `POST /api/v1/governance/requests/{id}/credentials` | `governance:request` | `getAgentCredentials()` / `get_agent_credentials()` / `GetAgentCredentials()`: one short-lived OpenID Connect token (subject `org:<workspace>:env:<slug>:agent`, 10 minutes) for a person-approved `deploy`, `infra_change`, `data_migration` or `run_command` in a named environment, once per request, subject to freezes, change window and error budget |
| `POST /api/v1/deploy-credentials/token` | `deploy:request` | `getDeployCredentials()` / `get_deploy_credentials()` / `GetDeployCredentials(ctx)` / `vxl deploy-token` |
| `GET/PUT/DELETE /api/v1/config-contracts` | `change:submit` (read), `change:contracts` (write) | `listConfigContracts()` / `setConfigContract()` / `removeConfigContract()` (and Python/Go/Swift equivalents) |
| `GET/PUT/POST/DELETE /api/v1/audit/streams` | `audit:read` (read), `audit:streams` (write, test) | `listAuditStreams()` / `setAuditStream()` / `testAuditStream()` / `removeAuditStream()` (and Python/Go/Swift equivalents) |
| `GET /api/v1/privileged-access` | `audit:read` | `listPrivilegedAccess()` (and Python/Go/Swift equivalents) |
| `GET /api/v1/access-reviews` | `audit:read` | `listAccessReviews()` / `getAccessReviewCertification()` (and Python/Go equivalents) |
| `GET /api/v1/audit/retention` | `audit:read` | `getAuditRetention()` (and Python/Go/Swift equivalents) |
| `GET /api/v1/compliance/evidence-schedules` | `audit:read` | `listEvidenceSchedules()` / `getEvidenceDelivery()` (and Python/Go equivalents; Swift `listEvidenceSchedules`) |
| `GET/POST /api/v1/runbooks/runs` | `runbook:request` | `listRunbookRuns()` / `requestRunbookRun()` (and Python/Go/Swift equivalents); always waits for a person's approval |
| `GET /api/v1/flags`, `POST /api/v1/flags/flips`, `POST /api/v1/flags/signals` | `flags:read` (list), `flags:flip` (change, signals) | `listFlags()` / `requestFlagChange()` / `reportFlagHealth()` (and Python/Go/Swift equivalents); `POST /flags/flips` takes an optional `Idempotency-Key` (`RequestFlagChangeIdempotent` in Go) |
| `POST /ofrep/v1/evaluate/flags[/{key}]` | `flags:read` | `V19FlagsProvider` (TypeScript) or any OpenFeature OFREP provider |
| `GET /api/v1/usage` | `usage:read` | `getUsage()` / `get_usage()` / `GetUsage(ctx)` / Swift `getUsageRecords()` |
| `GET/PUT/DELETE /api/v1/badges` | `badge:manage` (writes need an owner or admin key) | `listBadges()` / `setBadge()` / `revokeBadge()` (and Python/Go/Swift equivalents) |
| `GET /api/badges/{token}.svg` | none (public, token-addressed) | Embed the URL in a README |
| `GET/PUT/DELETE /api/v1/certificates` | `cert:read` (read), `cert:manage` (write) | `listCertificates()` / `setCertificate()` / `archiveCertificate()` (and Python/Go/Swift equivalents) |
| `GET  /api/v1/insights/downtime-avoided` | `audit:read` | `getDowntimeAvoided()` / `get_downtime_avoided()` / `GetDowntimeAvoided(ctx)` |
| `POST /api/v1/mcp`                | per tool (see below)  | MCP server: use your agent's MCP client, not the SDK |

### Agent governance gateway (MCP)

Let any AI agent (Cursor, Claude Code, Codex, your own) ask Axiom before it acts. A workspace owner or admin creates a key on **Control → API keys** (governance and read scopes only, expiring in at most 90 days). Then add a remote MCP server:

```json
{ "mcpServers": { "axiom": { "url": "https://visionxixlabs.com/api/v1/mcp", "headers": { "Authorization": "Bearer vxlk_live_..." } } } }
```

| Tool | Scope | Use |
|---|---|---|
| `axiom_check_policy` | `governance:read` | allow / require_approval / deny, with reasons. Stores nothing. |
| `axiom_request_approval` | `governance:request` | Low risk is allowed at once; consequential actions wait for an admin. |
| `axiom_get_approval` | `governance:read` | Proceed only when `mayProceed` is `true`. Approvals expire after 24h. |
| `axiom_record_outcome` | `governance:request` | `succeeded` / `failed` / `abandoned`, once. |
| `axiom_get_credentials` | `governance:request` | After a person approves an action in a named environment: one short-lived token for your cloud instead of a stored key. |

Pass optional `model` and `tools` (up to 20 names) to fill the request's change passport; they are recorded with the request and shown to reviewers, and never change what is approved. Each request is also sorted into a review lane by blast radius; wide or sensitive production changes need two different admins. Pass optional `changedFiles` (paths) and Axiom adds a change impact preview: changes touching migrations, CI, auth, infrastructure or secrets, or with a wide blast radius, always need approval. Production secret reads and production deletes are always denied. Use `actionKind: "flag_change"` before turning a feature flag on or off or changing its rollout: it is allowed outside production, needs approval in production and is denied while production is frozen. A workspace's reviewed release autopilot rule can allow contained `deploy` requests to development or staging without review (never production). The admin who minted the key cannot approve its requests. Agents self-report their actions, so this is a cooperative control point, not a sandbox.

### Approval decide — quorum semantics

Pipeline approval gates default to **two-person review** (`requiredApprovers=2`).
A single `decideApproval(...)` call records ONE vote and returns
`isTerminal: false`. A second distinct `approverUserId` must call the same
endpoint before the projected quorum tips and the run advances. The
desktop app and CI integrations both share this contract — no surface
can single-handedly approve a gate.

```bash
curl -X POST https://visionxixlabs.com/api/v1/pipelines/runs/$RUN_ID/decide \
  -H "Authorization: Bearer vxlk_..." \
  -H "Content-Type: application/json" \
  -d '{"decision":"approved","reason":"reviewed diff + rollback plan"}'
```

Response:

```json
{
  "ok": true,
  "runId": "ckpipe...",
  "approvalId": "apr_pipe_...",
  "vote": "approved",
  "snapshotStatus": "pending",
  "approvedCount": 1,
  "rejectedCount": 0,
  "requiredApprovers": 2,
  "isTerminal": false,
  "decidedAt": null,
  "stageTransitioned": false
}
```

## Error handling

Every SDK raises a typed error on non-2xx responses with:
- the HTTP status
- the closed-union `error` code (e.g. `quota_exhausted`, `missing_scope`,
  `unknown_token`, `ip_not_allowed` (403: the key has an IP allowlist and the
  request came from outside it), `parse_failed`)
- the optional `retry_after_seconds` (from the `Retry-After` header on
  429s — back off until the next monthly reset)

## Webhook event types

The platform delivers these closed-union `X-VXL-Event-Type` values:

```
release_gate.passed                pipeline.run_started        api_key.created
release_gate.blocked               pipeline.run_completed      api_key.revoked
eval.regression_detected           pipeline.run_failed         billing.threshold_crossed
eval.run_completed                 pipeline.stage_failed       billing.quota_exhausted
pipeline.stage_decision_recorded   coding.pr_opened            connector.health_changed
coding.lint_failed                 coding.test_failed          airflow.action_proposed
airflow.automation_succeeded       airflow.automation_failed
agent_gateway.request_pending      agent_gateway.request_decided
agent_gateway.outcome_recorded     audit.integrity_failed
api_key.rotated                    api_key.expiring
workspace.access_requested         deployment.blocked          webhook.ping
deployment.freeze_started          deployment.freeze_ended     deployment.rolled_back
change.blocked                     change.halted               change.bypass_detected
change.watch_silent
deployment.cancelled               deployment.retried          deployment.error_budget_burn
deployment.watch_failing
watch.check_down
watch.check_recovered
deployment.succeeded               deployment.failed
certificate.expiring               certificate.expired         slo.budget_reset
access.elevation_requested         access.elevation_activated  access.break_glass
access.review_completed            audit.retention_purged      audit.legal_hold_placed
audit.legal_hold_released          evidence.pack_delivered     evidence.delivery_failed
identity.scim_provisioned          identity.scim_deprovisioned identity.scim_reactivated
status.incident_updated            status.maintenance_updated
access.review_started              access.review_overdue       security.network_access_blocked
security.alert_raised              deploy_lane.turn            deploy_lane.conflict
deploy_slot.booked                 deploy_slot.changed         deploy_slot.cancelled
deploy_slot.opening                deploy_slot.missed
```

`deploy_slot.*` come from the deploy calendar. Every one carries `{ slotId, environmentId, environment,
title, repositoryFullName, ref, startsAt, endsAt, opensAt, bookedBy, seriesId }` (never the note).
`booked` adds `verdict` and `series` (`{ every, slots, skipped }` for a repeating booking, one event for its
first slot), `changed` adds `changed` (field names), `changedBy`, `verdict` and `endedEarly`, `cancelled`
adds `cancelledBy` and `cancelled` (how many). `opening` fires once per slot when it opens (15 minutes before
its start); the holder also gets one email unless a pipeline booked it or it was booked within 30 minutes of
opening. `missed` fires once when a slot ended and no deploy went out in it or in the 2 hours after.
`V19_SLOT_SIGNALS=off` stops `opening` and `missed`.

`deploy_lane.turn` and `deploy_lane.conflict` come from deploy lanes (one deploy at a time per
environment). `deploy_lane.turn` fires when it is a deploy's turn: `{ environmentId, environment,
claimId, actor, repositoryFullName, source ("v19_deploy" | "github_run" | "external_gate" | "pipeline") }`. `deploy_lane.conflict`
fires when deploys may have run over each other: `{ environmentId, environment, conflict ("overlap"
| "hold_expired" | "released_by_admin"), summary, ... }` (`executionIds` for an overlap; `claimId`,
`repositoryFullName`, `runId`, `actor` otherwise). An overlap is raised once per pair of V19 deploys.

`status.incident_updated` and `status.maintenance_updated` report V19's own public status page
(visionxixlabs.com/status) to every endpoint subscribed to them. An incident event fires when an
incident opens, gets an update or resolves, automatic or published by V19: `{ incidentId, notice
("opened" | "updated" | "resolved"), title, impact, status, components, startedAt, update: { status,
body, at }, url }`. A maintenance event fires when a window is scheduled, an hour before, at the
start, at the end or when cancelled: `{ maintenanceId, notice ("scheduled" | "reminder" | "started"
| "completed" | "cancelled"), title, body, components, scheduledFor, scheduledUntil, url }`. They are
queued and sent by the regular delivery run with the usual signing and retries.

`certificate.expiring` and `certificate.expired` fire from the daily certificate check, once per
certificate and level: `{ name, environment, subject, source, host, notAfter, daysLeft }`.

`deployment.cancelled` and `deployment.retried` fire when someone cancels a
running deployment or re-runs a failed one's failed jobs: `{ deploymentExecutionId,
environmentId, repositoryFullName, commitSha }`. An automatic retry (environment tag `auto-retry:N`)
adds `automatic: true`, `attempt` and `failedConclusion`.

`deployment.succeeded` and `deployment.failed` fire once when a deployment
finishes: `{ deploymentExecutionId, environmentId, repositoryFullName, commitSha,
ref, conclusion, workflowUrl, tags }`. A success adds `nextEnvironments`: the
environments whose branch policy promotes from this one, and `outputs`: the values
the workflow reported. To promote, call
`POST /api/v1/deployments` for each with `promotedFromExecutionId` set to
`deploymentExecutionId` (`vxl deploy --promoted-from <id>`); the next stage's gates (approvals, windows, checks, error
budget, risk) all apply. V19 never promotes without that request.

`deployment.error_budget_burn` fires once per deployment when a service starts
spending its error budget at least 14.4x too fast within two hours of it:
`{ deploymentExecutionId, environmentId, environment, repositoryFullName,
commitSha, services }`. Roll it back.

`watch.check_down` fires when a V19 Watch check failed several runs in a row (two unless the workspace changed it), at any
time, and `watch.check_recovered` when it passes again. Their data is `{ type: "watch.alert", id, state, service, environment,
check, host, failure, statusCode, startedAt, resolvedAt, commitSha, summary, url, at }`; the host only, never the full address.

`deployment.watch_failing` fires once per service and deployment when V19 Watch finds a new release failing
inside its watch window: `{ deploymentExecutionId, environmentId, repositoryFullName, commitSha, serviceId,
service, reasons, action ("notify" | "rollback"), outcome, rollbackExecutionId }`. `outcome` is `notified`,
`rollback_started`, `rollback_waiting_approval` (the rollback needs an approval for the earlier commit first),
`rollback_refused`, `no_earlier_release` or `actor_unavailable`.

`slo.budget_reset` fires when an owner or admin resets an error budget:
`{ environmentId, environment, service, reason, resetAt, wasExhausted }` (`service` is
`"*"` when every service was reset).

`change.blocked` fires when a change submitted to `/api/v1/changes` is refused at
a gate: `{ changeId, environmentId, target, reason }`. `change.halted` fires when
a change's health regressed after it was applied: `{ changeId, environmentId,
target, reasons, rollbackPlan }`. `change.bypass_detected` fires for an
unexplained production change in an audit log: `{ observedChangeId,
environmentId, provider, actor, action, resource, occurredAt, reason }`.
`change.watch_silent` fires from a daily check when a watched account (an
environment tagged `cloud:`) has sent no audit-log change for 7 days, or none a
day after it was set up, once per silence with a reminder every 30 days:
`{ environmentId, environment, accounts, state: "quiet" | "never", lastSeenAt }`.

`deployment.freeze_started` fires when an owner or admin freezes deployments
from the cockpit Overview. Payload: `{ reason, environments, scope, endsAt }`.
`deployment.freeze_ended` fires when a freeze is ended early, with
`{ reason, environments }`.

`deployment.rolled_back` fires when someone rolls an environment back to an
earlier successful deployment from the desktop app. Payload:
`{ environmentId, repositoryFullName, executionId, rolledBackTo, replaced, commitSha, digest }`.

`webhook.ping` is the test delivery an owner or admin sends with **Send test**
on the Webhooks page. It is sent once, never retried, and carries
`{ webhookName, message }`. Check its signature like any other delivery.

`deployment.blocked` fires when a release gate refuses a desktop deployment:
outside the environment's change window, during a freeze, while a stability
warning needs a reason, or when blocking checks or the previous ring have not
passed. Payload: `{ environmentId, repositoryFullName, reason }`, plus
`nextOpen` or `freezeReason` when they apply.

`agent_gateway.request_pending` fires when an agent's action needs a human
decision. Payload: `{ requestId, agentName, actionKind, environment, target,
riskLevel, expiresAt, reviewUrl }`. Route it to Slack or a pager so approvers
see it. `agent_gateway.request_decided` carries `{ decision, decidedByUserId }`,
and `agent_gateway.outcome_recorded` carries the agent's self-reported outcome.
`audit.integrity_failed` fires when audit verification finds an edited,
deleted or inserted event or a broken seal chain. It lists the failed seals.
`workspace.access_requested` fires when a member asks Ask Axiom for a higher role.
Payload: `{ requestedRole, currentRole, reviewUrl }`. Admins decide on Members, and
nothing changes automatically.

`access.elevation_requested` fires when a member asks for time-limited higher access.
Payload: `{ grantId, userId, role, minutes, reason, ticket }`. Another owner or admin
decides in Settings → Privileged access. `access.elevation_activated` fires when it is
approved and starts (`{ grantId, userId, role, expiresAt, approvedByUserId }`), and
`access.break_glass` when someone activates break-glass access without an approver
(`{ grantId, userId, role, expiresAt, reason }`); it stays flagged until reviewed.
`access.review_started` fires when an access review opens, by hand or from the workspace's recurring
schedule: `{ campaignId, name, dueAt, members, scheduled }`. `access.review_overdue` fires once when
an open review passes its due date: `{ campaignId, name, dueAt, pending, total }` (owners and admins
also get one email). `access.review_completed` fires when an access review is completed:
`{ campaignId, name, kept, revoked, changed, digest, signed }`.

`audit.retention_purged` fires when the hourly retention run removes audit history older than the
workspace's retention period: `{ windows, events, records, retentionDays, cutoff, heldWindows }`.
The removed windows' seals stay and are marked with a signed purge marker, so verification still
passes. `audit.legal_hold_placed` (`{ holdId, name, matter, fromDate, toDate, placedByUserId }`) and
`audit.legal_hold_released` (`{ holdId, name, releasedByUserId, note }`) fire when an owner or admin
places a hold or an owner releases one.

`evidence.pack_delivered` fires when a scheduled (or run-now) regulator evidence pack is signed
and stored, and written to your bucket when the schedule has one. `evidence.delivery_failed`
fires when the pack couldn't be built, or was kept in V19 because the bucket refused it. Payload:
`{ deliveryId, scheduleId, name, framework, period, from, to, status, digest, signed, objectKey,
error, downloadPath }`.

`identity.scim_provisioned`, `identity.scim_deprovisioned` and `identity.scim_reactivated` fire after
your identity provider's SCIM change is saved (never for a change that was rolled back):
`{ identityId, externalId, userName, active }`. Deprovisioning adds `{ sessionsRevoked,
membershipSuspended, keysRevoked }`; a user brought back after a delete adds `restoredAfterDelete`.
Reactivation never restores access by itself; an owner or admin re-admits the person.

`security.network_access_blocked` fires when the workspace network allow list is enforced and a
person (cockpit or desktop app) or an API key connects from outside it: `{ subject, ip, surface
("browser" | "desktop" | "api_key") }`. `subject` is a user id or `api_key:<id>`. It fires on the
first refusal for that person, address and surface, then at most once an hour while it continues.

`security.alert_raised` fires once per sensitive change, within about five minutes: someone made an
owner or admin (or no longer one), a member removed, company sign-in set up, removed or no longer
required, audit retention changed, a legal hold released, an audit stream switched off or removed,
break-glass or approved elevated access, privileged access rules changed, the network allow list
changed or turned off, an outage fallback or emergency change, an AI agent identity removed, a new
API key, sign-in and session rules changed, or alert emails switched off: `{ alertId, kind, severity
("high" | "medium"), title, summary, actorUserId, occurredAt }`. `kind` is a stable rule id such as
`made_owner`, `sso_not_required` or `api_key_created`. Owners and admins also get one email digest
per run unless an owner switched the emails off; the webhook fires either way.

`pipeline.stage_decision_recorded` fires once per vote on a paused
awaiting_approval stage — terminal or partial. Payload includes
`{ runId, pipelineId, approvalId, stageId, vote, approverUserId,
approvedCount, rejectedCount, requiredApprovers, isTerminal,
snapshotStatus, stageTransitioned, decidedAt }`. Subscribe to this to
react to quorum progression (e.g. tag a build "ready to merge" once
both reviewers vote approve).

## Versioning

These SDKs target the v1 API. The envelope version (`version: "v1"` in
every webhook payload) will bump if the wire format changes; the SDKs
will publish a `v2` directory at the same time so you can stay on v1
indefinitely.
