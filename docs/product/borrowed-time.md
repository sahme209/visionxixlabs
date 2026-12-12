# Borrowed time: privileged access as loans that run out

Owner request, 5 December 2026: show V19's core ideas in a new way instead of lists and counts. Round 3,
picked by the owner on 6 December 2026. This one is just-in-time privileged access.

## What it shows

Every loan of a higher role on one rail of today's clock, from the grants the page already reads.

| Part | Meaning | Data |
|---|---|---|
| A line | One loan, drawn at its true length | `activatedAt` to `expiresAt` |
| Thin grey part | Time already used | |
| Bright part, green point | Time still left, starting at now | active grants |
| End stop | Where the role is taken back automatically | `expiresAt` |
| Cut with a dotted remainder | Given back early; the dotted part was never used | `endedAt` before `expiresAt` |
| Red line, "Needs a review" | Break-glass use nobody has reviewed yet | `needsReview` |
| Dotted amber stub at now | A request waiting for an approver | pending grants |
| "Always on" rail | How many people keep Owner or Admin permanently | membership count, owners and admins only |

Denied and cancelled requests are not drawn: no role was ever lent. The rail reaches ten hours back and
as far ahead as the longest loan still running. At most eight loans are drawn, newest kept; the rest are
counted and stay in History.

## Where it lives

- **Cockpit, Privileged access** (`/control/access`), between the summary cards and the tabs. Everyone
  sees their own loans; owners and admins see everyone's and the Always on rail.
- **Desktop, Settings, Privileged access**, at the top of the panel, with the same Always on rail for
  owners and admins (`GET /api/desktop/privileged-access` adds `standing`, the count of owner and admin
  memberships; when it cannot be counted it is null and the rail is left out, never shown as zero).
- Hidden when time-limited access is turned off for the workspace.

## Close-up

Click a loan to open its close-up: asked, approved, ended and reviewed to the second, with who approved (when that person is among the loans you can see), the ticket and the record id. See [close-up](close-up.md).

The close-up also carries the one next step you can take on that loan (`btNextStep`), most urgent first:

- **Your own open loan:** Give it back now (ends it at once).
- **Your own request:** Cancel the request.
- **Owners and admins, someone else's break-glass loan nobody reviewed:** Review it. This opens the review
  box for that loan (cockpit: the Requests tab) with the cursor in it; the review still needs a note.
- **Owners and admins, someone else's request:** Decide it. This opens that request's note box, next to
  Approve and Deny.
- **Owners and admins, someone else's open loan:** End it now.

Nothing else gets a button. The server checks every rule again when the step is taken (you can never
review or approve your own loan), and the result shows under the picture's panel as before.

## Code

`lib/iam/borrowedTime.ts` (pure layout), `borrowedTimeRender.ts` (takes the caller's `createElement`),
`borrowedTime.css` (`.bt-*`, dark and light), wrappers `components/cockpit/BorrowedTime.tsx` and
`desktop/src/components/BorrowedTime.tsx`. Tests: `lib/iam/__tests__/borrowedTime.test.ts`.
