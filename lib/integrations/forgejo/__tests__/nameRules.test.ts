import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  branchMatches,
  nameRuleFindings,
  nameRulesFromTags,
  nameRulesLine,
  normalizeBranchPattern,
  parseNameRuleInput,
  sameNameRules,
  titleFollows,
  withNameRuleTags,
} from "../nameRules";
import { decideMergeCheck, type MergeCheckInput, type MergeCheckRule } from "../mergeCheck";
import { mergePlanFor, requirementsFor } from "../mergeRequirements";
import { configuredTrialRules, enforcedRule, REASON_TRIAL_RULE } from "../ruleTrials";
import { EXCEPTION_RULES } from "../exceptionReason";

const HEAD = "a".repeat(40);

function rule(extra: Partial<MergeCheckRule> = {}): MergeCheckRule {
  return { branchPattern: "main", environmentName: "Production", requireChangeTicket: false, requireTestsPassing: false, requiredCheckNames: [], ...extra };
}

function input(extra: Partial<MergeCheckInput> = {}): MergeCheckInput {
  return {
    targetBranch: "main", headBranch: "feature/retry", headSha: HEAD, authorLogin: "dana", title: "fix: retry charges", body: "", labels: [],
    reviews: [{ reviewerLogin: "sam", state: "APPROVED", commitId: HEAD, dismissed: false }], statuses: [], rules: [rule()],
    contributors: { complete: true, logins: ["dana"] },
    ...extra,
  };
}

describe("branch patterns", () => {
  it("accepts ordinary patterns and refuses ones that match everything or escape", () => {
    expect(normalizeBranchPattern(" feature/* ")).toBe("feature/*");
    expect(normalizeBranchPattern("release/**")).toBe("release/**");
    for (const bad of ["*", "**", "*/*", "?", "", "a b", "../x", "/feature", "feature/", "a//b", "x".repeat(81), "feat[1]"]) {
      expect(normalizeBranchPattern(bad), bad).toBeNull();
    }
  });

  it("matches * within one part, ** across slashes and ? one character", () => {
    expect(branchMatches("feature/*", "feature/retry")).toBe(true);
    expect(branchMatches("feature/*", "feature/a/b")).toBe(false);
    expect(branchMatches("release/**", "release/1.2/hotfix")).toBe(true);
    expect(branchMatches("v?.x", "v1.x")).toBe(true);
    expect(branchMatches("v?.x", "v12.x")).toBe(false);
    expect(branchMatches("fix-*", "fix-1")).toBe(true);
    expect(branchMatches("fix.x", "fixax")).toBe(false);
    expect(branchMatches("feature/*", "")).toBe(false);
  });
});

describe("environment tags", () => {
  it("reads the title rule and up to five valid patterns, ignoring malformed tags", () => {
    expect(nameRulesFromTags(["prod", "merge:pull-title:ticket", "merge:branch-name:fix/*", "merge:branch-name:*", "merge:branch-name:feature/*", "merge:pull-title:other"]))
      .toEqual({ title: "ticket", branches: ["feature/*", "fix/*"] });
    expect(nameRulesFromTags(null)).toEqual({ title: null, branches: [] });
    const many = ["a/*", "b/*", "c/*", "d/*", "e/*", "f/*"].map((pattern) => `merge:branch-name:${pattern}`);
    expect(nameRulesFromTags(many).branches).toHaveLength(5);
  });

  it("writes the rules back without touching other tags", () => {
    const tags = withNameRuleTags(["prod", "merge:approvals:2", "merge:pull-title:ticket"], { title: "conventional", branches: ["feature/*"] });
    expect(tags).toEqual(["prod", "merge:approvals:2", "merge:pull-title:conventional", "merge:branch-name:feature/*"]);
    expect(withNameRuleTags(tags, { title: null, branches: [] })).toEqual(["prod", "merge:approvals:2"]);
    expect(sameNameRules(nameRulesFromTags(tags), { title: "conventional", branches: ["feature/*"] })).toBe(true);
  });

  it("checks what a person asked for", () => {
    expect(parseNameRuleInput({ title: "ticket", branches: ["fix/*", "fix/*", "feature/*"] })).toEqual({ ok: true, settings: { title: "ticket", branches: ["feature/*", "fix/*"] } });
    expect(parseNameRuleInput({ title: undefined, branches: [] })).toEqual({ ok: true, settings: { title: null, branches: [] } });
    expect(parseNameRuleInput({ title: "any", branches: [] })).toEqual({ ok: false, error: "title_rule_invalid" });
    expect(parseNameRuleInput({ title: null, branches: ["*"] })).toEqual({ ok: false, error: "branch_pattern_invalid" });
    expect(parseNameRuleInput({ title: null, branches: "fix/*" })).toEqual({ ok: false, error: "branch_pattern_invalid" });
    expect(parseNameRuleInput({ title: null, branches: ["a/*", "b/*", "c/*", "d/*", "e/*", "f/*"] })).toEqual({ ok: false, error: "too_many_branch_patterns" });
  });

  it("says the rules in one line", () => {
    expect(nameRulesLine({ title: null, branches: [] })).toBe("Off");
    expect(nameRulesLine({ title: "ticket", branches: ["fix/*"] })).toBe("ticket in the title · branches fix/*");
  });
});

