# Terraform plan review

_Last reviewed: 2026-12-12_

The Terraform change review (see `reach.md`) reads the `.tf` files a change edits. It cannot say what Terraform will
really do: modules, variables, `count` and the live state decide that. The plan does. Big vendors (HCP Terraform,
Spacelift, env0, Harness IaCM) show the plan beside the run. V19 shows it where the decision is made: in What this
touches, on every approval for that commit, judged by that environment's own rules.

## How it gets the plan

V19 never runs Terraform and holds no cloud or backend credentials. The customer's CI plans as it does today and
sends `terraform show -json` of the saved plan:

```
terraform -chdir=envs/prod plan -out=v19.tfplan -var-file=prod.tfvars
V19_URL=https://visionxixlabs.com V19_API_KEY=... V19_ENVIRONMENT=prod \
  deploy/terraform/v19-plan/plan.sh envs/prod v19.tfplan
```

`POST /api/v1/terraform/plans` (key scope `change:observe`, up to 8 MB, 10,000 resources) takes `{repository,
commit, root, workspace?, environment?, tool?: "terraform" | "opentofu", plan}`. OpenTofu writes the same JSON;
`V19_TF_TOOL=tofu` uses it. One plan is kept per repository, commit, folder, workspace and environment (a later plan
replaces it), for 90 days. Example workflow: `deploy/terraform/v19-plan/github-action.yaml`. Audit
`terraform_plan.received`.

## What V19 keeps

Facts only (`TerraformPlanReview.facts`, `TfPlanFacts`): each resource's address, type and action (create, change,
replace, destroy, import, move, forget), the names of changed attributes, the attributes that force a replacement,
Terraform's reason, drift Terraform found, how many values are known only after apply, changed output names, and
what the rules found. Never the plan, never an attribute value. Values Terraform marks sensitive are not even read.
The plan's SHA-256 is kept so an auditor can match it with CI's copy.

## Rules

| Rule | Default | What it means |
|---|---|---|
| `data-destroyed` | stop | A database, bucket, table, disk, volume or key is destroyed. The reason is named (no longer in the files, count went down…). Settings resources (a bucket policy, a subnet group) don't count. |
| `data-replaced` | stop | The same, destroyed and created again empty; the attributes that force it are named. |
| `mass-destroy` | look | Ten or more resources destroyed or replaced at once. |
| `open-to-world` | look | An inbound rule newly lets `0.0.0.0/0`, `::/0` or Azure `*`/`Internet` in. Outbound rules don't count. |
| `public-access` | look | `publicly_accessible`, public network access or public blob access turned on, a public ACL, a public access block turned off, `allUsers`. |
| `iam-wildcard` | look | A policy allowing `Action "*"`, or an owner, editor or contributor role. |
| `destroy-guard-off` | look | Deletion or termination protection goes from on to off, `force_destroy` or `skip_final_snapshot` from false to true. |
| `encryption-off` | look | `encrypted`, `storage_encrypted` and similar go from true to false. |
| `drift-found` | look | Terraform found resources changed outside Terraform; this plan will put them back. |
| `plan-incomplete` | look | The plan errored or is not complete (`-target`, deferred changes). |

Only what the plan newly brings counts: a rule that was already open is not news. The rule ids shared with the file
review mean the same thing, so the same environment tags tune both: `tf-block:<rule>`, `tf-warn:<rule>`,
`tf-off:<rule>`.

## In the approval

Reach reads every plan for the commit under review (`readTfPlans`, best-effort) and judges the ones for this
environment (`judgeTfPlans`): a plan CI marked for another environment is left out and named, because a plan for
staging says nothing about production; with only such plans the node is "Plan: not checked". Plans with no
environment count everywhere. Several folders are added up, newest plan per folder. The node shows the verdict, the
counts per folder, the tool and version, when CI sent it, what is destroyed or replaced and why, each finding with
the fix, and the environment's tag changes. A plan more than a day old was made against older state and says so.
The plan is read even when nothing runs in the environment yet, because a first apply's plan still says what it
creates.

The verdict is recorded with the decision (`reach.csv` column `terraformPlan`, for example
`stop: data-replaced (1 to replace)`) and in the evidence pack's reach line. The most it says is "nothing unusual
found"; it never says a change is safe. V19 cannot prove CI planned exactly the commit it names; the close-up says so.

Code: rules and types `lib/tfPlan/tfPlanRules.ts` (import-free, read by the desktop through Reach), kernel
`lib/tfPlan/tfPlanKernel.ts` (pure), store `lib/tfPlan/tfPlanStore.ts`, route `app/api/v1/terraform/plans`. Tests
`lib/tfPlan/__tests__`, `app/api/v1/terraform/plans/__tests__`, the plan case in `lib/reach/__tests__/reach.test.ts`.
Migration `20261212140000_terraform_plan_reviews`.

## Not yet

Approving the exact plan and applying only that plan through V19, policy as code over plans, cost estimates and
scheduled drift checks are the next rounds. Until then the plan is evidence for the person deciding, not a gate.
