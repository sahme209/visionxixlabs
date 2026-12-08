import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { describeRecommendedRule, promotionSourceFor, recommendedProductionRules } from "../recommendedProductionRule";
import { productionRuleProblem } from "@/lib/releaseops/branchPolicyHttp";

const envs = [
  { id: "env_dev", name: "Dev", tier: "dev", slug: "dev" },
  { id: "env_qa", name: "QA", tier: "stage", slug: "qa" },
  { id: "env_stage", name: "Staging", tier: "stage", slug: "staging" },
  { id: "env_prod", name: "Production", tier: "prod", slug: "production" },
];

describe("recommended Production deploy rule", () => {
  it("promotes from Staging, preferring the environment named Staging", () => {
    expect(promotionSourceFor(envs)?.id).toBe("env_stage");
    expect(promotionSourceFor(envs.filter((e) => e.id !== "env_stage"))?.id).toBe("env_qa");
    expect(promotionSourceFor(envs.filter((e) => e.tier !== "stage"))).toBeNull();
  });

  it("is the repository's default branch, a merged PR, passing tests and promotion from Staging", () => {
    const rules = recommendedProductionRules({ repositories: [{ id: "repo_1", defaultBranch: "trunk" }], environments: envs, existing: [] });
    expect(rules).toEqual([{ repositoryId: "repo_1", environmentId: "env_prod", branchPattern: "trunk", requirePrLink: true, requireTestsPassing: true, requirePromotionFromEnvironmentId: "env_stage" }]);
  });

  it("never weakens production: every rule passes the same check a hand-made production rule must", () => {
    for (const rule of recommendedProductionRules({ repositories: [{ id: "a" }, { id: "b", defaultBranch: "main" }], environments: envs, existing: [] })) {
      expect(productionRuleProblem("prod", rule)).toBeNull();
    }
  });

  it("leaves pairs that already have a rule alone and adds nothing without Staging or a repository", () => {
    expect(recommendedProductionRules({ repositories: [{ id: "repo_1" }], environments: envs, existing: [{ repositoryId: "repo_1", environmentId: "env_prod" }] })).toEqual([]);
    expect(recommendedProductionRules({ repositories: [{ id: "repo_1" }], environments: envs.filter((e) => e.tier !== "stage"), existing: [] })).toEqual([]);
    expect(recommendedProductionRules({ repositories: [], environments: envs, existing: [] })).toEqual([]);
  });

  it("falls back to main for a missing or unsafe default branch, and can be narrowed to one repository", () => {
    const rules = recommendedProductionRules({ repositories: [{ id: "r1", defaultBranch: null }, { id: "r2", defaultBranch: "-x\n" }], environments: envs, existing: [], only: { repositoryId: "r2" } });
    expect(rules.map((r) => [r.repositoryId, r.branchPattern])).toEqual([["r2", "main"]]);
  });

  it("describes itself in one sentence", () => {
    expect(describeRecommendedRule("main", "Staging")).toBe("Deploys only main, from a merged pull request with passing tests, after the same commit succeeded in Staging.");
  });
});
