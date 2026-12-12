# Compare environments: what a promotion would change

**Where:** desktop app → Deployments → Runs → Compare environments. API: `GET /api/desktop/promotion-diff?from=<environmentId>&to=<environmentId>&repository=<owner/repo>` (desktop session, `pipeline:read`, any accepted member).

Before promoting (for example staging → production), teams check by hand: which commits are new, did a migration ship, are the flags and secrets set up in the target, is the target frozen? Compare environments answers all of it in one view, from V19's own records.

## What it compares

For one repository, V19 takes the last successful V19 deploy to each environment (`DeploymentExecution`, status completed, conclusion success) and shows:

| Part | Source | What you see |
| --- | --- | --- |
| Code | GitHub compare between the two deployed commits | Commits the target does not have yet. If the target has commits the source lacks, a warning: promoting would take them out. |
| Database | The same compare, read by the [Undo check](reach.md#undo-check-will-roll-back-actually-work) | Migrations not yet run in the target, what each statement does, and whether a roll back would undo it. |
| Flags | V19 Flags (`V19FlagState`) | Flags set differently, and flags set in the source but not in the target (code there gets the default). |
| Secrets | V19 Secrets (`ReleaseSecret`), names and versions only | Secrets the source has that the target lacks, ones rotated in the source but not the target, and ones only the target has. Shared secrets count for both. The ciphertext is never read. |
| Serving | Live truth, when the environment's Watch service has a version address (`servingNow`) | Whether each environment's service answers the commit V19 deployed there. A different answer is something to check: every other row starts from V19's records, so the comparison may not match what is really running. No version address or no usable reading says nothing. |
| Window | The target's change window rule (`evaluateChangeWindow`, the release gate's own decision) | Open, outside the window, frozen, or an unreadable rule (the gate refuses then). |

## The verdict

- **Already the same**: same commit, flags and secrets.
- **Nothing stands out**: only commits (or settings) to promote, and nothing V19 reads is a concern. The sentence says this is not a promise it will work.
- **Check before promoting**: target ahead of the source, a migration that a roll back would not undo or that V19 could not read, a flag or secret missing in the target, or a service that answers a commit other than the one V19 deployed (never "Already the same" then).
- **Can't deploy right now**: the target is outside its window, frozen, has an unreadable rule, or the source was never deployed.
- **Not fully known**: GitHub could not compare the two commits (not connected, no answer); code and database are not guessed.

## Honesty rules

- Migrations written as code are read by pattern (see [the Undo check](reach.md#migrations-written-as-code-december-12-2026)); the sentence says so.
- Never says a promotion is safe.
- Missing parts say why (GitHub not connected, compare unavailable, list cut short).
- Secret values are never selected or shown.
- Read-only: nothing is changed, recorded or approved.

## Code

- Pure kernel: `lib/promotionDiff/promotionDiffKernel.ts` (shared with the desktop app for labels).
- Server read: `lib/promotionDiff/promotionDiffRead.ts`.
- Route: `app/api/desktop/promotion-diff/route.ts`.
- Panel: `desktop/src/components/PromotionDiffPanel.tsx`.
- Tests: `lib/promotionDiff/__tests__`, `app/api/desktop/promotion-diff/__tests__`.
- Demo step: `desktop-compare-environments` in `lib/demo/demoScenarios.ts`.
