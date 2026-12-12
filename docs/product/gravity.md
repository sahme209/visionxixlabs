# Gravity: what needs you, as distance from you

Owner request, 5 December 2026: after the pipeline Flight path, show V19's other core ideas in a new
way instead of lists and counts. This is the fourth: the Needs-you inbox.

## What it shows

Everything that is stopped until a person acts, from the same reads the bell and the tab counts use.
Nothing new is fetched for the desktop picture.

| Part | Meaning | Data |
|---|---|---|
| Centre | The person (desktop) or a reviewer (cockpit), with the total | |
| A dot | One waiting thing | one item |
| Distance from the centre | How long it has waited. It arrives at the dotted edge and moves inward on a log scale: two minutes at the edge, a day beside the centre | `since` |
| Trail | The path it has fallen so far | |
| Corner part | The kind of thing, with its count | sector |
| Pulsing ring | The longest wait | |
| Numbers 1 to 5 | The same numbers as the list beside the picture | |
| Dotted grey part, "Couldn't read" | That list could not be read. It is unknown, not empty | a count that is `undefined` |
| List | Longest wait first; each row opens the exact thing | |

Colour is status only: amber waits for a person, red has failed or is unexplained, blue is in progress.

## Close-up

Click a dot and the picture opens that one wait ([close-up](close-up.md)): the exact second it started
waiting, who asked when that is recorded, when the request expires by itself if it has an expiry, the
wait so far to the second and its place in line, plus the facts stored with it (commit and approvals for
a deploy approval; environment, target and risk for a gateway request). The button goes to the thing
itself and is named after where it takes you: in the cockpit Decide this approval, Review this agent
action, Decide this request or Review this policy change; in the desktop app Open the failed run, Go to
the approvals waiting, Decide it, Open your tickets, Open on-call, Open the runs, See what the guard
needs or Review this change. A kind with no words of its own says Open it. A thing with no recorded start says so. Rows still open the thing directly.

## Where it lives

- **Desktop, Home**, above the release counts. Parts: Approvals, Failed deploys, Your tickets,
  Unapproved changes and workspace health (workspace health areas that need an owner or admin now
  open Settings → Audit; `NeedsYouItem` in `desktop/src/lib/needsYouCounts.ts` now carries `since` and
  `detail`). A failed deploy opens that run; the other rows open the list filtered to what needs
  you. Hidden when nothing is waiting.
- **Cockpit, Overview**, under the summary cards. Parts are the four workspace review queues behind
  the bell: Deploy approvals, Agent actions, Gateway requests, Policy changes
  (`lib/cockpit/reviewWaits.ts`, same filters as `readReviewQueue`, oldest 25 of each). Rows link to
  Governance or Agent gateway. Hidden when nothing is waiting.

What leads into it: the bell and tab counts already say *that* something waits; Gravity says *which
one has waited longest*. It adds no new queue and no new setting.

## Code

- `lib/needsYou/gravity.ts`: pure layout (`buildGravity`, `gravityDepth`, `waitedLabel`).
- `lib/needsYou/gravityRender.ts`: drawing; takes the caller's `createElement`, no hooks.
- `lib/needsYou/gravity.css`: own stylesheet (`.gv-*`), light theme and reduced motion included.
- Wrappers: `desktop/src/components/Gravity.tsx`, `components/cockpit/Gravity.tsx`.
- Tests: `lib/needsYou/__tests__/gravity.test.ts`.

At most 14 dots are drawn per part; the count and the list still include every item.
