import { describe, expect, it } from "vitest";
import { evaluateErrorBudget, sloPolicyFor } from "../errorBudgetPolicy";

const now = new Date("2026-12-01T12:30:00Z");
const hour = (h: number) => new Date(Date.UTC(2026, 11, 1, 12) - h * 3_600_000);

describe("sloPolicyFor", () => {
  it("reads target, window and gate from tags and refuses nonsense", () => {
    expect(sloPolicyFor(["prod", "slo:99.9"])).toEqual({ target: 0.999, windowDays: 30, gate: true });
    expect(sloPolicyFor(["slo:99.95", "slo-window:7", "slo-gate:off"])).toEqual({ target: 0.9995, windowDays: 7, gate: false });
    expect(sloPolicyFor(["slo:99.9", "slo-window:400"])?.windowDays).toBe(30);
    expect(sloPolicyFor(["slo:100"])).toBeNull();
    expect(sloPolicyFor(["slo:abc"])).toBeNull();
    expect(sloPolicyFor([])).toBeNull();
    expect(sloPolicyFor(undefined)).toBeNull();
  });
});

describe("evaluateErrorBudget", () => {
  const policy = { target: 0.999, windowDays: 30, gate: true };
  it("is healthy within budget and no_data without samples", () => {
    expect(evaluateErrorBudget({ policy, samples: [], now }).verdict).toBe("no_data");
    expect(evaluateErrorBudget({ policy, samples: [{ service: "api", hourStart: hour(5), good: 99_995, total: 100_000 }], now }).verdict).toBe("healthy");
  });
  it("reports exhausted services by name", () => {
    const r = evaluateErrorBudget({ policy, samples: [{ service: "api", hourStart: hour(5), good: 99_000, total: 100_000 }, { service: "web", hourStart: hour(5), good: 100_000, total: 100_000 }], now });
    expect(r.verdict).toBe("exhausted");
    expect(r.exhausted).toEqual(["api"]);
  });
  it("flags a last-hour burn at 14.4x even while the window budget remains, but not on tiny traffic", () => {
    const base = { service: "api", hourStart: hour(48), good: 10_000_000, total: 10_000_000 };
    const r = evaluateErrorBudget({ policy, samples: [base, { service: "api", hourStart: hour(0), good: 980, total: 1_000 }], now });
    expect(r.fastBurning).toEqual(["api"]);
    expect(r.services[0]!.lastHourBurnRate).toBeCloseTo(20);
    expect(r.verdict).toBe("burning_fast");
    const tiny = evaluateErrorBudget({ policy, samples: [base, { service: "api", hourStart: hour(0), good: 40, total: 50 }], now });
    expect(tiny.fastBurning).toEqual([]);
  });
  it("ignores samples outside the window or in the future", () => {
    const r = evaluateErrorBudget({ policy, samples: [{ service: "api", hourStart: hour(24 * 40), good: 0, total: 1_000 }, { service: "api", hourStart: hour(-3), good: 0, total: 1_000 }], now });
    expect(r.verdict).toBe("no_data");
  });
});
