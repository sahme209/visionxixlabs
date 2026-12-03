/** HM01: Home activity reads in plain words, including summaries recorded in the old raw wording. */
import { expect, it } from "vitest";
import { deploymentObservationSummary, humanizeDeploymentActivity } from "../deploymentActivityWording";

it("writes observations without raw enum values", () => {
  expect(deploymentObservationSummary("in_progress", null, "not_started")).toBe("Workflow running. Rollback step: not run. Artifact, app health and image recovery not yet verified.");
  expect(deploymentObservationSummary("completed", "failure", "succeeded")).toBe("Workflow failed. Rollback step: succeeded. Artifact, app health and image recovery not yet verified.");
  expect(deploymentObservationSummary("queued", null, "not_started")).not.toMatch(/_/);
});

it("rewrites legacy summaries and leaves other text alone", () => {
  expect(humanizeDeploymentActivity("Workflow is in_progress; rollback step not_started; artifact, application health and image recovery unverified.")).toBe("Workflow running. Rollback step: not run. Artifact, app health and image recovery not yet verified.");
  expect(humanizeDeploymentActivity("Workflow success; rollback step not_started; artifact, application health and image recovery unverified.")).toBe("Workflow succeeded. Rollback step: not run. Artifact, app health and image recovery not yet verified.");
  expect(humanizeDeploymentActivity("Release v2 approved")).toBe("Release v2 approved");
});
