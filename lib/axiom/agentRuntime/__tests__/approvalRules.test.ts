import { describe, expect, it } from "vitest";
import { AGENT_ASK_FIRST_RULES, AGENT_ASK_FIRST_RULE_TEXT, askFirstRuleFor, parseAskFirstRules } from "../approvalRules";

describe("Agent approval rules", () => {
  it("maps each Build-mode repository write to one plain-language rule", () => {
    expect(askFirstRuleFor("create_github_branch")).toBe("branches");
    expect(askFirstRuleFor("commit_github_file")).toBe("commits");
    expect(askFirstRuleFor("commit_github_files")).toBe("commits");
    expect(askFirstRuleFor("open_github_pull_request")).toBe("pull_requests");
    expect(askFirstRuleFor("merge_github_pull_request")).toBeNull();
    expect(askFirstRuleFor("deploy_hosting_app")).toBeNull();
  });

  it("parses the client's list strictly and removes duplicates", () => {
    expect(parseAskFirstRules(undefined)).toEqual([]);
    expect(parseAskFirstRules(["commits", "commits", "branches"])).toEqual(["commits", "branches"]);
    expect(parseAskFirstRules("commits")).toBeNull();
    expect(parseAskFirstRules(["deploys"])).toBeNull();
    expect(parseAskFirstRules([1])).toBeNull();
    expect(parseAskFirstRules(["commits", "branches", "pull_requests", "commits"])).toBeNull();
  });

  it("has words for every rule", () => {
    for (const rule of AGENT_ASK_FIRST_RULES) {
      expect(AGENT_ASK_FIRST_RULE_TEXT[rule].label.length).toBeGreaterThan(0);
      expect(AGENT_ASK_FIRST_RULE_TEXT[rule].proposal).toMatch(/^You asked to approve/);
    }
  });
});
