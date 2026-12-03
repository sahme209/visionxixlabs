import { describe, expect, it, vi } from "vitest";
import { autoPromotionIdempotencyKey, checkAutoPromotion, decidePromotion, describePromotionOutcome, runAutoPromotions, validateAutoPromotion, type AutoPromotionRule, type PromotionRunDeps, type SourceExecution } from "../autoPromotion";

const NOW = new Date("2026-12-03T12:00:00Z");
const SHA = "c".repeat(40);
const rule = (over: Partial<AutoPromotionRule> = {}): AutoPromotionRule => ({ id: "r1", organizationId: "org1", repositoryFullName: "acme/api", fromEnvironmentId: "staging", toEnvironmentId: "prod", soakMinutes: 0, apiKeyId: "k1", createdAt: new Date("2026-12-01T00:00:00Z"), lastSourceExecutionId: null, ...over });
const exec = (over: Partial<SourceExecution> = {}): SourceExecution => ({ id: "e1", status: "completed", conclusion: "success", sourceRef: "main", sourceKind: "branch", sourceCommitSha: SHA, completedAt: new Date("2026-12-03T11:00:00Z"), ...over });

describe("decidePromotion", () => {
  it("promotes the latest success once", () => {
    expect(decidePromotion(rule(), exec(), NOW)).toMatchObject({ action: "promote", execution: { id: "e1" } });
    expect(decidePromotion(rule({ lastSourceExecutionId: "e1" }), exec(), NOW)).toEqual({ action: "wait", outcome: "up_to_date" });
  });
  it("waits for running and failed deployments, and never replays old or pre-rule successes", () => {
    expect(decidePromotion(rule(), null, NOW)).toEqual({ action: "wait", outcome: "waiting_for_success" });
    expect(decidePromotion(rule(), exec({ status: "in_progress" }), NOW)).toEqual({ action: "wait", outcome: "waiting_for_success" });
    expect(decidePromotion(rule(), exec({ conclusion: "failure" }), NOW)).toEqual({ action: "wait", outcome: "last_run_failed" });
    expect(decidePromotion(rule({ createdAt: new Date("2026-12-03T11:30:00Z") }), exec(), NOW)).toEqual({ action: "wait", outcome: "up_to_date" });
    expect(decidePromotion(rule(), exec({ completedAt: new Date("2026-12-01T11:00:00Z") }), NOW)).toEqual({ action: "wait", outcome: "up_to_date" });
  });
  it("soaks before promoting and refuses deployments without a recorded commit", () => {
    const d = decidePromotion(rule({ soakMinutes: 90 }), exec(), NOW);
    expect(d).toEqual({ action: "wait", outcome: "soaking", until: new Date("2026-12-03T12:30:00Z") });
    expect(decidePromotion(rule({ soakMinutes: 60 }), exec(), NOW).action).toBe("promote");
    expect(decidePromotion(rule(), exec({ sourceCommitSha: null }), NOW)).toEqual({ action: "skip", outcome: "source_unpinned", executionId: "e1" });
  });
  it("validates rules", () => {
    expect(validateAutoPromotion({ fromEnvironmentId: "a", toEnvironmentId: "b", soakMinutes: "30" })).toEqual([]);
    expect(validateAutoPromotion({ fromEnvironmentId: "a", toEnvironmentId: "a", soakMinutes: "0" })[0]).toMatch(/different/);
    expect(validateAutoPromotion({ fromEnvironmentId: "a", toEnvironmentId: "b", soakMinutes: "2000" })[0]).toMatch(/0 to 1440/);
    expect(validateAutoPromotion({ fromEnvironmentId: "a", toEnvironmentId: "b", soakMinutes: "-1" })).toHaveLength(1);
  });
});

describe("checkAutoPromotion", () => {
  const deps = () => ({ latestExecution: vi.fn(async () => exec() as SourceExecution | null), deploy: vi.fn(async () => ({ outcome: "dispatched", executionId: "e2" })), now: () => NOW });

  it("deploys the source's ref as a promotion of that exact deployment", async () => {
    const x = deps();
    expect(await checkAutoPromotion(rule(), x)).toEqual({ outcome: "dispatched", sourceExecutionId: "e1", commitSha: SHA, executionId: "e2", attempted: true });
    expect(x.deploy).toHaveBeenCalledWith(expect.objectContaining({ id: "r1" }), expect.objectContaining({ id: "e1", sourceRef: "main", sourceKind: "branch" }), autoPromotionIdempotencyKey("r1", "e1"));
  });
  it("retries gates that may open later, but consumes final refusals", async () => {
    const x = deps();
    x.deploy.mockResolvedValueOnce({ outcome: "deploy_approval_required" } as never);
    expect(await checkAutoPromotion(rule(), x)).toEqual({ outcome: "deploy_approval_required", commitSha: SHA, attempted: false });
    x.deploy.mockResolvedValueOnce({ outcome: "branch_policy_promotion_commit_mismatch" } as never);
    expect(await checkAutoPromotion(rule(), x)).toMatchObject({ outcome: "branch_policy_promotion_commit_mismatch", sourceExecutionId: "e1", attempted: true });
    x.deploy.mockRejectedValueOnce(new Error("boom"));
    expect(await checkAutoPromotion(rule(), x)).toMatchObject({ outcome: "deploy_failed", attempted: true });
    x.latestExecution.mockRejectedValueOnce(new Error("db"));
    expect(await checkAutoPromotion(rule(), x)).toEqual({ outcome: "deployments_unavailable", attempted: false });
    expect(describePromotionOutcome("soaking")).toMatch(/Soaking/);
    expect(describePromotionOutcome("ring_order_violation")).toBe("Refused: ring order violation");
  });
});

describe("runAutoPromotions", () => {
  it("records each rule and never throws", async () => {
    const recorded: string[] = [];
    const deps: PromotionRunDeps = {
      dueRules: async () => [rule(), rule({ id: "r2", lastSourceExecutionId: "e1" })],
      latestExecution: async () => exec(),
      deploy: async () => ({ outcome: "dispatched" }),
      record: async (r, res) => { recorded.push(`${r.id}:${res.outcome}`); },
      now: () => NOW,
    };
    expect(await runAutoPromotions(deps)).toEqual({ checked: 2, attempted: 1 });
    expect(recorded).toEqual(["r1:dispatched", "r2:up_to_date"]);
    expect(await runAutoPromotions({ dueRules: async () => { throw new Error("db"); } } as unknown as PromotionRunDeps)).toEqual({ checked: 0, attempted: 0 });
  });
});
