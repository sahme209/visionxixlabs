import { describe, expect, it } from "vitest";
import { buildCalendarFeed } from "../calendarFeed";
import type { CalendarSlot } from "../calendarKernel";

const NOW = new Date("2026-12-09T10:00:00Z");
const slot: CalendarSlot = { id: "s1", environmentId: "env_prod", title: "card-portal v3.2, hotfix", repositoryFullName: "acme/card-portal", ref: "main", note: null, startsAt: "2026-12-09T13:00:00Z", endsAt: "2026-12-09T14:00:00Z", bookedBy: "Dana Park", status: "booked", createdAt: "2026-12-08T09:00:00Z" };
const base = { siteUrl: "https://visionxixlabs.com", workspaceName: "Acme", environments: [{ id: "env_prod", name: "Production", changeWindowRuleJson: null }], freezes: [{ environmentId: "env_prod", from: "2026-12-10T12:00:00.000Z", to: "2026-12-11T00:00:00.000Z", reason: "Quarter end" }], now: NOW };

describe("deploy calendar feed", () => {
  it("lists slots and freezes as events with escaped text and CRLF lines", () => {
    const ics = buildCalendarFeed({ ...base, detail: "full", slots: [slot] });
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("UID:slot-s1@visionxixlabs.com");
    expect(ics).toContain("DTSTART:20261209T130000Z");
    expect(ics).toContain("SUMMARY:Deploy: card-portal v3.2\\, hotfix → Production");
    expect(ics).toContain("SUMMARY:Freeze · Production: Quarter end");
    expect(ics).toContain("X-WR-CALNAME:V19 deploys · Acme");
    expect(ics.trimEnd().endsWith("END:VCALENDAR")).toBe(true);
  });
  it("hides titles, repositories and names with busy detail", () => {
    const ics = buildCalendarFeed({ ...base, detail: "busy", slots: [slot] });
    expect(ics).toContain("SUMMARY:Deploy booked · Production");
    expect(ics).toContain("SUMMARY:Freeze · Production\r\n");
    expect(ics).not.toContain("Dana");
    expect(ics).not.toContain("card-portal");
    expect(ics).not.toContain("Quarter end");
  });
  it("marks a cancelled slot cancelled so subscribed calendars drop it", () => {
    const ics = buildCalendarFeed({ ...base, detail: "full", slots: [{ ...slot, status: "cancelled", cancelledAt: "2026-12-09T09:00:00Z", cancelledBy: "Sam Lee" }] });
    expect(ics).toContain("STATUS:CANCELLED");
    expect(ics).toContain("DTSTAMP:20261209T090000Z");
  });
  it("leaves out slots on environments that no longer exist", () => {
    expect(buildCalendarFeed({ ...base, detail: "full", slots: [{ ...slot, environmentId: "gone" }] })).not.toContain("slot-s1");
  });
});
