import { describe, expect, it } from "vitest";
import { canDeployUnder, emergencySummary, groupTickets, needsYouText, nextStep, spanText, ticketLane, ticketTrack, timeCue, trackSummary, type TicketRow } from "../ticketPresentation";

const NOW = Date.parse("2026-12-07T12:00:00Z");
const iso = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();

function row(p: Partial<TicketRow> & { phase?: string }): TicketRow {
  const { phase = "awaiting_approval", ...rest } = p;
  return {
    id: rest.key ?? "t", key: "V19-1", title: "Ship", summary: null, state: "awaiting_approval", risk: "low", riskReasons: [],
    environmentId: "env", environmentName: "Production", environmentSlug: "prod", windowStart: iso(60), windowEnd: iso(120),
    repositoryFullName: null, commitSha: null, rollbackPlan: null, testPlan: null, requiredApprovals: 1,
    requestedBy: { id: "alice", name: "Alice" }, approvals: [], decidedBy: null, decisionNote: null, createdAt: iso(-60),
    progress: { phase }, canDecide: false, canCancel: false, ...rest,
  };
}

describe("lanes", () => {
  it("puts decisions first, then live work, then booked work, then the rest", () => {
    expect(ticketLane(row({ canDecide: true }))).toBe("needs_you");
    for (const phase of ["window_open", "deploying", "in_review"]) expect(ticketLane(row({ phase }))).toBe("now");
    for (const phase of ["awaiting_approval", "scheduled"]) expect(ticketLane(row({ phase }))).toBe("next");
    for (const phase of ["closed", "rejected", "cancelled"]) expect(ticketLane(row({ phase }))).toBe("done");
  });

  it("orders lanes and sorts soonest first, finished newest first, and leaves out empty lanes", () => {
    const lanes = groupTickets([
      row({ key: "V19-1", phase: "scheduled", windowStart: iso(300) }),
      row({ key: "V19-2", phase: "scheduled", windowStart: iso(30) }),
      row({ key: "V19-3", phase: "closed", progress: { phase: "closed", closure: { outcome: "successful", closedAt: iso(-600), deploymentId: null, incidentIds: [], summary: "" } } }),
      row({ key: "V19-4", phase: "closed", progress: { phase: "closed", closure: { outcome: "failed", closedAt: iso(-60), deploymentId: null, incidentIds: [], summary: "" } } }),
      row({ key: "V19-5", canDecide: true }),
    ]);
    expect(lanes.map((l) => l.lane)).toEqual(["needs_you", "next", "done"]);
    expect(lanes[1].tickets.map((t) => t.key)).toEqual(["V19-2", "V19-1"]);
    expect(lanes[2].tickets.map((t) => t.key)).toEqual(["V19-4", "V19-3"]);
  });
});

describe("track", () => {
  const states = (t: TicketRow) => ticketTrack(t).map((s) => s.state);
  it("marks where a ticket is and where it stopped", () => {
    expect(states(row({}))).toEqual(["done", "current", "todo", "todo", "todo"]);
    expect(states(row({ phase: "window_open" }))).toEqual(["done", "done", "done", "current", "todo"]);
    expect(states(row({ phase: "rejected" }))).toEqual(["done", "stopped", "todo", "todo", "todo"]);
    const closed = (outcome: string, approvals = 1) => row({ approvals: Array.from({ length: approvals }, (_, i) => ({ userId: `u${i}`, name: "B", at: iso(0) })), progress: { phase: "closed", closure: { outcome, closedAt: iso(0), deploymentId: null, incidentIds: [], summary: "" } } });
    expect(states(closed("successful"))).toEqual(["done", "done", "done", "done", "done"]);
    expect(states(closed("successful_with_issues"))).toEqual(["done", "done", "done", "done", "warn"]);
    expect(states(closed("failed"))).toEqual(["done", "done", "done", "stopped", "todo"]);
    expect(states(closed("not_implemented", 0))).toEqual(["done", "stopped", "todo", "todo", "todo"]);
    expect(states(closed("not_implemented", 1))).toEqual(["done", "done", "done", "stopped", "todo"]);
  });
  it("reads as words", () => {
    expect(trackSummary(ticketTrack(row({ phase: "scheduled" })))).toBe("Raised, Approved done; now Window open");
    expect(trackSummary(ticketTrack(row({ phase: "rejected" })))).toBe("Raised done; stopped at Approved");
  });
});

describe("time cues", () => {
  it("rounds spans", () => {
    expect(spanText(20_000)).toBe("under a minute");
    expect(spanText(38 * 60_000)).toBe("38 min");
    expect(spanText(5 * 3_600_000)).toBe("5 h");
    expect(spanText(3 * 86_400_000)).toBe("3 d");
  });
  it("says the one time that matters", () => {
    expect(timeCue(row({ phase: "scheduled" }), NOW)).toBe("Window opens in 1 h");
    expect(timeCue(row({ windowStart: iso(-10), windowEnd: iso(40) }), NOW)).toBe("Window open, 40 min left");
    expect(timeCue(row({ phase: "window_open", windowStart: iso(-10), windowEnd: iso(25) }), NOW)).toBe("25 min left to deploy");
    expect(timeCue(row({ progress: { phase: "in_review", reviewEndsAt: iso(300) } }), NOW)).toBe("Closes itself in 5 h");
    expect(timeCue(row({ progress: { phase: "closed", closure: { outcome: "successful", closedAt: iso(-120), deploymentId: null, incidentIds: [], summary: "" } } }), NOW)).toBe("Closed 2 h ago");
  });
});

