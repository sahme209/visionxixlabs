import { describe, expect, it } from "vitest";
import {
  RECORD_RESUBSCRIBED_ACTION, RECORD_UNSUBSCRIBED_ACTION, composeWeeklyRecord, hasSomethingToSay, isRecordDay, unsubscribedUsers, weekKey, type WeekFacts,
} from "../weeklyChangeRecord";
import { issueRecordUnsubscribeToken, verifyRecordUnsubscribeToken, issueStatusToken } from "@/lib/supportAgent/tokens";

const facts = (over: Partial<WeekFacts> = {}): WeekFacts => ({
  organizationId: "o1", deploys: { total: 12, succeeded: 11, failed: 1 }, governed: { total: 4, refused: 1, halted: 0 },
  observed: { total: 40, unexplained: 3 }, waitingForReview: 5, watches: { watched: 2, quiet: 1 }, ...over,
});
const links = { origin: "https://visionxixlabs.com", unsubscribeUrl: "https://visionxixlabs.com/change-record/stop?t=x" };

describe("weekly change record", () => {
  it("leads with the changes nobody approved and states every count", () => {
    const m = composeWeeklyRecord(facts(), links)!;
    expect(m.subject).toBe("3 production changes nobody approved in the last 7 days");
    expect(m.body).toContain("Through V19: 12 deployments (11 succeeded, 1 failed), 4 governed changes (1 refused at a gate, 0 halted by a health check).");
    expect(m.body).toContain("40 changes; 3 are explained by no deployment or approved change");
    expect(m.body).toContain("Waiting for someone to review: 5 unexplained changes.");
    expect(m.body).toContain("1 of 2 watched accounts sent nothing in the last 7 days");
    expect(m.body).toContain("https://visionxixlabs.com/control/changes");
    expect(m.body).toContain("Stop these weekly emails: https://visionxixlabs.com/change-record/stop?t=x");
  });

  it("says a clean week plainly, without praise or invented urgency", () => {
    const m = composeWeeklyRecord(facts({ observed: { total: 9, unexplained: 0 }, waitingForReview: 0, watches: { watched: 1, quiet: 0 } }), links)!;
    expect(m.subject).toBe("Your change record: every production change seen traced to an approval");
    expect(m.body).not.toMatch(/great|well done|congrat|urgent|act now|hurry/i);
    expect(m.body).not.toContain("Waiting for someone");
  });

  it("without a watch, offers the free look back instead of pretending to know", () => {
    const m = composeWeeklyRecord(facts({ observed: { total: 0, unexplained: 0 }, waitingForReview: 0, watches: { watched: 0, quiet: 0 } }), links)!;
    expect(m.subject).toBe("Your change record: 12 deployments, production not watched yet");
    expect(m.body).toContain("https://visionxixlabs.com/check");
    expect(m.body).not.toContain("Seen in your cloud audit logs");
  });

  it("sends nothing for a workspace with nothing to say", () => {
    const empty = facts({ deploys: { total: 0, succeeded: 0, failed: 0 }, governed: { total: 0, refused: 0, halted: 0 }, observed: { total: 0, unexplained: 0 }, waitingForReview: 0, watches: { watched: 0, quiet: 0 } });
    expect(hasSomethingToSay(empty)).toBe(false);
    expect(composeWeeklyRecord(empty, links)).toBeNull();
  });

  it("goes out on Mondays, once per week key", () => {
    expect(isRecordDay(new Date("2026-12-07T14:00:00Z"))).toBe(true);
    expect(isRecordDay(new Date("2026-12-08T14:00:00Z"))).toBe(false);
    expect(weekKey(new Date("2026-12-07T00:30:00Z"))).toBe("2026-12-07");
    expect(weekKey(new Date("2026-12-13T23:00:00Z"))).toBe("2026-12-07");
  });

  it("the latest choice wins for stop and turn back on", () => {
    const at = (h: number) => new Date(Date.UTC(2026, 11, 7, h));
    const s = unsubscribedUsers([
      { userId: "a", action: RECORD_UNSUBSCRIBED_ACTION, at: at(1) },
      { userId: "b", action: RECORD_UNSUBSCRIBED_ACTION, at: at(1) }, { userId: "b", action: RECORD_RESUBSCRIBED_ACTION, at: at(2) },
    ]);
    expect([...s]).toEqual(["a"]);
  });

  it("the stop link names one user and can't be swapped for another token kind", () => {
    const secret = "a-secret-of-enough-length";
    const t = issueRecordUnsubscribeToken(secret, "user_1");
    expect(verifyRecordUnsubscribeToken(secret, t)).toBe("user_1");
    expect(verifyRecordUnsubscribeToken("another-secret-long-enough", t)).toBeNull();
    expect(verifyRecordUnsubscribeToken(secret, issueStatusToken(secret, "unsubscribe", "x@example.com"))).toBeNull();
  });
});
