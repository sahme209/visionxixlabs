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
