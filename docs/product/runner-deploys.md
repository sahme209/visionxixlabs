# Deploys on the V19 Runner

A V19 Runner, the same server agent that runs a repository's tests, can run its governed deploys too. With this, a
deploy no longer needs GitHub Actions or a V19 Hosting image. V19 decides whether the deploy may go (every gate), then
runs the repository's own deploy steps on a server the workspace owns, and records what happened.

## Setting it up

1. Add `.v19/deploy.json` to the repository. It has the same shape as `.v19/ci.json`: `image`, `timeoutMinutes`, `env`,
   `packages`, `secrets` (V19 Secrets by name) and `steps` (`{ name, run, timeoutMinutes }`).
2. In the desktop app, an owner or admin (`policy:manage`) opens Settings → Environments → an environment →
   "Deploy with a V19 Runner", then picks the repository and a server (`RunnerTargetsEditor`,
   `/api/desktop/environments/runner-targets`, audit `environment.runner_target_set|runner_target_removed`). The server
   must be active and have test jobs switched on.
3. If the same repository already has an image, workflow or V19 Hosting target in that environment, that target wins.
   V19 refuses the runner target (`other_target_wins`) rather than show a target that would never be used.

## What a deploy does

- `runGovernedDeploy` picks targets in this order: image → workflow → V19 Hosting → **runner** → default. Every gate
  runs first: approvals, freezes, change windows, deploy slots, the production guard and branch policy.
- It reads `.v19/deploy.json` at the exact commit being deployed. A missing, invalid, too large or unreadable file
  refuses the deploy before anything is queued (`deploy_process_missing|invalid|too_large|unreadable`). The desktop
  preflight shows the same reason, plus the server and step count.
- The environment's resolved variables are added as plain env values over the file's `env`. V19 always sets these
  last: `V19_DEPLOY` (`deploy` or `rollback`), `V19_ENVIRONMENT`, `V19_COMMIT`, `V19_EXECUTION` and `V19_REPOSITORY`.
  Names that are invalid or reserved are skipped, and the job lists them.
- The reservation moves to `queued` with `deployMode: "runner"` in the same transaction that creates the
  `RunnerDeployJob` (`dpl_` ids). Evidence operation `runner_deploy`.
- The runner claims the job through the same four endpoints as test jobs (`/api/hosting/agent/ci/claim|report|source|waiting`).
  Deploys are claimed before test jobs, and only by the target's own server. The agent needed no update.
- On claim, it reads the V19 Secrets the file names, scoped to that environment. The read is recorded against the
  deployment execution, so the release record and the rollback note show which versions the deploy used.
- Output variables: a step prints `##v19[set-output name=NAME]value`. V19 parses the reported log (lines split across
  reports are joined) and merges the values into `DeploymentExecution.outputs` with compare-and-swap. Values that look
  like credentials are left out, and audit `deployment.outputs_recorded` says so. This is best-effort and never decides
  a deploy.
- Finishing closes the deployment execution with `success`, `failure` or `cancelled`. It also writes
  `release.deploy_completed` (naming the first failed step), sends the outcome webhooks, and opens an incident for a
  failed or timed-out deploy.

## Rollback

A rollback to an earlier runner deploy runs that deploy's **recorded** pipeline again, never today's file, with
`V19_DEPLOY=rollback` and fresh V19 facts. A deploy with no recorded pipeline is refused (`rollback_target_not_pinned`).
Rollbacks skip the production guard, as they do for every other target.

Promotion between environments still refuses runner deploys made outside a release
(`branch_policy_promotion_artifact_unverified`). A deploy process release is the way to promote on the runner: it pins
the exact commit and moves through its lifecycle only on proof (see `docs/product/deploy-processes.md`, Releases and
lifecycles).

## Windows servers (December 9, round 2)

A deploy file with `"os": "windows"` runs on a Windows runner (`deploy/runner-windows`: `v19-runner.ps1`,
`V19Deploy.psm1`, `install.ps1`). No migration: the platform comes from the server's reported OS
(`HostingServer.facts.os`, `serverPlatform` in `lib/runnerDeploy/windowsSteps.ts`).

- Install: Windows Server 2019 or later, PowerShell 5.1, as an administrator `install.ps1 -Url … -EnrollmentToken …`.
  Scheduled task "V19 Runner" as SYSTEM, at startup, restarts every minute on failure. Credential file readable by
  SYSTEM and Administrators only.
- A Windows server claims deploys only (never test jobs or Agent sandbox runs). A file whose `os` differs from the
  target server's is refused by the desktop preflight and `runGovernedDeploy` (`runner_platform_mismatch`, 409), at
  claim (the deploy fails with that reason) and by the runner (`pipeline_refused_by_runner`). `.v19/ci.json` stays
  Linux (`pipeline_invalid_os`).
- Steps are `run` (PowerShell) or typed `kind` + `with`: `iis_app_pool`, `iis_site`, `windows_service`, `http_check`.
  `expandWindowsProcess` validates every setting (unknown settings refused, paths stay inside the commit, https needs a
  40-hex certificate thumbprint, accounts are built-in or gMSA, no passwords) and turns the step into one
  `Invoke-V19… -Spec '<base64 JSON>'` call, so settings are data and never code. Typed steps on a Linux file are
  refused (`step_kind_needs_windows`); a Windows file has no `image` or `packages`.
- `iis_site` and `windows_service` install into a new release folder
  (`%ProgramData%\V19\apps\<app>\releases\<execution>`, last 3 kept by default), check it (an address for sites,
  still running after 5 s for services) and put the release before back when the check fails. Outputs
  `site_release` / `service_release`.
- Stop and time limits kill the step's whole process tree (`taskkill /T`). Secrets are masked in the log.

