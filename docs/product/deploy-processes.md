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
| Kind | Script (Bash or PowerShell), health check (HTTPS, expected status, attempts), wait, manual intervention |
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

## Not yet

Running a process (round 2 with releases, lifecycles and the runner jobs), manual intervention answers
in Needs you, guided failure decisions, scoped variables and config file substitution (round 3),
tenants (round 4) and processes kept in Git (round 5). Never claim a process has run on a real target
until one has.
