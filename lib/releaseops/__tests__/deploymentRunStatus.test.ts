import {expect, it} from "vitest";
import {deploymentRunStatus} from "../deploymentRunStatus";

it.each([
  [{status: "queued", conclusion: null}, "deploying"],
  [{status: "in_progress", conclusion: null}, "deploying"],
  [{status: "tracking_unavailable", conclusion: null}, "unknown"],
  [{status: "completed", conclusion: "success"}, "deployed"],
  [{status: "completed", conclusion: "failure"}, "failed"],
  [{status: "completed", conclusion: "cancelled"}, "failed"],
  [{status: "completed", conclusion: "neutral"}, "unknown"],
  [{status: "completed", conclusion: "failure", rollbackStatus: "succeeded"}, "rolled_back"],
] as const)("maps %o to %s", (run, expected) => {
  expect(deploymentRunStatus(run)).toBe(expected);
});
