# What a rollback won't undo

_December 8, 2026. Status: built, in the desktop app's rollback confirm._

## The problem

"Roll back" in most deploy tools redeploys the earlier code. It does not put back the configuration that code ran with. When the bad release went out together with a rotated database password, a new API key or a flag switched on, rolling back the code leaves the new secret and the new flag in place. The rollback "succeeds" and the incident goes on. It is one of the most common reasons a rollback does not help, and no deploy tool shows it before you press the button.

V19 already restores the plain configuration (workflow variables) a deployment ran with when it rolls back to it, and it records which V19 secret version every deployment read and every V19 flag change in each environment. This feature puts those records together at the moment of the rollback.

## What it shows

Deployments → Runs → Roll back to this (or Roll back to this exact commit on an environment) now asks for a confirm with one note above the Redeploy button (`desktop/src/components/deploy/RollbackConfigNote.tsx`, `GET /api/desktop/rollback-config?executionId=…`):

- One sentence: no V19 secret or flag changed since that deployment went live; or how many settings stay as they are now; or that part of what it ran with isn't recorded.
- Whether plain configuration goes back with it (workflow variables on and recorded, or V19 Hosting) or stays as it is now.
- Each **V19 secret** the deployment read whose version has changed since: "version 3 then, 5 now", or deleted since. A secret the deployment's configuration names (`secret://v19/<name>`) but whose read V19 never recorded is listed as not known.
- Each **V19 flag** in that environment that serves something different now from when the deployment went live: "off then, on for everyone now". A flag whose rollout was still widening at that moment is listed as not known, because its exact state then isn't recorded.

Names and versions only, never a value.

## Putting it back

Items V19 can put back have a tick box, ticked by default for people allowed to ask:

- A secret, while its old value is still kept (30 days after it was replaced): a V19 Secrets **restore** request to that version. Owners and admins.
- A flag, when it was off or on for everyone then: a V19 Flags change back to that state in one step. Owners, admins and operators. A partial rollout (on for 25%) can't be asked for in one step; the note says to change it on the Flags page.

Both need a session that can deploy. The ticked items are asked for **after** the rollback starts (`POST /api/desktop/rollback-config`, `action: "restore"`), as the ordinary governed requests: production still needs another person, freezes and change windows still apply, and each shows on the Secrets and Flags pages like any other request. The confirm says how many were asked for, how many wait for approval and which were refused. Nothing is changed by the note itself, and it never says a rollback is safe.

