import { describe, expect, it } from "vitest";
import { groupUsageRows, usageDayLabel, usageStatus } from "../usageRecordGroups";

const row = (id: string, createdAt: string, status: string, settledCents: number | null) => ({ id, createdAt, provider: "p", model: "m", status, inputTokens: 1, outputTokens: 1, settledCents });
const now = new Date("2026-12-07T12:00:00Z");

describe("groupUsageRows", () => {
  it("groups consecutive rows by UTC day and totals only what is settled", () => {
    const days = groupUsageRows([row("a", "2026-12-07T10:00:00Z", "settled", 7), row("b", "2026-12-07T09:00:00Z", "pending", null), row("c", "2026-12-06T23:59:00Z", "settled", 31), row("d", "2026-12-06T01:00:00Z", "failed", null)], now);
    expect(days.map((d) => [d.day, d.settledCents, d.pending, d.rows.length])).toEqual([["2026-12-07", 7, 1, 2], ["2026-12-06", 31, 0, 2]]);
    expect(days[0].label).toBe("Today · Monday 7 Dec");
    expect(days[1].label).toBe("Yesterday · Sunday 6 Dec");
  });
  it("returns nothing for no rows and keeps an unreadable day as written", () => {
    expect(groupUsageRows([], now)).toEqual([]);
    expect(usageDayLabel("not-a-day", now)).toBe("not-a-day");
    expect(usageDayLabel("2026-11-30", now)).toBe("Monday 30 Nov");
  });
});
describe("usageStatus", () => {
  it("gives each status one word and one tone", () => {
    expect(usageStatus("settled")).toEqual({ label: "Settled", tone: "green" });
    expect(usageStatus("pending").tone).toBe("amber");
    expect(usageStatus("failed").tone).toBe("red");
    expect(usageStatus("pending_settlement").label).toBe("Pending settlement");
  });
});
