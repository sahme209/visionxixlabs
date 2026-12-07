import { describe, expect, it } from "vitest";
import { activityLabel, activityWriteDue, latestActivity, memberActivity, TRACKING_STARTED } from "../memberActivity";

const DAY = 86_400_000;
const now = new Date(TRACKING_STARTED.getTime() + 200 * DAY);
const daysAgo = (n: number) => new Date(now.getTime() - n * DAY);

describe("member activity", () => {
  it("writes at most once per interval", () => {
    expect(activityWriteDue(undefined, 1_000)).toBe(true);
    expect(activityWriteDue(0, 60_000)).toBe(false);
    expect(activityWriteDue(0, 15 * 60_000)).toBe(true);
    expect(activityWriteDue(10_000, 5_000)).toBe(true); // clock went backwards
  });

  it("picks the newest time and ignores missing or bad ones", () => {
    expect(latestActivity(null, undefined, "nope")).toBeNull();
    expect(latestActivity(daysAgo(5), daysAgo(2).toISOString(), null)?.getTime()).toBe(daysAgo(2).getTime());
  });

  it("is active within 90 days and inactive past them", () => {
    expect(memberActivity({ lastActiveAt: daysAgo(0), acceptedAt: daysAgo(150) }, now)).toEqual({ state: "active", days: 0 });
    expect(memberActivity({ lastActiveAt: daysAgo(89), acceptedAt: daysAgo(150) }, now)).toEqual({ state: "active", days: 89 });
    expect(memberActivity({ lastActiveAt: daysAgo(90), acceptedAt: daysAgo(150) }, now)).toEqual({ state: "inactive", days: 90 });
  });

  it("never flags someone too early when nothing was recorded", () => {
    expect(memberActivity({ lastActiveAt: null, acceptedAt: null }, now)).toEqual({ state: "unknown" });
    expect(memberActivity({ lastActiveAt: null, acceptedAt: daysAgo(30) }, now)).toEqual({ state: "unknown" });
    expect(memberActivity({ lastActiveAt: null, acceptedAt: daysAgo(120) }, now)).toEqual({ state: "inactive", days: 120 });
    // Joined long before tracking began: the clock starts when tracking did.
    const early = new Date(TRACKING_STARTED.getTime() + 30 * DAY);
    expect(memberActivity({ lastActiveAt: null, acceptedAt: new Date("2025-01-01T00:00:00Z") }, early)).toEqual({ state: "unknown" });
    expect(memberActivity({ lastActiveAt: null, acceptedAt: new Date("2025-01-01T00:00:00Z") }, now)).toEqual({ state: "inactive", days: 200 });
  });

  it("reads plainly", () => {
    expect(activityLabel({ state: "active", days: 0 })).toBe("active today");
    expect(activityLabel({ state: "active", days: 1 })).toBe("active yesterday");
    expect(activityLabel({ state: "active", days: 12 })).toBe("active 12 days ago");
    expect(activityLabel({ state: "inactive", days: 120 })).toBe("inactive 120+ days");
    expect(activityLabel({ state: "unknown" })).toBe("no activity recorded yet");
  });
});
