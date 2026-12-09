import { describe, expect, it } from "vitest";
import { privilegedAccessHealth, type PahFacts } from "../privilegedAccessHealth";

const now = new Date("2026-12-09T12:00:00Z");
const h = (n: number) => new Date(now.getTime() - n * 3_600_000);
const base = (o: Partial<PahFacts> = {}): PahFacts => ({
  breakGlassUnreviewed: [], pendingRequests: [], openReviews: [], lastCompletedReviewAt: h(24 * 60),
  schedule: { enabled: true, cadence: "quarterly", nextRunAt: new Date("2027-01-01T14:00:00Z"), lastStatus: "opened" },
  policyEnabled: true, standing: 2, members: 10, ...o,
});

describe("privilegedAccessHealth", () => {
  it("is quiet when break-glass is reviewed, requests answered and reviews on time", () => {
    const s = privilegedAccessHealth(base(), now);
    expect(s).toMatchObject({ tone: "ok", needs: [] });
    expect(s.sub).toContain("Reviews open quarterly.");
  });

  it("calls unreviewed break-glass amber while fresh and red a day after it ended", () => {
    expect(privilegedAccessHealth(base({ breakGlassUnreviewed: [{ startedAt: h(2), endedAt: h(1) }] }), now).needs[0]).toMatchObject({ kind: "break_glass_unreviewed", tone: "wait", href: "/control/access?tab=decide" });
    expect(privilegedAccessHealth(base({ breakGlassUnreviewed: [{ startedAt: h(2), endedAt: null }] }), now).needs[0].tone).toBe("wait");
    const n = privilegedAccessHealth(base({ breakGlassUnreviewed: [{ startedAt: h(30), endedAt: h(29) }, { startedAt: h(2), endedAt: null }] }), now).needs[0];
    expect(n).toMatchObject({ tone: "bad", title: "2 break-glass uses not reviewed yet" });
    expect(n.detail).toContain("29 hours ago");
  });

  it("names an overdue review with its undecided people", () => {
    const n = privilegedAccessHealth(base({ openReviews: [{ name: "Q4 review", dueAt: h(72), undecided: 3 }] }), now).needs[0];
    expect(n).toMatchObject({ kind: "review_overdue", tone: "bad", title: '"Q4 review" is 3 days past its due date', href: "/control/access?tab=reviews" });
    expect(n.detail).toContain("3 people still have no decision");
    expect(privilegedAccessHealth(base({ openReviews: [{ name: "x", dueAt: h(-24), undecided: 3 }] }), now).tone).toBe("ok");
  });

  it("flags a schedule that failed or is late to open, never one that is off", () => {
    expect(privilegedAccessHealth(base({ schedule: { enabled: true, cadence: "monthly", nextRunAt: h(-100), lastStatus: "failed" } }), now).needs[0]).toMatchObject({ kind: "schedule_failed", tone: "bad" });
    expect(privilegedAccessHealth(base({ schedule: { enabled: true, cadence: "monthly", nextRunAt: h(5), lastStatus: "opened" } }), now).needs[0].title).toContain("late to open");
    expect(privilegedAccessHealth(base({ schedule: { enabled: true, cadence: "monthly", nextRunAt: h(1), lastStatus: "opened" } }), now).tone).toBe("ok");
    expect(privilegedAccessHealth(base({ schedule: { enabled: false, cadence: "monthly", nextRunAt: h(100), lastStatus: "failed" } }), now).needs.map((n) => n.kind)).not.toContain("schedule_failed");
  });

  it("names requests waiting 4 hours or more", () => {
    expect(privilegedAccessHealth(base({ pendingRequests: [h(1)] }), now).tone).toBe("ok");
    const n = privilegedAccessHealth(base({ pendingRequests: [h(1), h(6), h(5)] }), now).needs[0];
    expect(n).toMatchObject({ kind: "requests_waiting", tone: "wait", title: "2 access requests waiting for a decision" });
    expect(n.detail).toContain("6 hours ago");
  });

  it("asks for a review only with no recent one, no schedule and enough members", () => {
    const off = { schedule: null, lastCompletedReviewAt: null };
    expect(privilegedAccessHealth(base(off), now).needs[0]).toMatchObject({ kind: "no_recent_review", title: "No access review has been completed" });
    expect(privilegedAccessHealth(base({ ...off, lastCompletedReviewAt: h(24 * 400) }), now).needs[0].title).toContain("since 2025-");
    expect(privilegedAccessHealth(base({ ...off, members: 2 }), now).tone).toBe("ok");
    expect(privilegedAccessHealth(base({ ...off, openReviews: [{ name: "x", dueAt: null, undecided: 1 }] }), now).tone).toBe("ok");
  });

  it("names many standing admins only while time-limited access is off and not everyone is admin", () => {
    expect(privilegedAccessHealth(base({ policyEnabled: false, standing: 5 }), now).needs[0]).toMatchObject({ kind: "standing_admins", href: "/control/access?tab=policy" });
    expect(privilegedAccessHealth(base({ policyEnabled: true, standing: 5 }), now).tone).toBe("ok");
    expect(privilegedAccessHealth(base({ policyEnabled: false, standing: 3 }), now).tone).toBe("ok");
    expect(privilegedAccessHealth(base({ policyEnabled: false, standing: 5, members: 5 }), now).tone).toBe("ok");
  });

  it("puts red lines first", () => {
    const s = privilegedAccessHealth(base({ pendingRequests: [h(5)], openReviews: [{ name: "Q", dueAt: h(2), undecided: 0 }] }), now);
    expect(s.needs.map((n) => n.kind)).toEqual(["review_overdue", "requests_waiting"]);
    expect(s.headline).toBe("2 access control problems to look at");
  });
});
