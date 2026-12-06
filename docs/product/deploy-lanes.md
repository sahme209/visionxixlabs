# Deploy lanes: one deploy at a time per environment, and who did what when

_Last reviewed: 2026-12-06_

## The problem

Teams that deploy through GitHub Actions have two common complaints:

1. **Several people deploy to the same environment at once.** Two people press deploy within a minute and one run overwrites the other, or a rollback lands in the middle of a release.
2. **Nobody can see who is doing what, and when.** GitHub shows runs per repository. It has no single answer to "who is deploying to production right now, and who is next?"

## What V19 does

Each V19 environment has a **lane**. An owner or admin switches it to **One at a time** and sets a hold limit. The limit is 15 minutes to 8 hours in the UI, and the API allows 5 to 720 minutes.

- **V19 deploys and rollbacks** go through the lane. Suppose someone already holds it. A second deploy is then refused with a sentence such as: "Dana is deploying acme/web@main (12 min) to Production. You're 2nd in line." The person keeps their place if they try again.
- **Rollbacks go first.** They queue ahead of ordinary deploys but behind other rollbacks.
- **Your turn:** when the person ahead finishes, it becomes your turn. A V19 deploy then has 15 minutes to start, or the next person goes.
- **GitHub Actions runs** wait in the same line when the V19 App is the environment's [custom deployment protection rule](https://docs.github.com/en/actions/deployment/protecting-deployments/configuring-custom-deployment-protection-rules). The GitHub environment name must match a V19 environment's slug or name.
  - If the environment has no approval rule, V19 approves the run on GitHub when its turn comes.
  - If it does have one, approvers decide on the run map, and only the run whose turn it is can be approved.
- **Hold limit:** a hold that runs past its limit is ended and the next person goes. An admin can also release a hold by hand. Anyone can leave the line.
- **Conflict alerts:** an alert is raised as audit `deploy_lane.conflict` and webhook `deploy_lane.conflict` in three cases:
  - two V19 deploys run on one environment at once
  - a hold expires
  - an admin releases a hold

  The webhook `deploy_lane.turn` tells integrations whose turn it is.
- **Who's deploying board:** shown in cockpit Runs and in desktop Deployments → Runs → Who's deploying. Each environment shows the holder, the line in order and any deploys running at once. It refreshes every 10 to 15 seconds.
- **Timeline per environment:** who joined the line, started, finished, was released or overlapped, and when. Lane events are merged with V19 deploy runs and cover the last day, week or 30 days.

Lanes are off by default, and an environment behaves exactly as before until someone switches its lane on. Switching a lane off cancels everyone waiting but leaves the current holder alone.

## How it compares

| | Scope | Queue | Who's holding / who's next |
|---|---|---|---|
| GitHub Actions concurrency groups | One repository | 1 running + 1 pending by default; a newer pending run cancels the older one. `queue: max` allows up to 100 queued runs ([changelog, May 2026](https://github.blog/changelog/2026-05-07-github-actions-concurrency-groups-now-allow-larger-queues)) | No holder/waiter view documented ([docs](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)) |
| Harness resource constraints | Service + infrastructure, on by default | Conflicting stages queue | Count of queued executions on hover ([docs](https://developer.harness.io/docs/continuous-delivery/manage-deployments/deployment-resource-constraints)) |
| Octopus Deploy | Project + environment (+ tenant) | Deployments of the same project to the same environment queue ([superseded tasks](https://octopus.com/docs/tasks/superseded-tasks)) | Task list |
| **V19 deploy lanes** | V19 environment, across repositories, for V19 deploys and GitHub runs | Ordered line, rollbacks first, hold limit | Names, places in line, time held, alerts, timeline |

## Honest limits

- GitHub runs are only held when the V19 App is added as the environment's custom deployment protection rule, and when the environment names match. Runs that skip that rule are not held.
- Overlap detection covers V19 deploys, meaning runs V19 dispatched. It does not see deploys made entirely outside V19.
- Not yet tested against a live GitHub repository with the protection rule. The logic is covered by unit tests and the full related test suite.
- Pipelines on Azure DevOps, GitLab, Harness and Octopus are not in the lane yet.

## Where it lives

- Kernel: `lib/deployLanes/laneKernel.ts` (pure).
- Database: `lib/deployLanes/laneStore.ts`.
- HTTP: `lib/deployLanes/laneHttp.ts`.
- Shared words: `lib/deployLanes/lanePresentation.ts`.
- Routes: `/api/control/deploy-lanes` and `/api/desktop/deploy-lanes`, each with `/timeline`, `/settings` and `/release`.
- Sweep: runs inside the every-minute `/api/cron/external-gates` cron.
- Migration: `20261206130000_deploy_lanes`.
