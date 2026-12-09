# Data security — how V19 protects customer data (December 7, 2026)

Self-assessment, not an audit. V19 does not claim SOC 2 or HIPAA compliance and does not offer a BAA.

## What V19 stores and how it is protected today

| Data | Where | Protection |
|---|---|---|
| Workspace records (deploys, approvals, audit, tickets) | Neon Postgres (US) | Encrypted at rest by Neon; TLS to the database with verified certificates; every query scoped to the workspace (`tenantScope`). |
| Integration credentials, V19 Secrets, provider keys (BYOK) | Postgres | AES-256-GCM envelope bound to its workspace/provider/connection (copying a row to another workspace fails to decrypt). Values are never readable back in the product. |
| Two-step sign-in secrets, audit stream and hosting credentials, signing keys | Postgres | AES-256-GCM field encryption (`FIELD_ENCRYPTION_KEY`). |
| Customer webhook signing secrets | Postgres | Encrypted from round 1 below (older rows still plain until rewritten). |
| Passwords, API keys, desktop tokens | Postgres | Stored only as hashes. |
| Audit log | Postgres + sealed archive | Hourly sealed windows signed with `AUDIT_SIGNING_KEY`, retention and legal hold, optional delivery to the customer's own bucket. |
| Text sent to AI models | Model provider (or customer's own key / local starter model) | Credentials masked first; from round 1 also personal and health identifiers. |

## Gaps found and their order

1. Personal and health identifiers (SSNs, card numbers, MRNs, dates of birth, member ids, IBANs) could reach a model provider inside Agent context. **Fixed in round 1.**
2. One master credential key with no key id: no way to rotate without re-encrypting everything at once, and no rollback. **Round 1: keyring with key ids and per-record derived keys.**
3. Customer webhook signing secrets and the internal webhook signing private keys were plain text at rest. **Round 1 encrypts new webhook secrets; round 3 rewrites existing rows encrypted on their next delivery.** The internal ES256 signing keys (`WebhookSigningKey.privateKeyPem`) have no code path that creates or reads rows yet (only the public JWKS read); encrypt them with `encryptField` when that signer is wired.
4. Customers can't see who in V19 (people, Agent, support) read their data. **Round 2: back-office views and changes are in the customer's audit log.**
5. No one-click "delete my workspace and its data" with a receipt. **Round 4: owners schedule it themselves, 7-day grace, signed receipt by email.**
6. No plain-words Data security page for buyers. **Round 5: /trust/data.**
7. A person could not delete their own account or personal workspace without asking us. **Round 6: Delete my account.**
8. Customer-managed keys (bring your own KMS key). **Round 7: V19 Secrets values with the workspace's own AWS KMS key. Round 8: the workspace's own AI provider keys too. Round 9: the Agent's connector sign-ins. Round 10: release-signal, Batches and Airflow connections. Jira, Slack, Teams, Linear, ServiceNow, Outlook, GitLab and Forgejo later.**

## Round 1 (this change)

- **Model minimization.** `minimizeForModel` (`lib/ai/contextRedaction.ts`) runs on every governed path to a model (Agent chat, starter model, web search terms, pull request summaries): credentials, then US SSNs (valid ranges only), payment cards (Luhn-checked), IBANs (mod-97 checked) and labelled MRNs, patient ids, dates of birth and health plan member ids. Names and emails are kept because commit authors and reviewers are ordinary deploy context. Lowers risk; never described as a guarantee.
- **Credential keyring.** `lib/security/keyring.ts`: envelope `v3.<keyId>.…`, each record's key derived with HKDF-SHA256 from the named master key and the record's context. `CREDENTIAL_ENCRYPTION_KEYS="k2=…;k1=…"` (first = primary); the existing key is always `k0`. `V19_KEYRING_WRITE=on` turns on v3 writes; it stays off until a release that can read v3 has been live long enough that a website rollback would not land on a build that cannot. Rotation: put the new key first, keep the old one listed, rewrap (`rewrapScopedCredential`), remove the old key only when nothing uses it. Rollback is moving the old key first again. A removed key that still has rows fails closed with "key … is not configured".
- **Webhook secrets.** New endpoints store the signing secret encrypted; delivery decrypts it and refuses to sign (endpoint treated as disabled for that attempt) if it cannot.

No migration. No production key was changed.

## Round 2 — V19 access to your data (December 8, 2026)

When someone at V19 opens a workspace's account summary in the back office (`/founder/workspaces/<id>`), creates an API key for it, or adds or removes a webhook endpoint for it, V19 writes a record into that customer's own audit log (`v19_access.workspace_viewed`, `v19_access.api_key_minted`, `v19_access.webhook_endpoint_changed`, actor kind `external`, detail `{ by, surface }`, never the data that was looked at). Kernel `lib/security/v19Access.ts`; page views count once per person per workspace per UTC day; recording is best-effort and never blocks the back-office action.

Customers see it in cockpit Audit & security → Activity → "V19 access to your data" (last 90 days, at most 50 rows): what was done, the V19 person (a `@visionxixlabs.com` address by name, anything else as "V19 staff") and the time. A log that cannot be read says so; it is never shown as "nobody". The records are ordinary audit records, so they also go to audit streams, exports and sealing.

Limits, stated plainly: only these back-office surfaces record so far; direct database access by an operator (for example through the Neon console) is not seen by the application and is not listed. Covered by `lib/security/__tests__/v19Access.test.ts` and demo step `8j`.

## Round 3 — old webhook secrets encrypted (December 8, 2026)

Webhook endpoints created before round 1 still held their signing secret in plain text. On the endpoint's next delivery, `encryptLegacySecret` (`lib/webhooks/deliverWebhook.ts`) rewrites it with `encryptField`, only when `FIELD_ENCRYPTION_KEY` is set, only after checking the encrypted copy reads back to the same secret, and only if the row still holds that plain value (compare-and-swap). The customer's secret does not change, so their signature checks keep working. Best-effort: a failed rewrite never affects the delivery. An endpoint that never delivers again keeps its plain secret until it does. Tests: `lib/webhooks/__tests__/legacySecretEncryption.test.ts`. No migration.

## Round 4 — delete a workspace yourself, with a receipt (December 8, 2026)

An owner opens cockpit Settings → Security → "Delete this workspace", types the workspace ID and schedules it. Refused (in this order) for anyone but an owner (membership role, never an elevation), the person's own personal workspace (not yet supported), a mistyped ID, a request already open, an active audit legal hold, a plan that could not be read, and a paid plan that will bill again (cancel it first). Every owner is emailed; audit `workspace.deletion_scheduled` (high security alert) and `workspace.deletion_cancelled` (medium). Nothing is removed for 7 days and any owner can cancel until then. A legal hold placed during the grace period stops it and tells the owners.

After the grace period the hourly `/api/cron/seal-audit` job (`runDueDeletions`, `lib/security/workspaceDeletionServer.ts`) deletes every row with that `organizationId` in every table listed in `lib/security/workspaceDataTables.ts` (264 tables; a test fails when a new model with `organizationId` is not listed), access first (API keys, memberships, desktop sessions, AI keys). It runs in passes until a pass removes nothing and nothing failed; a failure with no progress, or 12 passes, ends it as **incomplete**, with the tables named in the receipt and an email to V19 to finish by hand. One run at a time works on a deletion (10-minute lease); a run that runs out of time resumes next hour. Deletions run even when the job's earlier steps (sealing, audit retention) fail, and a deletion step that cannot run marks the hourly run as failed so the Engine page and watchdog see it.

The receipt (`v19-workspace-deletion-receipt/1`, `buildReceipt` in `lib/security/workspaceDeletion.ts`) lists rows removed per table, never content, plus what is kept: the receipt itself, people's own sign-in accounts, Stripe's invoices, and database backups until they expire. Its SHA-256 digest over canonical JSON is HMAC-signed with `AUDIT_SIGNING_KEY` when set (otherwise the email says "not signed"); it is emailed to the owners recorded at request time with the JSON attached and kept in `WorkspaceDeletion` (keyed by `workspaceId`, so the deletion never removes it).

The audit tables stay append-only. Migration `20261208020000_workspace_deletion` lets a transaction that runs `set_config('v19.audit_erase', 'on', true)` delete or update them; only audit retention and workspace deletion do that. Before it, audit retention's own deletes were refused by the trigger. Legacy Bot task history tables keep their own immutability triggers, so a workspace with rows there ends as incomplete and is finished by hand.

Not covered yet: rows in tables without an `organizationId` column that are not removed by a cascade, and deleting a personal workspace or a person's own account.

Migration `20261208020000_workspace_deletion` must be applied to production with the deploy; without it the panel says it is unavailable and the hourly job does nothing.

## Round 5 — a plain-words data page (December 8, 2026)

`/trust/data` ("How V19 protects your data") says in plain words what V19 keeps and how it is locked, what is taken out before an AI model sees anything, when someone at V19 looks at a workspace (and what that list does not cover), how to export everything and how an owner deletes a workspace with a signed receipt, followed by what we don't promise (no SOC 2, no HIPAA claim, no BAA; minimization is not a guarantee; backups; personal workspaces and accounts not yet deletable in the product). Text lives in `lib/trust/dataProtection.ts`; the Trust Center has a card for it, it is in the sitemap, `/trust/leaving` step 3 now names self-serve deletion, `/docs/settings#delete-workspace` explains the panel, and the security update `2026-12-08-delete-workspace-with-receipt` covers round 4. Tests: `app/(marketing)/trust/__tests__/dataProtection.test.ts` (no certification or guarantee claim, every link exists). No migration.

## Round 6 — delete my own account (December 8, 2026)

Any signed-in person can schedule deletion of their own account in cockpit Settings → Security → Delete my account (`components/auth/AccountDeletionPanel.tsx`, `/api/control/account-deletion`, acts only on the caller), typing their sign-in email. Refusals in `accountDeletionRefusal` (`lib/security/accountDeletion.ts`), in order: email mismatch, already scheduled, sole owner of a shared workspace others still use (named back to them; `soleOwnedSharedWorkspaces`), active legal hold on the personal workspace, plan unreadable, personal plan still billing. It reuses the workspace deletion pipeline: a `WorkspaceDeletion` row for the personal workspace with `accountUserId` set, 7 days to cancel, a cancel link by email, audit `account.deletion_scheduled|deletion_cancelled` (security alerts high/medium).

When due, the hourly job checks sole ownership again (if it became true or can't be read, the request is cancelled and the person emailed). After the personal workspace is clean, `deleteAccountRows` removes the person's own rows outside any workspace (`ACCOUNT_USER_TABLES`: desktop sessions, memberships, Agent chats, AI call history, execution logs, readiness reports, Terraform jobs, enterprise admin flags) and then the `User` row (its cascades remove sign-in links and email tokens). The account goes only when everything before it went, so a half-removed person can still sign in and ask again; the receipt names `account:<table>` rows and says incomplete. Kept: what the person did in shared workspaces and approval votes, listed in the receipt.

Migration `20261208070000_account_deletion` (`WorkspaceDeletion.accountUserId` + index) must be applied to production with the deploy.

## Round 7 — your own encryption key for V19 Secrets (December 8, 2026)

A workspace owner can encrypt the workspace's V19 Secrets values with a key in their own AWS KMS (cockpit Settings → Security → Your own encryption key, `components/auth/CustomerKeyPanel.tsx`, `/api/control/customer-key`). V19 never gets an AWS access key: the owner creates a role that trusts V19's OIDC issuer for exactly the subject `org:<workspace>:customer-key` (the panel prints the trust policy and the key policy statement, limited to `kms:GenerateDataKey` and `kms:Decrypt` with encryption context `v19_workspace=<workspace>`). Key aliases are refused, because an alias can later point at another key.

How it works (`lib/security/customerKey.ts` pure, `customerKeyServer.ts` I/O): on setup V19 asks the key for one 256-bit data key, proves it can unwrap it again, and stores only the wrapped copy (`WorkspaceCustomerKey`). Each value is encrypted as `v4.<data key id>.v2…`: AES-256-GCM with a per-record key from HKDF(data key, context) and the record context as additional data. To read, V19 asks the customer's KMS to unwrap the data key (every use shows in their CloudTrail with the workspace id) and keeps the plain data key in memory for at most 5 minutes; it is never stored. Existing values are moved onto the key at setup with compare-and-swap. AWS calls are signed with a small SigV4 signer checked against AWS's published example (no SDK added), with a 10 s timeout and no redirects.

If the owner disables the key or removes V19's role, V19 can no longer read those secrets: the key shows "can't reach", workloads that need them see them as missing, a high security alert is raised (at most once a day, `customer_key.unreachable`) and a medium one when it works again. Removing the key moves every value back to V19's own keys first and is refused while the key can't be reached; the owner can instead remove it and delete the values only that key could open (named in the audit). Audit `customer_key.configured|removed|unreachable|reachable_again`.

Limits: only V19 Secrets values (current values, kept versions and pending changes) use the customer key. Connector tokens, AI provider keys and other stored credentials still use V19's own keys, because they are read on synchronous paths; they are a later round. AWS KMS only for now.

Rollback safety: setting up a key writes `v4` values that builds before this one can't read, so setup is off until `V19_CUSTOMER_KEYS=on` is set after a release that reads `v4` is live; reading `v4` is always on. Migration `20261208090000_customer_key` must be applied to production with the deploy. Tests: `lib/security/__tests__/customerKey.test.ts`.

## Round 8 — AI provider keys under your own key too (December 8, 2026)

The AI provider keys a workspace brings (Anthropic, OpenAI; `WorkspaceProviderKey`) are now read and written through the same `encryptSecretValue`/`decryptSecretValue` helpers, so with the workspace's own AWS KMS key set up they are sealed with it as well, moved onto it at setup and back to V19's keys on removal (or deleted if the owner abandons an unreachable key). A provider key that can't be opened is an error, never a quiet switch to V19's own AI keys. Connector tokens (Jira, ServiceNow, Slack, GitLab and others) still use V19's keys; they are read on many synchronous paths and are a later round. No migration; same `V19_CUSTOMER_KEYS` switch.

## Round 9 — the Agent's connector sign-ins under your own key (December 8, 2026)

The sign-ins of the Agent's connectors (Apps & Skills → Connectors, `WorkspaceMcpServer.credentialCiphertext`: pasted tokens and OAuth tokens) are now sealed and opened through `encryptSecretValue`/`decryptSecretValue` (`sealCredential`/`openCredential` in `lib/integrations/connectorMarketplace/connectorCredentials.ts`, context `connector:<ws>:<server>` in `connectorCredentialContext.ts`). With the workspace's own AWS KMS key they move onto it at setup and back on removal. A sign-in that can't be opened reads as no sign-in, so the call is refused rather than sent without it. If an owner abandons an unreachable key, those connectors lose their sign-in, are switched off and show "Connect it again". Built-in integration tokens (Jira, ServiceNow, Slack, GitLab, Outlook, Airflow and others) still use V19's keys: they are read on many synchronous paths and move integration by integration in later rounds. No migration; same `V19_CUSTOMER_KEYS` switch.

## Round 10 — release-signal, Batches and Airflow connections under your own key (December 8, 2026)

Built-in integration credentials live in `TenantIntegrationConnection.encryptedCredential`, shared by many providers. They move provider by provider: a provider is listed in `CUSTOMER_KEY_CONNECTION_PROVIDERS` (`lib/security/customerKeyServer.ts`) only once every place that reads or writes its credential goes through `encryptSecretValue`/`decryptSecretValue`, because a reader still on `decryptScopedCredential` cannot open a `v4` value. This round lists the 30 release-signal providers (PagerDuty, Opsgenie, Datadog, Sentry, LaunchDarkly, Argo CD, Jenkins, Prometheus and the rest of `SIGNAL_PROVIDERS`), the 6 Batches schedulers (`BATCH_PROVIDERS`) and Airflow; their save routes and loaders (`signalConnection.ts`, `signalConnectionHttp.ts`, `batchConnection.ts`, the desktop Batches and Airflow connection routes, `airflow/connection.ts`) now use the helpers, and `customerKey.test.ts` checks those files. Other providers' rows are never touched by a move. If an owner abandons an unreachable key, the listed connections lose their credential and are set to `needs_attention`, so they read as not connected until someone connects them again. Still on V19's keys: Jira, Slack, Teams, Linear, ServiceNow, Outlook, GitLab and Forgejo (OAuth refresh paths, later rounds). No migration; same `V19_CUSTOMER_KEYS` switch.

## Round 11 — self-hosted Forgejo under your own key (December 8, 2026)

The self-hosted Forgejo / Gitea token (`TenantIntegrationConnection`, provider `forgejo`) is now saved and loaded through `encryptSecretValue`/`decryptSecretValue` (`lib/integrations/forgejo/forgejoConnection.ts`; every other Forgejo path loads it through `loadForgejoCredential`), and `forgejo` is listed in `CUSTOMER_KEY_CONNECTION_PROVIDERS`, so it moves with the workspace's own key and back. If the key is abandoned the connection is paused (`needs_attention`, credential cleared) and has to be connected again. Still on V19's own keys: Jira, Slack, Teams, Linear, ServiceNow, Outlook and GitLab. Test: `lib/security/__tests__/customerKey.test.ts`. No migration.

## Round 12 — Linear, Microsoft Teams and Slack under your own key (December 8, 2026)

Linear, Teams and Slack connections (`TenantIntegrationConnection`, providers `linear` and `teams`) are now written by their OAuth callbacks and the connected-action consent flow (`connectedActionConsentRuntime.ts`, sealed before its transaction) and read and refreshed by the desktop validate routes and governed connected actions (`connectedActionsHttp.ts`, whose decrypt port is now async and takes the workspace) through `encryptSecretValue`/`decryptSecretValue`. Both are listed in `CUSTOMER_KEY_CONNECTION_PROVIDERS`. The PKCE verifiers of a sign-in in progress stay on V19's keys (short-lived, consumed once). Still on V19's own keys: Jira, ServiceNow, Outlook and GitLab. Tests: `lib/security/__tests__/customerKey.test.ts` plus the Linear/Teams route tests. No migration.

## Round 13 — Slack under your own key (December 8, 2026)

The Slack bot token (`TenantIntegrationConnection`, provider `slack`) is now written by its OAuth callback and read by every user of it (chat approval announcements in `lib/chat/announceApproval.ts`, desktop Slack notifications and channel review, the desktop validate route) through `encryptSecretValue`/`decryptSecretValue`, so `slack` is listed in `CUSTOMER_KEY_CONNECTION_PROVIDERS` and moves with the key. Abandoning the key clears the token and marks the connection as needing attention, like the other listed providers. Jira, ServiceNow, Outlook and GitLab still use V19's keys. No migration.

## Round 14 — Jira under your own key, and the switch turned on (December 8, 2026)

The Jira credential (`TenantIntegrationConnection`, provider `jira`) is now written and read through `encryptSecretValue`/`decryptSecretValue` everywhere: the OAuth callback, site selection and read activation (sealed before the final authority check so nothing but that check comes before the compare-and-swap), the token refresh with its claim envelopes (all sealed before the claim), the ticket-write upgrade (sealed before its transaction), ticket choices, create metadata, the self-identity read and the desktop ticket credential. `jira` is listed in `CUSTOMER_KEY_CONNECTION_PROVIDERS`. ServiceNow, Outlook and GitLab still use V19's keys.

`V19_CUSTOMER_KEYS=on` was set in Vercel Production on December 8 after release 8 (which reads `v4` values) went live and migration `20261208090000_customer_key` was applied; it takes effect with the next production deploy. `/trust/data` and the security updates now describe the feature. No migration.

## Round 15 — ServiceNow and Outlook under your own key (December 8, 2026)

ServiceNow and Outlook connection credentials now use `encryptSecretValue`/`decryptSecretValue` at every read and write (tenant connection store, refresh persistence, desktop ticket connection, Outlook connection store and actions), so both are listed in `CUSTOMER_KEY_CONNECTION_PROVIDERS` and move with the workspace's own key. The ServiceNow refreshed token is sealed before its transaction; Outlook seals inside its transaction because the connection id is set there. PKCE verifiers stay on V19's keys. GitLab still uses V19's keys (next round). No migration.

## Round 16 — GitLab under your own key (December 8, 2026)

GitLab project tokens (pending registration, read activation, revocation and every evidence read in `lib/releaseops/gitlab*.ts`) now go through `encryptSecretValue`/`decryptSecretValue`, so `gitlab` is listed in `CUSTOMER_KEY_CONNECTION_PROVIDERS`. With this, every built-in connection that stores a credential in `TenantIntegrationConnection` moves with the workspace's own key (GitHub uses the GitHub App and stores none there). Still on V19's keys: deploy-gate connections (`ExternalGateConnection`: Azure DevOps, GitLab, Harness, Octopus), PKCE verifiers and webhook signing secrets. No migration.

## Round 17 — deploy-gate connections under your own key (December 8, 2026)

The approver tokens V19 keeps for deploy gates (`ExternalGateConnection.tokenEncrypted`: Azure DevOps, GitLab, Harness, Octopus) are now written and read through `encryptSecretValue`/`decryptSecretValue` in `lib/externalGates/externalGateService.ts`, and `storedValues` moves them with the workspace's own key and back on removal. Abandoning an unreachable key revokes those connections (`revokedAt`), so they must be connected again. The vault context moved to `lib/externalGates/gateConnectionContext.ts` to avoid an import cycle. Each waiting gate's callback (`ExternalDeployGate.callbackEncrypted`) stays on V19's keys: it lives only while that deployment waits, and abandoning a key must not strand a deployment held at the provider. No migration.

## Round 18 — audit stream tokens under your own key (December 8, 2026)

The tokens V19 uses to send the audit log to a customer's SIEM (`AuditStream.tokenEncrypted`: Splunk HEC token, Datadog API key, Elastic API key) used the single field key (`encryptField`, `enc:v1:`) with no binding to the workspace. They are now sealed through `lib/audit/auditStreamToken.ts` with `encryptSecretValue`, bound to the workspace and stream name (`audit_stream_token:<ws>:<name>`), so they move with the workspace's own key and back on removal, and a token copied into another stream or workspace does not open. Old `enc:v1:` tokens still open and are rewritten when the stream is saved again or the workspace sets up its own key. Abandoning an unreachable key clears the token and turns the stream off (`lastError` starts `token_lost`), so it must be saved again; the stream's cursor is kept, so it resumes where it stopped. Object storage and syslog streams hold no token. No migration.

## Round 19 — webhook signing secrets under your own key (December 8, 2026)

Outgoing webhook signing secrets (`WebhookEndpoint.secret`) were plain text (before round 1) or sealed with the single field key (`enc:v1:`), not bound to the workspace. New secrets are sealed through `lib/webhooks/webhookSecret.ts` with `encryptSecretValue`, bound to the workspace (`webhook_signing_secret:<ws>`), so a secret copied into another workspace's endpoint does not open, and they move with the workspace's own key and back on removal. Delivery opens any of the three forms; `encryptLegacySecret` now rewrites both plain and `enc:v1:` secrets sealed on the next delivery (compare-and-swap, read-back checked, best-effort), and setting up the workspace's own key moves them too. Abandoning an unreachable key revokes the endpoint (`revokedReason` starts `signing_secret_lost`): V19 will not sign with anything else, so the endpoint must be added again with a new secret. Inbound incident webhook secrets are not covered yet. No migration.

## Round 20 — Hosting alert and log drain destinations under your own key (December 8, 2026)

V19 Hosting alert destinations (`HostingApp.alerts`: Slack incoming webhook URL, generic webhook URL and its signing secret) and log drains (`HostingApp.logDrain`: URL and signing secret) were sealed with the single field key (`enc:v1:`), not bound to the workspace. They are now sealed through `lib/hosting/hostingDestinationSecret.ts` with `encryptSecretValue`, bound to the workspace, the app and the exact setting (`hosting_destination:<ws>:<app>:<alerts|logDrain>.<key>`), so a value copied into another app or another setting does not open, and they move with the workspace's own key and back on removal. Older `enc:v1:` values still open and are rewritten on the next save or when the workspace sets up its own key. The values live inside each app's JSON settings, so the mover replaces one value at a time with a compare-and-swap on the value and the row's `updatedAt`. An unreadable destination is skipped at delivery and shown as not set. Abandoning an unreachable key clears the lost destinations (a lost webhook URL or secret clears both; a lost log drain is removed with "Save the log drain again"); email alerts keep working. No migration.

## Round 21 — Hosting database passwords under your own key (December 8, 2026)

The password of each V19 Hosting database (`HostingDatabase.passwordCiphertext`) was sealed with the single field key (`enc:v1:`), not bound to the workspace. New passwords are now sealed through `lib/hosting/hostingDatabasePassword.ts` with `encryptSecretValue`, bound to the workspace and the database's slug (`hosting_database_password:<ws>:<slug>`), so a password copied onto another database does not open, and they move with the workspace's own key and back on removal. Older `enc:v1:` passwords still open and are moved when the workspace sets up its own key. Rollout environment variables open every password once per load, so the per-rollout lookup stays synchronous. Abandoning an unreachable key marks each affected database with a `password_lost` reason (restore a backup into a new database, then remove this one); the database itself is not touched. No migration.

## Round 22 — incoming incident webhook secrets under your own key (December 8, 2026)

The signing secret of each incoming incident webhook (`WorkspaceIncidentWebhook.encryptedSecret`, PagerDuty and Opsgenie, used for incident auto-freeze) was already bound to the workspace and the endpoint but always sealed with V19's keys. It now goes through `encryptSecretValue`/`decryptSecretValue` in `lib/incidents/workspaceIncidentWebhook.ts` with the same context (`lib/incidents/incidentWebhookContext.ts`), so it moves with the workspace's own key and back on removal. Existing secrets keep opening. While the key is unreachable a delivery cannot be verified and is refused, as with any unknown endpoint. Abandoning an unreachable key revokes the affected endpoints; they need adding again in the incident tool. No migration.

## What deliberately stays on V19's keys (December 8, 2026)

After round 22 every workspace credential V19 uses to reach a customer's tools moves with the workspace's own key, except these, which stay on V19's own keys on purpose:

- Company sign-in (tenant SSO) OIDC client secrets (`TenantIdentityProvider.encryptedClientSecret`): signing in must never depend on the customer's KMS key being reachable, or an unreachable or abandoned key would lock the whole company out, including the owners who would fix it.
- Multi-factor secrets: they belong to a person, not a workspace.
- Short-lived values consumed once: PKCE verifiers and sign-in attempts in progress, and each waiting deploy gate's callback.
- Terraform saved-plan artifacts: not moved yet; they are read synchronously inside long validation chains, so moving them is a larger change tracked as later work. (Google Cloud moved in round 23, AWS in round 24, Azure in round 25.)

## Round 23 — connected Google Cloud projects under your own key (December 8, 2026)

The stored OAuth tokens of each connected Google Cloud project (`CloudAccountCredential.encryptedConfiguration` of accounts with `provider: "gcp"`) are now sealed with `encryptSecretValue` (the guided service's new async `sealAccount` dependency, called before the connect transaction) and read with `decryptSecretValue` by `readGcpGuidedSummary`; those are the only read and write of that value. Cloud providers move one at a time through `CUSTOMER_KEY_CLOUD_PROVIDERS` in `customerKeyServer.ts` (`gcp`, and `aws` from round 24), with the same rule as built-in connections. The context (`lib/cloud/gcp/guided/accountContext.ts`) binds the workspace, the account and the credential version. Abandoning an unreachable key revokes the credential (`revokedAt`, empty value), so the project shows as not connected and must be connected again. The one-time PKCE verifier and in-flight tokens of a connection attempt stay on V19's keys. AWS and Azure come next. No migration.

## Round 24 — connected AWS accounts under your own key (December 8, 2026)

The role settings of each connected AWS account (`CloudAccountCredential.encryptedConfiguration` of accounts with `provider: "aws"`: role ARN, external ID, region, expected account) now move with the workspace's own key. `aws` is listed in `CUSTOMER_KEY_CLOUD_PROVIDERS`; the context stays `cloudCredentialContext` (workspace, account, version). Every read and write uses the helpers: enrollment seals with `encryptSecretValue` before its Serializable transaction (the account id and version it binds to are taken from the attempt and re-checked inside the transaction; losing the claim discards the sealed value unstored), `withTenantAwsConnection` opens with `decryptSecretValue` (inventory, ECS observation, governance discovery, Terraform customer plans and the Agent's cloud observation all go through it), and the guided flow's `readCanonicalConnection` opens the same way. The guided flow's own sealed launch challenge is short-lived and stays on V19's keys. Abandoning an unreachable key revokes the credential (`revokedAt`, empty value), so the account shows as disconnected and must be connected again; nothing in the AWS account is touched. No migration.

## Round 25 — connected Azure subscriptions under your own key (December 8, 2026)

Both kinds of Azure connection now move with the workspace's own key: a service principal (`azureCredentialContext`: workspace, account, version) and a guided sign-in (`azureDelegatedContext`, moved to `lib/cloud/azure/guided/delegatedContext.ts` so the mover can name it). `azure` is listed in `CUSTOMER_KEY_CLOUD_PROVIDERS`; because one account can hold either kind, `storedValues` gives Azure rows an `alternateContext` and `moveValues` writes each value back under the context that opened it. Every read and write uses the helpers: service-principal enrollment seals before its Serializable transaction (id and version from the rows read first, re-checked inside), its inventory read opens with `decryptSecretValue`; the guided connect (`sealAccount`, new account id chosen before the transaction) and the rotating refresh (new credential sealed before the commit transaction) seal with `encryptSecretValue`, and the refresh's load, `readAzureGuidedCanonical` (now accepting `v4.` values) and the rare unknown-outcome recovery read and write through the helpers. The PKCE verifier, in-flight tokens and the refresh's in-flight marker are short-lived and stay on V19's keys. Abandoning an unreachable key revokes the credential (`revokedAt`, empty value), so the subscription shows as disconnected and must be connected again; nothing in Azure is touched. No migration.
