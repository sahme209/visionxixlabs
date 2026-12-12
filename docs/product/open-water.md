# Open water: when changes can go out

Owner request, 5 December 2026: show V19's core ideas in a new way instead of lists and counts. Round 3,
picked by the owner on 6 December 2026. This one is change windows and freezes.

## What it shows

One band per environment across seven days (three back, today, three ahead) at true time, in the
viewer's own days.

| Part | Meaning | Data |
|---|---|---|
| Light stretch | The change window is open | `evaluateChangeWindow` sampled every 15 minutes |
| Dark stretch | Closed | the same |
| Solid block with a label | A freeze and its reason | the same |
| Green dot | A deploy that finished successfully | `DeploymentExecution` with conclusion `success`, at `completedAt` |
| Red tick | A deploy a release gate refused | audit event `release.gate_refused`, at its time |
| White capsule (desktop) | A submitted change request, at the start of its window | the Scheduled list |
| Line with the time | Now | |
| Words under the picture | Each environment's state right now, and refusals by reason | |

The bands come from the same decision the release gate uses, so the picture cannot disagree with the
gate. An environment whose rule cannot be read is drawn as an empty dotted band that says deploys are
refused until the rule is fixed. At most six environments are drawn; the rest are counted. If deploys or
refusals could not be read, a line says so and they are left out instead of being shown as none.

## Where it lives

- **Cockpit, Insights** (`/control/insights`), above "Deployments refused by release gates". Slots booked
  on the deploy calendar are drawn as bars here too (checked against the viewer's clock; left out when the
  calendar cannot be read), and a slot's close-up has "See it on the deploy calendar", which opens
  Governance, Deploy calendar, where slots are cancelled. Booking stays in the desktop app.
- **Desktop, Deployments, Calendar**, above the list of scheduled changes (route
  `GET /api/desktop/open-water`, any workspace member, read-only).

## Close-up

Click a dot, a tick, a booked mark or a stretch to open its close-up: one deploy from start to live with who started it, source, commit and ticket; one refusal with its reason; or one window with everything inside it in order. See [close-up](close-up.md).

On the desktop calendar (Deployments, Calendar), the close-up of an open window that has not ended has
"Book a slot here": the booking form opens on that environment, starting at the window's start or, when
the window is already under way, at the next quarter hour at least 15 minutes away. Nothing is booked by
the click; the form's live check and the server decide as before. Closed and frozen stretches and past
windows have no such button.

## Code

`lib/releaseops/openWater.ts` (pure layout), `openWaterRender.ts`, `openWater.css` (`.ow-*`),
`openWaterRead.ts` (server read), wrappers `components/cockpit/OpenWater.tsx` and
`desktop/src/components/OpenWater.tsx`. Tests: `lib/releaseops/__tests__/openWater.test.ts`.
