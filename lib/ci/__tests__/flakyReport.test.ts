import { describe, expect, it } from "vitest";
import { flakyRepoLine, flakyReport, stepFlakes, stepHistoryLine } from "../flakyReport";

const attempt = (n: number, status: string, failedStep: string | null) => ({ attempt: n, status, reason: null, exitCode: 1, durationMs: 10, finishedAt: null, failedStep, logTail: null, rerunBy: "u" });
const job = (repo: string, commit: string, at: string, attempts: unknown[], status = "succeeded") => {
  const [owner, name] = repo.split("/");
  return { owner: owner!, name: name!, commitSha: commit.repeat(40).slice(0, 40), status, attempt: attempts.length + 1, attempts, finishedAt: new Date(at) };
};

describe("flakyReport", () => {
  it("counts only passes after a failed or timed-out attempt on the same commit, by repository and step", () => {
    const report = flakyReport(
      [{ owner: "acme", name: "web", count: 20 }, { owner: "acme", name: "api", count: 5 }],
      [
        job("acme/web", "a", "2026-12-01T00:00:00Z", [attempt(1, "failed", "Test")]),
        job("acme/web", "b", "2026-12-05T00:00:00Z", [attempt(1, "timed_out", "Test")]),
        job("acme/web", "c", "2026-12-03T00:00:00Z", [attempt(1, "failed", "Lint")]),
        job("acme/web", "d", "2026-12-04T00:00:00Z", [attempt(1, "cancelled", "Test")]),
        job("acme/api", "e", "2026-12-04T00:00:00Z", [attempt(1, "failed", "Test")], "failed"),
      ],
    );
    expect(report.flakyPasses).toBe(3);
    expect(report.finishedCommits).toBe(25);
    expect(report.repos[0]).toMatchObject({ repository: "acme/web", flakyPasses: 3, finishedCommits: 20 });
    expect(report.repos[0]!.steps).toEqual([
      { step: "Test", flakyPasses: 2, lastAt: "2026-12-05T00:00:00.000Z", lastCommit: "bbbbbbb" },
      { step: "Lint", flakyPasses: 1, lastAt: "2026-12-03T00:00:00.000Z", lastCommit: "ccccccc" },
    ]);
    expect(report.repos[1]).toMatchObject({ repository: "acme/api", flakyPasses: 0 });
    expect(stepFlakes(report, "ACME/web", "Test")).toBe(2);
    expect(stepFlakes(report, "acme/web", "Build")).toBe(0);
    expect(stepFlakes(report, "acme/web", null)).toBe(0);
  });

  it("never reports fewer tested commits than flaky passes, and marks a capped read", () => {
    const report = flakyReport([], [job("acme/web", "a", "2026-12-01T00:00:00Z", [attempt(1, "failed", null)])], { capped: true });
    expect(report).toMatchObject({ capped: true, flakyPasses: 1, finishedCommits: 1 });
    expect(report.repos[0]!.steps[0]!.step).toBeNull();
    expect(flakyRepoLine(report.repos[0]!)).toBe("1 of 1 tested commit passed only on a later attempt in the last 30 days. Most often a step V19 Runner couldn't name (once).");
  });

  it("says a quiet repository plainly", () => {
    const report = flakyReport([{ owner: "acme", name: "web", count: 4 }], []);
    expect(flakyRepoLine(report.repos[0]!)).toBe("No flaky passes in 4 tested commits in the last 30 days.");
  });
});

describe("stepHistoryLine", () => {
  it("warns that another try may pass but won't fix a known flaky step", () => {
    expect(stepHistoryLine({ status: "failed", flaky: false, step: "Test", flakes: 3 })).toBe("“Test” has flaked 3 times in this repository in the last 30 days (failed, then passed on the same commit). Another try may pass, but it won't fix the test.");
  });
  it("on a flaky pass, speaks only when the step flaked before this one", () => {
    expect(stepHistoryLine({ status: "succeeded", flaky: true, step: "Test", flakes: 1 })).toBeNull();
    expect(stepHistoryLine({ status: "succeeded", flaky: true, step: "Test", flakes: 2 })).toContain("has now flaked twice");
  });
  it("stays quiet for a step that never flaked, an unnamed step or a plain pass", () => {
    expect(stepHistoryLine({ status: "failed", flaky: false, step: "Test", flakes: 0 })).toBeNull();
    expect(stepHistoryLine({ status: "failed", flaky: false, step: null, flakes: 3 })).toBeNull();
    expect(stepHistoryLine({ status: "succeeded", flaky: false, step: "Test", flakes: 3 })).toBeNull();
  });
});