Tested on GitHub's Windows Server 2022 runners against a stand-in V19 (`.github/workflows/windows-runner.yml`:
two deploys, a failing site check and a crashing service that both go back, Stop, a time limit, a refused Linux file,
secrets masked, outputs read). Not yet seen on a customer server; never claim one until observed. Steps run as SYSTEM.

## Safety

- The 5-minute sweep (in `/api/cron/forgejo-merge-checks`) handles three cases:
  - A runner silent for 3 minutes, or a deploy past its time limit plus 5 minutes: `timed_out`, never a success.
  - A deploy no runner took within 30 minutes: `cancelled` with `no_runner_available`, before any step ran.
  - A person's Stop (`runner_deploy.cancel_requested`): a queued deploy ends at once, a running one at the next report.
    Steps that already ran are not undone, and V19 says so.
- Steps run in the same locked-down container as test jobs, but receive the secrets the file names. Use a server you
  trust with that environment.
- Logs are masked again when read (`readRunnerDeployLog`).

## Where it shows

- Cockpit Runners → Deploys (`components/cockpit/runners/RunnerDeploys.tsx`, rules in `lib/runnerDeploy/deployPresentation.ts`):
  - Live deploys first, then failures and timeouts from the last day, then the rest. The summary counts only what needs a
    person ("1 in progress · 1 went wrong in the last day", or "Nothing needs you").
  - One plain sentence per deploy naming repository, commit and environment ("failed at “Migrate”. Nothing after it
    ran."). A timeout is never called a success.
  - One next action on the row: Watch the log (live), See why "<step>" failed (failed, timed out, runner stopped
    reporting), Check the server (no runner picked it up), Log otherwise. Stop for roles that can apply changes.
  - Steps as chips with the running one marked, and "N of M steps done" while live.
  - The log opens by itself for a deploy running now or failed in the last hour, at the failed step; it refreshes every
    3 seconds while the deploy runs (the list too), and says when a refresh failed instead of showing stale text.
- Desktop Settings → Environments → Deploy with a V19 Runner says what a save or removal changed in one line.
- Desktop Deploy readiness: "Runs on the V19 Runner <server> (N steps)".
- The release record, through the deployment execution, its secret reads and its outputs.

## Code

- Pure rules: `lib/runnerDeploy/runnerDeployKernel.ts`, `lib/runnerDeploy/deployPresentation.ts`.
- I/O: `lib/runnerDeploy/runnerDeployStore.ts`.
- Wiring: `lib/releaseops/governedDeploy.ts`, `governedRollback.ts`, `deploymentEvidence.ts`.
- Tests: `lib/runnerDeploy/__tests__`, `app/api/desktop/environments/runner-targets/__tests__` and the runner cases in
  `app/api/desktop/environments/deploy/__tests__/route.test.ts`.
## Rolling deploys across several servers

A target can name up to 20 servers in order plus a rolling window: all at once, a count (1–20) or a share (10%–100%,
rounded up). Pure rules in `lib/runnerDeploy/rolloutKernel.ts`. One `RunnerDeployJob` per server for the same
execution (`held` until its batch is released). Each batch must succeed before the next starts; a failure or a
person's Stop ends the rollout and the servers never started are cancelled `rollout_stopped` and listed as not touched.
Steps get `V19_SERVER`, `V19_SERVERS` and `V19_BATCH`. A deploy is refused up front while any server is not ready.
Stored pipelines are read back without the
file limits (`readStoredPipeline`), fixing rollbacks of deploys with many variables.

- Migration `20261209130000_runner_deploy_rollouts` must be applied to production with the deploy (without it
  runner deploy reads fail).

## When a step fails: stop, or pause and ask (December 12)

Octopus's guided failure and Harness's failure strategies, per runner target. In desktop Settings → Environments →
Deploy with a V19 Runner, "When a step fails" is **Stop the deploy** (default, as before) or **Pause and ask
someone** (`RunnerDeployTarget.onFailure = "ask"`, copied onto each job when the deploy starts). With pause, a
failed or silent server holds the rollout: nothing else is released and the deployment stays open. Runners →
Deploys puts it first with "Paused: “<step>” failed on <server>" and three answers for roles that may apply
changes (`POST /api/control/runners` `decide_deploy`, `decideRunnerDeploy`):

- **Retry**: the same server runs the deploy steps again from the first step, with the same stored pipeline and
  secrets. The earlier attempt is kept on the job (`attempts`: status, failed step, exit code, the last 4 KB of the
  log). At most 3 attempts per server.
- **Go on without it** (rollouts only): the server keeps the version it had and the rollout carries on. The deploy
  counts as gone out only if at least one other server succeeded; a skip that would deploy nowhere is refused.
  The completion sentence names every skipped server.
- **Stop**: ends it like a failure; servers not started are not touched. Stop on the row does the same.

Each answer is guarded on the job still waiting, so two people answering at once decide once. A pause nobody
answers in 24 hours ends as a stop (`runner_deploy.pause_expired`, from the 5-minute sweep), never as a quiet
success. Audit: `runner_deploy.paused|retried|skipped|stopped|pause_expired`. Steps already run are never undone.
Pure rules `lib/runnerDeploy/guidedFailure.ts`. Only seen running in automated tests.

- Migration `20261212100000_runner_deploy_guided_failure` must be applied to production with the deploy (without
  it runner deploy reads fail).
- Demo step: `18r4`.
- Migration `20261209100000_runner_deploys` must be applied to production with the deploy. Without it, deploys to
  every other target keep working (a missing table means no runner target), but runner targets can't be saved.

Only seen running in automated tests so far. Don't claim a real server deploy until one is observed.
