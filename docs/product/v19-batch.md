# V19 Batch — run governed batch jobs on V19 itself

_Last reviewed 2026-12-12._

V19 Batch is V19's own job orchestrator. It sits beside the schedulers V19 connects to (Airflow, Control-M,
Dagster, Prefect, Argo and others, which keep working as before) as the **Run on V19** option: for teams that
don't run a scheduler yet, or that want a few jobs governed end to end without one.

## Why it exists (the question a customer asks)

A connected scheduler is governed from the outside: V19 can watch it and gate actions it starts, but anyone with
access to the scheduler can still change a job. V19 Batch is governed from the inside: **a job only runs the exact
definition someone else approved**, every run says which approved version it ran and who approved it, and a
freeze on the job's environment stops changes. That is the one thing it does that a connected scheduler can't, and
it is why it lives in V19.

## What a flow is

A flow is one DAG, written as a form (desktop Batches → Run on V19, or the cockpit) or JSON:

```json
{
  "name": "nightly-ledger",
  "serverId": "<a V19 Hosting server in this workspace>",
  "environmentId": "<optional: freezes and approver group come from it>",
  "schedule": "0 2 * * *",
  "image": "python:3.12-slim",
  "slaMinutes": 90,
  "maxActiveRuns": 1,
  "env": { "REGION": "us" },
  "tasks": [
    { "name": "extract", "command": "python extract.py", "retries": 2, "retryDelaySeconds": 60, "timeoutMinutes": 30 },
    { "name": "load", "command": "python load.py", "dependsOn": ["extract"] }
  ]
}
```

Limits: 30 tasks, 20 env values (no credential-named keys: credentials come from V19 Secrets listed by name under
`secrets`), commands up to 4,000 characters, timeouts up to 6 hours, up to 5 retries, schedules are 5-field cron (the
same parser as Hosting jobs) in UTC or in the IANA zone named by `timezone`. Cycles, unknown dependencies and duplicate
names are refused.

### Shaping each task (December 12)

Every new field is omitted when it has its default, so definitions written before keep their digest.

- **`timezone`** (flow): the schedule is read on that zone's wall clock (`scheduleMatcher` in the kernel, one
  `Intl` lookup per quarter hour). Spring forward: a time in the skipped hour does not run that day. Fall back: a
  time in the repeated hour runs once (the first), unless the schedule runs every hour, which keeps every real hour.
  `UTC`/`Etc/UTC` normalize to omitted. Backfills, missed-time scans and pauses use the same zone.
- **`params`** (flow): up to 10 UPPER_CASE run settings with defaults (credential-like names refused). Run now
  (and the API) may give values for declared names only (`params_unknown` otherwise), so a run is still the approved
  version. Only values that differ from the default are stored (`BatchRun.params`), audited in `batch.run_started`,
  sealed in the run record (`params`) and kept by a retry. Tasks read `V19_PARAM_<NAME>`.
- **`image`, `serverId`** (task): a task's own container image and its own server of the workspace. Each task row is
  stamped with its target server when the run is created (`BatchTaskRun.targetServerId`); a server claims only its
  own tasks, and rows from before (no target) run on the flow's server. Proposals check every named server
  (`task_server_not_found`, by task name). Needs you lists the flow when any of its servers stops checking in.
- **`waitFor: { everySeconds, timeoutMinutes }`** (task): the command is a check. Exit 0 = ready; anything else is
  "not yet" (attempt status `not_yet`), checked again after `everySeconds` (15–3,600) while the window from the first
  try (≤ 24 h) is open; then the task fails with reason `wait_timed_out`. Never counts against retries (a waiting task
  must have 0 retries). Of a run of "not yet" checks only the first and latest are kept in `attempts`.
- **`runWhen`** (task, needs at least one upstream task): `all_done` = clean-up, runs once every upstream task is
  final whatever happened; `any_failed` = runs only if one failed, else `skipped`. A task whose upstream was skipped
  (and none failed) is skipped too. Neither changes the run's result: a run with a failed task is failed.
- **Values passed between tasks**: a task prints `##v19-output name=value` (lowercase name, ≤ 10 per task, ≤ 500
  characters, last one wins, read from its final successful attempt only). Every task downstream of it, directly or
  not, gets `V19_OUT_<TASK>_<NAME>`. Stored in `BatchTaskRun.outputs`, sealed per task in the run record, carried
  over by Retry failed tasks.