describe("findings", () => {
  it("uses the commit message test for titles", () => {
    expect(titleFollows("ticket", "Retry charges ABC-12")).toBe(true);
    expect(titleFollows("ticket", "Use UTF-8 everywhere")).toBe(false);
    expect(titleFollows("conventional", "feat(api): add retries")).toBe(true);
    expect(titleFollows("conventional", "Add retries")).toBe(false);
  });

  it("needs a match in every environment that names patterns, and says so when the branch is unknown", () => {
    const rules = [{ title: null, branches: ["feature/*"] }, { title: null, branches: ["feature/**", "fix/*"] }, { title: null, branches: [] }];
    expect(nameRuleFindings(rules, { title: "", headBranch: "feature/x" }).branchMisses).toEqual([]);
    expect(nameRuleFindings(rules, { title: "", headBranch: "fix/x" }).branchMisses).toEqual([["feature/*"]]);
    expect(nameRuleFindings(rules, { title: "", headBranch: "" })).toEqual({ titleBreaks: [], branchMisses: [], branchUnknown: true });
    expect(nameRuleFindings([{ title: null, branches: [] }], { title: "", headBranch: null }).branchUnknown).toBe(false);
  });
});

describe("the merge check", () => {
  it("passes when the title and branch follow the rules", () => {
    const verdict = decideMergeCheck(input({ rules: [rule({ titleRule: "conventional", branchPatterns: ["feature/*"] })] }));
    expect(verdict.state).toBe("success");
  });

  it("fails a title that breaks the rule and names the rule", () => {
    const verdict = decideMergeCheck(input({ title: "Retry charges", rules: [rule({ titleRule: "conventional" })] }));
    expect(verdict.state).toBe("failure");
    expect(verdict.reasons).toEqual(["pull_title_rule"]);
    expect(verdict.description).toContain("the title must start like");
  });

  it("fails a branch outside the patterns, and an unknown branch", () => {
    const wrong = decideMergeCheck(input({ headBranch: "dana-wip", rules: [rule({ branchPatterns: ["feature/*", "fix/*"] })] }));
    expect(wrong.reasons).toEqual(["branch_name_rule"]);
    expect(wrong.branchPatternsMissed).toEqual([["feature/*", "fix/*"]]);
    expect(wrong.description).toContain("branch dana-wip doesn't match feature/* or fix/*");
    const unknown = decideMergeCheck(input({ headBranch: undefined, rules: [rule({ branchPatterns: ["feature/*"] })] }));
    expect(unknown.reasons).toEqual(["branch_name_unverifiable"]);
    expect(unknown.state).toBe("failure");
  });

  it("asks nothing of the title or branch without the rules", () => {
    expect(decideMergeCheck(input({ title: "anything", headBranch: undefined })).state).toBe("success");
  });

  it("can put the rules on trial and except them", () => {
    expect(REASON_TRIAL_RULE.pull_title_rule).toBe("names");
    expect(REASON_TRIAL_RULE.branch_name_rule).toBe("names");
    expect(REASON_TRIAL_RULE.branch_name_unverifiable).toBe("names");
    expect(configuredTrialRules(["merge:branch-name:fix/*"])).toEqual(["names"]);
    expect(EXCEPTION_RULES).toContain("names");
    const onTrial = rule({ titleRule: "ticket", branchPatterns: ["fix/*"], trialRules: ["names"] });
    expect(enforcedRule(onTrial)).toMatchObject({ titleRule: null, branchPatterns: [] });
    const verdict = decideMergeCheck(input({ title: "no ticket", rules: [onTrial] }));
    expect(verdict.state).toBe("success");
    expect(verdict.trial?.rules).toEqual(["names"]);
    expect(verdict.trial?.reasons).toEqual(expect.arrayContaining(["pull_title_rule", "branch_name_rule"]));
  });
});

describe("checklist and plan", () => {
  it("shows a Title and a Branch name line", () => {
    const rules = [rule({ titleRule: "ticket", branchPatterns: ["fix/*"] })];
    const verdict = decideMergeCheck(input({ title: "Retry", rules }));
    const items = requirementsFor({ rules, verdict, environments: ["Production"] });
    expect(items.find((item) => item.label === "Title")).toMatchObject({ state: "failed" });
    expect(items.find((item) => item.label === "Branch name")).toMatchObject({ state: "failed" });
    expect(items.find((item) => item.label === "Branch name")?.detail).toContain("can't be renamed");
    const ok = decideMergeCheck(input({ title: "Retry CHG12345", headBranch: "fix/retry", rules }));
    const okItems = requirementsFor({ rules, verdict: ok, environments: ["Production"] });
    expect(okItems.filter((item) => item.label === "Title" || item.label === "Branch name").map((item) => item.state)).toEqual(["ok", "ok"]);
  });

  it("names the rules before a pull request exists, leaving out rules on trial", () => {
    const plan = mergePlanFor([rule({ titleRule: "ticket", branchPatterns: ["fix/*"] }), rule({ environmentName: "Staging", branchPatterns: ["feature/**"], trialRules: ["names"] })], "main");
    expect(plan.titleRules).toEqual(["ticket"]);
    expect(plan.branchPatterns).toEqual([["fix/*"]]);
  });
});
