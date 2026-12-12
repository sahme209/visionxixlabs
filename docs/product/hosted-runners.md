# V19-hosted runners (proposal, switched off)

Status, December 12, 2026: the owner approved the prices below (December 7). The decision rules (`lib/ci/hostedRunners.ts`) and the part that starts and removes machines (`lib/ci/hostedRunnerStore.ts`, `lib/ci/hostedRunnerAws.ts`, cron `/api/cron/hosted-runners` every minute) exist with tests. Nothing is offered, started or charged: and the feature stays behind `V19_HOSTED_RUNNERS=on` (on top of `V19_PAID_ADDONS=on`). No customer machine has ever been started by V19; do not describe this as live.

## What the customer gets

One switch in Runners: "Run tests on V19's machines". No server to create, nothing to install. When a commit needs testing, V19 starts a machine for that workspace, runs the repository's `.v19/ci.json` steps, posts `v19/tests`, and removes the machine after two idle minutes. A machine belongs to one workspace and is never shared with another.

Four promises, each a rule in the kernel:

1. The price is shown before a run starts. From the repository's own last runs: "About 10¢: your last 3 runs here took about 7m 41s. At most 48¢." With no runs yet V19 shows the rate and the ceiling, never a guess.
2. Charged by the second for the time the tests ran, rounded up to a cent, 2¢ minimum. Waiting for a machine and the machine starting are never charged.
3. A run V19's machine failed to finish is free. A run a person cancelled, or one replaced by a newer commit, is charged only for the time it used.
4. A monthly limit that is never passed. Before a run starts V19 holds the most it can cost (every step to its time limit); a run that would pass the limit or the prepaid balance does not start, and says why and what to do.

## Proposed prices

| Speed | Machine | Price | Our cost while the machine exists |
|---|---|---|---|
| Standard | 4 CPUs, 16 GB | 0.6¢ a minute (36¢ an hour) | 16.2¢ an hour |
| Fast | 8 CPUs, 32 GB | 1.2¢ a minute (72¢ an hour) | 31.6¢ an hour |

Only sizes we measured ourselves are offered.

## Where the numbers come from

Measured on our own repository, December 7, 2026 (AWS us-east-2, on-demand, Arm):

- 4 CPUs (m6g.xlarge, $0.154/h): the full suite ran in about 12m 30s.
- 8 CPUs (m6g.2xlarge, $0.308/h): 7m 41s and 8m 2s. Install 2m 1s, type check 25s, tests 4m 51s. The machine was ready about 1m 14s after the push.
- Disk and public address add $0.0083/h.

One lone Fast run of 7m 41s is charged 10¢; the machine exists for about 11 minutes (start, run, two idle minutes) and costs us about 5.7¢. A lone run shorter than about two minutes costs us slightly more than it brings in (under a cent); busy repositories reuse the machine back to back, where the idle and start time is shared. `hostedRunners.test.ts` checks these cases.

For reference only, GitHub's list price for Linux Arm runners (their page, November 2026) is 0.8¢ a minute for 4 cores and 1.4¢ for 8, billed in whole minutes.

## How a run goes

Every minute, for each workspace that switched hosted runners on:

1. Each waiting test run gets a hold (the most it can cost) or a refusal with its reason and what to do, stored in `HostedRunCharge`.
2. Each finished run on the workspace's hosted machine is charged by `chargeForRun`, never more than its hold and never past the monthly limit. A run the machine took in the minute before V19 admitted it is charged only from what the limit has left; V19 carries the rest. A held run that ran on the workspace's own runner is released, not charged.
3. The machine (`HostedRunnerMachine`, one per workspace, never shared) starts when held runs wait, as a `v19-hosted-runner` server with test jobs on and the runner-only install, and is removed after two idle minutes, after 90 minutes, when the switch goes off, or when AWS reports it gone. The machine also switches itself off after 90 minutes ("terminate on shutdown"), so a lost machine cannot keep costing money.

Audit: `hosted_runner.machine_started`, `hosted_runner.machine_removed`, `hosted_runner.run_charged`. Migration `20261212090000_hosted_runners` (three new tables, additive) must be applied to production before or with the deploy that includes it.

## The Runners page (December 12)

Runners → Tests on V19's machines (`components/cockpit/runners/HostedRunnersPanel.tsx`, `GET/POST /api/control/hosted-runners`): the switch, the speed with its rate on the button, the monthly limit ($5 to $5,000) with a meter of used and held, and the last 20 runs with their charge sentence. Owners and admins change it (audit `hosted_runner.setting_changed` with the previous values); members see it. While `hostedRunnersLive()` is false the section is not shown and saving is refused (`hosted_runners_not_offered`). Demo step `18r6`.

## Not built yet

- Holding and charging the workspace's prepaid balance. Until it is connected the cron passes "balance unknown", so every run is refused with "V19 can't read this workspace's balance right now" and nothing runs unpaid.
- The price before a run where a run waits for a runner (the waiting run's own line and the side menu card).
- A dependency cache, so the two-minute install is not paid on every new machine.
- An AWS account sized for customers. Our own account has a $20 monthly limit and cannot carry this.
- Seen running only in tests: no hosted machine has ever been started. Do not describe it as live.
