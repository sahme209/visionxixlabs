# CI speed: V19's own pipeline (measured)

Last reviewed: 2026-12-05.

## What we measured

GitHub Actions API, `sahme209/visionxixlabs`, runs created 2026-12-02 to 2026-12-05 12:00 UTC:
1,513 workflow runs, 4,824 jobs that ran. "Waiting" is the time a job sat queued before a runner
picked it up (job `started_at - created_at`, gaps between dependent jobs included at run level);
"running" is time on a runner.

| | Dec 3 (busy, normal) | Dec 5 (release day) |
|---|---|---|
| main `Test` run, push to result, median | 8.9 min | **57.4 min** |
| of which waiting for a runner, median | 0.1 min | **47.8 min** |
| of which running, median | 8.2 min | 10.2 min |
| main `Test`, push to result, p90 | 30.7 min | 102.6 min |
| PR `Test` run, push to result, median | 8.7 min | 17.9 min |

Across the four days:

- 52 of 176 main `Test` runs were already replaced by a newer merge before their first job
  started, yet ran in full anyway: 1,118 runner-minutes on commits nobody released.
- PR runs cancelled by a newer push still used 2,850 runner-minutes before being cancelled.
- Real work is short: the slowest job (production build) has a median of 8.0 min, Vitest shards 3.3,
  type check 1.5. Installing dependencies is about 0.65 min per job.

Conclusion: on a busy day the delay is queueing behind our own superseded runs on a
concurrency-limited account, not slow builds.

## What changed (`.github/workflows/test.yml`)

1. **main validates one commit at a time, newest wins.** Concurrency group `test-main` without
   cancel-in-progress: a newer merge replaces the main run that is still waiting; the run in progress
   always finishes. Releases go out from the newest main commit, which always gets the next slot.
   An older commit that needs releasing: re-run its Test run (the release preflights now say so).
2. **Release lane.** Repository variable `V19_CI_RELEASE_LANE=on` makes PR runs skip the heavy jobs
   and fail the required check with a clear message, so main and the release get every runner.
   Turn it off after the release and use "Re-run all jobs" (or push) on each PR.
3. Auth recovery rehearsal now cancels superseded PR runs like the other workflows.

Unchanged: every required job, command, timeout, trigger and path filter; Desktop CI keeps one
run per main commit (it was replaced only once in four days).

Not done, on purpose: path-skipping `Test` (root tests import desktop code and read docs, so a
safe skip list would be tiny); caching `node_modules` (postinstall generates the Prisma client,
and the saving is about 0.65 min per job).

Self-hosted runners would remove the concurrency limit but cost money; they belong to the
"Move off Vercel gradually" plan.

## Round 3: fewer jobs competing for runners (Dec 5)

V19's own "What to fix" advisor, run on this repository for 7 days, found one cost: jobs on
`ubuntu-latest` waited a median of 6.1 min (15 at p90, 227 jobs) for a runner. Measured Dec 1-5
(500 runs, 1,207 jobs): of 700 Linux jobs that waited over 2 min, 658 (94%) waited while this
repository already ran 15 or more jobs (385 at 19 or more). A free account runs at most 20 jobs at
once, so the wait is our own job count, not GitHub's capacity. In Test runs on pull requests the
required "Typecheck + Vitest" result came a median 5.7 min (p90 11.4, 20 runs) after the last real
job finished, waiting for a runner for a job of a few seconds.

Changes, all free:
- `test.yml`: the type check runs in Vitest shard 1, and Vitest runs in 2 shards instead of 3. Five
  heavy jobs per run become three. Each removed job also spent about a minute in `npm ci`
  (Dec 1-5: 265 runner-min of installs in 255 PR shard jobs). The build job (about 8 min) stays the
  longest, so a run does not take longer. Same commands, same required check name.
- `website-visual.yml` and `self-hosted.yml`: a newer push to the same pull request replaces the
  older run (neither is a required check).
- Desktop CI on main is unchanged: desktop releases need every CI run on the tagged commit.

