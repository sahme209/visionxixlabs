# Recovery: how fast do we recover, and what still hurts?

Owner request, 5 December 2026: show V19's core ideas in a new way instead of lists and counts. Round 5
(6 December 2026). This one is deployment incidents.

## What it shows

Every deployment incident that is still open, or was reported in the last 30 days, as one line. All lines
start at the same place: the moment the incident was reported. The scale gives the first minute its own
short stretch and is logarithmic after it (10 minutes, 1 hour, 6 hours, 1 day, 7 days), so a 12 minute
recovery and a 2 day one are both readable.

| Part | Meaning | Data |
|---|---|---|
| Thick red line | The time it hurt | `reportedAt` to `mitigatedAt` (or now) |
| Green dot | Mitigated | `mitigatedAt` |
| Thin line after it | Mitigated but not closed | `mitigatedAt` to `resolvedAt` (or now) |
| End tick | Resolved or closed as won't fix | `resolvedAt` |
| Breathing dot at the end | Still open (red) or still not closed (amber) | `status` |
| Small ring | An update someone wrote | `DeploymentIncidentUpdate.createdAt` |
| Dotted line "typical" | The middle time to mitigate of the incidents drawn | shown only with three or more |
| Words at the end | Open for, mitigated in, or resolved in | the same times |

An incident closed without ever being marked mitigated is red all the way and says "Resolved in".
What still hurts is listed first, then mitigated ones, then the newest closed ones; at most eight lines.
Nothing is estimated: the owner's time is the time the owner was last set, and the close-up says so.

## Close-up

Click a line. It opens to the second: reported (by whom, with the summary), owner set, every update with
its text, mitigated, resolved, and the step still to come when it is open. See `docs/product/close-up.md`.

In the cockpit, the close-up of an incident that is not closed has "Work on this incident" when that
incident's row is on the page: it opens the incident's own actions in the list below (assign, update,
mitigate, close) and scrolls to them. Otherwise the button is "Open its release".

## Where it lives

- **Cockpit, Tickets** (`/control/tickets`), above the filters. Hidden when there is nothing to draw.
- **Desktop, Tickets, Recovery** (its own sub-tab beside Tickets and On-call; route
  `GET /api/desktop/recovery`). A failed read says so with Try again.

## Code

`lib/releaseops/recovery.ts` (layout and close-up, pure), `recoveryRender.ts`, `recovery.css` (`.rc-*`),
`recoveryRead.ts` (server read), `components/cockpit/Recovery.tsx`, `desktop/src/components/Recovery.tsx`,
`desktop/src/views/RecoveryView.tsx`. Tests
`lib/releaseops/__tests__/recovery.test.ts`.
