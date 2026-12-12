# Reach: what a change touches, before anyone approves it

Owner request, 6 December 2026: show a change's blast radius on every approval, before the decision,
and keep it as evidence. Same pattern as V19's other pictures: a pure kernel (`lib/reach/reach.ts`), a
renderer (`reachRender.ts`, `reach.css`, classes `.rh-*`), a server read (`reachRead.ts`) and thin
wrappers in the cockpit (`components/cockpit/Reach.tsx`) and the desktop app
(`desktop/src/components/deploy/ReachBeforeApproval.tsx`).

## Why a regulated firm wants it

An approver in a bank, an insurer or a health company signs off a change they usually cannot see the
edges of. The approval screen shows a repository, a commit and a reason. What the approver actually needs
to know is different: which running services it replaces, which customers those serve, which secrets it
will be handed, which flags are live where it lands, what the diff touches (a migration? sign-in code?),
and what happened the last times this repository went to this environment. Today they piece that
together from four tools, or they do not, and the auditor later asks "what did the approver know?"
with nothing to show.

Why only V19 can draw it: the facts live in different products, and V19 runs all of them for the
same workspace. Approvals, V19 Hosting rollouts, V19 Secrets versions and uses, V19 Flags states,
V19 Runner test jobs, V19 Watch triggers and incidents filed on releases are rows in one database,
joined by environment, repository and commit.

Competitor rows are our reading of each product; check them before quoting publicly.

| | What the approver sees before deciding |
|---|---|
| GitHub environments | The commit and the required reviewers. No running services, secrets in use, incident history. |
| Harness | Pipeline, stage, service and infrastructure. Change impact, secrets and feature flags are separate modules with their own screens, not one picture on the approval. |
| Octopus Deploy | Release, environment, the tenants it targets and earlier deployments with their status. Not incidents filed afterwards, which secret versions the app will receive, or which flags are live there. |
| V19 | Apps and their live commit, customers (environment labels), secrets by name and version, live flags, runners and test results, code areas from the diff, and the last ten releases there with incidents, rollbacks and failed health checks. Recorded with the decision. |

## What it shows

"What this touches" sits on every waiting approval: desktop Deployments → Approvals (deploy, merge,
emergency bypass and Agent gateway requests) and cockpit Governance → Approvals and Agent gateway. It is
closed by default, so a list of approvals stays a list.

