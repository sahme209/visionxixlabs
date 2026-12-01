import { describe, expect, it } from "vitest";
import { approvalPolicyName, approversShort, canChangeApprovals, isApprovalLevel } from "../environmentApprovalPolicy";

describe("environment approval rules", () => {
  it("accepts only levels 0 to 5", () => {
    for (const v of [0, 1, 2, 3, 4, 5]) expect(isApprovalLevel(v)).toBe(true);
    for (const v of [-1, 6, 1.5, "1", null]) expect(isApprovalLevel(v)).toBe(false);
  });
  it("lets admins add or raise a rule but only owners lower or remove one", () => {
    expect(canChangeApprovals({ from: 0, to: 1, isOwner: false, isAdmin: true })).toBe(true);
    expect(canChangeApprovals({ from: 1, to: 2, isOwner: false, isAdmin: true })).toBe(true);
    expect(canChangeApprovals({ from: 2, to: 1, isOwner: false, isAdmin: true })).toBe(false);
    expect(canChangeApprovals({ from: 1, to: 0, isOwner: false, isAdmin: true })).toBe(false);
    expect(canChangeApprovals({ from: 1, to: 0, isOwner: true, isAdmin: true })).toBe(true);
    expect(canChangeApprovals({ from: 0, to: 1, isOwner: false, isAdmin: false })).toBe(false);
  });
  it("counts the approvers missing when requesters cannot approve themselves", () => {
    expect(approversShort(0, 1)).toBe(0);
    expect(approversShort(1, 1)).toBe(0); // a sole owner or admin approves their own deploys
    expect(approversShort(1, 2)).toBe(0);
    expect(approversShort(2, 2)).toBe(1);
  });
  it("names one shared policy per level", () => {
    expect(approvalPolicyName(1)).toBe("Environment approval: 1 reviewer");
    expect(approvalPolicyName(2)).toBe("Environment approval: 2 reviewers");
  });
});
