# Blast field: how far a staged change has reached

Owner request, 5 December 2026: after the pipeline Flight path, show V19's other core ideas in a new
way instead of tables. This is the third: staged blast radius.

## What it shows

One staged production change (the stages that share an environment, a target and the same content),
from the same `/changes` payload the Governed changes list uses.

| Part | Meaning | Data |
|---|---|---|
| Field of dots | The fleet. Equal areas hold equal shares, so 25% of the dots is 25% of the fleet | |
| Green dots | Running the change, on a stage that has baked | `status = applied`, `appliedAt`, `blastRadiusPercent` |
| Blue dots, arc on the ring | The newest stage, still baking; the arc is how far through the bake time it is | `appliedAt` + `stagePolicy.bakeMinutes` |
| Red dots | A stage that was halted by its health check, rolled back or failed | `halted`, `rolled_back`, `failed` |
| Amber outlines | A stage that was asked for and is not applied yet | `awaiting_approval`, `allowed` |
| Dotted ring | A request the gate refused, with the reason in the list | `blocked`, `blockedReason` |
| Headline | "Running on 25% of the fleet", and when it can widen | |
| Footer | The rule in this environment | `stagePolicy` (`lib/changes/blastRadius.ts`) |

With several staged changes, tabs above the picture switch between the four most recently active.
The picture is hidden when no staged change got past the gate. It decides nothing: the gate
(`decideStage`) still does.

## Close-up

Click a stage in the list, or its ring, and the picture opens that stage ([close-up](close-up.md)): when
it was asked for, when it was applied and the gap between them, and the second its bake ends while it
is still baking. A refused request shows its reason. No time is stored for a halt, a rollback or a
failure, so that step says no time was recorded. The change id is beside the steps, and the close-up's
button scrolls to that stage's own row in Governed changes below and puts the focus on it: "See why it
was refused", "See what stopped it" (halted, rolled back or failed), "See what it waits for", otherwise
"See this change in the list" (`bfOpenLabel`).

## Payload

`readChanges` (`lib/changes/changesHttp.ts`) now adds to each governed change `rollout` (the first 16
characters of its content hash, the same for every stage of the same content) and `stagePolicy`
(`staged`, `firstStageMaxPercent`, `bakeMinutes`, from the environment's tier and tags).

## Where it lives

- Cockpit: Changes, above the Governed changes list (`components/cockpit/BlastField.tsx`).
- Desktop: Changes, Governed changes tab (`desktop/src/components/BlastField.tsx`).

## Code

- `lib/changes/blastField.ts`: pure layout (`groupRollouts`, `buildBlastField`).
- `lib/changes/blastFieldRender.ts`: drawing; takes the caller's `createElement`, no hooks.
- `lib/changes/blastField.css`: own stylesheet (`.bf-*`), light theme, reduced motion respected.
- Tests: `lib/changes/__tests__/blastField.test.ts`.
