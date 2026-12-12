# Deploy processes

A deploy process is the list of steps a deploy runs, in order, and where each one runs. It is V19's
answer to Octopus Deploy's deployment process and Harness' pipeline stages, built so that the process
itself is governed like any other production change.

Round 1 (December 9, 2026) is the process model, the template library, checking and governed saving.
Running a process on V19 Runner, step by step, comes with the runner deploy work (thread "Close gaps
with Harness and Octopus") and round 2 of this one (releases and lifecycles). Until then a process is
written, checked, versioned and approved, but nothing runs it.

## Where

Cockpit → Delivery → Deploy processes (`/control/processes`). API `/api/control/deploy-processes`.
Owners and admins edit; every member reads.

## A step

| Setting | Choices |
|---|---|
| Kind | Script (Bash or PowerShell), health check (HTTPS, expected status, attempts), wait, manual intervention, verify with V19 Watch (5–120 minutes) |
| Starts | After the step before finishes, or in parallel with it |
| Runs | On success, only after a failure, always, or when a condition is true |
| Environments | Every environment, only these, or every one except these: `env:<slug>`, `tier:<tier>` or a tag `key:value` (`key:*` any value) |
| Targets | Target roles; rolling: how many targets at a time |
| Required | A deploy can't skip it |
| If it fails | Stop the deploy, ask a person (retry, skip or stop), or carry on (never for a required step) |
| Time limit | 1–720 minutes |
| Outputs | Names the step sets with `##v19[set-output name=NAME]value` |

References: `#{steps.<short name>.outputs.<NAME>}`, `#{vars.<NAME>}`, `#{secrets.<NAME>}`,
`#{v19.environment|environment_tier|commit|repository|release|tenant|deployer|execution}`. Octopus'
`#{Octopus.Action[Step name].Output.NAME}` is read too, with a suggestion to rewrite it.

Conditions use a small language with nothing that runs code: `vars.X`, `steps.<slug>.outputs.X`,
`environment.slug`, `environment.tier`, `tenant.slug`, `deployment.failed`, quoted text, `true`,
`false`, `==`, `!=`, `&&`, `||`, `!` and brackets.

## Checked when you save, not mid-deploy

`validateProcess` (`lib/deployProcess/processKernel.ts`, pure) refuses:

- an output read from a step that runs later, or in parallel with the reader (it isn't set yet);
- an output the producing step doesn't declare, or a step that doesn't exist;
- a required step set to carry on after a failure; a manual intervention in parallel or on targets;
- a first step "in parallel"; rolling without a target role; bad selectors, scripts, addresses or limits.

and warns when the producer doesn't run in an environment where the reader does, or can be skipped,
so the value may be empty there. Octopus documents that reading an unscoped output from several targets
is non-deterministic and finds a missing output only when the deploy reaches it.

A step has a stable id and a short name. Renaming the short name rewrites every reference to it
(`renameStep`), in scripts, addresses, instructions, conditions and environment variables.

## What runs where

`planForEnvironment` gives each environment's steps stage by stage (parallel steps together, rolling
batches when targets are known), what is skipped there and why, and refuses skipping a required step.
`changeImpact` compares the saved version with the edit for every environment: does its plan change,
and what gets less safe there (a manual intervention no longer runs, a required step removed or made
skippable, a failure now ignored, the deployer may now answer a manual intervention, a script changed,
a new script runs).

## Versions and approval

Every save is an immutable `DeployProcessVersion` (canonical JSON, SHA-256 digest, note, who). A
version that changes no production-tier environment's plan applies at once (audited). One that does
becomes a `DeployProcessChange` and is submitted through the shared change intake (`submitChange`, kind
`deploy_process`, target `deploy-process:<slug>`) in each such production environment, so freezes,
change windows, change tickets and the environment's approver group apply, and approvers see
"Approval needed: a deploy process change in Production". With concerns it is declared high risk. The
5-minute cron `/api/cron/deploy-processes` (`V19_DEPLOY_PROCESSES=off`) saves it once every environment
allowed it, re-checking the gates; a rejection or expiry closes it; a version saved in between
supersedes it. One change waits at a time per process; the requester or an owner/admin can withdraw
it. Restore saves an earlier version again through the same rules. Audit `deploy_process.*`.

## Step templates

`lib/deployProcess/stepTemplates.ts`: 15 built-in templates (run a script, PowerShell, manual
intervention, wait, HTTP health check, smoke test, apply Kubernetes manifests, Helm upgrade, redeploy an
ECS service, Azure App Service zip deploy, PostgreSQL migration files, Terraform plan and apply, post
to Slack, purge Cloudflare cache, set an output from a command) and workspace templates
(`ws/<name>`, `DeployStepTemplate`, one row per immutable version).

- Parameter values reach scripts as environment variables `V19_PARAM_<NAME>`, never pasted into the
  script, so a value can't change what the script does.
- A sensitive parameter takes only a V19 Secrets reference (`secret://NAME` → `#{secrets.NAME}`).
- A step pins the template version it came from. A newer version is offered, and taking it is an
  ordinary process change, governed like any edit. Octopus updates usages in place.
- Built-in templates are scripts: the runner image needs the tools they call.

## Releases and lifecycles (round 2)

Cockpit Delivery → Deploy processes → **Releases and lifecycles** (`/control/processes?tab=releases`,
`components/cockpit/DeployReleases.tsx`, `/api/control/deploy-releases`).

**A release is a snapshot that can't change.** Making one (owners and admins) records the process version,
the source ref and the exact commit it points at, and a hash of each environment's resolved variables
(`DeployRelease`, a database trigger refuses updates; it is removed only with the workspace). The version label
is suggested from today's date. A tag is recommended: when a release names a branch and the branch has moved
since, deploying it is refused (`release_commit_moved`) rather than shipping a commit nobody released.

**A lifecycle is the order a release moves through environments, and the proof each phase needs.** Up to 10
phases, each with its environments, whether one or all must be done, a soak time (0 to 7 days) and whether V19
Watch must say healthy there; a phase can be optional (`lib/deployProcess/lifecycleKernel.ts`, pure). A phase is
done only when the release succeeded there, has been live for the soak time and, when asked, Watch says healthy.
"Deployed there before" is not proof on its own, and anything V19 can't read (Watch unreadable, no Watch service)
is not known, which never opens the next phase. Deploying into a locked phase is refused with what is still
missing.

**What runs is shown before it runs.** "See the plan" on each environment compiles the process for that
environment (`lib/deployProcess/processCompile.ts`, pure): the parts split at each manual intervention, every
step with the exact text the runner gets, the secret names it reads (never values), the problems that stop it
(an unknown variable, a template the runner can't run) and whether the environment's variables still match the
release (same, changed, not known).

**Running it.** Deploy to <environment> goes through the ordinary governed deploy (`runGovernedDeploy` with
`processRelease`), so freezes, change windows, approvals, the production guard and deploy lanes all apply, and
the environment needs a V19 Runner target (`deploy_process_needs_runner_target` otherwise). Each part becomes one
V19 Runner deploy job; outputs carry across a pause through the run's recorded outputs. A part that needs an
approval waits for it like any deploy. A manual intervention pauses the run (`DeployReleaseRun`, status
`waiting`): it shows first on the Releases tab and in the cockpit bell ("N releases paused for a person"), and
someone other than the person who started it (unless the step allows the deployer) answers Continue or Stop
here with a note. The desktop app lists the pauses the signed-in person may answer in Needs you and first under
Deployments → Approvals ("Releases paused for you"), where Continue or Stop with a note goes through the same
rule (`POST /api/desktop/release-pauses`); making and deploying releases stays in the cockpit. Each part after a pause goes through every gate again, so a freeze that started meanwhile still
holds it. The 5-minute cron `/api/cron/deploy-processes` moves runs on as their jobs finish
(`tendReleaseRuns`). Audit `deploy_release.*` and `deploy_lifecycle.*`.

Never claim a release has run on a real server until one has been observed; so far it has only run in
automated tests. Promotion between environments of runner deploys made outside a release is still refused.

## Process variables and file substitution (round 3)

**Process variables** (`ProcessDefinition.variables`, pure rules `lib/deployProcess/processVariables.ts`): up to
200 per process, each a name (like `DATABASE__HOST`), a value and a scope: environments (`env:<slug>`,
`tier:<tier>`, any `key:value` tag; none = every environment) and steps (short names; none = every step). The
same name may be defined several times; the most specific definition that applies wins: a step scope beats
any environment scope, `env:` beats `tier:`, `tier:` beats another tag, a tag beats none. Two definitions that
apply equally with different values are a conflict (`variable_conflict`) that stops the plan with both named;
V19 never picks one quietly. Names the runner sets (`V19_*`, `PATH`, `HOME` …) are refused. A value that looks
like a credential is refused when saving (`variable_looks_secret`, the shared detector in
`lib/releaseops/scopedVariables.ts`): credentials stay in V19 Secrets and are read as `#{secret.<name>}`.

On the runner, the variables in scope for a step are exported in that step, so they win over the workspace's
own variables (workspace, variable sets, environment overrides). `#{vars.X}` with no value in an environment is
named in See the plan (`variable_missing`) before anything runs; when the environment's variables can't be read
nothing is called missing. Variables are part of the process version, so a release snapshots them, and a
variable change that reaches a production environment changes its plan and waits for that environment's
approval, with "Variable X is changed here" as the concern. Renaming a step moves step-scoped variables with it.

**Fill config files** (step kind `substitute_files`, `lib/deployProcess/fileSubstitution.ts`): up to 20 paths or
patterns from the repository root (`*` within a folder, `**` across folders; nothing outside the repository,
symbolic links skipped) and a format: `tokens` replaces `#{NAME}`, `#{vars.NAME}` and `#{secret.name}` in any
text file (YAML, XML, .ini …); `json` sets each leaf whose path, upper-cased and joined with `__`
(`Db.Host` → `DB__HOST`), names a variable, keeping numbers and true/false as types; `dotenv` sets `KEY=` lines.
Only names the step can see are written: its process variables, the environment's variables and the secrets
the step names; never anything else from the runner's environment. Strict (the default) fails the step when a
file or token is left unfilled and names it; the log names files and counts, never values. It compiles to two
runner steps (a "prepare" step writes the program, then the step runs it), and needs the environment's
variables to be readable (`variables_not_known`). Health checks now also run their program from a quoted
here-document, so nothing in it is touched by the shell.

Only run in automated tests (the substitution program runs against real files there); never claim it on a real
server until observed. No migration.

## Compared (our reading of public docs, December 2026)

| | Octopus Deploy | Harness CD | V19 |
|---|---|---|---|
| Steps in order, in parallel, conditions, environment scoping, required steps | Yes | Yes (stages, steps, conditional execution) | Yes |
| Rolling across targets | Yes (window size) | Yes | Modelled; runs with V19 Runner targets (round 2) |
| Output variables | Yes, found missing at run time | Yes (expressions) | Declared and checked at save, by environment |
| Rename a step without breaking references | No | No | Yes |
| Changing the process for production needs approval | Process edits are permissions, not approvals | Pipeline governance via OPA policies | Each affected production environment's own approval, freezes and windows |
| Manual intervention by someone other than the deployer | Configurable by team | Approval step | Default; the step must allow the deployer |
| Template updates | Update usages in place | Template versions | Pinned; taking a new version is a governed change |
| Secret template parameters | Sensitive values stored in the step | Secret references | V19 Secrets references only |
| Releases | Snapshot of process + variables | Pipeline execution with an artifact | Snapshot of process version, exact commit and a hash of each environment's variables; a moved branch is refused |
| Promotion | Lifecycle: deployed to the earlier phase | Pipeline stages, optional approvals | Lifecycle phase done only on proof: succeeded, soaked, Watch healthy; not known never opens it |
| Seeing what will run | Process preview | Pipeline YAML | The exact runner text per environment, secret names and blocking problems, before anything runs |
| Scoped variables | Project variables scoped by environment, role, step, tenant | Service/environment overrides | Scoped by environment, tier, tag and step; ties are named, never picked; checked per environment before running |
| Config file substitution | Structured JSON/YAML/XML replacement, substitute in files | Config files, expressions | Tokens, JSON and .env; strict by default; only names the step may see; values never logged |
| Manual intervention | Task in the Octopus UI | Approval step | Pause answered from the bell, by someone other than the deployer; the next part re-runs every gate |

## Not yet

Answering manual interventions from the desktop Needs you (they are cockpit-only for now), guided failure
decisions, target roles on runner rollouts, structured YAML/XML substitution (tokens work in those files today),
tenant-scoped variables and tenants, and processes kept in Git. Never claim a process has run on a real target
until one has.

## Verify with V19 Watch (December 12)

A step of kind `verify` (`verify: { minutes }`, 5–120) is Octopus and Harness's verify step, using V19 Watch's own
verdict. The run splits there like at a manual intervention, but nobody answers it: the run becomes `verifying`, and
the 5-minute cron (`tendReleaseRuns` → `tendVerifying` in `releaseStore.ts`) reads V19 Watch for this release's commit
in that environment (address, metric and log checks, the same read the lifecycle uses). Rules in `verifyMove`
(`releaseKernel.ts`, pure): failing at any moment stops the release (`verification_failed`, steps already run are not
undone); healthy for the whole time starts the next part through every gate again as the person who started the run
(or ends the run when it was the last step); degraded, not watched or not known when the time is up never passes and
waits for an owner or admin (`verification_degraded|not_watched|unknown`), who answers it like a manual intervention.
A held next part (approval, freeze, gate) also waits for a person (`verified_next_part_held`). Audit
`deploy_release.verifying|verified|verification_failed|verification_asked`. Removing a verify step from a production
plan is listed as less safe. It reads V19 Watch, so the service must be watched there; it never rolls back by itself.


## Pauses show what the release touches (December 12)

A run waiting at a manual intervention shows Reach for that release in that environment: the apps, secrets and flags it reaches, the commits and tickets since what ran before the run, the change reviews and the last times there. Continue or Stop records that picture beside the answer. See `docs/product/reach.md`.
