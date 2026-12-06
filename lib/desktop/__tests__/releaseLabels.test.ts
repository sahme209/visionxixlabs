import { describe, expect, it } from "vitest";
import { operationKindLabel, operationStatusLabel, playbookRoleLabel, rollbackLabel, sentenceCase, stepActivationLabel } from "../../../desktop/src/lib/releaseLabels";

describe("release labels", () => {
  it("turns stored machine words into plain language", () => {
    expect(operationKindLabel("dispatch_workflow")).toBe("Run deployment workflow");
    expect(operationStatusLabel("failed_certain")).toBe("Failed");
    expect(operationStatusLabel("outcome_unknown")).toMatch(/unknown/);
    expect(playbookRoleLabel("it_approver")).toBe("IT approver");
    expect(stepActivationLabel("on_success")).toBe("only if earlier steps succeed");
    expect(rollbackLabel("not_applicable")).toBe("Not applicable");
  });
  it("never shows an underscore for an unknown value", () => {
    for (const label of [operationKindLabel("brand_new_kind"), operationStatusLabel("new_state"), playbookRoleLabel("site_reliability"), rollbackLabel("maybe_later"), sentenceCase("changes_requested")]) {
      expect(label).not.toContain("_");
    }
    expect(sentenceCase("changes_requested")).toBe("Changes requested");
  });
});
