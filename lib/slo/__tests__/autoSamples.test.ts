import { describe, expect, it } from "vitest";
import { autoServiceName, hourlyCounts, HOUR_MS } from "../autoSamples";

const now = new Date("2026-12-08T13:20:00Z");
const at = (iso: string) => new Date(iso);

describe("hourlyCounts", () => {
  it("counts Watch check runs per hour when there is no traffic", () => {
    const out = hourlyCounts({ now, traffic: null, checks: [
      { at: at("2026-12-08T13:05:00Z"), ok: true }, { at: at("2026-12-08T13:10:00Z"), ok: false },
      { at: at("2026-12-08T12:30:00Z"), ok: true },
    ] });
    expect(out).toEqual([
      { hourStart: at("2026-12-08T12:00:00Z"), good: 1, total: 1, requests: 0, checkRuns: 1 },
      { hourStart: at("2026-12-08T13:00:00Z"), good: 1, total: 2, requests: 0, checkRuns: 2 },
    ]);
  });

  it("adds real traffic to check runs, 5xx counting as bad", () => {
    const out = hourlyCounts({ now, checks: [{ at: at("2026-12-08T13:05:00Z"), ok: true }], traffic: [
      { at: at("2026-12-08T13:01:00Z"), requests: 100, status5xx: 3 }, { at: at("2026-12-08T13:02:00Z"), requests: 50, status5xx: 0 },
    ] });
    expect(out).toEqual([{ hourStart: at("2026-12-08T13:00:00Z"), good: 148, total: 151, requests: 150, checkRuns: 1 }]);
  });

  it("only sends the last three hours and nothing after now", () => {
    const out = hourlyCounts({ now, traffic: null, checks: [
      { at: at("2026-12-08T10:59:00Z"), ok: false }, { at: at("2026-12-08T11:00:00Z"), ok: true }, { at: at("2026-12-08T13:30:00Z"), ok: false },
    ] });
    expect(out.map((h) => h.hourStart.toISOString())).toEqual(["2026-12-08T11:00:00.000Z"]);
  });

  it("never reports more errors than requests and ignores negative numbers", () => {
    const out = hourlyCounts({ now, checks: [], traffic: [{ at: at("2026-12-08T13:01:00Z"), requests: 5, status5xx: 9 }, { at: at("2026-12-08T13:02:00Z"), requests: -4, status5xx: -1 }] });
    expect(out[0]).toMatchObject({ good: 0, total: 5 });
  });

  it("only grows as more of the hour arrives (safe to re-send)", () => {
    const checks = [{ at: at("2026-12-08T13:05:00Z"), ok: false }];
    const traffic = [{ at: at("2026-12-08T13:01:00Z"), requests: 10, status5xx: 1 }];
    const early = hourlyCounts({ now: at("2026-12-08T13:06:00Z"), checks, traffic })[0];
    const later = hourlyCounts({ now, checks: [...checks, { at: at("2026-12-08T13:15:00Z"), ok: true }], traffic: [...traffic, { at: at("2026-12-08T13:12:00Z"), requests: 4, status5xx: 0 }] })[0];
    expect(later.total).toBeGreaterThanOrEqual(early.total);
    expect(later.total - later.good).toBeGreaterThanOrEqual(early.total - early.good);
    expect(HOUR_MS).toBe(3_600_000);
  });

  it("names the sample apart from posted ones", () => {
    expect(autoServiceName(" checkout ")).toBe("checkout (V19 Watch)");
  });
});
