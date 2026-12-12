import { describe, expect, it } from "vitest";
import { yourRecordView } from "../yourRecord";

describe("your record", () => {
  it("shows nothing for an empty workspace", () => {
    expect(yourRecordView({ deploys: 0, approvals: 0, governedChanges: 0, observedChanges: 0, since: null })).toBeNull();
  });
  it("adds up stored rows and names only what exists", () => {
    const v = yourRecordView({ deploys: 12, approvals: 1, governedChanges: 0, observedChanges: 1200, since: new Date("2026-11-02T08:00:00Z") })!;
    expect(v.headline).toBe("1,213 records");
    expect(v.parts).toEqual(["12 deployments", "1 approval", "1,200 cloud changes matched or flagged"]);
    expect(v.sinceText).toBe("2026-11-02");
  });
});
