import { describe, expect, it } from "vitest";
import { autoscaleDecision, describeAutoscale, validateAutoscale, type Autoscale, type AutoscaleMinute } from "@/lib/hosting/hostingAutoscale";

const setting: Autoscale = { min: 1, max: 5, cpuPercent: 70, memoryPercent: null, p95Ms: null, requestsPerCopy: null };
const now = new Date("2026-12-12T12:00:00Z");
const mins = (n: number, cpu: number): AutoscaleMinute[] => Array.from({ length: n }, () => ({ cpuPercent: cpu, memoryMb: null, requests: null, p95Ms: null }));
const base = { setting, copies: 2, cpuLimit: 1, memoryLimitMb: null, lastScaledAt: null, now, busy: false };

describe("validateAutoscale", () => {
  const ctx = { memoryLimitMb: null, worker: false, disk: false };
  it("turns off", () => expect(validateAutoscale({ on: false }, ctx)).toEqual({ ok: true, value: null }));
  it("needs a range and a signal", () => {
    expect(validateAutoscale({ min: 3, max: 2, cpuPercent: 70 }, ctx)).toEqual({ ok: false, error: "autoscale_range_invalid" });
    expect(validateAutoscale({ min: 1, max: 3 }, ctx)).toEqual({ ok: false, error: "autoscale_needs_signal" });
  });
  it("refuses memory without a limit, traffic for workers, and disks", () => {
    expect(validateAutoscale({ min: 1, max: 3, memoryPercent: 70 }, ctx)).toEqual({ ok: false, error: "autoscale_memory_needs_limit" });
    expect(validateAutoscale({ min: 1, max: 3, p95Ms: 300 }, { ...ctx, worker: true })).toEqual({ ok: false, error: "autoscale_worker_no_traffic" });
    expect(validateAutoscale({ min: 1, max: 3, cpuPercent: 70 }, { ...ctx, disk: true })).toEqual({ ok: false, error: "autoscale_disk" });
  });
  it("describes", () => expect(describeAutoscale(setting)).toBe("1 to 5 copies, aiming at CPU 70%"));
});

describe("autoscaleDecision", () => {
  it("scales up after 3 busy minutes to bring load back to target", () => {
    // 280% of a core over 2 copies is 140% each, twice the 70% target, so 4 copies.
    expect(autoscaleDecision({ ...base, minutes: mins(3, 280) })?.instances).toBe(4);
  });
  it("waits for 3 minutes of data and respects the cooldown", () => {
    expect(autoscaleDecision({ ...base, minutes: mins(2, 280) })).toBeNull();
    expect(autoscaleDecision({ ...base, minutes: mins(3, 280), lastScaledAt: new Date(now.getTime() - 60_000) })).toBeNull();
  });
  it("never goes past max, and does nothing during a deploy", () => {
    expect(autoscaleDecision({ ...base, minutes: mins(3, 2000) })?.instances).toBe(5);
    expect(autoscaleDecision({ ...base, busy: true, minutes: mins(3, 2000) })).toBeNull();
  });
  it("scales down one copy after 10 quiet minutes", () => {
    expect(autoscaleDecision({ ...base, copies: 3, minutes: mins(10, 30) })?.instances).toBe(2);
    expect(autoscaleDecision({ ...base, copies: 3, minutes: mins(9, 30) })).toBeNull();
  });
  it("does not count missing numbers as quiet", () => {
    const m = mins(10, 30); m[4] = { cpuPercent: null, memoryMb: null, requests: null, p95Ms: null };
    expect(autoscaleDecision({ ...base, copies: 3, minutes: m })).toBeNull();
  });
  it("does not scale down if one fewer copy would be busy", () => {
    // 2 copies at 90 total: one copy would carry 90% of a core, over 60% of 70%.
    expect(autoscaleDecision({ ...base, copies: 2, minutes: mins(10, 90) })).toBeNull();
  });
  it("moves into range first", () => {
    expect(autoscaleDecision({ ...base, copies: 7, minutes: [] })?.instances).toBe(5);
  });
});
