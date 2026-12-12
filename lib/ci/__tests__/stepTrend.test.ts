import { describe, expect, it } from "vitest";
import { median, slowStepLine, slowStepReport, unusualSteps, type TrendJob } from "../stepTrend";

const job = (n: number, testMs: number, extra: Array<{ name: string; status: string; durationMs: number | null }> = [], repo = "acme/web"): TrendJob => {
  const [owner, name] = repo.split("/");
  return {
    owner: owner!, name: name!, commitSha: `${String(n).padStart(7, "0")}${"f".repeat(33)}`,
    finishedAt: new Date(Date.UTC(2026, 11, 1, 0, n)),
    steps: [{ name: "Install", status: "succeeded", durationMs: 30_000 }, { name: "Test", status: "succeeded", durationMs: testMs }, ...extra],
  };
};
const runs = (count: number, ms: number, from = 0) => Array.from({ length: count }, (_, i) => job(from + i, ms));

describe("slowStepReport", () => {
  it("names a step whose last five passing runs are clearly slower than the runs before", () => {
    const report = slowStepReport([...runs(5, 250_000, 12), ...runs(12, 170_000)]);
    expect(report.measuredSteps).toBe(2);
    expect(report.steps).toEqual([{ repository: "acme/web", step: "Test", usualMs: 170_000, recentMs: 250_000, addedMs: 80_000, ratio: 1.47, sinceCommit: "0000012", runs: 17 }]);
    expect(slowStepLine(report.steps[0]!)).toBe("“Test” now takes 4m 10s, up from 2m 50s (median of the last 5 passing runs against the 12 before).");
  });

  it("needs both a quarter more time and ten more seconds, and ignores one stalled run", () => {
    expect(slowStepReport([...runs(12, 170_000), ...runs(5, 200_000, 12)]).steps).toEqual([]);
    const quick = (n: number, ms: number): TrendJob => ({ ...job(n, 1), steps: [{ name: "Lint", status: "succeeded", durationMs: ms }] });
    expect(slowStepReport([...Array.from({ length: 10 }, (_, i) => quick(i, 4_000)), ...Array.from({ length: 5 }, (_, i) => quick(10 + i, 9_000))]).steps).toEqual([]);
    const oneStall = [...runs(14, 170_000), job(14, 900_000), ...runs(2, 170_000, 15)];
    expect(slowStepReport(oneStall).steps).toEqual([]);
  });

  it("doesn't judge a step with too little history, a failed step or an unreported time", () => {
    expect(slowStepReport([...runs(4, 100_000), ...runs(5, 300_000, 4)])).toMatchObject({ measuredSteps: 0, steps: [] });
    const failing = Array.from({ length: 12 }, (_, i) => job(i, 100_000, [{ name: "E2E", status: i < 7 ? "succeeded" : "failed", durationMs: i < 7 ? 10_000 : 900_000 }, { name: "Report", status: "succeeded", durationMs: null }]));
    const report = slowStepReport(failing, { capped: true });
    expect(report.capped).toBe(true);
    expect(report.steps).toEqual([]);
    expect(report.measuredSteps).toBe(2);
  });

  it("keeps repositories apart and lists the biggest added time first", () => {
    const api = (n: number, ms: number) => job(n, ms, [], "acme/api");
    const report = slowStepReport([...runs(10, 60_000), ...runs(5, 100_000, 10), ...Array.from({ length: 10 }, (_, i) => api(i, 60_000)), ...Array.from({ length: 5 }, (_, i) => api(10 + i, 200_000))]);
    expect(report.steps.map((s) => `${s.repository} +${s.addedMs}`)).toEqual(["acme/api +140000", "acme/web +40000"]);
  });
});

describe("unusualSteps", () => {
  it("says when a step took clearly longer here than usual, leaving this commit out of the usual time", () => {
    const mine = job(99, 300_000);
    const lines = unusualSteps(mine, [...runs(8, 170_000), mine]);
    expect(lines).toEqual([{ step: "Test", durationMs: 300_000, usualMs: 170_000, line: "“Test” took 5m here. It usually takes 2m 50s in this repository (median of the last 8 passing runs)." }]);
  });

  it("stays quiet within the margin, with too little history, or for another repository's history", () => {
    expect(unusualSteps(job(99, 240_000), runs(8, 170_000))).toEqual([]);
    expect(unusualSteps(job(99, 300_000), runs(4, 170_000))).toEqual([]);
    expect(unusualSteps(job(99, 300_000, [], "acme/api"), runs(8, 170_000))).toEqual([]);
  });
});

it("takes the middle value, or the mean of the two middle ones", () => {
  expect(median([])).toBeNull();
  expect(median([5, 1, 9])).toBe(5);
  expect(median([1, 3, 5, 100])).toBe(4);
});