Re-measure with the Dec 12 comparison; no claim until then.

## In the product: Pipeline speed

Cockpit: top of Control → Runs. Desktop: Deployments → Runs → Speed. For one connected GitHub
repository, over the last 7 days (`lib/pipelineRuns/pipelineSpeed.ts`, pure; read boundary
`pipelineSpeedReader.ts`, cached 10 min, up to 300 runs and the jobs of the 120 newest finished runs):

- Push to result, waiting to start (a free runner or a GitHub environment review) and running:
  median and p90, from job timestamps. Gaps between dependent jobs count as waiting. Re-runs are
  measured from their own first job.
- Waiting on V19 approvals: median time from request to decision (agent gateway records for the repo).
- Runner time V19 can give back: finished runs a newer push of the same workflow, branch and event
  had already replaced before they started, plus repeat builds of the same commit by the same
  workflow. Schedules and manual runs never count as replaced.
- Cancel replaced runs (owners and admins; `POST /api/control|desktop/pipeline-speed/cancel-superseded`):
  queued or running runs with a newer sibling. A default-branch run already in progress is never
  cancelled. Each cancel is audited as `pipeline_run.cancel` ("because a newer run replaced it");
  "Saved by V19 this week" counts those audit events.
- The concurrency snippet that stops replaced PR runs in the workflow itself.
- Automatic cancel (per repository, `PipelineAutoCancel`, owners/admins; `POST .../pipeline-speed/auto-cancel`):
  on each GitHub `workflow_run` "requested" webhook, V19 cancels the older active runs of the same
  workflow, branch and event (`autoCancelTargets`), acting as the person who turned it on. It only
  acts for workspaces whose installation sent the delivery, and pauses with a
  `pipeline_speed.auto_cancel_paused` audit entry if that person is no longer an owner or admin.
