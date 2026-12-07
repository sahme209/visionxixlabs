import { describe, expect, it } from "vitest";
import { emailWroteChange, groupApprovals, parseMergeReason, requesterLabel, staleMergeApproval, summarizeApproval, waitedFor } from "../approvalQueueKernel";

const A = "a".repeat(40);
const B = "b".repeat(40);

describe("approval queue kernel", () => {
  it("reads the pull request behind a merge request's reason", () => {
    expect(parseMergeReason("Merge sahme209/visionxixlabs#1245 into main: Engine hardening round 18: index the sweeps")).toEqual({ owner: "sahme209", name: "visionxixlabs", number: 1245, targetBranch: "main", title: "Engine hardening round 18: index the sweeps" });
    expect(parseMergeReason("Ship the fix")).toBeNull();
    expect(parseMergeReason("Merge a/b#0 into main: x")).toBeNull();
  });

  it("closes a request only when GitHub says the pull request was merged, closed or pushed past", () => {
    expect(staleMergeApproval({ commitSha: A }, 7, null)).toBeNull();
    expect(staleMergeApproval({ commitSha: A }, 7, { open: true, merged: false, headSha: A })).toBeNull();
    expect(staleMergeApproval({ commitSha: A }, 7, { open: false, merged: true, headSha: A })).toMatchObject({ reason: "merged", note: expect.stringContaining("#7 was merged") });
    expect(staleMergeApproval({ commitSha: A }, 7, { open: false, merged: false, headSha: A })).toMatchObject({ reason: "closed" });
    expect(staleMergeApproval({ commitSha: A }, 7, { open: true, merged: false, headSha: B })).toMatchObject({ reason: "superseded", note: expect.stringContaining("bbbbbbb") });
  });

  it("says who asked: a GitHub author (asked automatically) or a member", () => {
    expect(requesterLabel("github:sahme209", new Map())).toEqual({ label: "sahme209 on GitHub", automatic: true });
    expect(requesterLabel("u1", new Map([["u1", "Dana"]]))).toEqual({ label: "Dana", automatic: false });
    expect(requesterLabel("gone", new Map()).label).toBe("Someone no longer in this workspace");
  });

  it("says what approving does for each kind", () => {
    const merge = summarizeApproval({ kind: "merge", repositoryFullName: "github:acme/web", commitSha: A, reason: "Merge acme/web#3 into main: Fix it" }, "Production", "dana on GitHub");
    expect(merge).toMatchObject({ kind: "merge", title: "Fix it", number: 3, targetBranch: "main", repository: "acme/web" });
    expect(merge.approving).toBe("Lets #3 merge into main at commit aaaaaaa, which feeds Production. It doesn't deploy anything.");
    expect(summarizeApproval({ kind: "deploy", repositoryFullName: "acme/web", commitSha: A, reason: "Ship" }, "Staging", "Dana").approving).toBe("Lets Dana deploy acme/web at aaaaaaa to Staging once, within 24 hours.");
    expect(summarizeApproval({ kind: "bypass", repositoryFullName: "acme/web", commitSha: A, reason: "Outage" }, "Production", "Dana").approving).toContain("emergency deployment");
  });

  it("groups the riskiest first and drops empty groups", () => {
    const groups = groupApprovals([{ kind: "merge" }, { kind: "deploy" }, { kind: "merge" }]);
    expect(groups.map((g) => [g.label, g.items.length])).toEqual([["Deployments", 1], ["Pull requests to merge", 2]]);
  });

  it("matches the reader's email against the change's commit emails", () => {
    expect(emailWroteChange("Sam@Example.com", ["sam@example.com"])).toBe(true);
    expect(emailWroteChange("", ["sam@example.com"])).toBe(false);
    expect(emailWroteChange("other@example.com", ["sam@example.com"])).toBe(false);
  });

  it("says how long a request has waited", () => {
    const now = new Date("2026-12-07T10:00:00Z");
    expect(waitedFor("2026-12-07T09:48:00Z", now)).toBe("12 min ago");
    expect(waitedFor("2026-12-07T07:00:00Z", now)).toBe("3 h ago");
    expect(waitedFor("2026-12-04T10:00:00Z", now)).toBe("3 days ago");
  });
});
