import { describe, expect, it } from "vitest";
import { reviewCountsByHref, reviewQueueItems, SECURITY_ALERTS_HREF } from "../reviewQueueItems";

describe("the bell lists what every V19 service is waiting on", () => {
  it("adds settings changes, access requests, change tickets and batch flow changes beside deploys", () => {
    const items = reviewQueueItems({ deployApprovals: 2, settingsChanges: 1, accessRequests: 3, changeTickets: 1, batchChanges: 2 });
    expect(items.map((i) => i.label)).toEqual([
      "2 deploy approvals waiting", "1 secret or flag change to approve", "3 access requests to decide", "1 change ticket to approve", "2 batch flow changes to approve",
    ]);
    expect(items.find((i) => i.key === "batchChanges")!.href).toBe("/control/batch");
    expect(reviewCountsByHref(items)["/control/governance"]).toBe(3);
  });
  it("lists release runs paused for a person right after deploy approvals", () => {
    const items = reviewQueueItems({ deployApprovals: 1, releasePauses: 2, settingsChanges: 1 });
    expect(items.map((i) => i.key)).toEqual(["deployApprovals", "releasePauses", "settingsChanges"]);
    expect(items[1]!.label).toBe("2 releases paused for a person");
    expect(items[1]!.href).toBe("/control/processes?tab=releases");
  });
  it("leaves out a queue that could not be read rather than showing 0", () => {
    expect(reviewQueueItems({ deployApprovals: 1, batchChanges: undefined }).map((i) => i.key)).toEqual(["deployApprovals"]);
  });
});

describe("unchecked security alerts in the bell", () => {
  it("lists them right after production changes nobody approved, with how many are high", () => {
    const items = reviewQueueItems({ unexplainedChanges: 1, securityAlerts: 3, securityAlertsHigh: 2, deployApprovals: 1 });
    expect(items.map((i) => i.key)).toEqual(["unexplainedChanges", "securityAlerts", "deployApprovals"]);
    const row = items.find((i) => i.key === "securityAlerts")!;
    expect(row.label).toBe("3 security alerts to check, 2 high");
    expect(row.href).toBe(SECURITY_ALERTS_HREF);
  });
  it("says one alert in the singular and leaves out the high part when none are high", () => {
    expect(reviewQueueItems({ securityAlerts: 1, securityAlertsHigh: 0 })[0].label).toBe("1 security alert to check");
  });
  it("shows nothing when the count is unknown or zero, and never lists the high count as its own row", () => {
    expect(reviewQueueItems({ securityAlerts: undefined, securityAlertsHigh: 2 })).toEqual([]);
    expect(reviewQueueItems({ securityAlerts: 0, securityAlertsHigh: 0 })).toEqual([]);
  });
});


describe("bell names merges and bypasses apart from deploys", () => {
  it("never calls a merge or bypass a deploy", () => {
    const rows = reviewQueueItems({ deployApprovals: 1, mergeApprovals: 2, bypassApprovals: 1 });
    expect(rows.map((r) => r.label)).toEqual(["1 deploy approval waiting", "1 emergency bypass waiting", "2 merge approvals waiting"]);
  });
});
