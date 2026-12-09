import { describe, expect, it } from "vitest";

import {
  askableExceptionRules,
  EXCEPTIONS_TAG,
  exceptedFor,
  exceptionLine,
  exceptionPlan,
  exceptionReasonText,
  exceptionRuleNames,
  exceptionsAllowed,
  parseExceptionReason,
  parseExceptionRules,
  withExceptionsTag,
} from "../mergeExceptions";
import { decideMergeCheck, type MergeCheckInput, type MergeCheckRule } from "../mergeCheck";
import { requirementsFor } from "../mergeRequirements";
import { isRuleTag } from "@/lib/releaseops/environmentTags";
import { approvalKind, groupApprovals, summarizeApproval } from "@/lib/releaseops/approvalQueueKernel";

const HEAD = "a".repeat(40);
const base: MergeCheckRule = { branchPattern: "main", environmentName: "Production", requireChangeTicket: false, requireTestsPassing: false, requiredCheckNames: [] };

function input(rules: MergeCheckRule[], overrides: Partial<MergeCheckInput> = {}): MergeCheckInput {
  return {
    targetBranch: "main", headSha: HEAD, authorLogin: "dana", title: "Fix", body: "", labels: [],
    reviews: [{ reviewerLogin: "lee", state: "APPROVED", commitId: HEAD, dismissed: false }],
    statuses: [], rules, ...overrides,
  };
}

describe("exceptions switch and rule names", () => {
  it("allows and stops exceptions as a rule tag, leaving other tags alone", () => {
    const on = withExceptionsTag(["slo:99.9"], true);
    expect(on).toEqual(["slo:99.9", EXCEPTIONS_TAG]);
    expect(exceptionsAllowed(on)).toBe(true);
    expect(withExceptionsTag(on, true)).toEqual(on);
    expect(withExceptionsTag(on, false)).toEqual(["slo:99.9"]);
    expect(exceptionsAllowed(null)).toBe(false);
    expect(isRuleTag(EXCEPTIONS_TAG)).toBe(true);
  });

  it("only accepts shape rules, never review counts or credentials", () => {
    expect(parseExceptionRules(["up-to-date", "files", "files"])).toEqual(["files", "up-to-date"]);
    expect(parseExceptionRules(["approvals"])).toBeNull();
    expect(parseExceptionRules(["secrets"])).toBeNull();
    expect(parseExceptionRules(["tests"])).toBeNull();
    expect(parseExceptionRules([])).toBeNull();
    expect(parseExceptionRules("files")).toBeNull();
    expect(exceptionRuleNames(["files", "up-to-date"])).toBe("File rules and Up to date before merging");
    expect(exceptionLine(["deployed"])).toBe("Merged with an approved exception from: Deploy before merging.");
    expect(exceptionLine([])).toBe("");
  });

  it("writes and reads back the stored reason", () => {
    const text = exceptionReasonText({ owner: "acme", name: "app", number: 12, targetBranch: "release/1.2", rules: ["files", "up-to-date"], why: "Hotfix for the outage; rebasing would pull in an untested change." });
    expect(text).toBe("Exception for acme/app#12 into release/1.2 [files,up-to-date]: Hotfix for the outage; rebasing would pull in an untested change.");
    expect(parseExceptionReason(text)).toEqual({ owner: "acme", name: "app", number: 12, targetBranch: "release/1.2", rules: ["files", "up-to-date"], why: "Hotfix for the outage; rebasing would pull in an untested change." });
    expect(parseExceptionReason("Exception for acme/app#12 into main [approvals]: nope")).toBeNull();
    expect(parseExceptionReason("Merge acme/app#12 into main: Title")).toBeNull();
    expect(parseExceptionReason(null)).toBeNull();
  });
});

describe("which environments decide", () => {
  const prod: MergeCheckRule = { ...base, requireUpToDate: true, allowExceptions: true };
  const staging: MergeCheckRule = { ...base, environmentName: "Staging", requireUpToDate: true, allowExceptions: true };

  it("asks every environment enforcing the rule", () => {
    expect(exceptionPlan([prod, staging], ["up-to-date"])).toEqual({ ok: true, environments: ["Production", "Staging"] });
  });

  it("refuses when an enforcing environment doesn't allow exceptions", () => {
    expect(exceptionPlan([prod, { ...staging, allowExceptions: false }], ["up-to-date"])).toEqual({ ok: false, error: "exceptions_not_allowed", environments: ["Staging"] });
  });

  it("refuses a rule nobody enforces, including one only on trial", () => {
    expect(exceptionPlan([prod], ["files"])).toEqual({ ok: false, error: "rule_not_enforced", rules: ["files"] });
    expect(exceptionPlan([{ ...prod, trialRules: ["up-to-date"] }], ["up-to-date"])).toEqual({ ok: false, error: "rule_not_enforced", rules: ["up-to-date"] });
  });

  it("an environment that doesn't enforce the rule needn't allow exceptions", () => {
    expect(exceptionPlan([prod, { ...base, environmentName: "Dev" }], ["up-to-date"])).toEqual({ ok: true, environments: ["Production"] });
  });

  it("offers only rules that hold the check and can be excepted", () => {
    const rules = [{ ...prod, blockSecrets: true }];
    expect(askableExceptionRules(rules, ["branch_behind", "secret_in_change", "approval_missing"])).toEqual(["up-to-date"]);
    expect(askableExceptionRules([{ ...prod, allowExceptions: false }], ["branch_behind"])).toEqual([]);
  });
});

