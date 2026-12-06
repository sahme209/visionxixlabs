# Close-up: every picture down to the single action

Every V19 picture shows the whole at a glance. A close-up is the other end of the scale: click any mark
(a loan, a deploy dot, a refusal tick, a window, a day of spend) and the picture opens that one thing,
step by step, to the second.

## What a close-up shows

- **Steps in time order**, each with its exact time (hours, minutes, seconds, in the viewer's time zone
  unless the picture says otherwise), who or what did it, and any note recorded with it.
- **The gap** since the step before ("+4 min 12 s"), exact, never rounded up.
- **Where things stand**: the last step that happened is marked Now when another is still to come, and
  steps V19 will take by itself (such as taking a role back) are marked Next with their planned time.
- **Facts** beside the steps: lengths, amounts, ticket, commit and the record id, so the same record can
  be found in the audit log.

## What it never does

- It never invents a time, a name or a number. A step whose time was not recorded says so; a field that
  was not recorded is left out.
- It adds no second outline: it opens inside the picture's own card as a quiet panel, and closes with
  Close, Escape on the mark, or a second click.

## Where it is (round 4)

| Picture | Marks that open | Steps |
| --- | --- | --- |
| Borrowed time | each loan | asked, approved, given back or taken back, review |
| Open water | each deploy, refusal, booked change and each open, closed or frozen stretch | deploy started and finished; refusal with reason; everything inside a window, in order (the last 12 when there are more) |
| Reservoir | each day | first AI call, busiest hour, last AI call (UTC) |

Every single AI call is in the AI call log; the day close-up is the way in, not a second log.

## Keyboard and screen readers

Marks are buttons: Tab reaches them, Enter or Space opens and closes, Escape closes. The open mark is
announced as pressed, and the close-up is a labelled region with an ordered list of steps.

## Code

`lib/closeUp/closeUp.ts` (pure: ordering, exact times and gaps), `closeUpRender.ts` (takes the caller's
`createElement`; `closeUpPick` makes a mark a button), `closeUp.css` (`.cu-*`, dark and light). Each
picture's kernel builds its own close-ups from the records it already reads: `btCloseUp`
(`lib/iam/borrowedTime.ts`), `owCloseUp` (`lib/releaseops/openWater.ts`), `rvCloseUp`
(`lib/billing/reservoir.ts`). Tests: `lib/closeUp/__tests__/closeUp.test.ts` and each picture's own test.
