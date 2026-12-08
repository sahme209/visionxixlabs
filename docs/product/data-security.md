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
3. Customer webhook signing secrets and the internal webhook signing private keys were plain text at rest. **Round 1 encrypts new webhook secrets; existing rows are rewritten in round 2.**
4. Customers can't see who in V19 (people, Agent, support) read their data. **Round 2.**
5. No one-click "delete my workspace and its data" with a receipt. **Round 2.**
6. No plain-words Data security page for buyers. **Round 2, with the Trust Center.**
7. Customer-managed keys (bring your own KMS key). **Later round.**

## Round 1 (this change)

- **Model minimization.** `minimizeForModel` (`lib/ai/contextRedaction.ts`) runs on every governed path to a model (Agent chat, starter model, web search terms, pull request summaries): credentials, then US SSNs (valid ranges only), payment cards (Luhn-checked), IBANs (mod-97 checked) and labelled MRNs, patient ids, dates of birth and health plan member ids. Names and emails are kept because commit authors and reviewers are ordinary deploy context. Lowers risk; never described as a guarantee.
- **Credential keyring.** `lib/security/keyring.ts`: envelope `v3.<keyId>.…`, each record's key derived with HKDF-SHA256 from the named master key and the record's context. `CREDENTIAL_ENCRYPTION_KEYS="k2=…;k1=…"` (first = primary); the existing key is always `k0`. `V19_KEYRING_WRITE=on` turns on v3 writes; it stays off until a release that can read v3 has been live long enough that a website rollback would not land on a build that cannot. Rotation: put the new key first, keep the old one listed, rewrap (`rewrapScopedCredential`), remove the old key only when nothing uses it. Rollback is moving the old key first again. A removed key that still has rows fails closed with "key … is not configured".
- **Webhook secrets.** New endpoints store the signing secret encrypted; delivery decrypts it and refuses to sign (endpoint treated as disabled for that attempt) if it cannot.

No migration. No production key was changed.
