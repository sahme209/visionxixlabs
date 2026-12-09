import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  commitRuleFindings,
  commitRulesFromTags,
  commitRulesLine,
  messageFollows,
  parseCommitRuleInput,
  sameCommitRules,
  withCommitRuleTags,
  type CommitFacts,
} from "../commitRules";
import { decideMergeCheck, type MergeCheckInput, type MergeCheckRule } from "../mergeCheck";
import { mergePlanFor, requirementsFor } from "../mergeRequirements";
import { commitEvidenceFrom, commitFacts } from "../forgejoMergeCheckClient";

const HEAD = "a".repeat(40);

function commit(sha: string, message: string, email = "dana@example.com", merge = false): CommitFacts {
  return { sha: sha.padEnd(40, "0"), message, authorEmail: email, committerEmail: email, merge };
}

function rule(extra: Partial<MergeCheckRule> = {}): MergeCheckRule {
  return { branchPattern: "main", environmentName: "Production", requireChangeTicket: false, requireTestsPassing: false, requiredCheckNames: [], ...extra };
}

function approval(login: string) {
  return { reviewerLogin: login, state: "APPROVED", commitId: HEAD, dismissed: false };
}

function input(extra: Partial<MergeCheckInput> = {}): MergeCheckInput {
  return {
    targetBranch: "main", headSha: HEAD, authorLogin: "dana", title: "Retry charges", body: "", labels: [],
    reviews: [approval("sam")], statuses: [], rules: [rule()],
    contributors: { complete: true, logins: ["dana"] },
    ...extra,
  };
}

describe("environment tags", () => {
  it("reads approvals, the message rule and domains, ignoring malformed tags", () => {
    expect(commitRulesFromTags(["prod", "merge:approvals:3", "merge:commit-message:ticket", "merge:author-domain:Example.com", "merge:author-domain:bad domain", "merge:approvals:x"]))
      .toEqual({ approvals: 3, message: "ticket", domains: ["example.com"] });
    expect(commitRulesFromTags([])).toEqual({ approvals: 1, message: null, domains: [] });
    expect(commitRulesFromTags(["merge:approvals:9"]).approvals).toBe(6);
    expect(commitRulesFromTags(["merge:commit-message:anything"]).message).toBeNull();
  });

  it("keeps at most five domains", () => {
    const tags = ["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"].map((domain) => `merge:author-domain:${domain}`);
    expect(commitRulesFromTags(tags).domains).toHaveLength(5);
  });

  it("writes the rules back without touching other tags, and leaves the default out", () => {
    const tags = withCommitRuleTags(["prod", "merge:conversations-resolved", "merge:approvals:2"], { approvals: 1, message: "conventional", domains: ["example.com"] });
    expect(tags).toEqual(["prod", "merge:conversations-resolved", "merge:commit-message:conventional", "merge:author-domain:example.com"]);
    expect(commitRulesFromTags(tags)).toEqual({ approvals: 1, message: "conventional", domains: ["example.com"] });
    expect(withCommitRuleTags(tags, { approvals: 1, message: null, domains: [] })).toEqual(["prod", "merge:conversations-resolved"]);
  });

  it("compares settings", () => {
    expect(sameCommitRules({ approvals: 2, message: null, domains: ["a.com"] }, { approvals: 2, message: null, domains: ["a.com"] })).toBe(true);
    expect(sameCommitRules({ approvals: 2, message: null, domains: [] }, { approvals: 3, message: null, domains: [] })).toBe(false);
  });

  it("describes the rules in one line", () => {
    expect(commitRulesLine({ approvals: 1, message: null, domains: [] })).toBe("Off");
    expect(commitRulesLine({ approvals: 2, message: "ticket", domains: ["example.com"] })).toBe("2 approvals · ticket in every commit · authors at example.com");
  });
});

describe("parseCommitRuleInput", () => {
  it("accepts clean settings, lowering and de-duplicating domains", () => {
    expect(parseCommitRuleInput({ approvals: 2, message: "ticket", domains: ["@Example.com", "example.com", "corp.example.org"] }))
      .toEqual({ ok: true, settings: { approvals: 2, message: "ticket", domains: ["corp.example.org", "example.com"] } });
    expect(parseCommitRuleInput({ approvals: 1, message: undefined, domains: [] })).toEqual({ ok: true, settings: { approvals: 1, message: null, domains: [] } });
  });

  it("refuses what it can't use", () => {
    expect(parseCommitRuleInput({ approvals: 0, message: null, domains: [] })).toEqual({ ok: false, error: "approvals_invalid" });
    expect(parseCommitRuleInput({ approvals: 7, message: null, domains: [] })).toEqual({ ok: false, error: "approvals_invalid" });
    expect(parseCommitRuleInput({ approvals: 1.5, message: null, domains: [] })).toEqual({ ok: false, error: "approvals_invalid" });
    expect(parseCommitRuleInput({ approvals: 1, message: "regex", domains: [] })).toEqual({ ok: false, error: "message_rule_invalid" });
    expect(parseCommitRuleInput({ approvals: 1, message: null, domains: ["not a domain"] })).toEqual({ ok: false, error: "domain_invalid" });
    expect(parseCommitRuleInput({ approvals: 1, message: null, domains: "example.com" })).toEqual({ ok: false, error: "domain_invalid" });
    expect(parseCommitRuleInput({ approvals: 1, message: null, domains: ["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"] })).toEqual({ ok: false, error: "too_many_domains" });
  });
});

