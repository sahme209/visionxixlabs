import { describe, expect, it } from "vitest";
import { evaluateCoverage } from "../coverageResult";

const base = { reportedStatus: "passed" as const, coverage: { linePercent: 85 }, minLinePercent: 80, maxDropPercent: 2, previousLinePercent: 86 };

describe("evaluateCoverage", () => {
  it("passes coverage over the minimum that fell less than the allowed drop", () => {
    expect(evaluateCoverage(base)).toEqual({ status: "passed", reason: null, dropPercent: 1 });
  });
  it("fails coverage under the minimum, even when CI said passed", () => {
    expect(evaluateCoverage({ ...base, coverage: { linePercent: 79.99 } })).toMatchObject({ status: "failed", reason: "below_minimum" });
  });
  it("fails a drop larger than allowed, and rounds the drop to two decimals", () => {
    expect(evaluateCoverage({ ...base, coverage: { linePercent: 83.9 } })).toEqual({ status: "failed", reason: "coverage_dropped", dropPercent: 2.1 });
    expect(evaluateCoverage({ ...base, coverage: { linePercent: 80.1 }, previousLinePercent: 80.2 }).dropPercent).toBe(0.1);
  });
  it("allows exactly the maximum drop, any rise, and any drop when no limit is set", () => {
    expect(evaluateCoverage({ ...base, coverage: { linePercent: 84 } }).status).toBe("passed");
    expect(evaluateCoverage({ ...base, coverage: { linePercent: 95 } })).toMatchObject({ status: "passed", dropPercent: -9 });
    expect(evaluateCoverage({ ...base, maxDropPercent: null, coverage: { linePercent: 81 } }).status).toBe("passed");
  });
  it("has no baseline on the first release", () => {
    expect(evaluateCoverage({ ...base, previousLinePercent: null })).toEqual({ status: "passed", reason: null, dropPercent: null });
  });
  it("fails a passing report without a number, and keeps CI's own failure or error", () => {
    expect(evaluateCoverage({ ...base, coverage: null })).toEqual({ status: "failed", reason: "coverage_missing", dropPercent: null });
    expect(evaluateCoverage({ ...base, reportedStatus: "error", coverage: null }).status).toBe("error");
    expect(evaluateCoverage({ ...base, reportedStatus: "failed", coverage: { linePercent: 99 } })).toMatchObject({ status: "failed", reason: null });
  });
});
