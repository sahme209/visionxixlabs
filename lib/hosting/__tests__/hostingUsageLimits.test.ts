import { describe, expect, it } from "vitest";
import { GB, meterSentence, monthEnd, monthMeters, monthStart, paceToMonthEnd, stepReached, stepsToldIn, usageLimitSummary } from "../hostingUsageLimits";
import { applyAlertInput, DEFAULT_SETTINGS, ruleEnabled, storedSettingsOf } from "../hostingAlerts";

// 11 days into a 31-day month: 10 days have passed.
const now = Date.parse("2026-12-11T00:00:00Z");

describe("month bounds and pace", () => {
  it("uses the UTC calendar month", () => {
    expect(new Date(monthStart(now)).toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(new Date(monthEnd(now)).toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("projects the rest of the month like the part so far, but not in the first two days", () => {
    expect(paceToMonthEnd(1000, now)).toBeCloseTo(3100);
    expect(paceToMonthEnd(1000, Date.parse("2026-12-02T12:00:00Z"))).toBeNull();
  });
});

describe("steps", () => {
  it("names the highest step reached", () => {
    expect(stepReached(49, 100)).toBeNull();
    expect(stepReached(50, 100)).toBe(50);
    expect(stepReached(80, 100)).toBe(75);
    expect(stepReached(140, 100)).toBe(100);
  });

  it("says each step once a month and a jump only once", () => {
    const limits = { monthlyRequests: 10_000_000, monthlyGb: null };
    const first = usageLimitSummary({ requests: 7_600_000, bytesOut: 0 }, limits, new Set(), now)!;
    expect(first.steps).toEqual(["requests:75"]);
    expect(first.summary).toContain("Requests this month reached 75% of the limit: 7.6M of 10M. At this pace about 24M by the end of December.");
    expect(first.summary).toContain("Nothing is stopped or slowed");
    expect(stepsToldIn(first.summary)).toEqual(["requests:75"]);
    expect(usageLimitSummary({ requests: 7_900_000, bytesOut: 0 }, limits, new Set(first.steps), now)).toBeNull();
    // 50% never comes after 75% was told.
    expect(usageLimitSummary({ requests: 5_100_000, bytesOut: 0 }, limits, new Set(first.steps), now)).toBeNull();
    const over = usageLimitSummary({ requests: 12_000_000, bytesOut: 0 }, limits, new Set(first.steps), now)!;
    expect(over.steps).toEqual(["requests:100"]);
    expect(over.summary).toContain("passed 100% of the limit");
  });

  it("tells requests and data together in one alert", () => {
    const r = usageLimitSummary({ requests: 600, bytesOut: 60 * GB }, { monthlyRequests: 1000, monthlyGb: 50 }, new Set(), now)!;
    expect(r.steps).toEqual(["requests:50", "data:100"]);
    expect(stepsToldIn(r.summary)).toEqual(["requests:50", "data:100"]);
    expect(r.summary).toContain("Data sent this month passed 100% of the limit: 60.00 GB of 50.00 GB.");
  });

  it("says nothing without a limit", () => {
    expect(usageLimitSummary({ requests: 1e9, bytesOut: 1e15 }, { monthlyRequests: null, monthlyGb: null }, new Set(), now)).toBeNull();
  });
});

describe("meters", () => {
  it("warns when the pace goes over the limit before the month ends", () => {
    const [req, data] = monthMeters({ requests: 4_000_000, bytesOut: 2 * GB }, { monthlyRequests: 10_000_000, monthlyGb: null }, now);
    expect(req!.share).toBeCloseTo(0.4);
    expect(req!.paceShare).toBeCloseTo(1.24);
    expect(req!.tone).toBe("warn");
    expect(meterSentence(req!, now)).toBe("40% of the limit. At this pace about 12M by the end of December, over the limit.");
    expect(data!.tone).toBe("idle");
    expect(meterSentence(data!, now)).toBe("No limit set. At this pace about 6.20 GB by the end of December.");
  });

  it("does not guess early in the month", () => {
    const early = Date.parse("2026-12-01T09:00:00Z");
    const [req] = monthMeters({ requests: 10, bytesOut: 0 }, { monthlyRequests: 1000, monthlyGb: null }, early);
    expect(req!.pace).toBeNull();
    expect(meterSentence(req!, early)).toContain("Too early in the month");
  });
});

describe("alert settings", () => {
  it("are off by default and validated", () => {
    expect(storedSettingsOf(null).rules.monthlyRequests).toBeNull();
    expect(ruleEnabled(DEFAULT_SETTINGS.rules, "usage_limit")).toBe(false);
    const ok = applyAlertInput(DEFAULT_SETTINGS, { rules: { monthlyRequests: 10_000_000, monthlyGb: 50.25 } });
    expect(ok.ok && ok.settings.rules.monthlyRequests).toBe(10_000_000);
    expect(ok.ok && ok.settings.rules.monthlyGb).toBe(50.3);
    expect(ok.ok && ruleEnabled(ok.settings.rules, "usage_limit")).toBe(true);
    expect(applyAlertInput(DEFAULT_SETTINGS, { rules: { monthlyRequests: 10.5 } })).toEqual({ ok: false, error: "invalid_threshold" });
    expect(applyAlertInput(DEFAULT_SETTINGS, { rules: { monthlyRequests: 5 } })).toEqual({ ok: false, error: "invalid_threshold" });
    expect(applyAlertInput(DEFAULT_SETTINGS, { rules: { monthlyGb: -1 } })).toEqual({ ok: false, error: "invalid_threshold" });
    const cleared = applyAlertInput({ ...DEFAULT_SETTINGS, rules: { ...DEFAULT_SETTINGS.rules, monthlyGb: 5 } }, { rules: { monthlyGb: null } });
    expect(cleared.ok && cleared.settings.rules.monthlyGb).toBeNull();
  });
});