describe("messageFollows", () => {
  it("finds a ticket anywhere in the message, but not a standard's name", () => {
    expect(messageFollows("ticket", "Retry charges\n\nRefs PAY-142")).toBe(true);
    expect(messageFollows("ticket", "Hotfix for CHG12345")).toBe(true);
    expect(messageFollows("ticket", "V19-7 move the queue")).toBe(true);
    expect(messageFollows("ticket", "Read files as UTF-8 and hash with SHA-256")).toBe(false);
    expect(messageFollows("ticket", "Retry charges")).toBe(false);
  });

  it("checks the first line for Conventional Commits", () => {
    expect(messageFollows("conventional", "fix: retry charges")).toBe(true);
    expect(messageFollows("conventional", "feat(api)!: new charge API\n\nBREAKING CHANGE: …")).toBe(true);
    expect(messageFollows("conventional", "Fix: retry charges")).toBe(false);
    expect(messageFollows("conventional", "fix retry charges")).toBe(false);
    expect(messageFollows("conventional", "update\nfix: hidden on line two")).toBe(false);
  });
});

describe("commitRuleFindings", () => {
  it("names commits that break each rule, leaving merge commits out", () => {
    const findings = commitRuleFindings([
      commit("1111111", "fix: retry charges PAY-1"),
      commit("2222222", "wip", "dana@gmail.com"),
      commit("3333333", "Merge branch 'main' into feature", "bot@code.example.com", true),
      { ...commit("4444444", "PAY-2 tidy"), committerEmail: "" },
    ], { message: "ticket", domains: ["example.com"] });
    expect(findings).toEqual({ badMessages: ["2222222"], badAuthors: ["2222222 dana@gmail.com", "4444444 (no email)"] });
  });

  it("matches domains exactly, not subdomains or look-alikes", () => {
    const findings = commitRuleFindings([
      commit("1111111", "x", "a@eu.example.com"),
      commit("2222222", "x", "a@notexample.com"),
      commit("3333333", "x", "A@Example.COM"),
    ], { message: null, domains: ["example.com"] });
    expect(findings.badAuthors).toEqual(["1111111 a@eu.example.com", "2222222 a@notexample.com"]);
    expect(findings.badMessages).toEqual([]);
  });
});

describe("decideMergeCheck with approval counts", () => {
  it("keeps one approval as enough when no count is set", () => {
    expect(decideMergeCheck(input()).state).toBe("success");
  });

  it("waits for more approvals and says how many it has", () => {
    const verdict = decideMergeCheck(input({ rules: [rule({ requiredApprovals: 2 })] }));
    expect(verdict.state).toBe("pending");
    expect(verdict.reasons).toEqual(["approvals_short"]);
    expect(verdict.approvals).toEqual({ counted: 1, required: 2 });
    expect(verdict.description).toContain("has 1 of 2 approvals");
  });

  it("passes with enough independent approvals, never counting a contributor's", () => {
    const rules = [rule({ requiredApprovals: 2 })];
    expect(decideMergeCheck(input({ rules, reviews: [approval("sam"), approval("lee")] })).state).toBe("success");
    const withContributor = decideMergeCheck(input({ rules, reviews: [approval("sam"), approval("lee")], contributors: { complete: true, logins: ["dana", "lee"] } }));
    expect(withContributor.reasons).toEqual(["approvals_short"]);
    expect(withContributor.ignoredApprovals).toEqual(["lee"]);
  });

  it("takes the highest count of every environment the branch feeds", () => {
    const verdict = decideMergeCheck(input({ rules: [rule({ requiredApprovals: 2 }), rule({ environmentName: "EU", requiredApprovals: 3 })], reviews: [approval("sam"), approval("lee")] }));
    expect(verdict.approvals).toEqual({ counted: 2, required: 3 });
  });

  it("accepts an approval given in V19 for every environment (V19 asks for the same count)", () => {
    const verdict = decideMergeCheck(input({ rules: [rule({ requiredApprovals: 3 })], reviews: [], v19ApprovedEnvironments: ["Production"] }));
    expect(verdict.state).toBe("success");
    expect(verdict.approvedIn).toBe("v19");
  });

  it("still asks for an approval when there is none at all", () => {
    expect(decideMergeCheck(input({ rules: [rule({ requiredApprovals: 2 })], reviews: [] })).reasons).toEqual(["approval_missing"]);
  });
});

