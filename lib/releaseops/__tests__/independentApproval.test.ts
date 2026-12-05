import { describe, expect, it } from "vitest";
import { decideIndependentApproval, noreplyLogin, rolesOf, type WriterIdentity } from "../independentApproval";

const writers: WriterIdentity[] = [
  { email: "Dana@Acme.com", login: "dana-gh", role: "author" },
  { email: "12345+robin@users.noreply.github.com", login: null, role: "committer" },
  { email: null, login: "dana-gh", role: "pull_request_author" },
  { email: null, login: "sam-opens", role: "pull_request_author" },
];

describe("independent approval (separation of duties on GitHub-hosted repos)", () => {
  it("reads the login inside a GitHub noreply address", () => {
    expect(noreplyLogin("12345+Robin@users.noreply.github.com")).toBe("robin");
    expect(noreplyLogin("robin@users.noreply.github.com")).toBe("robin");
    expect(noreplyLogin("robin@example.com")).toBeNull();
  });

  it("matches an approver by email, case-insensitively, and links the GitHub login a commit tied to that email", () => {
    expect(rolesOf({ userId: "u1", email: "dana@acme.com", label: "Dana" }, writers).sort()).toEqual(["author", "pull_request_author"]);
  });

  it("matches an approver whose V19 email is their noreply address", () => {
    expect(rolesOf({ userId: "u2", email: "robin@users.noreply.github.com", label: "Robin" }, writers)).toEqual(["committer"]);
  });

  it("does not match someone who didn't work on the change, or an approver with no email", () => {
    expect(rolesOf({ userId: "u3", email: "lee@acme.com", label: "Lee" }, writers)).toEqual([]);
    expect(rolesOf({ userId: "u4", email: null, label: "Unknown" }, writers)).toEqual([]);
  });

  it("passes when enough approvers stand apart from the change", () => {
    const r = decideIndependentApproval({ writers: { complete: true, writers }, approvers: [{ userId: "u3", email: "lee@acme.com", label: "Lee" }], requiredApprovals: 1 });
    expect(r).toEqual({ ok: true, independentApprovers: 1, writersChecked: 4 });
  });

  it("refuses when an approval came from someone who wrote the change, naming who and how", () => {
    const r = decideIndependentApproval({ writers: { complete: true, writers }, approvers: [{ userId: "u1", email: "dana@acme.com", label: "Dana" }, { userId: "u3", email: "lee@acme.com", label: "Lee" }], requiredApprovals: 2 });
    expect(r.ok).toBe(false);
    if (r.ok || r.error !== "approver_wrote_change") throw new Error("expected approver_wrote_change");
    expect(r.conflicts).toEqual([{ userId: "u1", label: "Dana", roles: ["author", "pull_request_author"] }]);
    expect(r.independentApprovers).toBe(1);
    expect(r.message).toContain("Dana (wrote a commit, opened the pull request)");
    expect(r.message).toContain("1 of 2 required approvals is independent");
  });

  it("needs at least one independent approver even when the stored rule says zero", () => {
    const r = decideIndependentApproval({ writers: { complete: true, writers }, approvers: [], requiredApprovals: 0 });
    expect(r.ok).toBe(false);
  });

  it("fails closed when the commit list is incomplete or unreadable", () => {
    const approvers = [{ userId: "u3", email: "lee@acme.com", label: "Lee" }];
    expect(decideIndependentApproval({ writers: { complete: false, writers }, approvers, requiredApprovals: 1 })).toMatchObject({ ok: false, error: "change_writers_unverifiable" });
    expect(decideIndependentApproval({ writers: null, approvers, requiredApprovals: 1 })).toMatchObject({ ok: false, error: "change_writers_unverifiable" });
  });
});
