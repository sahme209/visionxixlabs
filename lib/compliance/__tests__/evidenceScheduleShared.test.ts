import { describe, expect, it } from "vitest";
import { checkScheduleInput, evidenceObjectKey, evidenceScheduleErrorText, deliveryErrorText, nextRunAt, periodLabel, periodStart, previousPeriod } from "../evidenceScheduleShared";

const d = (s: string) => new Date(s);

describe("evidence schedule periods (UTC)", () => {
  it("finds the start of the containing period", () => {
    expect(periodStart("monthly", d("2026-12-05T10:00:00Z")).toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(periodStart("quarterly", d("2026-11-30T23:59:59Z")).toISOString()).toBe("2026-10-01T00:00:00.000Z");
    expect(periodStart("annual", d("2026-07-01T00:00:00Z")).toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });
  it("gives the last finished period, to its final millisecond", () => {
    expect(previousPeriod("monthly", d("2026-12-05T10:00:00Z"))).toEqual({ from: d("2026-11-01T00:00:00Z"), to: d("2026-11-30T23:59:59.999Z") });
    expect(previousPeriod("quarterly", d("2026-01-01T01:00:00Z"))).toEqual({ from: d("2025-10-01T00:00:00Z"), to: d("2025-12-31T23:59:59.999Z") });
    expect(previousPeriod("annual", d("2026-03-01T00:00:00Z"))).toEqual({ from: d("2025-01-01T00:00:00Z"), to: d("2025-12-31T23:59:59.999Z") });
  });
  it("runs one hour into the next period, and that run delivers the period that just ended", () => {
    const next = nextRunAt("quarterly", d("2026-12-05T10:00:00Z"));
    expect(next.toISOString()).toBe("2027-01-01T01:00:00.000Z");
    expect(previousPeriod("quarterly", next).from.toISOString()).toBe("2026-10-01T00:00:00.000Z");
    expect(nextRunAt("monthly", d("2026-12-31T23:30:00Z")).toISOString()).toBe("2027-01-01T01:00:00.000Z");
    expect(nextRunAt("annual", d("2026-06-01T00:00:00Z")).toISOString()).toBe("2027-01-01T01:00:00.000Z");
  });
  it("labels periods", () => {
    expect(periodLabel("monthly", d("2026-03-01T00:00:00Z"))).toBe("2026-03");
    expect(periodLabel("quarterly", d("2026-10-01T00:00:00Z"))).toBe("2026 Q4");
    expect(periodLabel("annual", d("2026-01-01T00:00:00Z"))).toBe("2026");
  });
});

describe("schedule input", () => {
  it("accepts a valid schedule and trims the name", () => {
    expect(checkScheduleInput({ name: "  DORA  ", framework: "dora", cadence: "quarterly", destinationStream: "" })).toEqual({ ok: true, value: { name: "DORA", framework: "dora", cadence: "quarterly", destinationStream: null } });
    expect(checkScheduleInput({ name: "x", framework: "sox", cadence: "monthly", destinationStream: "bucket" })).toMatchObject({ ok: true, value: { destinationStream: "bucket" } });
  });
  it("refuses bad input with a reason", () => {
    expect(checkScheduleInput({ name: "", framework: "dora", cadence: "monthly" })).toEqual({ ok: false, error: "schedule_name_required" });
    expect(checkScheduleInput({ name: "x".repeat(81), framework: "dora", cadence: "monthly" })).toEqual({ ok: false, error: "schedule_name_too_long" });
    expect(checkScheduleInput({ name: "x", framework: "gdpr", cadence: "monthly" })).toEqual({ ok: false, error: "framework_invalid" });
    expect(checkScheduleInput({ name: "x", framework: "dora", cadence: "weekly" })).toEqual({ ok: false, error: "cadence_invalid" });
    expect(checkScheduleInput({ name: "x", framework: "dora", cadence: "monthly", destinationStream: 5 })).toEqual({ ok: false, error: "destination_invalid" });
  });
});

describe("object keys and messages", () => {
  it("names one file per schedule and period under the stream prefix", () => {
    expect(evidenceObjectKey("audit/", "org1", "dora", "sch/1", d("2026-10-01T00:00:00Z"), d("2026-12-31T23:59:59.999Z"))).toBe("audit/v19-evidence/org1/dora/2026-10-01_2026-12-31_sch_1.json");
    expect(evidenceObjectKey(undefined, "org1", "sox", "s", d("2026-11-01T00:00:00Z"), d("2026-11-30T23:59:59.999Z"))).toBe("v19-evidence/org1/sox/2026-11-01_2026-11-30_s.json");
  });
  it("has plain words for every error", () => {
    expect(evidenceScheduleErrorText("workspace_admin_required")).toMatch(/owners and admins/);
    expect(evidenceScheduleErrorText("whatever")).toBe("That didn't work. Try again.");
    expect(deliveryErrorText(null)).toBe("");
    expect(deliveryErrorText("stream_missing")).toMatch(/kept in V19/);
    expect(deliveryErrorText("s3_put_403")).toMatch(/refused the upload \(s3_put_403\)/);
  });
});
