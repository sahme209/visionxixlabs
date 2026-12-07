import { describe, expect, it } from "vitest";
import { freshnessLabel, laneCounts, pullLane, triagePulls } from "../pullTriage";

const pull = (number: number, mergeCheck: string | null, extra: { draft?: boolean; tests?: string | null } = {}) => ({ number, mergeCheck, draft: false, ...extra });

describe("pullLane", () => {
  it("puts failed or timed-out tests ahead of the merge check, and drafts aside whatever they say", () => {
    expect(pullLane(pull(1, "success", { tests: "failed" }))).toBe("tests_failed");
    expect(pullLane(pull(1, "pending", { tests: "timed_out" }))).toBe("tests_failed");
    expect(pullLane(pull(1, "failure", { draft: true, tests: "failed" }))).toBe("draft");
  });
  it("reads the merge check, and running tests count as waiting", () => {
    expect(pullLane(pull(1, "failure"))).toBe("blocked");
    expect(pullLane(pull(1, "error"))).toBe("blocked");
    expect(pullLane(pull(1, "success", { tests: "succeeded" }))).toBe("ready");
    expect(pullLane(pull(1, "pending"))).toBe("waiting");
    expect(pullLane(pull(1, null, { tests: "running" }))).toBe("waiting");
    expect(pullLane(pull(1, null))).toBe("no_rule");
    expect(pullLane(pull(1, null, { tests: "cancelled" }))).toBe("no_rule");
  });
});

describe("triagePulls", () => {
  it("lists every repository's pull requests together, what needs someone first, newest first within a lane", () => {
    const rows = triagePulls([
      { repository: "acme/web", pulls: [pull(4, null, { draft: true }), pull(5, "success"), pull(9, "pending")] },
      { repository: "acme/api", pulls: [pull(2, "failure"), pull(7, "success"), pull(3, "success", { tests: "failed" })] },
    ]);
    expect(rows.map((r) => `${r.repository}#${r.pull.number}:${r.lane}`)).toEqual([
      "acme/api#3:tests_failed", "acme/api#2:blocked", "acme/api#7:ready", "acme/web#5:ready", "acme/web#9:waiting", "acme/web#4:draft",
    ]);
    expect(laneCounts(rows)).toEqual({ tests_failed: 1, blocked: 1, ready: 2, waiting: 1, no_rule: 0, draft: 1 });
  });
  it("keeps a stable order for the same number in two repositories", () => {
    const rows = triagePulls([{ repository: "b/x", pulls: [pull(1, "success")] }, { repository: "a/x", pulls: [pull(1, "success")] }]);
    expect(rows.map((r) => r.repository)).toEqual(["a/x", "b/x"]);
  });
});

it("says how fresh the list is", () => {
  const t = Date.parse("2026-12-07T12:00:00Z");
  expect(freshnessLabel(t, t + 20_000)).toBe("Updated just now");
  expect(freshnessLabel(t, t + 3 * 60_000)).toBe("Updated 3 min ago");
  expect(freshnessLabel(t, t + 2 * 3_600_000)).toBe("Updated 2 h ago");
  expect(freshnessLabel(t, t - 5_000)).toBe("Updated just now");
});