Audit: `rollback_config.restore_requested` (with each item's outcome), plus the usual `secret.change_requested` and `flag.change_requested`.

## Rules (pure, tested)

`lib/rollbackConfig/rollbackConfigKernel.ts`:

- The moment compared is when the target deployment finished (or started, if it never recorded a finish).
- A secret counts as changed when its current version differs from the one the deployment read and its fingerprint differs too (restoring the same value back is not a change).
- A flag's state then is the state recorded just before the first flag change that started after that moment. Changed and changed back is no change.
- Nothing recorded at all (no reads, no configuration snapshot) is not known, never "no change".

Store: `lib/rollbackConfig/rollbackConfigStore.ts`. Tests: `lib/rollbackConfig/__tests__`, `app/api/desktop/rollback-config/__tests__`, `app/api/control/rollback-config/__tests__`.

## Everywhere people roll back (round 2, December 9, 2026)

The same note, with the same wording from the kernel (`rollbackItemTitle`, `restoreWhoCan`, `ROLLBACK_ITEM_STATE_LABEL`, `restoreSummary`), sits in:

- **Desktop Deployments → Runs**: Roll back to this (round 1).
- **Desktop Home → plan**: the rollback step of a "roll back" plan shows the note above its Confirm button, which reads "Confirm: redeploy 3f2a91c and restore 2" when items are ticked; the step's done message says what was asked for (`desktop/src/components/home/HomePlanRunner.tsx`).
- **Cockpit Hosting → app**: every rollback confirmation (on the environment card, in the deploy list and beside a release's health) shows the note under the image line; the button reads "Roll back Production and restore 2" (`components/cockpit/hosting/RollbackConfigNote.tsx` inside `RollbackConfirm`).

The cockpit reads and files through `GET /api/control/rollback-config?executionId=` (any member) and `POST /api/control/rollback-config` `{ action: "restore" }` (same origin; the person must be able to deploy right now, custom role restrictions included, through `resolveCockpitDeployActor`; secrets for owners and admins, flags for owners, admins and operators). Restores are filed only after the rollback itself starts, as the same governed requests as on the desktop.

## Database migrations that stay applied (round 3, December 9, 2026)

A rollback redeploys the older code against today's database. Every migration that ran after the target stays applied, so the older code may meet a dropped or renamed column, rewritten data, or a new rule its writes break. The same note now says so, in both the desktop app and the cockpit:

- V19 takes the target's commit and the last successful V19 deploy of the same repository to that environment, asks GitHub for the changes between them, and runs the Undo check (`lib/undoCheck/undoKernel.ts`) on the migration files: SQL is read, never run.
- One sentence first (for example "Roll back to 3f2a91c will not undo this: drops column email from users."), then up to three findings ("Removes users.email (db/migrations/0042_drop.sql:1)") and any migration it couldn't read ("Not checked: db/migrate/20261201_add.rb"). The sentence stands out only when the older code may break, data stays changed, or older writes may fail.
- No migration file in the changes: it says so and that it read the file list, not the database. Never "safe".
- Not known when the target has no commit, V19 has no record of what runs there now, the repository isn't on GitHub, or GitHub doesn't answer. A partial compare or a live commit that isn't built on the target adds "this may miss migrations".
- Rules: `rollbackMigrations`, `migrationLines`, `migrationsNeedAttention` in the kernel; the GitHub read reuses `compareCommits` from `lib/promotionDiff/promotionDiffRead.ts`. Only the two GET routes read it (`readRollbackConfig(…, { migrations: true })`); restoring doesn't call GitHub.

## Rollbacks nobody confirms on a screen, and what is really serving (round 4, December 12, 2026)

- **V19 Watch rollbacks.** When Watch rolls a failing release back by itself, or someone rolls back from the Watch page, no person sees the rollback confirm. Once that rollback has started, V19 reads the same picture (`noteUnattendedRollback` in the store, migrations included) and writes one line into the audit log as `rollback_config.noted`: "The rollback redeploys the code only; it leaves secret db_password and flag new-checkout as they are now." plus the database sentence when a migration needs attention or could not be read (`rollbackLeavesLine` in the kernel). Names only. The same line is added to the `watch.release_failing` / `watch.rollback_by_hand` audit entry, sent as `rollbackLeaves` on the `deployment.watch_failing` webhook, and shown under the entry in cockpit Watch → What Watch did. Nothing is restored for you: restoring stays a person's choice on the rollback screens. Best-effort: when the picture can't be read nothing is recorded, never "nothing changed".
- **Live truth.** Everything in the note starts from what V19 deployed. When the environment's Watch service has a version address and it answers a commit other than the one V19 deployed last, the note says so in one line ("api: V19 deployed 3f2a91c, but the service answers 9b1c2d3 … This note starts from what V19 deployed, so it may not match what is really running."). A match, no version address or an unreadable reading adds nothing (`servingNoteFor`, `servingNow` in `lib/watch/liveTruthStore.ts`).
- **Migrations written as code** are now read too (Rails, Django, Alembic, Knex, Sequelize, TypeORM, Laravel, EF Core, Ecto, Go, Liquibase): see [the Undo check](reach.md#migrations-written-as-code-december-12-2026).

## Infrastructure that stays destroyed (round 5, December 12, 2026)

The database line now also names infrastructure the releases since the target destroyed: a Terraform database,
bucket or volume taken out of the files, one renamed without a `moved` block, or a Kubernetes volume, namespace
or CRD removed from the manifests. A rollback re-creates them empty at best. Read from the text only; see
`docs/product/reach.md` (Infrastructure a roll back can't bring back).

## What it can't do, and why

- **Put a partial flag rollout back in one request.** A V19 Flags change always ends at everyone or off; holding at 25% again is a new staged rollout a person starts on the Flags page, which the note links to in words. It is listed with what it was, never hidden.
- **Migrations applied outside V19 deploys, or on a database shared by other services.** V19 reads the repository's migration files; it does not connect to your database.
- **Secrets kept outside V19 (Vault, cloud secret managers).** V19 can't see their versions, so they are not listed and the note does not say they are unchanged.
