import { describe, expect, it } from "vitest";
import {
  deployRuleLine, deployTargetsFromTags, missingDeployTargets, parseDeployRuleInput, sameDeployTargets, withDeployTargetTags, UNREADABLE_DEPLOYMENTS,
} from "../deployRule";
import { decideMergeCheck, type MergeCheckInput, type MergeCheckRule } from "../mergeCheck";
import { mergePlanFor, requirementsFor } from "../mergeRequirements";
import { evaluatePull } from "../forgejoMergeCheckClient";

const HEAD = "b".repeat(40);

function rule(extra: Partial<MergeCheckRule> = {}): MergeCheckRule {
  return { branchPattern: "main", environmentName: "Production", requireChangeTicket: false, requireTestsPassing: false, requiredCheckNames: [], ...extra };
}

function input(extra: Partial<MergeCheckInput> = {}): MergeCheckInput {
  return {
    targetBranch: "main", headSha: HEAD, authorLogin: "dana", title: "Retry charges", body: "", labels: [],
    reviews: [{ reviewerLogin: "sam", state: "APPROVED", commitId: HEAD, dismissed: false }], statuses: [], rules: [rule()],
    contributors: { complete: true, logins: ["dana"] },
    ...extra,
  };
}

const deployRule = rule({ requiredDeployments: ["staging", "preview"], deployTargetNames: { staging: "Staging" } });

describe("deploy before merging: tags and input", () => {
  it("reads targets in tag order, lower case, at most 3, ignoring malformed tags", () => {
    expect(deployTargetsFromTags(["prod", "merge:deployed:Staging", "merge:deployed:preview", "merge:deployed:bad slug", "merge:deployed:staging", "merge:deployed:qa", "merge:deployed:uat"]))
      .toEqual(["staging", "preview", "qa"]);
    expect(deployTargetsFromTags([])).toEqual([]);
  });

  it("checks a person's choice against the workspace's environments", () => {
    const known = { slugs: ["staging", "qa", "prod"], self: "prod" };
    expect(parseDeployRuleInput(["Staging", "preview", "staging"], known)).toEqual({ ok: true, targets: ["staging", "preview"] });
    expect(parseDeployRuleInput([], known)).toEqual({ ok: true, targets: [] });
    expect(parseDeployRuleInput(["prod"], known)).toEqual({ ok: false, error: "same_environment" });
    expect(parseDeployRuleInput(["eu"], known)).toEqual({ ok: false, error: "unknown_environment" });
    expect(parseDeployRuleInput(["staging", "qa", "preview", "prod2"], { ...known, slugs: [...known.slugs, "prod2"] })).toEqual({ ok: false, error: "too_many_targets" });
    expect(parseDeployRuleInput("staging", known)).toEqual({ ok: false, error: "targets_invalid" });
    expect(parseDeployRuleInput(["a b"], known)).toEqual({ ok: false, error: "targets_invalid" });
  });

  it("replaces only the deploy rule's tags", () => {
    expect(withDeployTargetTags(["prod", "merge:deployed:qa", "merge:approvals:2"], ["staging"])).toEqual(["prod", "merge:approvals:2", "merge:deployed:staging"]);
    expect(withDeployTargetTags(["merge:deployed:qa"], [])).toEqual([]);
    expect(sameDeployTargets(["a", "b"], ["b", "a"])).toBe(true);
    expect(sameDeployTargets(["a"], ["a", "b"])).toBe(false);
  });

  it("names what is missing, and never trusts unreadable evidence", () => {
    expect(missingDeployTargets([], null)).toEqual([]);
    expect(missingDeployTargets(["staging"], null)).toBeNull();
    expect(missingDeployTargets(["staging"], UNREADABLE_DEPLOYMENTS)).toBeNull();
    expect(missingDeployTargets(["staging", "preview"], { complete: true, deployed: ["preview"] })).toEqual(["staging"]);
  });

  it("says the rule in one line", () => {
    expect(deployRuleLine([])).toBe("Off");
    expect(deployRuleLine(["staging"], { staging: "Staging" })).toBe("Deploys first to Staging");
    expect(deployRuleLine(["qa", "staging", "preview"], { staging: "Staging" })).toBe("Deploys first to qa, Staging and its pull request preview");
  });
});

