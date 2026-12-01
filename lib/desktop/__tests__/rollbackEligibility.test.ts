import { describe, expect, it } from "vitest";
import { canRollBackTo } from "../../../desktop/src/lib/rollbackEligibility";
import type { DeploymentExecution } from "../../../desktop/src/lib/desktopClient";

function run(id: string, createdAt: string, patch: Partial<DeploymentExecution> = {}): DeploymentExecution {
  return { id, environmentId: "env", repositoryFullName: "acme/web", sourceRef: "main", sourceKind: "branch", sourceCommitSha: id.padEnd(40, "0"), branchPolicyId: null, pullRequestUrl: null, workflowRunId: null, workflowUrl: null, source: "desktop", status: "completed", conclusion: "success", rollbackStatus: "not_started", lastObservedAt: null, completedAt: null, createdAt, updatedAt: createdAt, ...patch };
}

describe("canRollBackTo", () => {
  const older = run("a1", "2026-11-29T10:00:00Z");
  const newer = run("b2", "2026-11-30T10:00:00Z");
  it("offers an earlier success while a newer success runs", () => {
    expect(canRollBackTo(older, [newer, older])).toBe(true);
    expect(canRollBackTo(newer, [newer, older])).toBe(false);
  });
  it("never offers failures, other environments or the same commit", () => {
    expect(canRollBackTo(run("c3", "2026-11-28T10:00:00Z", { conclusion: "failure" }), [newer])).toBe(false);
    expect(canRollBackTo(run("d4", "2026-11-28T10:00:00Z", { environmentId: "other" }), [newer, older])).toBe(false);
    expect(canRollBackTo(run("e5", "2026-11-28T10:00:00Z", { sourceCommitSha: newer.sourceCommitSha }), [newer])).toBe(false);
  });
  it("round 19: after a newer failed run, the last good release can be redeployed", () => {
    expect(canRollBackTo(older, [run("f6", "2026-12-01T10:00:00Z", { conclusion: "failure" }), older])).toBe(true);
    expect(canRollBackTo(older, [older])).toBe(false);
  });
});
