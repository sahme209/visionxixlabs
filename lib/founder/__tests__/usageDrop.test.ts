import { describe, expect, it } from "vitest";
import { binomialLowerTail, usageChange, usageDropText } from "../usageDrop";

describe("binomialLowerTail", () => {
  it("matches exact small cases", () => {
    expect(binomialLowerTail(0, 4)).toBeCloseTo(1 / 16, 12);
    expect(binomialLowerTail(1, 4)).toBeCloseTo(5 / 16, 12);
    expect(binomialLowerTail(2, 4)).toBeCloseTo(11 / 16, 12);
    expect(binomialLowerTail(4, 4)).toBe(1);
    expect(binomialLowerTail(-1, 4)).toBe(0);
  });
  it("is symmetric around half and stays finite for large n", () => {
    expect(binomialLowerTail(5000, 10000)).toBeGreaterThan(0.5);
    expect(binomialLowerTail(5000, 10000)).toBeLessThan(0.51);
    const tiny = binomialLowerTail(10, 20000);
    expect(tiny).toBeGreaterThanOrEqual(0);
    expect(tiny).toBeLessThan(1e-100);
  });
  it("refuses fractions", () => {
    expect(() => binomialLowerTail(1.5, 4)).toThrow(RangeError);
  });
});

describe("usageChange", () => {
  it("calls a large, unlikely drop", () => {
    const c = usageChange({ recent: 15, prior: 40 });
    expect(c.changePct).toBe(-62);
    expect(c.pValue).toBeLessThan(0.01);
    expect(c.falling).toBe(true);
    expect(usageDropText(c)).toBe("Use down 62% (40 → 15 events, last 4 weeks vs the 4 before)");
  });
  it("does not call a drop that chance explains", () => {
    const c = usageChange({ recent: 4, prior: 10 });
    expect(c.ratio).toBe(0.4);
    expect(c.pValue).toBeGreaterThan(0.05);
    expect(c.falling).toBe(false);
  });
  it("does not call a small but certain drop", () => {
    const c = usageChange({ recent: 700, prior: 1000 });
    expect(c.pValue).toBeLessThan(0.001);
    expect(c.falling).toBe(false);
  });
  it("needs enough history and treats bad input as zero", () => {
    expect(usageChange({ recent: 0, prior: 9 })).toMatchObject({ pValue: null, falling: false, changePct: -100 });
    expect(usageChange({ recent: 5, prior: 0 })).toMatchObject({ ratio: null, changePct: null, falling: false });
    expect(usageChange({ recent: Number.NaN, prior: 20 })).toMatchObject({ recent: 0, falling: true });
  });
  it("never calls a rise", () => {
    expect(usageChange({ recent: 80, prior: 20 }).falling).toBe(false);
  });
});
