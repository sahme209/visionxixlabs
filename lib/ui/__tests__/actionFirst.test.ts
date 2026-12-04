import { describe, expect, it } from "vitest";
import { approvalItemStage, cockpitReleaseStage, combinedChecks, deployApprovalStage, orderActionFirst, pullRequestStage, releaseRequestStage, ticketStage } from "../actionFirst";

describe("orderActionFirst", () => {
  it("puts open work above finished work and keeps the original order inside each stage", () => {
    const rows = [
      { id: "closed-new", status: "closed" },
      { id: "draft-new", status: "draft" },
      { id: "submitted", status: "submitted" },
      { id: "draft-old", status: "draft" },
      { id: "blocked-draft", status: "draft", attention: true },
      { id: "closed-old", status: "closed" },
      { id: "approved", status: "approved" },
    ];
    expect(orderActionFirst(rows, releaseRequestStage).map(row => row.id))
      .toEqual(["submitted", "blocked-draft", "approved", "draft-new", "draft-old", "closed-new", "closed-old"]);
  });
  it("never drops or duplicates items and does not mutate the input", () => {
    const rows = ["used", "pending", "approved", "expired", "rejected"].map(status => ({ status }));
    const copy = [...rows];
    const ordered = orderActionFirst(rows, deployApprovalStage);
    expect(ordered.map(row => row.status)).toEqual(["approved", "pending", "used", "expired", "rejected"]);
    expect(rows).toEqual(copy);
    expect(new Set(ordered)).toEqual(new Set(rows));
  });
  it("treats a closed release as finished even when it was flagged", () => {
    expect(releaseRequestStage({ status: "closed", attention: true })).toBe("done");
  });
});

it("orders the cockpit approval queue with pending and failed items first", () => {
  const statuses = ["applied", "approved", "failed", "expired", "pending", "snoozed", "rejected"];
  expect(orderActionFirst(statuses.map(status => ({ status })), approvalItemStage).map(row => row.status))
    .toEqual(["failed", "pending", "approved", "snoozed", "applied", "expired", "rejected"]);
});

it("orders cockpit releases with failed, blocked and ready ones first and deployed ones last", () => {
  const rows = [
    { id: "deployed", status: "deployed" }, { id: "draft", status: "draft" }, { id: "blocked-draft", status: "draft", blockerCount: 2 },
    { id: "deploying", status: "deploying" }, { id: "ready", status: "ready" }, { id: "rolled-back", status: "rolled_back" }, { id: "failed", status: "failed" },
  ];
  expect(orderActionFirst(rows, cockpitReleaseStage).map(row => row.id))
    .toEqual(["blocked-draft", "ready", "failed", "draft", "deploying", "deployed", "rolled-back"]);
});

describe("ticketStage", () => {
  const incident = (status: string, severity = "medium", owner?: { state: string; userId?: string }) => ({ kind: "incident" as const, status, severity, owner });
  const change = (status: string) => ({ kind: "change" as const, status });
  it("puts my incidents and urgent or unowned open incidents first, then other open work, finished work last", () => {
    const rows = [
      { id: "resolved", ...incident("resolved", "critical", { state: "assigned", userId: "me" }) },
      { id: "change-pending", ...change("pending") },
      { id: "mitigated-mine", ...incident("mitigated", "low", { state: "assigned", userId: "me" }) },
      { id: "open-theirs", ...incident("open", "low", { state: "assigned", userId: "someone" }) },
      { id: "open-high", ...incident("open", "high", { state: "assigned", userId: "someone" }) },
      { id: "change-implemented", ...change("implemented") },
      { id: "open-unassigned", ...incident("open", "low", { state: "unassigned" }) },
      { id: "unknown", ...incident("unknown") },
      { id: "change-approved", ...change("approved") },
    ];
    expect(orderActionFirst(rows, row => ticketStage(row, "me")).map(row => row.id)).toEqual([
      "mitigated-mine", "open-high", "open-unassigned", "change-pending", "open-theirs", "change-approved", "unknown", "resolved", "change-implemented",
    ]);
  });
  it("maps every recorded status", () => {
    expect(["open", "mitigated", "resolved", "wont_fix", "unknown"].map(status => ticketStage(incident(status, "low", { state: "assigned", userId: "me" }), "me")))
      .toEqual(["needs_action", "needs_action", "done", "done", "other"]);
    expect(["pending", "in_progress", "approved", "implemented", "rejected", "cancelled", "unknown"].map(status => ticketStage(change(status))))
      .toEqual(["in_progress", "in_progress", "in_progress", "done", "done", "done", "other"]);
  });
  it("needs a current user to treat an assignment as mine, and leaves mitigated unassigned incidents in progress", () => {
    expect(ticketStage(incident("open", "low", { state: "assigned", userId: "me" }))).toBe("in_progress");
    expect(ticketStage(incident("mitigated", "critical", { state: "unassigned" }), "me")).toBe("in_progress");
    expect(ticketStage(incident("open", "low", { state: "unavailable" }), "me")).toBe("in_progress");
    expect(ticketStage(incident("open", "critical"), "me")).toBe("needs_action");
  });
});

describe("pullRequestStage", () => {
  it("puts review requests to me and my blocked pull requests first, then open ones, finished last", () => {
    const rows = [
      { id: "merged", state: "merged" as const, authorLogin: "me" },
      { id: "theirs", state: "open" as const, authorLogin: "ana" },
      { id: "review-me", state: "open" as const, authorLogin: "ana", requestedReviewers: ["Me"] },
      { id: "mine-waiting", state: "open" as const, authorLogin: "me", requestedReviewers: ["ana"] },
      { id: "mine-failing", state: "open" as const, authorLogin: "ME", checks: "failing" as const },
      { id: "closed", state: "closed" as const, authorLogin: "ana" },
      { id: "draft", state: "open" as const, draft: true, authorLogin: "me" },
      { id: "mine-changes", state: "open" as const, mine: true, reviewDecision: "changes_requested" as const },
    ];
    expect(orderActionFirst(rows, row => pullRequestStage(row, "me")).map(row => row.id))
      .toEqual(["review-me", "mine-failing", "mine-changes", "theirs", "mine-waiting", "draft", "merged", "closed"]);
  });
  it("does not treat someone else's failing checks as mine, and needs a login to match review requests", () => {
    expect(pullRequestStage({ state: "open", authorLogin: "ana", checks: "failing" }, "me")).toBe("in_progress");
    expect(pullRequestStage({ state: "open", authorLogin: "ana", requestedReviewers: ["me"] })).toBe("in_progress");
    expect(pullRequestStage({ state: "open", mine: true, checks: "failing" })).toBe("needs_action");
  });
});

it("combines commit statuses for the pull request stage", () => {
  expect(combinedChecks(null)).toBeNull();
  expect(combinedChecks([])).toBeNull();
  expect(combinedChecks([{ state: "success" }, { state: "pending" }])).toBe("pending");
  expect(combinedChecks([{ state: "success" }, { state: "error" }])).toBe("failing");
  expect(combinedChecks([{ state: "success" }])).toBe("passing");
});