| Part | Meaning | Data |
|---|---|---|
| The change (left) | Repository, kind and commit; "Agent request" for an agent | `DeployApprovalRequest`, `AgentGatewayRequest` |
| Apps | V19 Hosting apps this repository runs as in the environment, with the live commit and server | `HostingTarget`, `HostingApp`, the newest healthy `HostingRollout` |
| Customers | The environment's `tenant:`, `customer:`, `region:` and `ring:` labels | `Environment.tags` |
| Secrets | Names the apps receive, with the version in use (the environment's own value before a shared one), rotation and last use | `HostingApp.secretNames`, `ReleaseSecret`, `SecretUse` |
| Flags | V19 flags on in this environment now | `V19FlagState`, `V19Flag` |
| Runs on | The servers the apps run on, and the V19 Runner test result for this commit | `HostingServer`, `CiJob` |
| Code | Areas the diff from the live commit touches (migration, pipelines, sign-in, infrastructure, ...) | GitHub's changed file names, read through `lib/impact/impactKernel.ts` |
| Last times | One bead per earlier release of this repository there, newest on the right: green went out cleanly, red had an incident, was rolled back, failed or failed its Watch check | `HostingRollout`, `Release` + `DeploymentIncident`, `WatchTrigger` |

For an Agent gateway request the apps are the ones its target names (or every app in the environment it
names, when the target is not a repository), and the last times are earlier approved requests for the same
target with what the agent reported, labelled as its own report.

## Honest by construction

Every node says where it comes from:

- **Recorded** (solid outline): a fact V19 stored.
- **From an environment label** (outline, no fill): `tenant:acme` says who the environment serves, not a list of accounts.
- **Inferred** (dashed outline): the code lane only, a guess from file names. V19 does not read or run the code.
- **Read from the change's own text** (dotted outline): the Kubernetes change review, the dependency change review, the workflow change review, the Dockerfile change review, the Terraform change review, the Terraform plan review and the Undo check below. V19 read the manifests, the lockfiles, the workflow files, the Dockerfiles, the Terraform files or the SQL the release changes; it did not apply, install, build, plan or run them.

## Kubernetes change review (December 8)

When the diff touches YAML that holds Kubernetes objects, the code lane starts with a node that says what the
change does to the cluster. V19 fetches each manifest at the live commit and at the commit under review
(GitHub contents, at most 12 files of 200 KB), compares them object by object and reports only what the change
introduces. Kernel `lib/kubeReview/kubeReviewKernel.ts`, fetch `kubeReviewRead.ts`; full rule list and tags in
`docs/product/kubernetes-change-review.md`. When no V19 Hosting app runs the repository, the live commit is the
last pipeline deploy V19 recorded as successful there, so Kubernetes, ECS and other workflow deploys get a code
lane too.

## Dependency change review (December 8)

When the diff touches a lockfile, the code lane shows what the release will install that it did not before, in
place of the guessed "Dependencies" area. V19 fetches each lockfile at the live commit and at the commit under
review (GitHub contents, at most 6 files of 8 MB) and compares them package by package. It reads npm
(`package-lock.json`, `npm-shrinkwrap.json`, lockfile versions 1 to 3), Cargo (`Cargo.lock`), Go (`go.mod`
require and replace lines) and pip (`requirements*.txt` pins). Other lockfiles (yarn, pnpm, Poetry, Bundler,
Composer and so on) are named as "not checked", never as clean.

It reports only what the change introduces:

| Rule | Default | What it means |
|---|---|---|
| `checksum-changed` | stop | The same name and version now has a different checksum. A published version should never change. |
| `git-source` | look | A package starts coming from a Git repository (or a Go module is replaced by another module). |
| `url-source` | look | A package starts coming from a plain web address. |
| `file-source` | look | A package starts coming from a local path. |
| `other-registry` | look | A package starts coming from a registry that is not the public one and not listed on the environment. |
| `install-script` | look | An npm package that now runs its own script when installed. |
| `major-bump` | look | A direct dependency moves to a new major version (or a new minor under 1.0). |
| `downgrade` | look | A package goes back to an older version. |
| `new-direct` | look | A new direct dependency. |

Environment tags tune it: `dep-block:<rule>`, `dep-warn:<rule>`, `dep-off:<rule>`, and `dep-registry:<host>`
for each registry the company uses (packages from a listed registry are not flagged). The close-up lists each
finding with the package, the file and what to do, the first version moves (direct dependencies first) and the
files it read. The verdict is recorded with the decision and in `reach.csv` (column `dependencies`, for example
`look: major-bump (1 new, 2 upgraded)`). The most it ever says is "nothing unusual found": it does not install
anything, look packages up or check for known vulnerabilities. Kernel `lib/depReview/depReviewKernel.ts`, fetch
`depReviewRead.ts`, tests `lib/depReview/__tests__`.

## Workflow change review (December 9)

A change to a GitHub Actions workflow is a change to what can reach production: the pipeline holds the token,
the cloud credentials and the secrets. When the diff touches `.github/workflows/*.yml` or `*.yaml`, the code lane
shows what the change gives those workflows, in place of the guessed "Pipelines" area (which stays when other
pipeline files, such as a Jenkinsfile, changed too). V19 fetches each workflow at the live commit and at the
commit under review (GitHub contents, at most 8 files of 512 KB), compares them job by job and reports only what
the change introduces.

| Rule | Default | What it means |
|---|---|---|
| `untrusted-checkout` | stop | A workflow started by `pull_request_target` or `workflow_run` checks out the pull request's own code, so code anyone can propose runs with the repository's secrets and a writable token. |
| `write-all` | look | A job's token becomes `permissions: write-all`. |
| `id-token` | look | A job can now ask for cloud credentials (`id-token: write`). |
| `write-scope` | look | A job's token gains write access to a scope (contents, packages, deployments …). |
| `permissions-dropped` | look | A permissions block is removed, so the token falls back to the repository default, which V19 cannot see. |
| `script-injection` | look | A pull request title, branch name, comment or commit message goes straight into a `run:` script or `github-script`. |
| `risky-trigger` | look | The workflow starts on an event other people can cause (`pull_request_target`, `workflow_run`, `issue_comment` …). |
| `unpinned-action` | look | A new action or reusable workflow is referenced by a tag or branch, not a full commit hash. |
| `secrets-inherit` | look | A call to a reusable workflow passes every secret on (`secrets: inherit`). |
| `new-secret` | look | The workflow reads a secret it did not read before (names only). |
| `self-hosted-pr` | look | Pull request code runs on a self-hosted runner. |

Environment tags tune it: `wf-block:<rule>`, `wf-warn:<rule>` and `wf-off:<rule>` (for example
`wf-off:unpinned-action` for a team that does not pin). The close-up lists each finding with the workflow, the job
and what to do, the scopes the token gains, the new secrets read and the files it read. The verdict is recorded
with the decision and in `reach.csv` (column `workflows`, for example `look: id-token, unpinned-action`). It
never runs a workflow, does not read the actions' own code and cannot see the repository's default token
setting or which cloud roles trust the repository; the most it says is "nothing unusual found". Kernel
`lib/workflowReview/workflowReviewKernel.ts`, fetch `workflowReviewRead.ts`, tests `lib/workflowReview/__tests__`.

## Dockerfile change review (December 9)

The base image is most of what ships, and a Dockerfile can quietly change it, pull a script from the internet or
start running the app as root. When the diff touches a `Dockerfile`, `Containerfile`, `Dockerfile.<name>` or
`<name>.Dockerfile`, the code lane shows what the change brings into the image. The guessed "Infrastructure" area
stays, because it also covers Terraform, Helm and other files. V19 fetches each Dockerfile at the live commit and
at the commit under review (GitHub contents, at most 8 files of 256 KB), follows stages (`FROM build`) and build
argument defaults (`FROM node:${NODE_VERSION}`), and reports only what the change introduces: a tag bump on an
image that was never pinned is not news, an image that loses its digest is.

| Rule | Default | What it means |
|---|---|---|
| `secret-in-image` | stop | `ENV` or `ARG` gives a secret-like name (`*_TOKEN`, `*PASSWORD*`, `API_KEY` …) a written-in value, which stays in the image and its history. Only the name is reported, never the value. |
| `curl-pipe-shell` | look | A `RUN` downloads a script and pipes it straight into a shell. |
| `tls-off` | look | Download checks are turned off (`--no-check-certificate`, `curl -k`, `--allow-unauthenticated`, `--trusted-host`, `strict-ssl false` …). |
| `runs-as-root` | look | The final stage now ends as root, or no longer sets a `USER` (a new Dockerfile without `USER` counts too). |
| `base-latest` | look | A base image has no fixed version (`latest` or no tag). |
| `base-unpinned` | look | A base image is named by tag, not digest, where it was pinned before or is new. |
| `base-registry` | look | The same image name now comes from a different registry. |
| `base-older` | look | A base image goes back to an older version. |
| `add-remote` | look | `ADD https://…` without `--checksum`. |
| `base-major` | look (low) | A base image moves to a new major version. |
| `new-port` | look (low) | A new `EXPOSE` port (22 is named as SSH). |

Environment tags tune it: `df-block:<rule>`, `df-warn:<rule>` and `df-off:<rule>`. The close-up lists each finding
with its stage and what to do, the base images that moved (from → to) and who each Dockerfile runs as. The verdict
is recorded with the decision and in `reach.csv` (column `dockerfiles`, for example `look: base-unpinned,
runs-as-root`). It never builds the image and does not look inside the base images (their packages, default user
or known flaws); a base image named by a build argument with no default is said to be not checked. The most it
says is "nothing unusual found". Kernel `lib/imageReview/imageReviewKernel.ts`, fetch `imageReviewRead.ts`, tests
`lib/imageReview/__tests__`.

## Terraform change review (December 12)

A Terraform change can open a database to the internet or delete a bucket with one line. When the diff touches a
`.tf` or `.tfvars` file, the code lane shows what the change brings. The guessed "Infrastructure" area stays,
because it also covers Helm, Bicep and other files. V19 fetches each file at the live commit and at the commit under
review (GitHub contents, at most 20 files of 256 KB), reads it block by block (resources, modules, data sources, the
`terraform` block) and reports only what the change introduces: a rule that was already open is not news.

| Rule | Default | What it means |
|---|---|---|
| `secret-in-code` | stop | An attribute, variable default or `.tfvars` line with a secret-like name (`password`, `*_token`, `api_key` …) gets a written-in value. Only the name is reported, never the value. References (`var.…`) and placeholders are left alone. |
| `open-to-world` | look | A security group, security group rule or firewall now lets `0.0.0.0/0` or `::/0` in (AWS, Google Cloud, Azure). The port is named when the file says it. Outbound rules don't count. |
| `public-access` | look | A public ACL, a public access block turned off, `publicly_accessible = true`, `allUsers`, or a policy for `Principal *`. |
| `iam-wildcard` | look | `Action *`, `AdministratorAccess`, or an owner or editor role. |
| `destroy-guard-off` | look | `prevent_destroy` is taken away, `force_destroy` is set, deletion protection goes from on to off, or `skip_final_snapshot` is turned on. |
| `data-resource-removed` | look | A database, bucket, table, disk or key is taken out of the files with no `moved` or `removed` block. Said only when V19 read every Terraform file in the change. |
| `state-backend` | look | The `backend` (or `cloud`) block changes, moves or is taken out. |
| `encryption-off` | look | `storage_encrypted`, `encrypted`, `https_only` and similar go to `false`. |
| `module-moved` | look | A module's source moves to another repository, registry address or out of this repository. |
| `module-unpinned` | look | A new module (or one that was pinned) has no `version`, no `?ref=`, follows a branch, or accepts any newer version. |
| `runs-command` | look | A new `local-exec` or `remote-exec` provisioner, or a new `external` data source. |

Environment tags tune it: `tf-block:<rule>`, `tf-warn:<rule>` and `tf-off:<rule>`. The close-up lists each finding
with its address and what to do, and counts the resources and modules added, changed and removed in the files. That
count is from the text, not from a plan. The verdict is recorded with the decision and in `reach.csv` (column
`terraform`, for example `look: open-to-world, module-unpinned`). V19 runs no plan, so it cannot say what Terraform
will really create, change or destroy; it does not open modules or follow variables, and Terraform written as JSON
is said to be not checked. The most it says is "nothing unusual found". Kernel `lib/tfReview/tfReviewKernel.ts`,
fetch `tfReviewRead.ts`, tests `lib/tfReview/__tests__`.

## What is in it: commits and tickets (December 12)

The code lane opens with one node, "N commits": the commits between the live commit and the commit under review
(newest first, ten shown), who wrote them, and the ticket keys their messages name ("PAY-12", "V19-4", "#88";
standards such as UTF-8 or SHA-256 are left out). It is what Octopus calls deployment changes and release notes,
read at approval time from GitHub's or V19 Code's commit list. V19 takes the keys from the messages as written
and does not open the tickets. Pure rules `lib/reach/commitList.ts`; recorded with the decision as `commits`
("4 commits; tickets PAY-12") and in `reach.csv`.

## A release waiting for a person (December 12)

When a deploy-process release pauses at a manual intervention (cockpit Delivery → Deploy processes → Releases),
the pause shows the same "What this touches" picture, subject kind `release_pause` (`?run=<id>`). It compares the
release's commit with what ran in that environment before the run started, never with what the run's own
earlier parts already deployed. Continue or Stop records the reach beside the answer (`ApprovalReach`
`subjectKind` `release_pause`, decision approve or reject), with whether the person opened the picture.

## Terraform plan review (December 12)

When CI sends the plan for the commit under review (`deploy/terraform/v19-plan/plan.sh`, `POST
/api/v1/terraform/plans`), the code lane also shows what Terraform or OpenTofu itself says it will do there:
"Plan: policy says stop" when it destroys or replaces a resource that holds data, the counts, drift, an errored or
targeted plan, and rules read from the plan's real values. Only plans for this environment count. Details:
`terraform-plan-review.md`.

## When a review could not run

If one of the reviews above fails outright (not a file it could not read, which the review itself reports as "not
checked", but the review as a whole), the line under the picture says so: "V19 could not run the Dockerfile review
this time; check that part by hand." A missing node is never left to read as "nothing found". The Agent hand-off
treats it as new risk and hands the decision back.

## Undo check: will Roll back actually work?

Added 7 December 2026 (thread "Build what deploy teams wish existed", memo
https://claude.ai/artifact/N3tNDXKTui6f45zx5Gv8hh). Rolling back redeploys the older code; it never reverses a
schema change. Teams learn this during an outage: a release drops `booking_ref`, the old code still reads it,
and the rollback crashes too. GitHub, Harness, Octopus and Argo CD all treat rollback as "redeploy the earlier
artifact" and none reads the schema change on the approval.

When the diff contains migration files, `lib/undoCheck/undoKernel.ts` reads the lines each migration adds
(GitHub's compare already returns them, so no extra call) and sorts every statement, splitting Prisma's combined
`ALTER TABLE` actions:

| Kind | Examples | What it means after a roll back |
|---|---|---|
| Removes | `DROP COLUMN`, `DROP TABLE`, `TRUNCATE`, `DELETE`, dropping a view or function | Older code that uses it fails, and the data is gone |
| Renames | `RENAME COLUMN`, `RENAME TO`, renaming an enum value | Older code still uses the old name |
| Rewrites data | `UPDATE`, changing a column's type | The code comes back, the data does not |
| Tightens a rule | `SET NOT NULL`, a required column with no default, unique index, foreign key or check | Older code's writes may be refused |
| Adds | new tables, optional columns, indexes, enum values, loosening a rule | Older code keeps working |
| Not recognised | anything else, `CREATE OR REPLACE` | Check by hand |

The code lane gets one node first ("Roll back won't undo it", "Roll back keeps data changed", "Roll back:
writes may fail", "Roll back should work", or partly / not checked) and the line under the headline carries the
sentence, for example: "Roll back to 3f2a91c will not undo this: drops column booking_ref from Booking. Older
code that reads or writes it will fail, and the data in it is gone." The close-up lists each finding with its
file and line and the safer way (add first, remove in a later release). The result is part of the reach snapshot
and digest, so it is recorded with the decision.

### Migrations written as code (December 12, 2026)

Most teams never write a `.sql` migration by hand, so the Undo check also reads migrations written as code
(`lib/undoCheck/codeMigrations.ts`) and sorts what it finds into the same kinds:

| Written with | What V19 recognises |
|---|---|
| Rails, Ecto | `remove_column`, `drop_table`, `rename_column`, `rename_table`, `change_column`, `change_column_null`, required `add_column` with no default, `change_table` / `alter table` blocks, unique indexes and constraints, `update_all`, `delete_all`, `execute` |
| Django | `RemoveField`, `DeleteModel`, `RenameField`, `RenameModel`, `AlterField`, `AddField` without `null=True` or `db_default`, `AddConstraint`, `RunSQL`, `RunPython` (listed as not read) |
| Alembic | `op.drop_column`, `op.drop_table`, `op.rename_table`, `op.alter_column` (rename, type, `nullable=False`), required `op.add_column`, `batch_alter_table` blocks, constraints, `op.execute` |
| Knex, Kysely | `dropTable`, `dropColumn`, `renameColumn`, `renameTable`, `.alter()`, `.notNullable()` with no default in `alterTable`, `.unique()`, `raw` |
| Sequelize, TypeORM | `removeColumn`, `dropTable`, `renameColumn`, `changeColumn`, required `addColumn`, `bulkDelete`, `bulkUpdate`, and the SQL inside `queryRunner.query(...)` and `sequelize.query(...)` |
| Laravel | `Schema::drop`, `dropColumn`, `renameColumn`, `->change()`, a new column in `Schema::table` with no `nullable()` or `default()`, `DB::statement` |
| EF Core | `DropColumn`, `DropTable`, `RenameColumn`, `RenameTable`, `AlterColumn`, required `AddColumn` with no default, `Sql(...)` |
| Go, Java, Kotlin, Scala | the SQL inside `Exec` / `ExecContext` / `execute` / `executeUpdate` strings |
| Liquibase XML and YAML | `dropColumn`, `dropTable`, `renameColumn`, `renameTable`, `modifyDataType`, `addNotNullConstraint`, constraints, `sql`, `delete`, `update` |

How it reads them, and where it stops:

- Only the way up is read: `up`, `upgrade` or `change`. The `down` part and Liquibase `<rollback>` blocks are
  left out, so a `drop_table` that only undoes the migration is not counted.
- SQL inside a plain string goes to the SQL reader. SQL put together when the migration runs (an interpolated
  or joined string, a variable) is listed as not recognised.
- It reads by pattern. Helpers, loops and conditions are not followed, so every file read this way is marked
  "read by pattern" and the sentence ends "Migrations written as code are read by pattern, so anything built in
  helper code is not seen." An all-additive result still says only "should still run".
- Only a migration the release adds whole is read. An existing code migration that was edited, a file where
  V19 recognises no schema change (a Mongo script, a data backfill class), EF Core designer files and model
  snapshots aside, and a form it does not know are "not checked", never harmless.

Honesty: it never says "safe". A file GitHub sent without text, an edited code migration, a migration V19
recognises nothing in and a statement it does not recognise are counted as not checked, never as harmless, and
are named in the sentence. It reads Postgres and MySQL spellings; other dialects may show as not recognised.
Editing a migration that already exists is flagged too, because databases that ran it will not run the new text.
It is evidence for the approver, never a block.

An empty lane says it found nothing on record ("No V19 secret is handed to it here"), never that nothing
is affected. When the diff cannot be read the code lane says why (GitHub or V19 Code not connected, no live
commit yet, too many commits on V19 Code). A flag is shown because it is live where the change lands;
whether the change reads it is not known, and its close-up says so. Secret values are never read: names,
versions and fingerprints only.

### Infrastructure a roll back can't bring back (December 12, 2026)

A roll back redeploys older code, and where the pipeline applies it, older infrastructure config. Anything the
release destroyed comes back new and empty. So the Undo check also reads Terraform (`.tf`) and Kubernetes YAML in
the diff (`lib/undoCheck/infraUndo.ts`, pure):

- A stateful Terraform resource (databases, buckets, volumes, queues, keys, caches on AWS, Google Cloud and Azure,
  plus Kubernetes volumes and namespaces, Helm releases, Neon and a few others) whose `resource` block is removed
  and not taken over by a `moved` block: Terraform destroys it on apply. The finding names the address, the line,
  and the safer way (a snapshot, `prevent_destroy`, `terraform state rm`).
- The same resource renamed without a `moved` block: destroyed and re-created, so the data does not move.
- A `prevent_destroy = true` guard taken off: listed as not recognised, because nothing is destroyed yet.
- A PersistentVolumeClaim, PersistentVolume, Namespace, CustomResourceDefinition or StatefulSet removed from the
  manifests: if the deploy prunes removed objects, the data (or everything in the namespace, or every object of
  that kind) goes with it.

It reads the text only. It never runs `terraform plan`, so an attribute change that forces a replacement is not
seen, and it never says the infrastructure is unaffected. Templated YAML (Helm, `{{ }}`) and files GitHub left
out are listed as not checked. Infrastructure files are listed only when they remove something or can't be read;
the sentence then ends "Infrastructure is read from the Terraform and Kubernetes text only; V19 does not run a
plan." The findings flow everywhere the Undo check shows: Reach, Compare environments and the rollback note.


## Close-up

Click any node or bead ([close-up](close-up.md)). An app: what runs now, since when, from which commit to
which. A secret: version, when it was set, when it was last handed to a workload and by which one, whether
rotation is overdue. A past release: when it shipped and who shipped it, then each incident reported and
resolved, a rollback, a failed health check, to the second.

## Recorded with the decision

When someone approves or rejects, V19 reads the reach again right after saving the decision and stores it
(`ApprovalReach`): the snapshot, its SHA-256 digest, and whether the person opened the picture. The screen
sends the digest it showed; the record says **same** (they saw exactly this), **changed** (something moved
after they looked; the newer one is kept) or **not opened**. Audit entry `reach.recorded` carries the digest,
the code areas and the secrets as `name@version`. Recording never blocks or changes a decision: it runs after
the response, and a records outage loses only the record. The picture then shows "Reach recorded with an
approval · time · digest".

## Secret and flag changes (December 7)

A V19 Secrets or V19 Flags change that needs approval waits in the same Approvals list as a deploy (it is
a deploy approval named `change:<kind>:<key>`). Reach now reads it as what it is instead of a repository:

- the change itself: "DATABASE_URL: New value (version 5 → 6)", "Back to version 3 from version 5",
  "new-checkout: Off → on for 10%, then 50%, 100%, 15 min apart". Never the value.
- a secret change reaches the secret and only the V19 Hosting apps that receive it in that environment;
  a flag change reaches that flag, with its state now. Other secrets and flags are left out.
- the code lane says "Not a code change: V19 applies it itself once approved." There is no compare and
  no runner result.
- the beads are the last governed changes to the same secret or flag there (applied, rolled back, halted,
  failed), so a red dot means the last change to this secret went wrong.

Any other governed change sent to `/api/v1/changes` shows its own summary and the same history.
Kernel `secretChangeSentence` / `flagChangeSentence` in `lib/reach/reach.ts`; reader `lib/reach/reachRead.ts`.

## The riskiest approval first (December 7)

The approvals list reads every row's glance in one call (`/api/desktop/reach?glances=…` and
`/api/control/reach?glances=…`, up to 20, without the GitHub compare; the cockpit reads them on the server)
and orders each group with `sortByUrgency` (`lib/releaseops/approvalQueueKernel.ts`):

1. where something already went wrong (red dot: open incident, or the last release there went wrong),
2. what expires within two hours, marked "Expires in 40 min" on the row,
3. where Reach says look closer (amber dot),
4. everything else, including rows Reach couldn't read.

Ties go to whoever waited longest. Rows never move between groups (emergency bypasses stay first), and a row
past the first 20 reads its own glance and keeps its place. Ordering only decides what you read first; it
never approves, refuses or hides anything.

## At a glance, before anyone clicks (December 7)

Every waiting approval row carries one line from the same data, read without the GitHub compare so a long
list stays quick: where the change lands ("Reaches 1 app, 1 customer, 2 secrets and 1 live flag in
Production") and how the last times there went, with a dot. The dot is red when the last release there went
wrong or an incident from an earlier one is still open, amber when an earlier one went wrong or the diff may
not roll back cleanly, green when the record is clean and grey when there is none; the line says the reason
in words, so it reads without colour. "See what it touches" opens the full picture. This is the same row in
desktop Deployments → Approvals and cockpit Governance → Approvals and Agent gateway.

## Changed since you looked

While the picture is open, V19 reads it again every minute. If anything moved, a notice on top of the
picture says what, in plain words: a release went out (and how it went), an app now runs another commit, a
secret moved version, a flag turned on or off or changed its reach, a new incident, changed customer labels,
a test result, the commit under review itself (a new push), or a change review that now says something else ("The
Terraform review now says: policy says stop."). The picture on screen stays as it was until the person chooses "Show the new picture"; only
then does the decision send the newer digest. Deciding without looking again is recorded as **changed**,
never as **same**.

## Decided requests and the evidence pack

Your own requests in Deployments → Approvals show, for each decision, who decided, whether they had opened
what it touched, and what it reached at that moment. The release evidence pack (`v19.release-evidence/v3`)
carries the reach recorded on each of the commit's deploy approvals in `reach` (apps, customer labels,
secrets as `name@version`, live flags, inferred code areas, how many of the last releases there went wrong,
the digest and `seen`), counted in the summary, in the timeline as `reach.recorded`, and as `reach.csv`.
An approval given after the picture changed is listed as a gap; an approval given without opening it is
not a gap, the same rule as looks in the preview window.

## Limits

- Hosting, secrets, flags and runners are V19's own products. A workspace that deploys elsewhere sees those
  lanes empty with a reason; customers, code and history still come from approvals, environments and GitHub.
- V19 Code (Forgejo) changes (December 12) get the full code lane: V19 Code's compare lists commits, not files,
  so Reach reads up to 40 commits one by one (`lib/reach/reachForgejo.ts`, pure rules in `forgejoFiles.ts`:
  first status wins, added-then-removed files dropped, merge commits left out) and gives every change review a
  reader on the same server (`ReviewFileReader`). Past 40 commits it lists no files and says the pull request
  does. SQL migrations get a line-by-line patch built from both commits for the Undo check (not a real diff:
  an edited migration reads as edited, which is what the check needs).
- The Kubernetes review reads plain manifests and Kustomize files as written; it does not render Helm charts or
  build Kustomize overlays, and says so for each template it skips.
- The dependency review reads lockfiles as written: Go's indirect modules only as `go.mod` lists them (not
  `go.sum`), pip only exact pins, and it does not resolve version ranges or check vulnerabilities.
- The workflow review reads `.github/workflows` only: composite actions under `.github/actions`, other CI
  systems and the repository's Actions settings are not read.
- The row's one line is read without the code compare, so it never mentions code; the full picture does.
- History covers the last ten V19 Hosting releases of the repository in that environment. Releases made
  outside V19 Hosting are not counted.

## Migration

`20261206200000_approval_reach` (table `ApprovalReach`) must be applied to production after merge.