Migration `20261212100000_batch_task_servers_outputs_params` adds `BatchRun.params`, `BatchTaskRun.targetServerId`
(indexed with status) and `BatchTaskRun.outputs`. No agent change: the agent already runs whatever image and env a
claimed task names. Docker proof 33/33 on two real servers: `docs/recovery/2026-12-12/v19-batch-last-phase-e2e/`.

## Governed changes

- Creating or changing a flow is a **change request** (`BatchFlowChange`): the full definition, its SHA-256 digest
  and a summary of what changed (tasks added, removed, changed; schedule; image; SLA).
- Someone other than the requester approves it: an owner or admin, or a member of the environment's approver group
  when it has one. The owner of a one-person workspace may approve their own change from the desktop app after a
  sign-in in the last 12 hours, recorded as self-approved (the same rule as deploys,
  `lib/releaseops/soloSelfApproval.ts`).
- A freeze on the flow's environment blocks approving changes and starting backfills. Scheduled runs of the
  already-approved version keep running.
- A change proposed against an older version is refused at approval (`change_stale`).
- Pause and resume are immediate for owners and admins (pausing only makes things safer) and audited.

## Runs

- **Scheduled**: each cron time becomes one run, once (unique per flow and logical time).
- **Missed schedule times**: when V19 could not start runs for a while (an outage), every schedule time since the
  last one it started is due at once. The flow's approved `catchUp` rule decides: `latest` (the default) runs only the
  newest; `all` runs up to 24 of the newest, oldest first, still one at a time unless `maxActiveRuns` allows more.
  Only the newest keeps its SLA (an older one is late by definition). The rest are never dropped silently: they are
  kept as one missed window on the flow (oldest, newest, how many), audited as `batch.schedule_missed`, and shown in
  Needs you. Times skipped while a flow was **paused** never run by themselves (pausing was a choice); resuming adds
  them to the same window. In Needs you an owner or admin chooses **Run them** (backfill runs, no SLA, held by a
  freeze, at most 100 newest at a time with the rest left listed; audit `batch.missed_runs_started`) or **Leave them**
  (audit `batch.missed_runs_left`). V19 looks back at most 31 days; for a longer gap the count says "at least" and is
  never guessed.
- **Run now**: owners, admins and operators.
- **Backfill**: owners and admins pick a UTC range; every schedule time in it (at most 100) becomes a run, oldest
  first, limited by `maxActiveRuns`.
- Each task runs in a fresh container on the chosen server through the V19 Hosting agent (the same pull agent that
  runs Hosting jobs and V19 Runner test jobs): no inbound port, the server asks V19 for work. Tasks get
  `V19_RUN_ID`, `V19_TASK`, `V19_ATTEMPT` and `V19_LOGICAL_DATE` so a backfill processes the right day.
- **Dependencies**: a task is queued when all its upstream tasks succeeded. A task that fails after its retries
  marks everything downstream `upstream_failed`.
- **Retries** wait `retryDelaySeconds` (doubling each attempt). A server that stops reporting for 3 minutes loses
  the task, which counts as a failed attempt (`runner_lost`).
- **SLA**: a scheduled or hand-started run not finished `slaMinutes` after its logical time is marked late and alerts once (whether it is still running or finishes late). Backfills of past days have no SLA, since an old day is late by definition.
- **Alerts**: failed runs and SLA misses email the workspace's owners and admins and are written to the audit trail.
- **Retry from failure**: on a failed or cancelled run, owners, admins and operators choose **Retry failed tasks**.
  V19 starts a new run (trigger `retry`) of the **same approved version** as that run, never a newer definition.
  Tasks that succeeded are carried over as succeeded and are not run again; every other task starts again in
  dependency order. Tasks get the retried run's data date as `V19_LOGICAL_DATE`. Each run can be retried once (the
  retry can itself be retried); a run with nothing left to run can't be. The new run's sealed record names the run
  it retried (`retryOfRunId`), and the audit event `batch.run_retried` lists which tasks re-ran and which were
  carried over. Migration `20261207190000_batch_retry_from_failure` adds `BatchRun.retryOfRunId` and
  `retryForDate`.
