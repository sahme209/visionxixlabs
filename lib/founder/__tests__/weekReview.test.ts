import { describe, expect, it } from "vitest";
import { weekReview, type WeekCounts } from "../weekReview";

const now = new Date("2026-12-03T12:00:00Z");
const zero: WeekCounts = { newWorkspaces: 0, activeWorkspaces: 0, firstTimePayers: 0, netCents: 0, refundedCents: 0, deployments: 0, failedDeployments: 0, aiCalls: 0, supportConversations: 0, passedToYou: 0, incidentsOpened: 0, automaticActions: 0, accountsReached: 0 };

describe("weekReview", () => {
  const w = weekReview(
    { ...zero, newWorkspaces: 4, firstTimePayers: 1, netCents: 15_000, refundedCents: 2_000, deployments: 10, failedDeployments: 4, passedToYou: 2, supportConversations: 9, incidentsOpened: 1 },
    { ...zero, newWorkspaces: 2, netCents: 20_000, refundedCents: 1_000, deployments: 10, failedDeployments: 4, supportConversations: 3 },
    now,
  );
  const row = (k: string) => w.rows.find((r) => r.key === k)!;

  it("compares each number with the week before and colours it by what is good", () => {
    expect(row("newWorkspaces")).toMatchObject({ thisWeek: 4, lastWeek: 2, changePct: 100, tone: "good" });
    expect(row("netCents")).toMatchObject({ changePct: -25, tone: "bad", money: true });
    expect(row("refundedCents")).toMatchObject({ tone: "bad" });
    expect(row("failedDeployments")).toMatchObject({ changePct: 0, tone: "neutral" });
    expect(row("supportConversations")).toMatchObject({ changePct: 200, tone: "neutral" });
    expect(row("passedToYou")).toMatchObject({ changePct: null, tone: "bad" });
    expect(w.from).toBe("2026-11-26T12:00:00.000Z");
  });

  it("writes short highlights from what changed", () => {
    expect(w.highlights).toEqual([
      "1 workspace paid for the first time.",
      "Net money in was $150, down from $200.",
      "4 new workspaces signed up.",
      "V19 Support passed 2 conversations to you.",
      "40% of customer deployments failed.",
      "1 customer incident was opened.",
    ]);
  });

  it("calls out a jump in failed deployments even when most still succeed", () => {
    const h = weekReview({ ...zero, deployments: 140, failedDeployments: 6 }, { ...zero, deployments: 120, failedDeployments: 2 }, now).highlights;
    expect(h).toContain("Failed customer deployments rose to 6 from 2.");
    expect(weekReview({ ...zero, deployments: 140, failedDeployments: 3 }, { ...zero, deployments: 120, failedDeployments: 2 }, now).highlights.join(" ")).not.toContain("rose to");
  });

  it("says so when the week was quiet", () => {
    expect(weekReview(zero, zero, now).highlights).toEqual(["A quiet week: no new paying workspaces, sign-ups, escalations or incidents."]);
  });
});

describe("accounts reached", () => {
  it("says how many accounts the founder reached out to", () => {
    const w = weekReview({ ...zero, accountsReached: 3 }, { ...zero, accountsReached: 1 }, new Date("2026-12-06T12:00:00Z"));
    expect(w.highlights).toContain("You reached out to 3 accounts.");
    expect(w.rows.find((r) => r.key === "accountsReached")).toMatchObject({ tone: "good", group: "Customers", changePct: 200 });
  });
});

describe("weekReview notes line", () => {
  it("says how many recent notes were followed by the account coming back or paying", () => {
    expect(weekReview(zero, zero, now, { notes: 5, worked: 2 }).highlights).toEqual(["2 of the 5 accounts you reached in the last 30 days came back, paid or stopped cancelling since your note."]);
    expect(weekReview(zero, zero, now, { notes: 4, worked: 0 }).highlights).toEqual(["None of the 4 accounts you reached in the last 30 days has come back, paid or stopped cancelling yet."]);
    expect(weekReview(zero, zero, now, { notes: 1, worked: 0 }).highlights).toEqual(["The account you reached in the last 30 days has not come back, paid or stopped cancelling yet."]);
    expect(weekReview(zero, zero, now, { notes: 1, worked: 1 }).highlights).toEqual(["The account you reached in the last 30 days came back, paid or stopped cancelling since your note."]);
  });

  it("says nothing when there were no notes or they could not be read", () => {
    const quiet = ["A quiet week: no new paying workspaces, sign-ups, escalations or incidents."];
    expect(weekReview(zero, zero, now, { notes: 0, worked: 0 }).highlights).toEqual(quiet);
    expect(weekReview(zero, zero, now, null).highlights).toEqual(quiet);
    expect(weekReview(zero, zero, now).highlights).toEqual(quiet);
  });
});
