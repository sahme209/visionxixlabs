import { describe, expect, it } from "vitest";
import { reviewCountsByHref, reviewQueueItems } from "../reviewQueueItems";

describe("the bell lists what every V19 service is waiting on", () => {
  it("adds settings changes, access requests, change tickets and batch flow changes beside deploys", () => {
    const items = reviewQueueItems({ deployApprovals: 2, settingsChanges: 1, accessRequests: 3, changeTickets: 1, batchChanges: 2 });
    expect(items.map((i) => i.label)).toEqual([
      "2 deploy approvals waiting", "1 secret or flag change to approve", "3 access requests to decide", "1 change ticket to approve", "2 batch flow changes to approve",
    ]);
    expect(items.find((i) => i.key === "batchChanges")!.href).toBe("/control/airflow?tab=v19");
    expect(reviewCountsByHref(items)["/control/governance"]).toBe(3);
  });
  it("leaves out a queue that could not be read rather than showing 0", () => {
    expect(reviewQueueItems({ deployApprovals: 1, batchChanges: undefined }).map((i) => i.key)).toEqual(["deployApprovals"]);
  });
});
