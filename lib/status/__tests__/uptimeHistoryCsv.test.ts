import { describe, expect, it } from "vitest";
import { dailyBars, dayElapsedHours, uptimeSummary, type Sample } from "../statusHistory";
import { uptimeHistoryCsv } from "../uptimeHistoryCsv";

const now = new Date("2026-12-05T09:30:00Z"); // 10 hours of today have happened

function hourly(fromIso: string, hours: number, overall: Sample["overall"]): Sample[] {
  const start = new Date(fromIso).getTime();
  return Array.from({ length: hours }, (_, i) => ({ takenAt: new Date(start + i * 3_600_000), overall }));
}

function parse(csv: string): string[][] {
  return csv.trim().split("\n").map((line) => line.slice(1, -1).split('","'));
}

describe("uptime history CSV", () => {
  const samples = [
    ...hourly("2026-12-03T00:00:00Z", 24, "operational"),
    ...hourly("2026-12-04T00:00:00Z", 20, "operational"), // 4 hours not checked
    ...hourly("2026-12-05T00:00:00Z", 9, "operational"),
    ...hourly("2026-12-05T09:00:00Z", 1, "down"),
  ];
  const bars = dailyBars(samples, [{ startedAt: new Date("2026-12-05T09:05:00Z") }], now);
  const rows = parse(uptimeHistoryCsv([{ label: "Overall", bars }], now));

  it("has one row per day, newest first, after the header", () => {
    expect(rows[0]).toEqual(["Date (UTC)", "Scope", "Day status", "Hours elapsed", "Hours checked", "Hours checked and operational", "Hours not checked", "Incidents started"]);
    expect(rows).toHaveLength(1 + 90);
    expect(rows[1][0]).toBe("2026-12-05");
    expect(rows[90][0] < rows[1][0]).toBe(true);
  });

  it("counts only the hours of today that have happened", () => {
    expect(dayElapsedHours("2026-12-05", now)).toBe(10);
    expect(rows[1]).toEqual(["2026-12-05", "Overall", "Outage", "10", "10", "9", "0", "1"]);
  });

  it("keeps unchecked hours apart and never counts them as up", () => {
    expect(rows[2]).toEqual(["2026-12-04", "Overall", "Operational", "24", "20", "20", "4", "0"]);
    expect(rows[4]).toEqual(["2026-12-02", "Overall", "Not checked", "24", "0", "0", "24", "0"]);
  });

  it("adds up to the same uptime the page shows, counted from the day checks began", () => {
    const page = uptimeSummary(bars, now);
    expect(page.since).toBe("2026-12-03");
    const counted = rows.slice(1).filter((r) => r[0] >= page.since!);
    const operational = counted.reduce((n, r) => n + Number(r[5]), 0);
    const elapsed = counted.reduce((n, r) => n + Number(r[3]), 0);
    expect(elapsed).toBe(page.elapsedHours);
    expect(Math.floor((operational / elapsed) * 10000) / 100).toBe(page.operationalPercent);
  });

  it("quotes a label that would run as a spreadsheet formula", () => {
    const csv = uptimeHistoryCsv([{ label: "=HYPERLINK(\"x\")", bars: bars.slice(-1) }], now);
    expect(csv.split("\n")[1]).toContain('"\'=HYPERLINK(""x"")"');
  });
});
