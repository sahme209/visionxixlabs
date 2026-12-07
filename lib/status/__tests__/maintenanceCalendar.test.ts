import { describe, expect, it } from "vitest";
import { calendarRows, foldLine, icsText, maintenanceCalendar, type MaintenanceCalendarRow } from "../maintenanceCalendar";

const now = new Date("2026-12-06T12:00:00Z");
const row = (over: Partial<MaintenanceCalendarRow>): MaintenanceCalendarRow => ({
  id: "m1", title: "Database upgrade", body: "Short read-only period.", status: "scheduled", components: ["api"],
  scheduledFor: new Date("2026-12-10T02:00:00Z"), scheduledUntil: new Date("2026-12-10T03:00:00Z"), updatedAt: new Date("2026-12-05T09:00:00Z"), ...over,
});

describe("maintenance calendar", () => {
  it("lists scheduled, live and recent completed windows, never cancelled or old ones", () => {
    const rows = [
      row({ id: "later", scheduledFor: new Date("2026-12-20T02:00:00Z"), scheduledUntil: new Date("2026-12-20T03:00:00Z") }),
      row({ id: "live", status: "in_progress", scheduledFor: new Date("2026-12-06T11:00:00Z"), scheduledUntil: new Date("2026-12-06T13:00:00Z") }),
      row({ id: "done", status: "completed", scheduledFor: new Date("2026-11-20T02:00:00Z"), scheduledUntil: new Date("2026-11-20T03:00:00Z") }),
      row({ id: "old", status: "completed", scheduledFor: new Date("2026-10-01T02:00:00Z"), scheduledUntil: new Date("2026-10-01T03:00:00Z") }),
      row({ id: "gone", status: "cancelled" }),
      row({ id: "live", status: "in_progress" }),
    ];
    expect(calendarRows(rows, now).map((r) => r.id)).toEqual(["done", "live", "later"]);
  });

  it("is valid iCalendar with UTC times, a stable UID and a link back", () => {
    const ics = maintenanceCalendar("https://visionxixlabs.com/", [row({})], now);
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.split("\r\n").filter((l) => l === "BEGIN:VEVENT")).toHaveLength(1);
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain("UID:m1@visionxixlabs.com");
    expect(unfolded).toContain("DTSTART:20261210T020000Z");
    expect(unfolded).toContain("DTEND:20261210T030000Z");
    expect(unfolded).toContain("DTSTAMP:20261205T090000Z");
    expect(unfolded).toContain("URL:https://visionxixlabs.com/status/maintenance/m1");
    expect(unfolded).toContain("SUMMARY:V19 maintenance: Database upgrade");
    expect(ics).not.toMatch(/[^\r]\n/);
  });

  it("escapes text and folds long lines at 75 octets without splitting characters", () => {
    expect(icsText("a, b; c\\d\nnext")).toBe("a\\, b\\; c\\\\d\\nnext");
    const folded = foldLine("DESCRIPTION:" + "é".repeat(80));
    const enc = new TextEncoder();
    for (const part of folded.split("\r\n")) expect(enc.encode(part).length).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, "")).toBe("DESCRIPTION:" + "é".repeat(80));
  });

  it("is an empty calendar, not an error, when there is nothing to show", () => {
    const ics = maintenanceCalendar("https://visionxixlabs.com", [], now);
    expect(ics).not.toContain("BEGIN:VEVENT");
    expect(ics).toContain("X-WR-CALNAME:V19 scheduled maintenance");
  });
});
