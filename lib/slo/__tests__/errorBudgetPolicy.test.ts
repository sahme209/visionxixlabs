import { describe, expect, it } from "vitest";
import { evaluateErrorBudget, resetFor, sloPolicyFor } from "../errorBudgetPolicy";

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
  it("flags a slow burn only when six hours and the last hour both run at 6x or more", () => {
    const base = { service: "api", hourStart: hour(48), good: 100_000_000, total: 100_000_000 };
    const sixHours = [0, 1, 2, 3, 4, 5].map((h) => ({ service: "api", hourStart: hour(h), good: 9_920, total: 10_000 }));
    const r = evaluateErrorBudget({ policy, samples: [base, ...sixHours], now });
    expect(r.services[0]!.sixHourBurnRate).toBeCloseTo(8);
    expect(r.slowBurning).toEqual(["api"]);
    expect(r.fastBurning).toEqual([]);
    expect(r.verdict).toBe("burning_fast");
    // Fixed in the last hour: the six-hour rate is still high, but the short window turns the alert off.
    const fixed = evaluateErrorBudget({ policy, samples: [base, ...sixHours.slice(1), { service: "api", hourStart: hour(0), good: 10_000, total: 10_000 }], now });
    expect(fixed.slowBurning).toEqual([]);
    // A fast burn is reported once, as fast.
    const fast = evaluateErrorBudget({ policy, samples: [base, ...sixHours.slice(1), { service: "api", hourStart: hour(0), good: 9_000, total: 10_000 }], now });
    expect(fast.fastBurning).toEqual(["api"]);
    expect(fast.slowBurning).toEqual([]);
  });
  it("ignores samples outside the window or in the future", () => {
    const r = evaluateErrorBudget({ policy, samples: [{ service: "api", hourStart: hour(24 * 40), good: 0, total: 1_000 }, { service: "api", hourStart: hour(-3), good: 0, total: 1_000 }], now });
    expect(r.verdict).toBe("no_data");
  });
});

describe("budget resets", () => {
  const policy = { target: 0.999, windowDays: 30, gate: true };
  const samples = [
    { service: "api", hourStart: hour(10), good: 99_000, total: 100_000 },
    { service: "api", hourStart: hour(1), good: 100_000, total: 100_000 },
    { service: "web", hourStart: hour(10), good: 99_000, total: 100_000 },
  ];
  it("drops hours that started before a service's reset, and only for that service", () => {
    const r = evaluateErrorBudget({ policy, samples, now, resets: [{ service: "api", resetAt: hour(2) }] });
    expect(r.exhausted).toEqual(["web"]);
    expect(r.services.find((s) => s.service === "api")!.report.totalRequests).toBe(100_000);
  });
  it("a * reset covers every service and the latest reset wins", () => {
    expect(evaluateErrorBudget({ policy, samples, now, resets: [{ service: "*", resetAt: hour(2) }] }).verdict).toBe("healthy");
    expect(resetFor("api", [{ service: "api", resetAt: hour(5) }, { service: "*", resetAt: hour(3) }, { service: "web", resetAt: hour(1) }])).toEqual(hour(3));
    expect(resetFor("api", [])).toBeNull();
  });
  it("a reset in the middle of an hour also drops that hour", () => {
    const mid = new Date(hour(10).getTime() + 1_800_000);
    expect(evaluateErrorBudget({ policy, samples, now, resets: [{ service: "api", resetAt: mid }] }).exhausted).toEqual(["web"]);
  });
});