describe("next step", () => {
  const approved = [{ userId: "bob", name: "Bob", at: iso(0) }];
  it("tells the requester to deploy when the window is open, never an approver", () => {
    const open = row({ phase: "window_open", approvals: approved });
    expect(nextStep(open, "alice")).toMatch(/^Deploy under V19-1 before /);
    expect(nextStep(open, "bob")).toBe("You approved it, so someone else deploys under it.");
    expect(canDeployUnder(open, "alice")).toBe(true);
    expect(canDeployUnder(open, "bob")).toBe(false);
    expect(canDeployUnder(row({ phase: "scheduled" }), "alice")).toBe(false);
  });
  it("counts the approvals still needed and stays quiet when the buttons say it", () => {
    expect(nextStep(row({ requiredApprovals: 2 }), "alice")).toBe("Waiting for 2 approvals from this environment's approvers.");
    expect(nextStep(row({ requiredApprovals: 2, approvals: approved }), "bob")).toBe("You approved it. It needs 1 more approver.");
    expect(nextStep(row({ canDecide: true }), "carol")).toBeNull();
    expect(nextStep(row({}), "carol")).toBeNull();
  });
});

describe("round 3: standard and emergency changes", () => {
  it("puts an emergency waiting on you before other decisions, and an owed review in needs you", async () => {
    const { groupTickets, ticketLane } = await import("../ticketPresentation");
    const base = { canDecide: true, progress: { phase: "awaiting_approval" } };
    expect(ticketLane({ canDecide: false, canReview: true, progress: { phase: "closed" } })).toBe("needs_you");
    const rows = [
      { ...row({}), key: "V19-1", windowStart: "2026-12-08T09:00:00Z", ...base },
      { ...row({}), key: "V19-2", windowStart: "2026-12-08T12:00:00Z", changeType: "emergency", ...base },
    ];
    expect(groupTickets(rows as never)[0].tickets.map((t: { key: string }) => t.key)).toEqual(["V19-2", "V19-1"]);
  });

  it("labels the approval step of a standard change Pre-approved", async () => {
    const { ticketTrack } = await import("../ticketPresentation");
    expect(ticketTrack({ progress: { phase: "scheduled" }, approvals: [], requiredApprovals: 1, changeType: "standard" })[1]).toEqual({ id: "approved", label: "Pre-approved", state: "done" });
    expect(ticketTrack({ progress: { phase: "scheduled" }, approvals: [], requiredApprovals: 1 })[1].label).toBe("Approved");
  });

  it("names the type, the review time and what a preview means", async () => {
    const { typeBadge, reviewCue, previewHeadline, nextStep } = await import("../ticketPresentation");
    expect(typeBadge({ changeType: "emergency" })).toEqual({ text: "Emergency", tone: "red" });
    expect(typeBadge({ changeType: "standard" })).toEqual({ text: "Standard", tone: "blue" });
    expect(typeBadge({ changeType: "normal" })).toBeNull();
    const now = Date.parse("2026-12-08T10:00:00Z");
    expect(reviewCue({ reviewDueAt: "2026-12-10T10:00:00Z" }, now)).toEqual({ text: "Review due in 2 d", overdue: false });
    expect(reviewCue({ reviewDueAt: "2026-12-08T05:00:00Z" }, now)).toEqual({ text: "Review overdue by 5 h", overdue: true });
    expect(reviewCue({ reviewDueAt: null }, now)).toBeNull();
    const conflicts = { freeze: null, outsideWindows: false, overlapping: [] };
    expect(previewHeadline({ risk: "low", riskReasons: [], requiredApprovals: 1, conflicts, preApproved: true })).toMatch(/^Pre-approved/);
    expect(previewHeadline({ risk: "low", riskReasons: [], requiredApprovals: 2, conflicts, standardMisfit: ["x"] })).toBe("It doesn't fit the standard change, so it goes for normal approval (2 approvers).");
    expect(previewHeadline({ risk: "high", riskReasons: [], requiredApprovals: 1, conflicts, changeType: "emergency" })).toMatch(/^Emergency/);
    expect(previewHeadline({ risk: "high", riskReasons: [], requiredApprovals: 2, conflicts })).toBe("Needs 2 approvers.");
    const mine = { ...row({}), canDecide: false, canReview: false, changeType: "emergency", reviewDueAt: "2026-12-10T10:00:00Z", progress: { phase: "closed" } };
    expect(nextStep(mine as never, mine.requestedBy.id)).toMatch(/^Someone other than you reviews this emergency by/);
    expect(nextStep({ ...mine, canReview: true } as never, "other")).toBeNull();
  });
});

describe("emergency summary and needs-you count (round 4)", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  const day = 86_400_000;
  const em = (daysAgo: number, reviewDueAt: string | null = null) => ({ changeType: "emergency", windowStart: new Date(now - daysAgo * day).toISOString(), reviewDueAt });

  it("says nothing when there were no emergencies in the last 30 days", () => {
    expect(emergencySummary([], now)).toBeNull();
    expect(emergencySummary([{ changeType: "normal", windowStart: new Date(now).toISOString(), reviewDueAt: null }, em(31)], now)).toBeNull();
  });

  it("counts emergencies and overdue reviews in one line", () => {
    expect(emergencySummary([em(2)], now)).toEqual({ text: "1 emergency change in the last 30 days", overdue: 0 });
    expect(emergencySummary([em(5, new Date(now - day).toISOString()), em(1, new Date(now + day).toISOString()), em(10)], now))
      .toEqual({ text: "3 emergency changes in the last 30 days · 1 review overdue", overdue: 1 });
  });

  it("counts decisions and reviews as needing you", () => {
    expect(needsYouText(0)).toBeNull();
    expect(needsYouText(1)).toBe("1 needs you");
    expect(needsYouText(3)).toBe("3 need you");
  });
});
