import { describe, expect, it } from "vitest";
import { compare, composeWeeklyReport, headline, weeklyReportDue, type WeeklyReportInput, type WeekNumbers } from "../weeklyReport";

const week = (over: Partial<WeekNumbers> = {}): WeekNumbers => ({
  conversations: 10, resolved: 8, passedToYou: 2, selfResolvedPercent: 80, ratedSolved: 4, ratedNotSolved: 1, solvedRatingPercent: 80,
  firstReplyMedianSeconds: 40, firstReplyP90Seconds: 400, signups: 6, ...over,
});
const input = (over: Partial<WeeklyReportInput> = {}): WeeklyReportInput => ({
  weekEnding: new Date("2026-12-07T14:35:00Z"), thisWeek: week(), lastWeek: week({ conversations: 6, signups: 6, selfResolvedPercent: 70 }),
  waitingOnYou: 0, topTopics: [{ label: "Sign-in", conversations: 4 }],
  knowledgeGaps: [{ topic: "terraform state", questions: 2, examples: ["How do I import terraform state?"], lastAt: "2026-12-06T00:00:00Z" }],
  notSolvedNotes: ["The reset link   expired before I clicked it"],
  ops: { repairs: 3, failedRepairs: 0, unusualActivity: [], incidentFollowUps: 2, customerNotices: 5 }, ...over,
});

describe("weeklyReportDue", () => {
  const monday = new Date("2026-12-07T14:35:00Z");
  it("is due Monday from 14:00 UTC when nothing was sent", () => {
    expect(weeklyReportDue(null, monday)).toBe(true);
    expect(weeklyReportDue(null, new Date("2026-12-07T13:35:00Z"))).toBe(false);
    expect(weeklyReportDue(null, new Date("2026-12-08T14:35:00Z"))).toBe(false);
  });
  it("sends at most once a week", () => {
    expect(weeklyReportDue(new Date("2026-12-07T14:35:00Z"), new Date("2026-12-07T15:35:00Z"))).toBe(false);
    expect(weeklyReportDue(new Date("2026-11-30T14:35:00Z"), monday)).toBe(true);
  });
  it("catches up after a missed Monday", () => {
    expect(weeklyReportDue(new Date("2026-11-30T14:35:00Z"), new Date("2026-12-08T15:00:00Z"))).toBe(true);
    expect(weeklyReportDue(new Date("2026-11-30T14:35:00Z"), new Date("2026-12-06T15:00:00Z"))).toBe(false);
  });
});

describe("composeWeeklyReport", () => {
  it("compares with last week", () => {
    expect(compare(10, 6)).toBe("10 (up 4 from 6)");
    expect(compare(2, 5)).toBe("2 (down 3 from 5)");
    expect(compare(4, 4)).toBe("4 (same as last week)");
    expect(compare(3, 0)).toBe("3 (none last week)");
  });
  it("covers support, ratings, docs gaps and operations", () => {
    const { subject, text } = composeWeeklyReport(input());
    expect(subject).toContain("[V19 weekly]");
    expect(subject).toContain("2026-12-07");
    expect(text).toContain("Conversations: 10 (up 4 from 6)");
    expect(text).toContain("Closed without you: 80% (up from 70%)");
    expect(text).toContain("(4 yes, 1 no)");
    expect(text).toContain("median 40 sec, slowest 10% 7 min");
    expect(text).toContain('"The reset link expired before I clicked it"');
    expect(text).toContain("terraform state (2 questions)");
    expect(text).toContain("Problems the watchdog fixed on its own: 3");
    expect(text).not.toContain("UNUSUAL ACTIVITY");
  });
  it("never promises response times or uptime", () => {
    const { text } = composeWeeklyReport(input({ ops: { repairs: 0, failedRepairs: 0, unusualActivity: ["New sign-ups: none in the last 24 hours"], incidentFollowUps: 0, customerNotices: 0 } }));
    expect(text).toContain("UNUSUAL ACTIVITY");
    expect(text).not.toMatch(/guarantee|SLA|uptime/i);
  });
});

describe("headline", () => {
  it("puts what needs the founder first", () => {
    expect(headline(input({ ops: { ...input().ops, failedRepairs: 1 } }))).toMatch(/repair\(s\) failed/);
    expect(headline(input({ waitingOnYou: 2 }))).toBe("2 conversation(s) are waiting on you.");
    expect(headline(input({ thisWeek: week({ ratedSolved: 1, ratedNotSolved: 3 }) }))).toMatch(/didn't help/);
    expect(headline(input({ thisWeek: week({ conversations: 0 }) }))).toMatch(/No support conversations/);
    expect(headline(input())).toBe("V19 Support handled 10 conversation(s); 2 came to you.");
  });
});

describe("weekly report customers line", () => {
  it("shows paying customers at risk once snapshots exist", () => {
    expect(composeWeeklyReport(input({ customers: { payingAtRisk: 2, newlyAtRisk: 1 } })).text).toContain("Paying customers at risk: 2 (1 slipped this week)");
    expect(composeWeeklyReport(input()).text).not.toContain("Paying customers at risk");
  });
});