- What to fix (`lib/pipelineRuns/pipelineAdvisor.ts`, pure): V19 reads up to 8 workflow files
  (the ones with the most measured runner time, from the default branch) and lists a change only
  when the measurement shows a cost. Up to 8 findings, ordered by minutes:
  - `add_concurrency`: no top-level `concurrency` and replaced runs of that workflow still ran.
  - `cache_dependencies`: no dependency cache (actions/cache, setup-* `cache:`, setup-go,
    bundler-cache) and install steps took a median of 1 min or more over at least 3 jobs. The YAML
    names the cache line for the setup action the file already uses.
  - `limit_push_trigger`: the workflow runs on pushes to any branch and on pull requests, and the
    same commit was built by both.
  - `slow_runner_start`: a GitHub-hosted runner label whose jobs waited a median of 5 min or more
    for a runner (from job created to started, over at least 3 jobs). Self-hosted labels are left out.
    It also measures the cause, which GitHub's own pages don't show: how many of the repository's
    own jobs of the same runner family (macOS counted apart) were running halfway through each wait.
    With a median of 10 or more (macOS: 3), it says the repository's own jobs fill the account's
    limit (GitHub Free: 20 jobs at once, 5 macOS) and names the workflows with the most runner time
    and their jobs per run. Otherwise it says the queue is likely other repositories on the account
    or GitHub's shared pool, never the repository's job count.
    On Linux labels it also names the V19 runner (`link` to `/control/runners`): with no passing
    V19 runner job in the window it says where to add one; with 3 or more whose median wait is
    shorter than GitHub's it quotes that measured wait; a runner that waited as long, or macOS and
    Windows labels, get no mention.
  - `flaky_job`: a job that failed and then passed when the same run was re-run (same commit, no
    code change) in at least 2 runs. Runs re-run in the window are read with every attempt
    (`filter=all`). It names the step that failed most often, the runner minutes the failed attempts
    used, and how much later the result came (median, from the first failed attempt's end to the
    passing attempt's end). A job that only failed because another job of the same attempt had
    already failed (a summary or `needs` job) is not counted. V19 then reads the failed attempts'
    logs (up to 3 per finding, 9 in all) and lists the test names the test runner itself printed
    (Vitest, Jest, pytest, Go, RSpec, Maven/JUnit). The fix never suggests skipping the test.
  V19 shows the YAML and a link to the file; it does not commit workflow changes (the V19 GitHub App
  has no `workflows` permission).

Round 6 (flaky jobs), measured on this repository Dec 3-5: 20 runs were re-run in about 2.4
days. "Vitest (3/3)" in Test failed and then passed on the same commit 4 times (29 runner-min of
failed attempts, results a median 14 min later); 3 of those logs named the same test,
`WorkspaceAIUsageBudgetPanel > withholds edits on a stale revision...`, which checked focus before
the effect that moves it had run. Fixed in the same PR by waiting for the focus, as the sibling
test in that file already did. The required "Typecheck + Vitest" summary job failed with it each
time; the advisor correctly does not call that job flaky.

Rates use the time the measured runs actually cover. V19 reads jobs for the newest 120 finished
runs; on a busy repository those can cover a few hours, not the whole 7 days. Under a day, the
card shows the total for those hours ("12 runner-min in the last 2.5 hours") instead of a rate a
day; from a day up, the total divided by the days covered. Never scaled up from a few hours, never
spread over days the runs don't cover.

Honesty rules: every number says how many runs it measured; runs without readable jobs are
counted as seen, never estimated. No website claim of "faster than GitHub" until we have a
before/after measurement (our own: compare the week after PR 742 with Dec 2-5) or a customer's.

## December 7, 2026: one runner per Test run

With about 40 threads pushing pull requests, PR test jobs waited up to 110 minutes (oldest queued run created 16:58 UTC, still waiting at 18:51). Measured 18:20 to 18:50 UTC from the jobs API: about 100 jobs waiting, yet only 4 to 9 of this repository's jobs were running at any moment and GitHub started about two jobs a minute. So the limit that day was how many runners GitHub handed us, well under the 20 the free plan allows; why is not known from here.

Each Test run needed four runners (two Vitest shards, the build, and a job that only collected results; that last one alone waited about 6 minutes for a runner to do 3 seconds of work) and installed dependencies three times.

Change: `test.yml` is one job, `Typecheck + Vitest` (the required check name is unchanged). It type checks, runs all of Vitest, runs the offline evidence tests, builds and runs the compiled journeys, in that order, on one runner. A quarter of the runner starts and two fewer installs per run. Vitest still runs after a failed type check; everything after Vitest stops at the first failure, so a failing pull request gives its runner back sooner.

Cost: once it starts, a run takes about 20 minutes instead of about 12 (estimate from the old job times: install 1.5, type check 2, Vitest 7.5, build and journeys 10; not yet measured). On a quiet day that is slower feedback. If runners become plentiful again, splitting back is a small change.

Not done: sending pull request overflow to the V19 runner (it had under two hours left this month inside the $20 cap, and `v19/tests` is not the required check).

## One week after PR 742 (measured December 12, 2026)

Main pushes, Test workflow, December 5 13:00 UTC to December 12 13:00 UTC (GitHub Actions API, same method as before: push to first job start = wait, first job start to last job end = run).

- 1,044 main push runs; 739 (71%) were replaced by a newer push before they finished (December 2 to 5: 52 of 176, 30%). Six were still running at the cut-off.
- 291 passed. Median wait for a runner 3.9 minutes (release day before: 48 minutes waiting). Median run 12.4 minutes. Median push to result 18.0 minutes; 90th percentile 38.2 minutes.
- Busiest day (December 7, 104 passing runs): wait 3.2, run 11.6, push to result 15.1 minutes. December 8 and 9 were slower (about 28 minutes) because the single job now runs the build and journeys in order.

What this supports: release days no longer wait most of an hour for a runner. What it does not support: main is not faster than the December 2 to 5 normal-day median of 9 minutes. No website claim about speed until a measured week beats that.
