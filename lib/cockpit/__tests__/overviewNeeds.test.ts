import { describe, expect, it } from "vitest";
import { overviewNeeds, type OverviewNeedsFacts } from "../overviewNeeds";

const none: OverviewNeedsFacts = { agentActions: 0, policyChanges: 0, blockingChecks: 0, checksFailingLatest: 0, firewallWarnings: 0, stabilityElevated: false, frozen: 0 };

describe("overviewNeeds", () => {
  it("says nothing needs you and offers no button when nothing waits", () => {
    expect(overviewNeeds(none)).toEqual({ count: 0, tone: "green", rows: [], primary: null });
  });

  it("puts a failed check first and points the button at it", () => {
    const needs = overviewNeeds({ ...none, agentActions: 2, blockingChecks: 3, checksFailingLatest: 1, frozen: 1 });
    expect(needs.rows.map(r => r.id)).toEqual(["checks", "agentActions", "frozen"]);
    expect(needs.tone).toBe("red");
    expect(needs.count).toBe(2);
    expect(needs.primary).toEqual({ href: "/control/checks", label: "Open failed checks" });
  });

  it("counts passing blocking checks and freezes as information, not as needs", () => {
    const needs = overviewNeeds({ ...none, blockingChecks: 4, frozen: 2 });
    expect(needs.count).toBe(0);
    expect(needs.primary).toBeNull();
    expect(needs.rows.map(r => r.id)).toEqual(["frozen", "checks"]);
  });

  it("gives the button to the first decision even when it is not an agent action", () => {
    expect(overviewNeeds({ ...none, policyChanges: 1 }).primary?.label).toBe("Review policy changes");
    expect(overviewNeeds({ ...none, firewallWarnings: 1, stabilityElevated: true }).primary?.label).toBe("Review firewall warnings");
  });

  it("says what Members says about who can manage the workspace, so the two pages agree", () => {
    expect(overviewNeeds({ ...none, people: { members: 1, managers: 1 } }).count).toBe(0);
    const needs = overviewNeeds({ ...none, people: { members: 4, managers: 1 }, frozen: 1 });
    expect(needs.rows.map(r => r.id)).toEqual(["people", "frozen"]);
    expect(needs.count).toBe(1);
    expect(needs.primary).toEqual({ href: "/control/members#invite-heading", label: "Invite a second admin" });
  });
});