describe("merge check with an approved exception", () => {
  const rule: MergeCheckRule = { ...base, requireUpToDate: true, allowExceptions: true };
  const behind = { freshness: { complete: true, behind: 3 } };

  it("lets the excepted rule's finding through and says so", () => {
    const verdict = decideMergeCheck(input([rule], { ...behind, exceptions: { Production: ["up-to-date"] } }));
    expect(verdict.state).toBe("success");
    expect(verdict.reasons).toEqual([]);
    expect(verdict.excepted).toEqual({ reasons: ["branch_behind"], rules: ["up-to-date"] });
    const lines = requirementsFor({ rules: [rule], verdict, environments: ["Production"] });
    expect(lines.find((line) => line.label === "Up to date")).toMatchObject({ state: "waiting", excepted: true });
    expect(lines.find((line) => line.label === "Review")?.excepted).toBeUndefined();
  });

  it("doesn't count once the environment stops allowing exceptions", () => {
    const verdict = decideMergeCheck(input([{ ...rule, allowExceptions: false }], { ...behind, exceptions: { Production: ["up-to-date"] } }));
    expect(verdict.state).toBe("pending");
    expect(verdict.reasons).toEqual(["branch_behind"]);
    expect(verdict.excepted).toBeUndefined();
  });

  it("still blocks when another environment enforces the rule without an exception", () => {
    const staging: MergeCheckRule = { ...rule, environmentName: "Staging" };
    const verdict = decideMergeCheck(input([rule, staging], { ...behind, exceptions: { Production: ["up-to-date"] } }));
    expect(verdict.reasons).toEqual(["branch_behind"]);
    expect(verdict.excepted?.reasons).toEqual([]);
  });

  it("never excepts review, approvals or credentials, even if asked", () => {
    const strict: MergeCheckRule = { ...rule, requiredApprovals: 2, blockSecrets: true };
    const exceptions = { Production: ["approvals", "secrets", "up-to-date"] as const };
    const verdict = decideMergeCheck(input([strict], { ...behind, secrets: { complete: true, findings: [{ kind: "AWS access key", path: "a.ts", line: 1, commit: HEAD, fingerprint: "0123456789abcdef", allowed: false }] } as never, exceptions: { Production: [...exceptions.Production] } }));
    expect(verdict.reasons).toEqual(expect.arrayContaining(["approvals_short", "secret_in_change"]));
    expect(verdict.reasons).not.toContain("branch_behind");
    expect(exceptedFor(strict, { Production: ["approvals", "secrets", "up-to-date"] })).toEqual(["up-to-date"]);
  });

  it("keeps trial and exception findings apart", () => {
    const both: MergeCheckRule = { ...rule, requireResolvedConversations: true, trialRules: ["conversations"] };
    const verdict = decideMergeCheck(input([both], { ...behind, conversations: { complete: true, unresolved: 1 }, exceptions: { Production: ["up-to-date"] } }));
    expect(verdict.state).toBe("success");
    expect(verdict.trial?.rules).toEqual(["conversations"]);
    expect(verdict.excepted?.rules).toEqual(["up-to-date"]);
  });

  it("changes nothing without exceptions", () => {
    const plain = decideMergeCheck(input([rule], behind));
    expect(plain.excepted).toBeUndefined();
    expect(plain.reasons).toEqual(["branch_behind"]);
  });
});

describe("approvals queue", () => {
  const row = { kind: "exception", repositoryFullName: "forgejo:acme/app", commitSha: HEAD, reason: "Exception for acme/app#12 into main [files]: The generated bundle is over the size limit until the build fix lands." };

  it("groups and words exceptions on their own", () => {
    expect(approvalKind("exception", row.repositoryFullName)).toBe("exception");
    const summary = summarizeApproval(row, "Production", "Dana");
    expect(summary).toMatchObject({ kind: "exception", number: 12, targetBranch: "main", repository: "acme/app" });
    expect(summary.title).toBe("Exception from File rules: The generated bundle is over the size limit until the build fix lands.");
    expect(summary.approving).toContain("without File rules for Production");
    expect(summary.approving).toContain("Review, approvals, tests, change tickets, code owners and credential checks still apply");
    expect(groupApprovals([{ kind: "exception", repositoryFullName: row.repositoryFullName }]).map((group) => group.label)).toEqual(["Exceptions to merge rules"]);
  });
});
