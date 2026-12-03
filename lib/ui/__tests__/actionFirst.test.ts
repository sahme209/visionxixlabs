import { describe, expect, it } from "vitest";
import { approvalItemStage, cockpitReleaseStage, deployApprovalStage, orderActionFirst, releaseRequestStage } from "../actionFirst";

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
