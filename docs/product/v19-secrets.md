# V19 Secrets

_December 6, 2026. Status: built, sits beside the Vault, AWS Secrets Manager, Azure Key Vault, GCP Secret Manager, Doppler and 1Password integrations, not promoted._

V19 Secrets stores the secrets that V19's own workloads need (deployments, V19 Hosting apps, V19 Batch flows and V19 Runner jobs) and treats every change to one as a governed change.

## Why it exists (the buyer question)

"We already have Vault / Doppler. Why would a deployment governance product store secrets?"

Because the expensive secret failures are not about storage. Vault, Doppler and the cloud managers already encrypt well. What they can't tell you, because they don't know about releases:

1. **Which release used which secret value.** When a payment outage starts at 14:02, "the API key was rotated at 13:55" is in one tool and "release 412 went out at 14:00" is in another. V19 records, for every deployment, Hosting rollout, batch run and CI job, the exact secret **version** it received. The secret's page lists each workload and the version it is still running with.
2. **Whether a rotation is actually finished.** Rotating a value is only half a rotation: every workload still holding the old value keeps working until the old key is revoked, then fails. V19 marks a rotation complete only when no workload seen in the last 30 days still runs an older version.
3. **Who approved a production secret change.** In other tools a production secret is changed by whoever has write access. In V19 it is a `secret` change through the universal change intake, so the environment's freezes, change windows and approval rules apply, and production always needs one other person.
4. **Whether production shares a value with development.** Each value gets a keyed fingerprint (HMAC, one key per workspace). If production's value equals a non-production value, the page says so without anyone seeing either value.

Storing secrets is the means; tying each secret version to the change that set it and the releases that used it is the point. That is evidence auditors ask for ("show that the database credential was rotated, approved, and that nothing still uses the old one") and no secret store can produce on its own.

The integrations stay the default. Teams that keep secrets in Vault or a cloud manager keep using `secret://` references exactly as before.

## How it works

- **Encrypted at rest.** Values are encrypted with the credential vault key (`CREDENTIAL_ENCRYPTION_KEY`, AES-256-GCM via `encryptScopedCredential` in `lib/security/credentialVault.ts`, the same key as connector credentials), bound to the workspace, name and environment. A value waiting for approval is encrypted under a context bound to its request.
- **Never readable back.** No page, route or API returns a value, not even to owners. Only workloads receive values, at the moment they run. Values must be at least 4 characters so log masking works.
- **Scoped.** A secret is for one environment, or for every environment. A secret shared by every environment reaches production, so its changes follow the strictest environment (the first production one).
- **Versions.** Each new value is a numbered version with a fingerprint (`fp_` + 16 hex). Retired versions keep their encrypted value for 30 days so they can be restored; after that only the fingerprint remains.
- **Governed changes.** Set, restore and delete are requests (`SecretChangeRequest`). Each is submitted to the change intake as kind `secret` (risk weight 2) for target `secret:<name>`, with content that names the fingerprint, never the value. Restoring an earlier version has the same content hash as the change that first set it. Production changes declare high risk, so they wait for a person who isn't the requester. Delete is destructive. Blocked, rejected and expired requests are kept with the reason; the pending value is wiped once the request closes.
- **Workload reads.** `secretsForWorkload` (in `lib/secrets/secretsStore.ts`) gives a workload the values it names, prefers the environment's own secret over the shared one, records a `SecretUse` row per new read (deduplicated per run), and writes `secret.read_by_workload` to the audit log with names and versions only.
  - Deployments: `GET /api/v1/deployments/{id}/secrets` (existing route) now records the version.
  - V19 Hosting: rollouts receive the app's secrets as before; each rollout is recorded.
  - V19 Batch: a flow lists `secrets: ["name", ...]`; each run receives them as environment variables (`db_password` → `DB_PASSWORD`).
  - V19 Runner: a pipeline lists `secrets`. Only jobs for pushes to the default branch receive them, and only secrets shared by every environment, never a pull request and never production's own values.
  - The V19 agent (0.7.1) masks every received value as `***` in the log lines it sends back.
- **Rotation reminders.** An owner or admin sets "rotate every N days" (1 to 730). The 5-minute run (`/api/cron/v19-secrets`) emails owners and admins once per due date and writes `secret.rotation_due`.

Audit kinds: `secret.change_requested`, `secret.change_blocked`, `secret.change_canceled`, `secret.rotated`, `secret.restored`, `secret.deleted`, `secret.policy_set`, `secret.rotation_due`, `secret.read_by_workload`, `secret.marked_leaked`, `secret.leak_cleared`.

## How the screens read (December 7, round 2)

Both screens open on **Needs you**: one line per secret that needs a person, most urgent first, each with its one next step right on the line (`lib/secrets/secretsAttention.ts`, pure, tested):

