import { describe, expect, it } from "vitest";
import { decideMergeCheck, hasChangeTicket, MERGE_CHECK_CONTEXT, type MergeCheckInput } from "../mergeCheck";

const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);
const prodRule = { branchPattern: "main", environmentName: "Production", requireChangeTicket: false, requireTestsPassing: false, requiredCheckNames: [] };

function input(overrides: Partial<MergeCheckInput> = {}): MergeCheckInput {
  return {
    targetBranch: "main",
    headSha: HEAD,
    authorLogin: "dana",
    title: "Fix checkout",
    body: "",
    labels: [],
    reviews: [{ reviewerLogin: "lee", state: "APPROVED", commitId: HEAD, dismissed: false }],
    statuses: [],
    rules: [prodRule],
    ...overrides,
  };
}

describe("decideMergeCheck", () => {
  it("passes a branch no deploy rule covers", () => {
    const verdict = decideMergeCheck(input({ targetBranch: "feature/x", reviews: [] }));
    expect(verdict.state).toBe("success");
    expect(verdict.description).toMatch(/No V19 deploy rule covers feature\/x/);
  });

  it("passes with an approval on the head commit from someone else", () => {
    const verdict = decideMergeCheck(input());
    expect(verdict).toMatchObject({ state: "success", reasons: [], environments: ["Production"] });
    expect(verdict.description).toBe("Meets V19 rules for Production.");
  });

  it("does not count the author's own approval, a stale approval or a dismissed one", () => {
    for (const review of [
      { reviewerLogin: "Dana", state: "APPROVED", commitId: HEAD, dismissed: false },
      { reviewerLogin: "lee", state: "APPROVED", commitId: OLD, dismissed: false },
      { reviewerLogin: "lee", state: "APPROVED", commitId: HEAD, dismissed: true },
    ]) {
      const verdict = decideMergeCheck(input({ reviews: [review] }));
      expect(verdict.state).toBe("pending");
      expect(verdict.reasons).toEqual(["approval_missing"]);
    }
  });

  it("blocks when the latest review from a reviewer asks for changes", () => {
    const verdict = decideMergeCheck(input({ reviews: [
      { reviewerLogin: "lee", state: "APPROVED", commitId: HEAD, dismissed: false },
      { reviewerLogin: "sam", state: "REQUEST_CHANGES", commitId: HEAD, dismissed: false },
    ] }));
    expect(verdict.state).toBe("failure");
    expect(verdict.reasons).toContain("changes_requested");
  });

  it("uses each reviewer's latest review only", () => {
    const verdict = decideMergeCheck(input({ reviews: [
      { reviewerLogin: "lee", state: "REQUEST_CHANGES", commitId: HEAD, dismissed: false },
      { reviewerLogin: "lee", state: "COMMENT", commitId: HEAD, dismissed: false },
      { reviewerLogin: "lee", state: "APPROVED", commitId: HEAD, dismissed: false },
    ] }));
    expect(verdict.state).toBe("success");
  });

  it("requires a change ticket when any matching rule asks for one", () => {
    const rules = [prodRule, { ...prodRule, branchPattern: "ma*", environmentName: "Staging", requireChangeTicket: true }];
    expect(decideMergeCheck(input({ rules })).reasons).toEqual(["change_ticket_missing"]);
    expect(decideMergeCheck(input({ rules, title: "CHG0012345 fix checkout" })).state).toBe("success");
    expect(decideMergeCheck(input({ rules, labels: ["INC0001234"] })).state).toBe("success");
    expect(decideMergeCheck(input({ rules })).environments).toEqual(["Production", "Staging"]);
  });

  it("checks tests, ignoring V19's own status", () => {
    const rules = [{ ...prodRule, requireTestsPassing: true }];
    expect(decideMergeCheck(input({ rules, statuses: [{ context: MERGE_CHECK_CONTEXT, state: "success" }] })).reasons).toEqual(["tests_missing"]);
    expect(decideMergeCheck(input({ rules, statuses: [{ context: "ci/test", state: "pending" }] })).reasons).toEqual(["tests_pending"]);
    expect(decideMergeCheck(input({ rules, statuses: [{ context: "ci/test", state: "failure" }] })).state).toBe("failure");
    expect(decideMergeCheck(input({ rules, statuses: [{ context: "ci/test", state: "success" }] })).state).toBe("success");
  });

  it("waits for every named required check", () => {
    const rules = [{ ...prodRule, requireTestsPassing: true, requiredCheckNames: ["ci/test", "ci/lint"] }];
    expect(decideMergeCheck(input({ rules, statuses: [{ context: "ci/test", state: "success" }] })).reasons).toEqual(["tests_pending"]);
    expect(decideMergeCheck(input({ rules, statuses: [{ context: "ci/test", state: "success" }, { context: "ci/lint", state: "success" }, { context: "other", state: "failure" }] })).state).toBe("success");
  });

  it("keeps the description within Forgejo's 140 characters", () => {
    const rules = [{ ...prodRule, requireChangeTicket: true, requireTestsPassing: true }];
    const verdict = decideMergeCheck(input({ rules, reviews: [] }));
    expect(verdict.description.length).toBeLessThanOrEqual(140);
    expect(verdict.reasons).toEqual(["change_ticket_missing", "approval_missing", "tests_missing"]);
    expect(verdict.state).toBe("failure");
  });
});

