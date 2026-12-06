# Custody thread: the release record picture

Owner request, 5 December 2026: after the pipeline Flight path, show V19's other core ideas in a new
way instead of tables. This is the second: the approval and evidence chain, separation of duties and
the audit seal, as one picture for one release.

## What it shows

One commit, drawn from the release evidence pack (`lib/releaseops/releaseEvidencePack.ts`). Nothing is
added that the pack does not record.

| Part | Meaning | Data |
|---|---|---|
| Lines on top | One per person who asked or approved (up to 6) | `approvals[].requestedBy`, `approvals[].approvals[].userId` |
| Bright thread | The commit, from the first recorded step to the audit record | |
| Steps on the thread | Checked, Signed and scanned, Asked (in recorded order), then each environment's gate and deployment, then the seal | `checkResults`, `supplyChain`, `artifacts`, `approvals`, `deployments` |
| Key dropping onto a gate | That person approved there | `approvals[].approvals[]` |
| Dashed slot that stops above the gate | The person who asked: they cannot approve their own request | `approvals[].requestedBy` |
| Amber key | Someone approved their own request (personal workspaces allow it and record it) | approver equals requester |
| Empty amber slot, dashed gate, dotted thread after it | The gate still needs a key; the change stopped here | `requiredApprovals` minus approvals, status |
| Links at the bottom | The audit chain: the latest seal with its number and hash ending, two earlier windows for context, and a dashed link when some records are newer than the latest seal | `auditIntegrity.latestSeal`, `eventsCoveredBySeal`, `eventsNotYetSealed` |

Selecting a step shows its detail in the strip below. Steps are keyboard buttons. Gaps the pack lists
are shown under the picture as "What this record does not show".

## Where it lives

- Cockpit: `/control/releases/record?repository=owner/name&commit=<40-hex>`. Reached from "See its
  record" on Your first governed deploy (Overview and the setup guide) and "See the record" beside
  Download evidence pack in Insights. Any workspace member; opening it is audited like an export
  (`audit.export`, format `record`).
- Desktop: "See the record" beside "Download evidence pack" on a run (Deployments), on Home's first
  governed deploy. Data from `GET /api/desktop/releases/record` (session only, `pipeline:read`).

## Code

- `lib/releaseops/custodyThread.ts`: pure layout. `custodyRecordOf(pack)` is the slice the pages send.
- `lib/releaseops/custodyThreadRender.ts`: drawing; takes the caller's `createElement`, no hooks.
- `lib/releaseops/custodyThread.css`: own stylesheet (`.ct-*`), light theme, reduced motion respected.
- `components/cockpit/CustodyThread.tsx`, `desktop/src/components/CustodyThread.tsx`,
  `desktop/src/components/ReleaseRecord.tsx`.
- Tests: `lib/releaseops/__tests__/custodyThread.test.ts`, `app/api/desktop/releases/record/__tests__`.

## Close-up

Click any step to open its close-up: check results one by one, a gate key by key, each deploy attempt from start to end, and the seal with its full hash and signing key, each to the second. See [close-up](close-up.md).
