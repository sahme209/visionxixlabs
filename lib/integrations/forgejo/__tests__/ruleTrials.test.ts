import { describe, expect, it } from "vitest";

import {
  configuredTrialRules,
  enforcedRule,
  insightLine,
  rulesOfReasons,
  trialInsights,
  trialLine,
  trialOnlyRules,
  trialReasons,
  trialRulesFromTags,
  TRIAL_TAG_PREFIX,
  withTrialTag,
} from "../ruleTrials";
import { decideMergeCheck, type MergeCheckInput, type MergeCheckRule } from "../mergeCheck";
import { mergePlanFor, requirementsFor } from "../mergeRequirements";
import { isRuleTag } from "@/lib/releaseops/environmentTags";
import { commitRulesFromTags } from "../commitRules";

const HEAD = "a".repeat(40);
const base: MergeCheckRule = { branchPattern: "main", environmentName: "Production", requireChangeTicket: false, requireTestsPassing: false, requiredCheckNames: [] };

function input(rules: MergeCheckRule[], overrides: Partial<MergeCheckInput> = {}): MergeCheckInput {
  return {
    targetBranch: "main", headSha: HEAD, authorLogin: "dana", title: "Fix", body: "", labels: [],
    reviews: [{ reviewerLogin: "lee", state: "APPROVED", commitId: HEAD, dismissed: false }],
    statuses: [], rules, ...overrides,
  };
}

describe("trial tags", () => {
  it("puts one rule on trial and back without touching other tags, as rule tags", () => {
    const on = withTrialTag(["slo:99.9", "merge:up-to-date"], "up-to-date", true);
    expect(on).toEqual(["slo:99.9", "merge:up-to-date", `${TRIAL_TAG_PREFIX}up-to-date`]);
    expect(trialRulesFromTags(on)).toEqual(["up-to-date"]);
    expect(withTrialTag(on, "up-to-date", true)).toEqual(on);
    expect(withTrialTag(on, "up-to-date", false)).toEqual(["slo:99.9", "merge:up-to-date"]);
    expect(isRuleTag(`${TRIAL_TAG_PREFIX}secrets`)).toBe(true);
    expect(trialRulesFromTags(["merge:trial:nonsense", "merge:trial:files", "merge:trial:approvals"])).toEqual(["approvals", "files"]);
    expect(trialRulesFromTags(null)).toEqual([]);
  });

  it("doesn't change how the approval count tag is read", () => {
    expect(commitRulesFromTags(["merge:approvals:3", "merge:trial:approvals"]).approvals).toBe(3);
  });

  it("only offers rules the environment has set up", () => {
    expect(configuredTrialRules([])).toEqual([]);
    expect(configuredTrialRules(["merge:approvals:1"])).toEqual([]);
    expect(configuredTrialRules(["merge:approvals:2", "merge:up-to-date", "merge:secrets-block", "merge:deployed:staging", "merge:ext-block:exe", "merge:commit-message:ticket", "merge:deps-review", "merge:conversations-resolved"]))
      .toEqual(["approvals", "conversations", "commits", "deployed", "files", "secrets", "dependencies", "up-to-date"]);
  });
});

describe("enforced rule", () => {
  it("switches off only the rules on trial", () => {
    const rule: MergeCheckRule = { ...base, requiredApprovals: 3, requireUpToDate: true, blockSecrets: true, trialRules: ["up-to-date", "approvals"] };
    const enforced = enforcedRule(rule);
    expect(enforced.requireUpToDate).toBe(false);
    expect(enforced.requiredApprovals).toBe(1);
    expect(enforced.blockSecrets).toBe(true);
    expect(enforced.trialRules).toEqual([]);
    expect(enforcedRule(base)).toBe(base);
  });
});

describe("decideMergeCheck with rules on trial", () => {
  it("passes when only a trial rule finds something, and reports what it would have added", () => {
    const rule: MergeCheckRule = { ...base, requireUpToDate: true, trialRules: ["up-to-date"] };
    const verdict = decideMergeCheck(input([rule], { freshness: { complete: true, behind: 2 } }));
    expect(verdict.state).toBe("success");
    expect(verdict.reasons).toEqual([]);
    expect(verdict.trial).toEqual({ reasons: ["branch_behind"], rules: ["up-to-date"] });
    expect(verdict.behindBy).toBe(2);
  });

  it("a rule on trial that can't read its evidence doesn't fail the check either", () => {
    const rule: MergeCheckRule = { ...base, blockSecrets: true, trialRules: ["secrets"] };
    const verdict = decideMergeCheck(input([rule]));
    expect(verdict.state).toBe("success");
    expect(verdict.trial?.reasons).toEqual(["secrets_unverifiable"]);
  });

  it("enforced rules still decide, and an approval count on trial reports only what it adds", () => {
    const rule: MergeCheckRule = { ...base, requiredApprovals: 2, requireResolvedConversations: true, trialRules: ["approvals"] };
    const verdict = decideMergeCheck(input([rule], { conversations: { complete: true, unresolved: 1 } }));
    expect(verdict.state).toBe("pending");
    expect(verdict.reasons).toEqual(["conversations_unresolved"]);
    expect(verdict.trial).toEqual({ reasons: ["approvals_short"], rules: ["approvals"] });
    expect(verdict.approvals).toEqual({ counted: 1, required: 2 });
  });

  it("another environment enforcing the same rule still blocks", () => {
    const trial: MergeCheckRule = { ...base, requireUpToDate: true, trialRules: ["up-to-date"] };
    const enforced: MergeCheckRule = { ...base, environmentName: "Staging", requireUpToDate: true };
    const verdict = decideMergeCheck(input([trial, enforced], { freshness: { complete: true, behind: 1 } }));
    expect(verdict.state).toBe("pending");
    expect(verdict.reasons).toEqual(["branch_behind"]);
    expect(verdict.trial).toEqual({ reasons: [], rules: [] });
  });

  it("leaves verdicts without trial rules exactly as before", () => {
    const verdict = decideMergeCheck(input([{ ...base, requireUpToDate: true }], { freshness: { complete: true, behind: 0 } }));
    expect(verdict.trial).toBeUndefined();
    expect(verdict.state).toBe("success");
  });

  it("never lets a trial hide a failure of an always-enforced rule", () => {
    const rule: MergeCheckRule = { ...base, requireChangeTicket: true, requireUpToDate: true, trialRules: ["up-to-date"] };
    const verdict = decideMergeCheck(input([rule], { freshness: { complete: true, behind: 0 } }));
    expect(verdict.state).toBe("failure");
    expect(verdict.reasons).toEqual(["change_ticket_missing"]);
  });
});