describe("hasChangeTicket", () => {
  it("finds CHG, INC and REQ numbers and ignores short ones", () => {
    expect(hasChangeTicket("", "Refs CHG0042", [])).toBe(true);
    expect(hasChangeTicket("REQ12345", "", [])).toBe(true);
    expect(hasChangeTicket("CHG12", "", ["chg0001234"])).toBe(false);
  });
});

describe("decideMergeCheck: code owners and approvals given in V19", () => {
  const ownersRule = { ...prodRule, requireCodeOwners: true };
  const files = [{ path: "backend/a.ts", owners: ["lee", "kim"] }, { path: "README.md", owners: [] }];

  it("passes when every owned file has an approval from one of its owners", () => {
    const verdict = decideMergeCheck(input({ rules: [ownersRule], codeOwners: { fileFound: true, complete: true, files } }));
    expect(verdict).toMatchObject({ state: "success", approvedIn: "server" });
  });

  it("waits, naming the files, when an owner hasn't approved", () => {
    const verdict = decideMergeCheck(input({
      rules: [ownersRule],
      reviews: [{ reviewerLogin: "sam", state: "APPROVED", commitId: HEAD, dismissed: false }],
      codeOwners: { fileFound: true, complete: true, files },
    }));
    expect(verdict).toMatchObject({ state: "pending", reasons: ["code_owner_approval_missing"], filesWaitingForOwners: ["backend/a.ts"] });
  });

  it("blocks when the rule needs code owners but there's no CODEOWNERS file", () => {
    const verdict = decideMergeCheck(input({ rules: [ownersRule], codeOwners: { fileFound: false, complete: true, files: [] } }));
    expect(verdict).toMatchObject({ state: "failure", reasons: ["code_owners_file_missing"] });
  });

  it("fails closed when V19 couldn't read everything", () => {
    for (const codeOwners of [null, { fileFound: true, complete: false, files: [] }]) {
      expect(decideMergeCheck(input({ rules: [ownersRule], codeOwners })).reasons).toContain("code_owners_unverifiable");
    }
  });

  it("ignores code owners when no matching rule asks for them", () => {
    expect(decideMergeCheck(input({ codeOwners: null })).state).toBe("success");
  });

  it("counts an approval given in V19 for every environment the branch feeds", () => {
    const verdict = decideMergeCheck(input({ reviews: [], v19ApprovedEnvironments: ["Production"] }));
    expect(verdict).toMatchObject({ state: "success", approvedIn: "v19" });
  });

  it("needs a V19 approval for each environment, and never overrides a change request", () => {
    const two = [prodRule, { ...prodRule, environmentName: "EU Production" }];
    expect(decideMergeCheck(input({ rules: two, reviews: [], v19ApprovedEnvironments: ["Production"] })).reasons).toEqual(["approval_missing"]);
    const changes = decideMergeCheck(input({
      reviews: [{ reviewerLogin: "lee", state: "REQUEST_CHANGES", commitId: HEAD, dismissed: false }],
      v19ApprovedEnvironments: ["Production"],
    }));
    expect(changes).toMatchObject({ state: "failure", reasons: ["changes_requested"] });
  });

  it("doesn't let a V19 approval stand in for a code owner", () => {
    const verdict = decideMergeCheck(input({ rules: [ownersRule], reviews: [], v19ApprovedEnvironments: ["Production"], codeOwners: { fileFound: true, complete: true, files } }));
    expect(verdict).toMatchObject({ state: "pending", reasons: ["code_owner_approval_missing"], approvedIn: "v19" });
  });
});

describe("separation of duties", () => {
  it("ignores approvals from commit authors and committers, case-insensitively", () => {
    const verdict = decideMergeCheck(input({ contributors: { complete: true, logins: ["dana", "LEE"] } }));
    expect(verdict).toMatchObject({ state: "pending", reasons: ["approval_from_contributor"], ignoredApprovals: ["lee"] });
    expect(verdict.description).toContain("wrote or committed");
  });

  it("counts an approval from someone outside the change", () => {
    const verdict = decideMergeCheck(input({ contributors: { complete: true, logins: ["dana"] } }));
    expect(verdict).toMatchObject({ state: "success", approvedIn: "server" });
    expect(verdict.ignoredApprovals).toBeUndefined();
  });

  it("fails closed when the list of commits is incomplete", () => {
    const verdict = decideMergeCheck(input({ contributors: { complete: false, logins: ["dana"] } }));
    expect(verdict).toMatchObject({ state: "failure", reasons: ["contributors_unverifiable"] });
  });

  it("doesn't let a contributor stand in as a code owner", () => {
    const verdict = decideMergeCheck(input({
      rules: [{ ...prodRule, requireCodeOwners: true }],
      contributors: { complete: true, logins: ["lee"] },
      reviews: [{ reviewerLogin: "lee", state: "APPROVED", commitId: HEAD, dismissed: false }, { reviewerLogin: "sam", state: "APPROVED", commitId: HEAD, dismissed: false }],
      codeOwners: { fileFound: true, complete: true, files: [{ path: "a.ts", owners: ["lee"] }] },
    }));
    expect(verdict).toMatchObject({ state: "pending", reasons: ["code_owner_approval_missing"], filesWaitingForOwners: ["a.ts"], ignoredApprovals: ["lee"] });
  });

  it("keeps the old behaviour when no commit list is given", () => {
    expect(decideMergeCheck(input()).state).toBe("success");
  });
});
