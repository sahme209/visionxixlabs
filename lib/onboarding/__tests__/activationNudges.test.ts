import { describe, expect, it } from "vitest";
import { nudgeKey, planActivationNudges, reminderTiming, stalledStep } from "../activationNudges";
import { forbiddenClaims } from "@/lib/supportAgent/kernel";

const NOW = new Date("2026-12-03T15:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const ws = (id: string, created: number, repo: number | null = null, deploy: number | null = null) => ({ organizationId: id, createdAt: ago(created), firstRepoAt: repo === null ? null : ago(repo), firstDeployAt: deploy === null ? null : ago(deploy) });

describe("stalledStep", () => {
  it("names the step a workspace is stuck on, and nothing once it has deployed", () => {
    expect(stalledStep(ws("a", 5))?.kind).toBe("no_repository");
    expect(stalledStep(ws("b", 9, 6))).toEqual({ kind: "no_deployment", since: ago(6) });
    expect(stalledStep(ws("c", 9, 6, 2))).toBeNull();
  });
});

describe("reminderTiming", () => {
  it("is due inside the window, early before it and past after it", () => {
    expect(reminderTiming("no_repository", ago(2), NOW)).toBe("too_early");
    expect(reminderTiming("no_repository", ago(3), NOW)).toBe("due");
    expect(reminderTiming("no_repository", ago(22), NOW)).toBe("past");
    expect(reminderTiming("no_deployment", ago(3), NOW)).toBe("too_early");
    expect(reminderTiming("no_deployment", ago(30), NOW)).toBe("due");
  });
});

describe("planActivationNudges", () => {
  it("reminds each stalled workspace once per step, oldest stall first", () => {
    const rows = [ws("young", 4), ws("old", 15), ws("repo", 12, 5), ws("done", 12, 5, 1), ws("early", 1)];
    const plan = planActivationNudges(rows, new Set(), NOW);
    expect(plan.map((p) => [p.organizationId, p.kind])).toEqual([["old", "no_repository"], ["repo", "no_deployment"], ["young", "no_repository"]]);
    for (const p of plan) expect(forbiddenClaims(p.body)).toEqual([]);
    expect(planActivationNudges(rows, new Set([nudgeKey("old", "no_repository"), nudgeKey("repo", "no_deployment"), nudgeKey("young", "no_repository")]), NOW)).toEqual([]);
  });
  it("still reminds about the deployment step after the repository reminder was sent", () => {
    expect(planActivationNudges([ws("a", 20, 6)], new Set([nudgeKey("a", "no_repository")]), NOW).map((p) => p.kind)).toEqual(["no_deployment"]);
  });
  it("caps a run so a backlog goes out over several days", () => {
    const rows = Array.from({ length: 10 }, (_, i) => ws(`w${i}`, 5 + i));
    expect(planActivationNudges(rows, new Set(), NOW, 4)).toHaveLength(4);
  });
});