describe("decideMergeCheck with commit rules", () => {
  const rules = [rule({ commitMessage: "ticket", authorDomains: ["example.com"] })];

  it("passes when every commit follows the rules", () => {
    const verdict = decideMergeCheck(input({ rules, commits: { complete: true, commits: [commit("1111111", "PAY-1 retry")] } }));
    expect(verdict.state).toBe("success");
  });

  it("fails and names the commits that break them", () => {
    const verdict = decideMergeCheck(input({ rules, commits: { complete: true, commits: [commit("1111111", "retry", "dana@gmail.com")] } }));
    expect(verdict.state).toBe("failure");
    expect(verdict.reasons).toEqual(["commit_message_rule", "commit_author_domain"]);
    expect(verdict.commitsBreakingMessageRule).toEqual(["1111111"]);
    expect(verdict.commitsOutsideDomains).toEqual(["1111111 dana@gmail.com"]);
  });

  it("never passes when V19 couldn't read every commit, or read none", () => {
    expect(decideMergeCheck(input({ rules, commits: { complete: false, commits: [] } })).reasons).toEqual(["commits_unverifiable"]);
    expect(decideMergeCheck(input({ rules, commits: null })).reasons).toEqual(["commits_unverifiable"]);
    expect(decideMergeCheck(input({ rules })).reasons).toEqual(["commits_unverifiable"]);
  });

  it("ignores the commit rules for a branch no rule covers", () => {
    expect(decideMergeCheck(input({ rules, targetBranch: "develop" })).state).toBe("success");
  });
});

describe("pull request checklist and plan", () => {
  it("shows the approval count and each commit rule", () => {
    const rules = [rule({ requiredApprovals: 2, commitMessage: "conventional", authorDomains: ["example.com"] })];
    const verdict = decideMergeCheck(input({ rules, commits: { complete: true, commits: [commit("1111111", "wip")] } }));
    const items = requirementsFor({ rules, verdict, environments: verdict.environments });
    expect(items.find((item) => item.label === "Review")).toEqual({ label: "Review", state: "waiting", detail: "Has 1 of 2 approvals on the latest commit from people who didn't write or commit any of it" });
    expect(items.find((item) => item.label === "Commit messages")).toMatchObject({ state: "failed", detail: expect.stringContaining("Not yet: 1111111") });
    expect(items.find((item) => item.label === "Commit authors")).toMatchObject({ state: "ok" });
  });

  it("shows one failed line when the commits can't be read", () => {
    const rules = [rule({ commitMessage: "ticket" })];
    const verdict = decideMergeCheck(input({ rules, commits: { complete: false, commits: [] } }));
    const items = requirementsFor({ rules, verdict, environments: verdict.environments });
    expect(items.filter((item) => item.label.startsWith("Commit"))).toEqual([{ label: "Commits", state: "failed", detail: "V19 couldn't read every commit, so the commit rules don't pass" }]);
  });

  it("tells a person opening a pull request what merging will need", () => {
    const plan = mergePlanFor([rule({ requiredApprovals: 2, commitMessage: "ticket", authorDomains: ["example.com"] }), rule({ environmentName: "EU", requiredApprovals: 3 })], "main");
    expect(plan).toMatchObject({ approvals: 3, commitMessage: "ticket", authorDomains: ["example.com"] });
  });
});

describe("reading commits from the server", () => {
  it("keeps the message and emails and spots merge commits by their parents", () => {
    expect(commitFacts({ sha: "abc", commit: { message: "fix: x", author: { email: " Dana@Example.com " }, committer: { email: "sam@example.com" } }, parents: [{}, {}] }))
      .toEqual({ sha: "abc", message: "fix: x", authorEmail: "dana@example.com", committerEmail: "sam@example.com", merge: true });
    expect(commitFacts({ sha: "abc" })).toEqual({ sha: "abc", message: "", authorEmail: "", committerEmail: "", merge: false });
  });

  it("treats a reader without commits as unreadable", () => {
    expect(commitEvidenceFrom(null)).toBeNull();
    expect(commitEvidenceFrom({ complete: true, logins: [], emails: [] })).toEqual({ complete: false, commits: [] });
    expect(commitEvidenceFrom({ complete: true, logins: [], emails: [], commits: [] })).toEqual({ complete: true, commits: [] });
  });
});