1. Production shares its value with a non-production environment → set a production value.
2. The latest change was refused within the last 7 days → the old value is still live, rotate again.
3. Rotation overdue → rotate now.
4. Rotation not finished (workloads still on an older version) → open where they redeploy or rerun (Runs, Hosting, Batches, Runners).
5. A change waits for approval → open approvals.
6. Rotation due within 7 days.
7. Nothing has used it for 30 days or more (December 12): no deployment, app, batch flow or test job received it in the look-back window and the secret is at least that old (`unusedDays` in `secretsKernel.ts`) → delete it, through the same governed change. It is a suggestion, never automatic; the line goes away as soon as a workload reads the secret again.

A secret with a waiting change isn't asked to rotate again. When nothing needs anyone, the screen says so in one line.

Each secret shows a **version rail**: its kept versions left to right, with every workload drawn under the version it last received, so an unfinished rotation is visible at a glance. Restore sits on the old version itself. In the cockpit, the change form opens on the line or card where it was asked for, and the result appears there too. Both screens refresh every 30 seconds and say when they were last updated.

## When a value leaks (December 12)

An owner or admin chooses **Mark as leaked…** on the secret and says what happened (at least 10 characters, kept in the audit log). The mark changes no value, so it needs no approval and takes effect at once (`markSecretLeaked`, columns `ReleaseSecret.leakedVersion/leakedAt/leakedByUserId/leakedNote`, pure rule `leakStatus`):

- The current version and every earlier one count as exposed. They can no longer be restored (`version_leaked`).
- The secret leads Needs you: first "Leaked value is still live" with Rotate now (or Open approvals when its replacement already waits), then "N workloads still run the leaked value" with the place to redeploy or rerun them. The version rail marks exposed versions "leaked" with the workloads under them.
- Once a new value is set and no workload seen in the last 30 days runs an exposed version, the line goes away and the card says so.
- "Take back the leak mark" undoes a mistaken mark. Both are audited (`secret.marked_leaked`, `secret.leak_cleared`).

V19 can't revoke the credential where it was issued (the database, the payment provider); the page says so. What V19 adds is the list nobody else has: which of your workloads received the exposed value and which still run it.

Migration `20261212100000_secret_leaked` must be applied to production after merge, before or with the deploy (without it reading secrets fails).

## Where it lives

- Cockpit `/control/secrets` (owners and admins): add, rotate, restore, delete, rotation reminders, which workloads use which version, recent changes. The old Services → Secrets form hands over to this page while V19 Secrets is on.
- Desktop: Deployments → Secrets, read-only (daily viewing: what is due, what still runs an old version, what waits for approval), with a link to the cockpit for changes.
- Code: `lib/secrets/` (pure kernel `secretsKernel.ts`, server store `secretsStore.ts`, browser-safe text `secretsPresentation.ts`, HTTP `secretsHttp.ts`), routes `/api/control/secrets`, `/api/desktop/secrets`, `/api/cron/v19-secrets`.

## Kill switch

`V19_SECRETS=off` returns to the earlier behavior: Services → Secrets saves values directly, no versions, no approvals, no use records. Values already stored keep working.

## Release note

Migration `20261206163000_v19_secrets` (adds version columns to `ReleaseSecret` and the `SecretVersion`, `SecretChangeRequest` and `SecretUse` tables) must be applied to production before this ships. Existing secrets start at version 1. Their fingerprint (and so the reuse warning) is recorded on their first change through V19 Secrets.

The 5-minute run (`tickSecrets`) has three independent parts: applying approved requests, rotation reminders (one email per workspace, at most 10 seconds to send) and dropping values past the 30-day restore window. One part failing never stops the others; the run reports failure only when all three fail. Migration `20261208010000_secrets_sweep_indexes` adds the two indexes those cross-workspace reads use (`SecretChangeRequest(status, updatedAt)`, `SecretVersion(retiredAt)`); without it the run still works, just slower.

## Not built yet

- Dynamic (short-lived) database credentials, as Vault issues them.
- Syncing values out to Vault or a cloud manager.
- Reading values from the CLI or SDKs (deliberately: only workloads receive values).

## Your own encryption key (December 8, 2026)

An owner can have this workspace's secret values encrypted with a key in their own AWS KMS instead of V19's keys (Settings → Security → Your own encryption key). Values written before are moved onto it; turning the key off in AWS makes them unreadable to V19 until it is back. Details, limits and the rollout switch `V19_CUSTOMER_KEYS` are in `docs/product/data-security.md` (round 7).

See also [What a rollback won't undo](rollback-config.md): the desktop rollback confirm lists secrets and flags changed since the target release and can ask to put them back.
