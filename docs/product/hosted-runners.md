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

Paying from the balance (`lib/ci/hostedRunnerBilling.ts`): the hold is the same AI credit hold every paid AI step uses (`reserveAICredits`, key `hosted_run_<job id>`), so the prepaid balance, the workspace budget and an overdue invoice refuse a run in one place, and a run never starts when its most is more than what is left (`holdRefusal`: "Add credit, or run it on your own server for free"). Holds are kept alive every minute while the run waits or runs and taken again if one lapsed. A finished run is charged once as a usage record (provider `v19_hosted_runner`, `hosted_run:<job id>`, the AWS cost beside it), so the balance, statements, budgets and the public ledger all count it; a run that never ran on V19's machine, or cost nothing, is released. Hosted machines only take runs that hold a paid hold (`paidForOnly` in `lib/ci/ciJobs.ts`), and a workspace that uses only hosted runners still gets runs queued. Usage records read "V19-hosted runner, Test run, Fast (8 CPUs)".

Who starts a run (`HostedRunnerSetting.mode`): "ask", the default, means a waiting run is held only when a person starts it (`startHostedRun` in `lib/ci/hostedRunnerStore.ts`: setting on, run still queued in that workspace, then the same hold and the same refusal sentence and fix as the cron; starting twice keeps the first hold; audited `hosted_runner.run_started` with who). The cron then only keeps those holds alive and takes a lapsed one again. "auto" holds every waiting run, as before. A run whose `.v19/ci.json` can't be read is never held.

Audit: `hosted_runner.machine_started`, `hosted_runner.machine_removed`, `hosted_runner.run_started`, `hosted_runner.run_charged`. Migration `20261212090000_hosted_runners` (three new tables, additive) must be applied to production before or with the deploy that includes it. Migration `20261212120000_hosted_runner_mode` (one column, default "ask") must be applied the same way; without it every setting read fails.

## The Runners page (December 12)

Runners → Tests on V19's machines (`components/cockpit/runners/HostedRunnersPanel.tsx`, `GET/POST /api/control/hosted-runners`): the switch, the speed with its rate on the button, the monthly limit ($5 to $5,000) with a meter of used and held, and the last 20 runs with their charge sentence. Owners and admins change it (audit `hosted_runner.setting_changed` with the previous values); members see it. While `hostedRunnersLive()` is false the section is not shown and saving is refused (`hosted_runners_not_offered`). Demo step `18r6`.

## Waiting runs show their price before they start

Owners and admins choose what happens when a run waits for a runner: **Ask me, with the price** (the default) or **Start it right away**. In ask mode the Runners section lists up to 10 waiting runs, each with its price on the button ("Start on V19's machine, about 4¢", or "at most 60¢" when the repository has no finished run at this speed yet), the most it can ever cost, and "Or add your own runner, free" beside it. Pressing it holds the most the run can cost from the balance (`startHostedRun`, audit `hosted_runner.run_started`) and you pay only for the seconds it runs; a refusal (monthly limit, balance) says why and how to fix it, and nothing is charged. In ask mode the cron never holds a run nobody started. Members see the waiting runs and who can start them.

The side menu card for tests waiting for a runner points here: with no server and hosted runners on offer, "Run them on V19's machines, 0.6¢ a minute" with "Or add your own server, free"; with hosted runners on, "See the waiting runs". With a server already, the free step (turn on test jobs) stays first.

## Not built yet

- A dependency cache, so the two-minute install is not paid on every new machine.
- An AWS account sized for customers. Our own account has a $20 monthly limit and cannot carry this.
- Seen running only in tests: no hosted machine has ever been started. Do not describe it as live.
