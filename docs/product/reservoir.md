# Reservoir: how long the AI allowance lasts

Owner request, 5 December 2026: show V19's core ideas in a new way instead of lists and counts. Round 3,
picked by the owner on 6 December 2026. This one is the monthly AI allowance.

## What it shows

| Part | Meaning | Data |
|---|---|---|
| Line and filled area | What was left at the end of each day this month | worked back from the verified amount left now and each day's recorded spend |
| Point with an amount | What is left now | `includedRemainingCents` from the allowance snapshot |
| Dotted line | The pace of the last seven days carried forward | the only estimate in the picture |
| Open circle | The day the allowance would run out, or what would be left when the month ends | |
| Bars | What each day's spend went on, by task | `UsageEvent` rows of kind `ai_invocation`, labelled by `taskOf` |
| Words under the picture | The month's total per task, and any amount held for running requests | |

Months are UTC, like the allowance. Pending and settled spend both count, as they do against the
allowance. If credits were added during the month, days before that sit higher than the balance really
was then; the amount left now and every day's spend are always the recorded ones. The picture is not
drawn when usage cannot be read or for isolated test accounts.

## Where it lives

- **Cockpit, Usage & billing**, inside Allowances.
- **Desktop, Settings, Access & usage**, under the allowance cards (route `GET /api/desktop/reservoir`,
  any workspace member, read-only).

## Close-up

Click a day to open its close-up: first and last AI call to the second, the busiest hour, the number of calls and what was left before and after. Times are UTC, like the allowance month. See [close-up](close-up.md).

## Code

`lib/billing/reservoir.ts` (pure layout), `reservoirRender.ts`, `reservoir.css` (`.rv-*`),
`reservoirRead.ts` (server read), wrappers `components/cockpit/Reservoir.tsx` and
`desktop/src/components/Reservoir.tsx`. Tests: `lib/billing/__tests__/reservoir.test.ts`.
