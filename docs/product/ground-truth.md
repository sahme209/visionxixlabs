# Ground truth: the Production changes picture

Owner request, 5 December 2026: after the pipeline Flight path, show V19's other core ideas in a new
way instead of tables. This is the first: "changes nobody approved".

## What it shows

One picture of the last 30 days, from the same `/changes` payload the lists use.

| Part | Meaning | Data |
|---|---|---|
| Lines on top | One per audit source of a watched environment (up to 6, busiest lately first) | `observed[].provider`, `observed[].environment` |
| Point on a line | One change the audit log reported, at its true time | `observed[].occurredAt` |
| Track at the bottom | Deployments and governed changes that went through V19 | `changes[]`, `observed[].explainedBy/explainedById` |
| The gate | Checks and approvals, between the two | |
| Line through the gate | The change is explained by that deployment or governed change | `observed[].explained` |
| Red point, loose dashed stub | Nobody approved it. Pulses until an owner or admin reviews it; stays red afterwards | `explained: false`, `acknowledgedAt` |
| Dotted stub that stops under the gate | Asked, refused (reason beside it when there is room) | `changes[].status = blocked` |
| Line that stops just above the gate | Halted by a health check, failed or rolled back | `halted`, `failed`, `rolled_back` |
| Ring on the gate | Waiting for approval | `awaiting_approval` |
| Line turns dotted | The watch went silent from its last change, or never sent anything | `watches[].state`, `lastSeenAt` |

Selecting a point shows who changed what in the strip under the picture. A loose change offers
"Review this change", which moves to the review form in the list. Points are keyboard buttons.
The picture never replaces the lists; it is hidden when there is nothing at all to draw.

## Where it lives

- Cockpit: Changes, above the lists (`components/cockpit/GroundTruth.tsx`).
- Desktop: Changes tab, above the sub-tabs (`desktop/src/components/GroundTruth.tsx`).
- Layout (pure): `lib/changes/groundTruth.ts`. Drawing: `lib/changes/groundTruthRender.ts`, which takes the
  caller's `createElement` because the two apps bundle separate copies of React. Styles:
  `lib/changes/groundTruth.css` (own file; light theme through `html[data-theme="light"]`).
- Tests: `lib/changes/__tests__/groundTruth.test.ts`, fixtures beside it.

## Rules it follows

`docs/product/design-tokens.md`: colour only for status (green tied, red unapproved, amber waiting or
silent as a line or dot, never a tinted surface), 12 px text and up, 6 and 12 px corners, .12s and .18s
motion, and the two looping cues stop under reduced motion. The API returns the newest 50 changes; when
the period had more, the legend says so.

## Close-up

Click any point to open its close-up: when V19 was asked, when it applied or refused, when the change was seen in the cloud and by which identity, and when it was reviewed, each to the second with the record id. A change nobody approved keeps its Review this change button there. See [close-up](close-up.md).
