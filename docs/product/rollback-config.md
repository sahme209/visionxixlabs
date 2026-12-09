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

Store: `lib/rollbackConfig/rollbackConfigStore.ts`. Tests: `lib/rollbackConfig/__tests__`, `app/api/desktop/rollback-config/__tests__`.

## Not built yet

- The same note on the cockpit's rollback and on Home's plan rollback step.
- Restoring a partial flag rollout in one request.
- Secrets kept outside V19 (Vault, cloud managers): V19 can't see their versions, so they are not listed.