- **Runs after other flows**: a flow can list up to 5 flows it runs after (`after`, by name, part of the approved
  definition like everything else). When every one of them has a succeeded run for the same data date, V19 starts
  this flow for that date (trigger `upstream`, `V19_LOGICAL_DATE` = that date), on its current approved version.
  One run per date: the (flow, trigger, date) key makes a second start impossible. A retry counts for the date it
  retried. A paused flow is not started and is not caught up later. Links are checked when a change is proposed and
  again under a workspace lock when it is approved: every named flow must exist, a flow can't run after itself,
  links can't form a loop (`flow_trigger_cycle`), and a flow others run after can't be renamed. The run's sealed
  record names the upstream run that completed the set (`triggeredByRunId`), and each start is audited as
  `batch.run_triggered`. Hand-started runs use their start time as the date, so flows with several upstreams line
  up on scheduled and backfilled days. Migration `20261208233000_batch_flow_triggers` adds
  `BatchRun.triggeredByRunId`.
- **Needs you**: the top of the panel lists what needs a person, urgent first, each with its action right there:
  a flow whose latest run failed (Retry failed tasks, See what failed), a run past its SLA (Open run), an active
  scheduled flow whose server stopped checking in, and a change waiting for your approval (your own requests are
  left out: someone else approves them). It is computed on the server from the latest runs, so a failure goes away
  as soon as it is retried or a newer run exists. With nothing to do it says "All clear". It refreshes every
  15 seconds and says so when a refresh fails instead of showing old data as current.
- **Timeline**: runs show as bars on one scale (how long each took, newest first, a running bar grows live), and a
  run shows each task's attempts as bars on the run's own clock; carried-over tasks show as an outline.
- **Evidence**: when a run ends V19 seals it: flow version, definition digest, the approving change and its
  approver, every task attempt with exit code and times. The SHA-256 of that record is stored on the run and in
  the audit event `batch.run_finished`.
- **Pages On-call** (December 9): a scheduled or upstream run that fails, misses its SLA, or both opens one
  deployment incident (`btinc_…`, one per run, reporter `v19_batch`) in the last 2 hours' window, so V19 On-call
  pages whoever is on call by its escalation policy. Severity follows the environment: production high, staging or
  pre-production medium, anything else low; an SLA miss alone is one step lower. The title names the flow and
  environment; the summary gives the data date, the failed tasks and the due time. It resolves itself when a later
  run of the same flow succeeds for the same or a later data date (a successful retry counts), never on a failed
  read, and a person's close is never reopened. Backfills never page. Runs from the On-call cron
  (`syncBatchPages`, `lib/batch/batchPages.ts` pure, `batchPagesServer.ts`); switch `V19_BATCH_PAGES=off`. Audit
  `batch.incident_opened|incident_resolved`. On-call → Noise lists these pages as their own source, V19 Batch.
  Each workspace is checked on its own and in random order, so one workspace whose reads fail never stops pages for
  the others, and 20 seconds of work per minute leaves the rest to the next minute rather than the same last ones.

## Where it lives

- Desktop: Batches → **Run on V19** (daily use: runs, approvals, run now, backfill, changes).
- Cockpit: its own **Batch flows** page (`/control/batch`, menu group Build and run beside Hosting, Runners and Watch; December 9). The old `/control/airflow?tab=v19` link redirects there; Airflow and other schedulers stay on **Airflow & schedulers** (`/control/airflow`).
- Connections to other schedulers stay in Apps & Skills.
- Code: kernel `lib/batch/batchKernel.ts` (pure), store `lib/batch/batchStore.ts`, shared HTTP
  `lib/batch/batchHttp.ts`, routes `/api/control/batch`, `/api/desktop/v19-batch`, agent routes
  `/api/hosting/agent/batch/*`, cron `/api/cron/v19-batch` (every 5 minutes: SLA, lost servers, schedules when no
  server is polling; oldest due flow first, missed-SLA emails 5 at a time, and after 90 seconds it stops starting
  new work and reports the rest as `deferred`, which stays due for the next run), agent `deploy/hosting/agent.mjs`
  (batch loop).

## What it is not (yet)

Honest limits today: a task runs on one named server (no pool that picks a free machine), waiting for data is a
check command (no built-in watcher per storage kind), cross-flow links only on success for the same data date, missed
schedule times only looked back 31 days.
