# Pipeline flight path and layers

Owner request, 2026-12-05: the pipeline view should not be the usual row of boxes that code
moves through. It should be richer and clearly V19's own, while staying clean.

## Where it sits in the customer's flow

A person starts or watches a run (desktop **Deployments → Runs → Live pipeline**, cockpit
**Control → Runs**). The run opens on the **Flight path**. Choosing a lane opens the same stage
detail as before (jobs, steps, logs, re-run). Gates are still decided on the approval card above
the view. **Layers**, **Stage map** and **Timeline** are the other views of the same run.

## What each mark means

| Mark | Meaning | Source |
|---|---|---|
| Bright stretch | A stage that ran; its length is its duration at the run's one time scale | `durationMs` |
| Dotted lead-in | Time the stage waited for a runner | `queuedMs` |
| Small tick on a lane | Where the stage usually ends | `baselineMs` (median of recent green runs) |
| Blue stretch with a ring | A stage running now; it keeps room up to its usual end | `startedAt`, `observedAt` |
| Red stretch with a cross | A failed stage; the lane names the failing step | `failedStep` |
| Two posts with slots | An approval gate in front of the stage it holds; one slot per approval | `gates`, `runGates` |
| White capsule | The commit, where the run is now (gate, running head, failure, start or end) | run and stage status |
| Marks under the track | One per minute inside each column, every fifth longer | the time scale |
| Where the time went | Running, waiting for a runner (the stage each column waited on), waiting for people | `approvalWaitMs`, `queuedMs`, run duration |

Nothing is estimated. A stage that has not started is dotted and shows "usually …" only when a
median exists. A column with more than six stages shows the five that matter most (failed,
running, waiting, then longest) and counts the rest.

Layers groups the same stages into floors: stages without an environment are the ground floor,
then one floor per environment in the order the run reaches them. The lift into a floor carries
that environment's approvals. It is offered only when the run deploys to an environment.

## Code

- `lib/pipelineRuns/flightPath.ts` and `layersScene.ts`: pure layout kernels (run graph in, geometry out).
- `lib/pipelineRuns/flightPathRender.ts`: one SVG drawing for both apps. It takes the caller's
  `createElement`, because the cockpit and the desktop app each bundle their own React.
- `lib/pipelineRuns/flightPath.css`: its own stylesheet (dark and light), status colours only,
  token motion curve, all motion off under reduced motion.
- `components/cockpit/PipelineFlight.tsx`, `desktop/src/components/PipelineFlight.tsx`: thin
  wrappers (hover state, keeping the capsule in view when a long run scrolls).
- Tests: `lib/pipelineRuns/__tests__/flightPath.test.ts`, `flightPathCss.test.ts`,
  `lib/desktop/__tests__/pipelineRunMap.test.ts`.
