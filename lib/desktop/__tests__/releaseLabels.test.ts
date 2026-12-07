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

describe("run, signal and record labels", () => {
  it("reads GitHub run states as words", async () => {
    const m = await import("../../../desktop/src/lib/releaseLabels");
    expect(m.runStateLabel("in_progress")).toBe("In progress");
    expect(m.runStateLabel("completed", "timed_out")).toBe("Timed out");
    expect(m.runStateLabel("completed", "success")).toBe("Succeeded");
    expect(m.runStateLabel("completed")).toBe("Completed");
    expect(m.signalLabel("not_reported")).toBe("not reported");
    expect(m.checkKindLabel("migration_dry_run")).toBe("Migration dry run");
    expect(m.changeKindLabel("feature_flag")).toBe("Feature flag");
    expect(m.billingStatusLabel("past_due")).toBe("Payment past due");
    expect(m.accessApplyResultLabel("role_changed_to_it_approver")).toBe("role changed to IT approver");
    expect(m.accessApplyResultLabel("already_gone")).toBe("already removed");
    for (const v of [m.runStateLabel("startup_failure"), m.signalLabel("brand_new"), m.checkKindLabel("new_kind"), m.billingStatusLabel("on_hold")]) expect(v).not.toContain("_");
  });
});