describe("decideMergeCheck with deploy before merging", () => {
  it("passes when the head commit deployed everywhere the rule names", () => {
    const verdict = decideMergeCheck(input({ rules: [deployRule], deployments: { complete: true, deployed: ["staging", "preview"] } }));
    expect(verdict.state).toBe("success");
    expect(verdict.deploymentsMissing).toBeUndefined();
  });

  it("waits while a target is missing, naming it", () => {
    const verdict = decideMergeCheck(input({ rules: [deployRule], deployments: { complete: true, deployed: ["preview"] } }));
    expect(verdict.state).toBe("pending");
    expect(verdict.reasons).toEqual(["deployment_missing"]);
    expect(verdict.deploymentsMissing).toEqual(["staging"]);
    expect(verdict.description).toContain("hasn't deployed to Staging yet");
  });

  it("fails when the records can't be read, or no evidence was read at all", () => {
    expect(decideMergeCheck(input({ rules: [deployRule], deployments: UNREADABLE_DEPLOYMENTS })).reasons).toEqual(["deployments_unverifiable"]);
    const verdict = decideMergeCheck(input({ rules: [deployRule] }));
    expect(verdict.state).toBe("failure");
    expect(verdict.reasons).toEqual(["deployments_unverifiable"]);
  });

  it("joins targets across every environment the branch deploys to", () => {
    const rules = [rule({ requiredDeployments: ["staging"] }), rule({ environmentName: "EU", requiredDeployments: ["qa"] })];
    expect(decideMergeCheck(input({ rules, deployments: { complete: true, deployed: ["staging"] } })).deploymentsMissing).toEqual(["qa"]);
  });

  it("asks nothing of deploys when no rule names one", () => {
    expect(decideMergeCheck(input()).state).toBe("success");
  });
});

describe("checklist and merge plan", () => {
  const verdictFor = (deployed: string[] | null) => decideMergeCheck(input({ rules: [deployRule], deployments: deployed ? { complete: true, deployed } : UNREADABLE_DEPLOYMENTS }));
  const deployLine = (deployed: string[] | null) => requirementsFor({ rules: [deployRule], verdict: verdictFor(deployed), environments: ["Production"] }).find((item) => item.label === "Deploys");

  it("shows one Deploys line in each state", () => {
    expect(deployLine(["staging", "preview"])).toEqual({ label: "Deploys", state: "ok", detail: "The latest commit deployed successfully to Staging, its pull request preview" });
    expect(deployLine(["staging"])).toEqual({ label: "Deploys", state: "waiting", detail: "The latest commit must deploy successfully to its pull request preview first" });
    expect(deployLine(null)?.state).toBe("failed");
  });

  it("tells someone opening a pull request where it must deploy first", () => {
    expect(mergePlanFor([deployRule], "main").deployFirst).toEqual(["Staging", "its pull request preview"]);
    expect(mergePlanFor([rule()], "main").deployFirst).toEqual([]);
  });
});

describe("evaluatePull reads deployments only when a rule needs them", () => {
  const client = {
    listOpenPullRequests: async () => [],
    listReviews: async () => [{ reviewerLogin: "sam", state: "APPROVED", commitId: HEAD, dismissed: false }],
    readStatuses: async () => [],
    postStatus: async () => undefined,
  };
  const pull = { number: 7, title: "Retry charges", body: "", headSha: HEAD, targetBranch: "main", authorLogin: "dana", labels: [] } as never;

  it("asks the reader for the rule's targets", async () => {
    const seen: string[][] = [];
    const { verdict } = await evaluatePull(client as never, pull, [deployRule], { deployments: async (_pull, targets) => { seen.push([...targets]); return { complete: true, deployed: ["staging", "preview"] }; } });
    expect(seen).toEqual([["staging", "preview"]]);
    expect(verdict.state).toBe("success");
  });

  it("fails closed without a reader, or when the reader throws", async () => {
    expect((await evaluatePull(client as never, pull, [deployRule])).verdict.reasons).toContain("deployments_unverifiable");
    expect((await evaluatePull(client as never, pull, [deployRule], { deployments: async () => { throw new Error("db down"); } })).verdict.reasons).toContain("deployments_unverifiable");
  });

  it("never calls the reader without the rule", async () => {
    let called = false;
    await evaluatePull(client as never, pull, [rule()], { deployments: async () => { called = true; return { complete: true, deployed: [] }; } });
    expect(called).toBe(false);
  });
});