describe("checklist and plan", () => {
  it("marks lines of rules on trial and keeps them out of what blocks", () => {
    const rule: MergeCheckRule = { ...base, requireUpToDate: true, blockSecrets: true, trialRules: ["up-to-date"] };
    const verdict = decideMergeCheck(input([rule], { freshness: { complete: true, behind: 3 }, secrets: { complete: true, findings: [] } }));
    const items = requirementsFor({ rules: [rule], verdict, environments: ["Production"] });
    const upToDate = items.find((item) => item.label === "Up to date");
    expect(upToDate).toMatchObject({ state: "waiting", trial: true });
    expect(upToDate?.detail).toMatch(/3 commits behind/);
    expect(items.find((item) => item.label === "Secrets")?.trial).toBeUndefined();
    expect(items.find((item) => item.label === "Review")?.trial).toBeUndefined();
  });

  it("marks a passing line of a rule only on trial too", () => {
    const rule: MergeCheckRule = { ...base, requireUpToDate: true, trialRules: ["up-to-date"] };
    const verdict = decideMergeCheck(input([rule], { freshness: { complete: true, behind: 0 } }));
    expect(requirementsFor({ rules: [rule], verdict, environments: ["Production"] }).find((item) => item.label === "Up to date")).toMatchObject({ state: "ok", trial: true });
  });

  it("marks the review line only for what the approval count on trial adds", () => {
    const rule: MergeCheckRule = { ...base, requiredApprovals: 3, trialRules: ["approvals"] };
    const verdict = decideMergeCheck(input([rule]));
    expect(verdict.state).toBe("success");
    expect(requirementsFor({ rules: [rule], verdict, environments: ["Production"] }).find((item) => item.label === "Review")).toMatchObject({ state: "waiting", trial: true });
  });

  it("the plan leaves rules on trial out of what merging needs and names them apart", () => {
    const rule: MergeCheckRule = { ...base, requiredApprovals: 2, requireUpToDate: true, blockSecrets: true, trialRules: ["up-to-date", "approvals"] };
    const plan = mergePlanFor([rule], "main");
    expect(plan.upToDate).toBe(false);
    expect(plan.approvals).toBe(1);
    expect(plan.secrets).toBe(true);
    expect(plan.trial).toEqual(["approvals", "up-to-date"]);
    expect(trialOnlyRules([rule, { ...base, environmentName: "Staging", requireUpToDate: true }])).toEqual(["approvals"]);
  });
});

describe("trial findings and insights", () => {
  it("keeps only reasons trial rules added", () => {
    expect(trialReasons(["branch_behind", "change_ticket_missing", "secret_in_change"], ["change_ticket_missing"])).toEqual(["branch_behind", "secret_in_change"]);
    expect(rulesOfReasons(["secret_in_change", "branch_behind", "freshness_unverifiable"])).toEqual(["secrets", "up-to-date"]);
    expect(trialLine(["secrets"])).toBe("Rules on trial that would have stopped it: Block credentials.");
    expect(trialLine([])).toBe("");
  });

  it("counts each pull request once per rule, and merges it would have stopped", () => {
    const insights = trialInsights(
      [
        { repository: "r1", number: 4, trialRules: ["up-to-date"] },
        { repository: "r1", number: 4, trialRules: ["up-to-date", "secrets"] },
        { repository: "r2", number: 4, trialRules: ["up-to-date"] },
      ],
      [{ trialRules: ["up-to-date"] }, { trialRules: [] }],
      ["up-to-date", "secrets", "files"],
    );
    expect(insights).toEqual([
      { rule: "up-to-date", pullsHeld: 2, mergesStopped: 1 },
      { rule: "secrets", pullsHeld: 1, mergesStopped: 0 },
      { rule: "files", pullsHeld: 0, mergesStopped: 0 },
    ]);
    expect(insightLine(insights[0]!, 30)).toBe("In the last 30 days it would have held 2 pull requests and stopped 1 merge through V19.");
    expect(insightLine(insights[1]!, 30)).toBe("In the last 30 days it would have held 1 pull request and stopped none of the merges through V19.");
    expect(insightLine(insights[2]!, 30)).toBe("Would have stopped nothing V19 checked in the last 30 days.");
  });
});
