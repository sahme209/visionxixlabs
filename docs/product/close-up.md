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

## Where it is

| Picture | Marks that open | Steps |
| --- | --- | --- |
| Borrowed time | each loan | asked, approved, given back or taken back, review; button: your next step (give back, cancel, review, decide, end) |
| Open water | each deploy, refusal, booked change and each open, closed or frozen stretch | deploy started and finished; refusal with reason; everything inside a window, in order (the last 12 when there are more); Book a slot here on an open window that has not ended (desktop calendar); See it on the deploy calendar on a booked slot (cockpit) |
| Reservoir | each day | first AI call, busiest hour, last AI call (UTC) |
| Runway | each test run | asked, taken by a runner, finished; each step with its reported time; Run tests again on a failed, timed-out or stopped run (roles that may apply changes) |
| Recovery | each incident | reported, owner set, every written update, mitigated, resolved; Work on this incident opens its actions in the list when it is not closed |
| Cover | each repository and environment pair | each rule created and last changed; the nine controls, required or not; Add a rule here opens the form for that pair (owners and admins) |
| Ground truth | each change seen in the cloud and each deployment or governed change on the rail | asked in V19, applied or refused, seen in the cloud and by which identity, reviewed or review still owed; a loose change keeps its Review this change button |
| Gravity | each waiting thing (dot) | started waiting, with who asked when that is recorded; when it expires by itself; the wait so far and its place in line; the button is named after where it takes you (Decide this approval, Open the failed run, Review this change) |
| Switchboard | each plugged-in tool | connected, last checked or last read, suspended or revoked, each only when that time is stored; the button goes to that tool's own row (Reconnect it, Check this connection, Go to its settings) |
| Blast field | each stage (row or ring) | asked, applied, when its bake ends; a refusal with its reason; a halt says no time was recorded; the button goes to that stage's row in the list (See why it was refused, See what stopped it, See what it waits for, See this change in the list) |
| Custody thread | each step of the thread | every check result one by one; a gate key by key (asked, each key turned, approval used); each deploy attempt from start to end; the seal with its full hash and signing key |

On Ground truth the change shown by default keeps its one-line summary; the close-up opens for a mark
you click. Flight path already opens a stage into its jobs, steps and log, so it is unchanged.

Every single AI call is in the AI call log; the day close-up is the way in, not a second log.

## Keyboard and screen readers

Marks are buttons: Tab reaches them, Enter or Space opens and closes, Escape closes. The open mark is
announced as pressed, and the close-up is a labelled region with an ordered list of steps.

## Code

`lib/closeUp/closeUp.ts` (pure: ordering, exact times and gaps), `closeUpRender.ts` (takes the caller's
`createElement`; `closeUpPick` makes a mark a button), `closeUp.css` (`.cu-*`, dark and light). Each
picture's kernel builds its own close-ups from the records it already reads: `btCloseUp`
(`lib/iam/borrowedTime.ts`), `owCloseUp` (`lib/releaseops/openWater.ts`), `rvCloseUp`
(`lib/billing/reservoir.ts`), `rwCloseUp` (`lib/ci/runway.ts`), `rcCloseUp` (`lib/releaseops/recovery.ts`), `cvCloseUp` (`lib/releaseops/ruleCover.ts`), `gtCloseUp` (`lib/changes/groundTruth.ts`), `ctCloseUp`
(`lib/releaseops/custodyThread.ts`), `gvCloseUp` (`lib/needsYou/gravity.ts`), `sbCloseUp`
(`lib/integrations/switchboard.ts`), `bfCloseUp` (`lib/changes/blastField.ts`). Tests: `lib/closeUp/__tests__/closeUp.test.ts` and each picture's own test.
