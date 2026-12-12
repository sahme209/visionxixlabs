# Runway: were the tests slow, or were they waiting?

Owner request, 5 December 2026: show V19's core ideas in a new way instead of lists and counts. Round 5
(6 December 2026), the first picture born with a close-up. This one is test runs on V19 Runners.

## What it shows

Every test run of the last 1, 6 or 24 hours at true time, in the viewer's own clock.

| Part | Meaning | Data |
|---|---|---|
| Dot in the top band | Tests were asked for | `CiJob.createdAt` |
| Dotted line in the top band | Time spent waiting for a runner | `createdAt` to `claimedAt` |
| Amber dotted line that reaches "now" | Still waiting | status `queued` |
| Short tick ending a dotted line | Dropped before any runner took it | no `claimedAt`, ended at `finishedAt` |
| Thin line down to a lane | The runner that took it | `serverId` |
| Bar on a runner's lane | The run, as long as it ran | `claimedAt` to `finishedAt` (or now) |
| Bar colour | Green passed, red failed or timed out, blue running, grey stopped | `status` |
| Words beside a lane | Runs taken and time busy inside the window | the same times |
| Line with the time | Now | |

Two waits at the same moment never share a row, so a queue is visible as a stack of dotted lines over a
busy lane. A server that takes no tests gets a lane only if it took a run in the window. The sentence on
top says how many runs wait now and for how long, or how quickly runners picked runs up.

## Close-up

Click any run. It opens to the second: asked, taken by which runner (with the wait before it), finished,
and each pipeline step with the time the runner reported for it. Runners report how long a step took, not
when it started, so steps are listed with durations and the close-up says so. "Open the run" goes to the
run's own page with the log. See `docs/product/close-up.md`.

On a run that failed, timed out or was stopped, people whose role may apply changes get "Run tests again"
instead: the same run is queued again and shows up waiting on top. It is not offered when a newer commit
replaced the run or its pipeline is missing, and the server still decides: a refusal (no runner takes
it, tests already passed) is shown in words under the picture.

## Where it lives

- **Cockpit, Runners** (`/control/runners`), above the runner list. Hidden when no runner is switched on
  and nothing ran in the last day. While something waits or runs it reads again every 15 seconds.
- Not in the desktop app: Runners is a cockpit page (admin setup); the desktop pull request page already
  shows one commit's run.

## Code

`lib/ci/runway.ts` (layout and close-up, pure), `runwayRender.ts`, `runway.css` (`.rw-*`),
`runwayRead.ts` (server read), `components/cockpit/Runway.tsx`. Tests `lib/ci/__tests__/runway.test.ts`.
