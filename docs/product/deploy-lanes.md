# Deploy lanes: one deploy at a time per environment, and who did what when

_Last reviewed: 2026-12-06_

## The problem

Teams that deploy through GitHub Actions have two common complaints:

1. **Several people deploy to the same environment at once.** Two people press deploy within a minute and one run overwrites the other, or a rollback lands in the middle of a release.
2. **Nobody can see who is doing what, and when.** GitHub shows runs per repository. It has no single answer to "who is deploying to production right now, and who is next?"

## What V19 does

Each V19 environment has a **lane**. An owner or admin switches it to **One at a time** and sets a hold limit. **One at a time per repository** gives each repository its own line in that environment instead: different services deploy side by side, and two deploys of the same repository never overlap (like Harness's per-service resource constraint). The board then shows one holder per repository, places in line count within each repository, and an overlap alert is raised only for two deploys of the same repository. The limit is 15 minutes to 8 hours in the UI, and the API allows 5 to 720 minutes.

- **V19 deploys and rollbacks** go through the lane. Suppose someone already holds it. A second deploy is then refused with a sentence such as: "Dana is deploying acme/web@main (12 min) to Production. You're 2nd in line." The person keeps their place if they try again.
- **Rollbacks go first.** They queue ahead of ordinary deploys but behind other rollbacks.
- **Your turn:** when the person ahead finishes, it becomes your turn. A V19 deploy then has 15 minutes to start, or the next person goes.
- **GitHub Actions runs** wait in the same line when the V19 App is the environment's [custom deployment protection rule](https://docs.github.com/en/actions/deployment/protecting-deployments/configuring-custom-deployment-protection-rules). The GitHub environment name must match a V19 environment's slug or name.
  - If the environment has no approval rule, V19 approves the run on GitHub when its turn comes.
  - If it does have one, approvers decide on the run map, and only the run whose turn it is can be approved.
- **Azure DevOps, GitLab, Harness and Octopus Deploy runs** wait in the same line when they deploy through a [V19 gate](native-deploy-gating.md) that names a V19 environment (its slug or name). V19 first decides the deploy as usual. An approved run then joins the line, and V19 reports the gate as passed only on the run's turn, so the tool starts deploying only when the environment is free. Approvals still happen in V19 first: a run never holds the lane while it waits for a person.
  - **GitLab** says when a deployment ends (its Deployment webhook), so the hold ends by itself.
  - **Azure DevOps, Harness and Octopus** don't tell V19 when the deploy ends. Add one last step to the pipeline, set to run whether the deploy passed or failed, that posts to `/api/v1/gates/finished` with the same V19 key. Without that step the hold lasts until the environment's hold limit, which raises a conflict alert.

    | Tool | Body |
    |---|---|
    | Azure DevOps | `{"provider": "azure_devops", "planId": "$(System.PlanId)", "result": "succeeded"}` |
    | Harness | `{"provider": "harness", "executionId": "<+pipeline.executionId>", "orgIdentifier": "<+org.identifier>", "projectIdentifier": "<+project.identifier>"}` |
    | Octopus Deploy | `{"provider": "octopus", "taskId": "#{Octopus.Task.Id}", "spaceId": "#{Octopus.Space.Id}"}` |

    `result` is optional (`succeeded` or `failed`). It shows in the timeline and the audit log. Either way, the lane is freed.
- **Any other pipeline** (Jenkins, CircleCI, Buildkite, Bitbucket Pipelines, a shell script) waits in the same line through `POST /api/v1/lanes` with an API key holding `deploy:lanes`, acting as the key's owner. It names its run with a `runKey` (its CI run id). The answer is `go`, or `wait` with its place in line. The pipeline asks again with the same key to keep its place, and when its turn comes it has 15 minutes to ask again and take it. When it is done it posts to `/api/v1/lanes/finished`. From a shell, `vxl lane wait` and `vxl lane done` do this (see [the SDK guide](../../sdk/README.md)). It shows on the board as "Pipeline <run key>". This is the same idea as a Harness Queue step, except the line is shared with every other way of deploying to that environment.
- **Hold limit:** a hold that runs past its limit is ended and the next person goes. An admin can also release a hold by hand. Anyone can leave the line.
- **Conflict alerts:** an alert is raised as audit `deploy_lane.conflict` and webhook `deploy_lane.conflict` in three cases:
  - two V19 deploys run on one environment at once
  - a hold expires
  - an admin releases a hold

  The webhook `deploy_lane.turn` tells integrations whose turn it is.
- **Who's deploying board:** shown in cockpit Runs and in desktop Deployments → Runs → Who's deploying. Each environment shows the holder, the line in order and any deploys running at once. It refreshes every 10 to 15 seconds.
  - **Needs you** sits at the top, only when something does, most urgent first: your turn (with the minutes left to start), two deploys at once on one environment, a hold at three quarters of its limit or past it, and your place in any line. Owners and admins can release someone else's nearly-up hold from there; every item has **Show lane**, which opens that environment.
  - **Order:** environments with an overlap or your turn come first, then holds near their limit, lines you are in, busy lanes, and quiet lanes last.
  - **Hold gauge:** under each holder, a bar shows the time used against the limit ("38 min of 1 h used"). A V19 turn is measured against its 15 minutes ("4 min left to start"). The bar turns amber at three quarters and red at the limit.
  - **Freshness:** "Live · updated 4 s ago" next to the summary. After 35 seconds without a good read the board says it may be out of date, instead of looking live.
  - **Feedback:** a button says "Releasing…" or "Saving…" until the board has reread, and releasing a hold asks once, inline, because the run may still be going.
- **Timeline per environment:** who joined the line, started, finished, was released or overlapped, and when. Lane events are merged with V19 deploy runs and cover the last day, week or 30 days.

Lanes are off by default, and an environment behaves exactly as before until someone switches its lane on. Switching a lane off cancels everyone waiting but leaves the current holder alone.

## How it compares

| | Scope | Queue | Who's holding / who's next |
|---|---|---|---|
| GitHub Actions concurrency groups | One repository | 1 running + 1 pending by default; a newer pending run cancels the older one. `queue: max` allows up to 100 queued runs ([changelog, May 2026](https://github.blog/changelog/2026-05-07-github-actions-concurrency-groups-now-allow-larger-queues)) | No holder/waiter view documented ([docs](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)) |
| Harness resource constraints | Service + infrastructure, on by default | Conflicting stages queue | Count of queued executions on hover ([docs](https://developer.harness.io/docs/continuous-delivery/manage-deployments/deployment-resource-constraints)) |
| Octopus Deploy | Project + environment (+ tenant) | Deployments of the same project to the same environment queue ([superseded tasks](https://octopus.com/docs/tasks/superseded-tasks)) | Task list |
| **V19 deploy lanes** | V19 environment, or each repository in it (your choice), across tools: V19 deploys, GitHub runs, Azure DevOps, GitLab, Harness and Octopus runs, and any pipeline through `/api/v1/lanes` | Ordered line, rollbacks first, hold limit | Names, places in line, time held, alerts, timeline |

## Runs that wait for a booked slot

On an environment that takes deploys only in a booked slot (deploy calendar), a GitHub run V19 would clear by itself is passed over while no open slot names its repository: it keeps its place, the next in line goes, and the board says "waiting for a booked slot". It goes on by itself when a slot opens. A GitHub run in a slot that names its repository goes ahead in line like a person in their slot. See `docs/product/deploy-calendar.md`, round 5.

## Honest limits

- GitHub runs are only held when the V19 App is added as the environment's custom deployment protection rule, and when the environment names match. Runs that skip that rule are not held.
- Overlap detection covers V19 deploys, meaning runs V19 dispatched. It does not see deploys made entirely outside V19.
- Not yet tested against a live GitHub repository with the protection rule. The logic is covered by unit tests and the full related test suite.
- Outside runs (Azure DevOps, GitLab, Harness, Octopus) join the lane only through a V19 gate that names a V19 environment. A gate that names only a class such as `production` is not held. Like the gates themselves (see [native deploy gating](native-deploy-gating.md)), this is unit-tested but has not been run against those live tools yet.
- For Azure DevOps, Harness and Octopus, V19 only knows the deploy ended if the pipeline calls `/api/v1/gates/finished`. Without it, the hold limit decides.
- A pipeline using `/api/v1/lanes` is held only because it asks: V19 cannot stop a pipeline that skips the call. Its hold ends when it calls `/api/v1/lanes/finished`, or at the hold limit.
- While a run waits its turn, its tool keeps waiting on its gate. An Azure DevOps job token lasts 47 hours, and Harness and Octopus gates last 72 hours. A run still in line after that gives its place back and stays held in the tool until someone acts there.

## Where it lives

- Kernel: `lib/deployLanes/laneKernel.ts` (pure).
- Database: `lib/deployLanes/laneStore.ts`.
- HTTP: `lib/deployLanes/laneHttp.ts`.
- Shared words: `lib/deployLanes/lanePresentation.ts`.
- What needs the viewer, lane order, hold gauge and freshness: `lib/deployLanes/laneFocus.ts` (pure, shared by both boards).
- Routes: `/api/control/deploy-lanes` and `/api/desktop/deploy-lanes`, each with `/timeline`, `/settings` and `/release`. Pipelines: `/api/v1/lanes` and `/api/v1/lanes/finished`.
- Sweep: runs inside the every-minute `/api/cron/external-gates` cron.
- Outside runs: `lib/externalGates/externalGateService.ts` asks the lane before reporting an approval (`externalGateLaneTurn`). `POST /api/v1/gates/finished` ends a hold.
- Migrations: `20261206130000_deploy_lanes`, `20261206160000_deploy_lane_external_gates`.
