import { describe, expect, it } from "vitest";
import { approvalUrgency, emailWroteChange, groupApprovals, sortByUrgency, parseMergeReason, requesterLabel, staleMergeApproval, summarizeApproval, waitedFor } from "../approvalQueueKernel";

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

describe("approval urgency", () => {
  const now = new Date("2026-12-07T12:00:00Z");
  const at = (min: number) => new Date(now.getTime() + min * 60_000).toISOString();
  it("ranks where something went wrong first, then expiring soon, then look closer, then the rest", () => {
    const items = [
      { id: "ok", tone: "ok" as const, expiresAt: at(600), createdAt: at(-300) },
      { id: "wait", tone: "wait" as const, expiresAt: at(600), createdAt: at(-10) },
      { id: "soon", tone: "ok" as const, expiresAt: at(40), createdAt: at(-5) },
      { id: "bad", tone: "bad" as const, expiresAt: at(600), createdAt: at(-1) },
      { id: "unknown", tone: null, expiresAt: at(600), createdAt: at(-400) },
    ];
    expect(sortByUrgency(items, (i) => i, now).map((i) => i.id)).toEqual(["bad", "soon", "wait", "unknown", "ok"]);
  });
  it("says when it expires within two hours, never for expired or later ones", () => {
    expect(approvalUrgency({ expiresAt: at(40) }, now).expiresSoon).toBe("Expires in 40 min");
    expect(approvalUrgency({ expiresAt: at(110) }, now).expiresSoon).toBe("Expires in 2 h");
    expect(approvalUrgency({ expiresAt: at(130) }, now).expiresSoon).toBeNull();
    expect(approvalUrgency({ expiresAt: at(-5) }, now).expiresSoon).toBeNull();
  });
  it("keeps the longest wait first among equals", () => {
    const items = [{ id: "new", createdAt: at(-1) }, { id: "old", createdAt: at(-90) }].map((i) => ({ ...i, tone: "ok" as const, expiresAt: at(600) }));
    expect(sortByUrgency(items, (i) => i, now).map((i) => i.id)).toEqual(["old", "new"]);
  });
});

describe("secret, flag and settings changes in the queue", () => {
  const row = { kind: "deploy", repositoryFullName: "change:secret:0123456789abcdef", commitSha: A, reason: "secret change to DB_URL (high risk, 100% of the fleet): rotate" };
  it("are their own kind with a sentence that never says deploy", () => {
    const s = summarizeApproval(row, "Production", "Dana");
    expect(s.kind).toBe("change");
    expect(s.repository).toBe("V19 secret change");
    expect(s.approving).toBe("Lets V19 make this secret change in Production for Dana, once, when the environment's rules allow it. Nothing is deployed and no code changes.");
    expect(s.approving).not.toMatch(/deploy change:/);
    expect(summarizeApproval({ ...row, repositoryFullName: "change:feature_flag:ab" }, "Staging", "you").repository).toBe("V19 flag change");
  });
  it("group apart from deployments, whether the row carries the raw kind or the summary's", () => {
    const groups = groupApprovals([{ kind: "deploy", repositoryFullName: "acme/web" }, { kind: "deploy", repositoryFullName: row.repositoryFullName }, { kind: "change" }]);
    expect(groups.map((g) => [g.label, g.items.length])).toEqual([["Deployments", 1], ["Secret, flag and settings changes", 2]]);
  });
});
